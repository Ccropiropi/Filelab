param(
    [int]$TestPort = 4179
)

$ErrorActionPreference = "Stop"

$FilelabRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$ServeScript = Join-Path $FilelabRoot "serve.ps1"

# Dot-source path containment helper for direct unit tests
. $ServeScript -Root $FilelabRoot -NoListen

function Assert-True {
    param([bool]$Cond, [string]$Message)
    if (-not $Cond) { throw "ASSERTION FAILED: $Message" }
}

$ParentDir = Split-Path -Parent $FilelabRoot
$SiblingDir = Join-Path $ParentDir "filelab-sibling-secret"
$SiblingFile = Join-Path $SiblingDir "secret.txt"
$JunctionInRoot = Join-Path $FilelabRoot "_test_junction_escape"
$ServerProc = $null

try {
    New-Item -ItemType Directory -Force -Path $SiblingDir | Out-Null
    "TOP_SECRET_OUTSIDE_ROOT" | Set-Content -Path $SiblingFile -Encoding UTF8

    # Create temporary NTFS directory junction inside root pointing to sibling outside root
    cmd /c mklink /J "`"$JunctionInRoot`"" "`"$SiblingDir`"" | Out-Null

    Write-Host "=== 1. Unit Testing Resolve-SafeFilelabPath ==="
    Assert-True ($null -ne (Resolve-SafeFilelabPath -RawRequestPath "/index.html" -RootClean $FilelabRoot)) "Valid /index.html should resolve"
    Assert-True ($null -eq (Resolve-SafeFilelabPath -RawRequestPath "/../filelab-sibling-secret/secret.txt" -RootClean $FilelabRoot)) "Sibling prefix traversal must return null"
    Assert-True ($null -eq (Resolve-SafeFilelabPath -RawRequestPath "/%2e%2e/filelab-sibling-secret/secret.txt" -RootClean $FilelabRoot)) "URL-encoded sibling traversal must return null"
    Assert-True ($null -eq (Resolve-SafeFilelabPath -RawRequestPath "/%2e%2e%5clog.md" -RootClean $FilelabRoot)) "Encoded backslash traversal must return null"
    Assert-True ($null -eq (Resolve-SafeFilelabPath -RawRequestPath "/index.html::$DATA" -RootClean $FilelabRoot)) "NTFS ADS colon path must return null"
    Assert-True ($null -eq (Resolve-SafeFilelabPath -RawRequestPath "/C:/Windows/win.ini" -RootClean $FilelabRoot)) "Drive letter path must return null"
    Assert-True ($null -eq (Resolve-SafeFilelabPath -RawRequestPath "/_test_junction_escape/secret.txt" -RootClean $FilelabRoot)) "Reparse point / NTFS junction inside root must return null"
    Write-Host "[PASS] Unit tests for Resolve-SafeFilelabPath (7 checks)"

    Write-Host "=== 2. Live HTTP Integration Tests on serve.ps1 (port $TestPort) ==="
    $ServerProc = Start-Process -FilePath "powershell.exe" -ArgumentList @("-NoProfile", "-ExecutionPolicy", "Bypass", "-File", $ServeScript, "-Port", "$TestPort") -PassThru -WindowStyle Hidden

    $Ready = $false
    for ($i = 0; $i -lt 30; $i++) {
        Start-Sleep -Milliseconds 200
        try {
            $Probe = Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:${TestPort}/manifest.json" -TimeoutSec 2
            if ($Probe.StatusCode -eq 200) { $Ready = $true; break }
        } catch {}
    }
    Assert-True $Ready "Test server failed to start on port $TestPort"

    function Send-RawHttpPath {
        param([string]$Path, [string]$RangeHeader = $null)
        $Client = New-Object System.Net.Sockets.TcpClient("127.0.0.1", $TestPort)
        try {
            $Stream = $Client.GetStream()
            $ReqText = "GET $Path HTTP/1.1`r`nHost: 127.0.0.1:${TestPort}`r`n"
            if ($RangeHeader) { $ReqText += "Range: $RangeHeader`r`n" }
            $ReqText += "Connection: close`r`n`r`n"
            $ReqBytes = [System.Text.Encoding]::ASCII.GetBytes($ReqText)
            $Stream.Write($ReqBytes, 0, $ReqBytes.Length)
            $Reader = New-Object System.IO.StreamReader($Stream, [System.Text.Encoding]::UTF8)
            $RawResp = $Reader.ReadToEnd()
            $StatusLine = ($RawResp -split "`r?`n")[0]
            $StatusCode = 0
            if ($StatusLine -match '^HTTP/\d\.\d\s+(\d{3})') { $StatusCode = [int]$Matches[1] }
            return @{ Status = $StatusCode; Raw = $RawResp }
        } finally {
            $Client.Close()
        }
    }

    $ResOk = Send-RawHttpPath -Path "/manifest.json"
    Assert-True ($ResOk.Status -eq 200) "Expected 200 for /manifest.json, got $($ResOk.Status)"

    $ResDotDot = Send-RawHttpPath -Path "/../log.md"
    Assert-True ($ResDotDot.Status -eq 403) "Expected 403 for /../log.md, got $($ResDotDot.Status)"

    $ResSibling = Send-RawHttpPath -Path "/../filelab-sibling-secret/secret.txt"
    Assert-True ($ResSibling.Status -eq 403 -and -not $ResSibling.Raw.Contains("TOP_SECRET_OUTSIDE_ROOT")) "Sibling-prefix escape must be 403 without secret leak"

    $ResEncoded = Send-RawHttpPath -Path "/%2e%2e/filelab-sibling-secret/secret.txt"
    Assert-True ($ResEncoded.Status -eq 403 -and -not $ResEncoded.Raw.Contains("TOP_SECRET_OUTSIDE_ROOT")) "Encoded traversal must be 403 without secret leak"

    $ResJunction = Send-RawHttpPath -Path "/_test_junction_escape/secret.txt"
    Assert-True ($ResJunction.Status -eq 403 -and -not $ResJunction.Raw.Contains("TOP_SECRET_OUTSIDE_ROOT")) "Junction escape must be 403 without secret leak"

    $ResRange = Send-RawHttpPath -Path "/manifest.json" -RangeHeader "bytes=0-15"
    Assert-True ($ResRange.Status -eq 206 -and $ResRange.Raw.Contains("Content-Range: bytes 0-15/")) "Expected 206 Partial Content for valid Range request"

    $ResRangeOob = Send-RawHttpPath -Path "/manifest.json" -RangeHeader "bytes=9999999-10000000"
    Assert-True ($ResRangeOob.Status -eq 416) "Expected 416 for unsatisfiable Range request, got $($ResRangeOob.Status)"

    Write-Host "[PASS] Live HTTP server security & Range tests (7 checks)"
} finally {
    if ($ServerProc -and -not $ServerProc.HasExited) {
        Stop-Process -Id $ServerProc.Id -Force -ErrorAction SilentlyContinue
    }
    if (Test-Path -LiteralPath $JunctionInRoot) {
        cmd /c rmdir "`"$JunctionInRoot`"" | Out-Null
    }
    if (Test-Path -LiteralPath $SiblingDir) {
        Remove-Item -Recurse -Force $SiblingDir -ErrorAction SilentlyContinue
    }
}
