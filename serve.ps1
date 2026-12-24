param(
    [int]$Port = 4173,
    [string]$HostAddress = "127.0.0.1",
    [string]$Root = $PSScriptRoot,
    [switch]$NoListen
)

$ErrorActionPreference = "Stop"

$RootPath = [System.IO.Path]::GetFullPath($Root).TrimEnd('\', '/')
if (-not $RootPath.EndsWith(':')) {
    $RootWithSep = $RootPath + [System.IO.Path]::DirectorySeparatorChar
} else {
    $RootWithSep = $RootPath + [System.IO.Path]::DirectorySeparatorChar
}

function Test-HasReparsePointInsideRoot {
    param(
        [string]$CandidatePath,
        [string]$RootClean
    )
    $Probe = $CandidatePath
    while (-not [string]::IsNullOrEmpty($Probe) -and $Probe.Length -gt $RootClean.Length) {
        if ([System.IO.File]::Exists($Probe) -or [System.IO.Directory]::Exists($Probe)) {
            $Attrs = [System.IO.File]::GetAttributes($Probe)
            if (($Attrs -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) {
                return $true
            }
        }
        $Parent = [System.IO.Path]::GetDirectoryName($Probe)
        if ($Parent -eq $Probe) { break }
        $Probe = $Parent
    }
    return $false
}

function Resolve-SafeFilelabPath {
    param(
        [string]$RawRequestPath,
        [string]$RootClean = $RootPath
    )

    if ([string]::IsNullOrEmpty($RawRequestPath)) {
        return $null
    }

    $CleanRoot = [System.IO.Path]::GetFullPath($RootClean).TrimEnd('\', '/')
    $CleanRootSep = $CleanRoot + [System.IO.Path]::DirectorySeparatorChar

    $PathOnly = ($RawRequestPath -split '\?', 2)[0]
    $Decoded = [System.Uri]::UnescapeDataString($PathOnly)

    # Reject null bytes, control chars, colons (drive letters / NTFS ADS), and UNC prefixes
    if ($Decoded.IndexOf([char]0) -ge 0 -or $Decoded -match '[\x00-\x1f:]') {
        return $null
    }

    $Relative = ($Decoded -replace '/', '\').TrimStart('\')
    if ([string]::IsNullOrWhiteSpace($Relative)) {
        $Relative = "index.html"
    }

    try {
        $Candidate = [System.IO.Path]::GetFullPath((Join-Path $CleanRoot $Relative))
    } catch {
        return $null
    }

    $IsRoot = $Candidate.Equals($CleanRoot, [System.StringComparison]::OrdinalIgnoreCase)
    $IsInside = $Candidate.StartsWith($CleanRootSep, [System.StringComparison]::OrdinalIgnoreCase)
    if (-not ($IsRoot -or $IsInside)) {
        return $null
    }

    if ((Test-Path -LiteralPath $Candidate -PathType Container)) {
        $Candidate = Join-Path $Candidate "index.html"
        if (-not $Candidate.StartsWith($CleanRootSep, [System.StringComparison]::OrdinalIgnoreCase)) {
            return $null
        }
    }

    if (Test-HasReparsePointInsideRoot -CandidatePath $Candidate -RootClean $CleanRoot) {
        return $null
    }

    return $Candidate
}

if ($NoListen) {
    return
}

$Prefix = "http://${HostAddress}:${Port}/"

if ($HostAddress -notin @("127.0.0.1", "localhost", "::1")) {
    Write-Warning "Binding FILELAB dev server to non-loopback address '$HostAddress'. Ensure this interface is trusted."
}

$MimeTypes = @{
    ".html"        = "text/html; charset=utf-8"
    ".htm"         = "text/html; charset=utf-8"
    ".js"          = "application/javascript; charset=utf-8"
    ".mjs"         = "application/javascript; charset=utf-8"
    ".css"         = "text/css; charset=utf-8"
    ".json"        = "application/json; charset=utf-8"
    ".webmanifest" = "application/manifest+json; charset=utf-8"
    ".wasm"        = "application/wasm"
    ".svg"         = "image/svg+xml"
    ".png"         = "image/png"
    ".jpg"         = "image/jpeg"
    ".jpeg"        = "image/jpeg"
    ".gif"         = "image/gif"
    ".webp"        = "image/webp"
    ".ico"         = "image/x-icon"
    ".txt"         = "text/plain; charset=utf-8"
    ".md"          = "text/markdown; charset=utf-8"
    ".woff2"       = "font/woff2"
    ".ttf"         = "font/ttf"
    ".pfb"         = "application/octet-stream"
    ".bcmap"       = "application/octet-stream"
    ".icc"         = "application/vnd.iccprofile"
    ".map"         = "application/json; charset=utf-8"
}

$Listener = New-Object System.Net.HttpListener
$Listener.Prefixes.Add($Prefix)
$Listener.Start()

Write-Host "FILELAB dev server listening on $Prefix (root: $RootPath)"
Write-Host "Press Ctrl+C to stop."

try {
    while ($Listener.IsListening) {
        $Context = $Listener.GetContext()
        $Request = $Context.Request
        $Response = $Context.Response

        try {
            $CandidateFromRaw = Resolve-SafeFilelabPath -RawRequestPath $Request.RawUrl -RootClean $RootPath
            $CandidateFromAbs = Resolve-SafeFilelabPath -RawRequestPath $Request.Url.AbsolutePath -RootClean $RootPath

            if (-not $CandidateFromRaw -or -not $CandidateFromAbs -or -not $CandidateFromRaw.Equals($CandidateFromAbs, [System.StringComparison]::OrdinalIgnoreCase)) {
                $Response.StatusCode = 403
                $Bytes = [System.Text.Encoding]::UTF8.GetBytes("403 Forbidden")
                $Response.OutputStream.Write($Bytes, 0, $Bytes.Length)
                $Response.Close()
                continue
            }

            $CandidatePath = $CandidateFromAbs

            if (-not (Test-Path -LiteralPath $CandidatePath -PathType Leaf)) {
                $Response.StatusCode = 404
                $Bytes = [System.Text.Encoding]::UTF8.GetBytes("404 Not Found")
                $Response.OutputStream.Write($Bytes, 0, $Bytes.Length)
                $Response.Close()
                continue
            }

            $Ext = [System.IO.Path]::GetExtension($CandidatePath).ToLowerInvariant()
            $ContentType = if ($MimeTypes.ContainsKey($Ext)) { $MimeTypes[$Ext] } else { "application/octet-stream" }

            $Response.ContentType = $ContentType
            $Response.Headers["Cache-Control"] = "no-cache"
            $Response.Headers["X-Content-Type-Options"] = "nosniff"
            $Response.Headers["Accept-Ranges"] = "bytes"

            $FileInfo = New-Object System.IO.FileInfo($CandidatePath)
            $TotalLength = $FileInfo.Length
            $RangeHeader = $Request.Headers["Range"]

            $Stream = [System.IO.File]::Open($CandidatePath, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)
            try {
                if ($RangeHeader -and $RangeHeader -match '^bytes=(\d*)-(\d*)$' -and $TotalLength -gt 0) {
                    $StartStr = $Matches[1]
                    $EndStr = $Matches[2]
                    [long]$Start = if ($StartStr -ne "") { [long]$StartStr } else { 0 }
                    [long]$End = if ($EndStr -ne "") { [long]$EndStr } else { $TotalLength - 1 }
                    if ($StartStr -eq "" -and $EndStr -ne "") {
                        $SuffixLen = [long]$EndStr
                        $Start = [Math]::Max(0, $TotalLength - $SuffixLen)
                        $End = $TotalLength - 1
                    }
                    if ($Start -ge $TotalLength -or $Start -gt $End) {
                        $Response.StatusCode = 416
                        $Response.Headers["Content-Range"] = "bytes */$TotalLength"
                        $Response.Close()
                        continue
                    }
                    $End = [Math]::Min($End, $TotalLength - 1)
                    $Length = $End - $Start + 1
                    $Response.StatusCode = 206
                    $Response.Headers["Content-Range"] = "bytes $Start-$End/$TotalLength"
                    $Response.ContentLength64 = $Length
                    $Stream.Seek($Start, [System.IO.SeekOrigin]::Begin) | Out-Null

                    $Buffer = New-Object byte[] 65536
                    [long]$Remaining = $Length
                    while ($Remaining -gt 0) {
                        $ToRead = [int][Math]::Min($Buffer.Length, $Remaining)
                        $Read = $Stream.Read($Buffer, 0, $ToRead)
                        if ($Read -le 0) { break }
                        $Response.OutputStream.Write($Buffer, 0, $Read)
                        $Remaining -= $Read
                    }
                } else {
                    $Response.StatusCode = 200
                    $Response.ContentLength64 = $TotalLength
                    $Stream.CopyTo($Response.OutputStream)
                }
            } finally {
                $Stream.Dispose()
            }

            $Response.Close()
        } catch {
            try {
                $Response.StatusCode = 500
                $Response.Close()
            } catch {}
        }
    }
} finally {
    $Listener.Stop()
    $Listener.Close()
}
