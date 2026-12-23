param(
    [int]$Port = 4173,
    [string]$HostAddress = "127.0.0.1",
    [string]$Root = $PSScriptRoot
)

$ErrorActionPreference = "Stop"

$RootPath = [System.IO.Path]::GetFullPath($Root)
$Prefix = "http://${HostAddress}:${Port}/"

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
            $RawPath = $Request.Url.AbsolutePath
            $DecodedPath = [System.Uri]::UnescapeDataString($RawPath)
            $RelativePath = $DecodedPath.TrimStart('/')
            if ([string]::IsNullOrWhiteSpace($RelativePath)) {
                $RelativePath = "index.html"
            }

            $NormalizedRelative = $RelativePath -replace '/', '\'
            $CandidatePath = [System.IO.Path]::GetFullPath((Join-Path $RootPath $NormalizedRelative))

            if (-not $CandidatePath.StartsWith($RootPath, [System.StringComparison]::OrdinalIgnoreCase)) {
                $Response.StatusCode = 403
                $Bytes = [System.Text.Encoding]::UTF8.GetBytes("403 Forbidden")
                $Response.OutputStream.Write($Bytes, 0, $Bytes.Length)
                $Response.Close()
                continue
            }

            if ((Test-Path $CandidatePath -PathType Container)) {
                $CandidatePath = Join-Path $CandidatePath "index.html"
            }

            if (-not (Test-Path $CandidatePath -PathType Leaf)) {
                $Response.StatusCode = 404
                $Bytes = [System.Text.Encoding]::UTF8.GetBytes("404 Not Found: $DecodedPath")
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
