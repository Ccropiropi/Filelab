param(
    [string]$FilelabRoot = (Split-Path -Parent $PSScriptRoot)
)

$ErrorActionPreference = "Stop"

$VendorDir = Join-Path $FilelabRoot "vendor"
$TempDir = Join-Path $env:TEMP ("filelab_vendor_" + [Guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Force -Path $TempDir | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $VendorDir "codecs") | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $VendorDir "parsers") | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $VendorDir "editors\packages") | Out-Null

function Get-NpmPackageMeta {
    param([string]$Name, [string]$Range = "latest")
    $EncodedName = $Name -replace '/', '%2F'
    if ($Range -eq "latest" -or $Range -match '^[0-9]+\.[0-9]+\.[0-9]+(-[A-Za-z0-9.\-]+)?$') {
        $Uri = "https://registry.npmjs.org/$EncodedName/$Range"
        return Invoke-RestMethod -Uri $Uri -UseBasicParsing
    }
    $FullMeta = Invoke-RestMethod -Uri "https://registry.npmjs.org/$EncodedName" -UseBasicParsing
    $Versions = @($FullMeta.versions.PSObject.Properties.Name)
    $Selected = $null

    if ($Range -match '^\^(\d+)\.(\d+)\.(\d+)') {
        $Maj = [int]$Matches[1]; $Min = [int]$Matches[2]; $Pat = [int]$Matches[3]
        $Candidates = $Versions | Where-Object {
            if ($_ -match '^(\d+)\.(\d+)\.(\d+)$') {
                $vMaj = [int]$Matches[1]; $vMin = [int]$Matches[2]; $vPat = [int]$Matches[3]
                if ($Maj -gt 0) {
                    ($vMaj -eq $Maj) -and (($vMin -gt $Min) -or ($vMin -eq $Min -and $vPat -ge $Pat))
                } elseif ($Min -gt 0) {
                    ($vMaj -eq 0) -and ($vMin -eq $Min) -and ($vPat -ge $Pat)
                } else {
                    ($vMaj -eq 0) -and ($vMin -eq 0) -and ($vPat -eq $Pat)
                }
            } else { $false }
        } | Sort-Object { [version]$_ } -Descending
        $Selected = $Candidates | Select-Object -First 1
    } elseif ($Range -match '^~(\d+)\.(\d+)\.(\d+)') {
        $Maj = [int]$Matches[1]; $Min = [int]$Matches[2]; $Pat = [int]$Matches[3]
        $Candidates = $Versions | Where-Object {
            if ($_ -match '^(\d+)\.(\d+)\.(\d+)$') {
                ([int]$Matches[1] -eq $Maj) -and ([int]$Matches[2] -eq $Min) -and ([int]$Matches[3] -ge $Pat)
            } else { $false }
        } | Sort-Object { [version]$_ } -Descending
        $Selected = $Candidates | Select-Object -First 1
    } elseif ($Range -match '^>=(\d+\.\d+\.\d+)') {
        $MinVer = [version]$Matches[1]
        $Candidates = $Versions | Where-Object {
            ($_ -match '^\d+\.\d+\.\d+$') -and ([version]$_ -ge $MinVer)
        } | Sort-Object { [version]$_ } -Descending
        $Selected = $Candidates | Select-Object -First 1
    }

    if (-not $Selected) {
        $Selected = $FullMeta.'dist-tags'.latest
    }
    return $FullMeta.versions.$Selected
}

function Download-And-Extract {
    param([string]$TarballUrl, [string]$DestDir)
    if (Test-Path $DestDir) { Remove-Item -Recurse -Force $DestDir }
    New-Item -ItemType Directory -Force -Path $DestDir | Out-Null
    $TgzPath = Join-Path $TempDir ([Guid]::NewGuid().ToString("N") + ".tgz")
    Invoke-WebRequest -UseBasicParsing -Uri $TarballUrl -OutFile $TgzPath
    & tar.exe -xzf $TgzPath --strip-components=1 -C $DestDir
    if ($LASTEXITCODE -ne 0) { throw "Failed to extract $TgzPath" }
}

function Resolve-EntryPath {
    param($PkgJson)
    $Entry = $null
    if ($PkgJson.exports) {
        if ($PkgJson.exports -is [string]) {
            $Entry = $PkgJson.exports
        } elseif ($PkgJson.exports.'.') {
            $Dot = $PkgJson.exports.'.'
            if ($Dot -is [string]) { $Entry = $Dot }
            elseif ($Dot.browser -and ($Dot.browser -is [string])) { $Entry = $Dot.browser }
            elseif ($Dot.import) {
                $Entry = if ($Dot.import -is [string]) { $Dot.import } elseif ($Dot.import.default) { $Dot.import.default } else { $null }
            } elseif ($Dot.default) {
                $Entry = if ($Dot.default -is [string]) { $Dot.default } else { $null }
            }
        } elseif ($PkgJson.exports.import) {
            $Entry = if ($PkgJson.exports.import -is [string]) { $PkgJson.exports.import } else { $PkgJson.exports.import.default }
        } elseif ($PkgJson.exports.default) {
            $Entry = $PkgJson.exports.default
        }
    }
    if (-not $Entry -and $PkgJson.module) { $Entry = $PkgJson.module }
    if (-not $Entry -and $PkgJson.main) { $Entry = $PkgJson.main }
    if (-not $Entry) { $Entry = "./index.js" }
    return ($Entry -replace '^\./', '')
}

$ManifestSummary = [ordered]@{
    generatedAt = (Get-Date).ToString("o")
    codecs = @{}
    parsers = @{}
    editors = @{}
}

Write-Host "=== Downloading pinned codecs and parsers ==="
$DirectPackages = @(
    @{ name = "fflate"; version = "0.8.4"; dest = "codecs\fflate"; category = "codecs" },
    @{ name = "brotli-wasm"; version = "3.0.1"; dest = "codecs\brotli-wasm"; category = "codecs" },
    @{ name = "@bokuweb/zstd-wasm"; version = "0.0.28"; dest = "codecs\zstd-wasm"; category = "codecs" },
    @{ name = "lzma-wasm"; version = "1.0.7"; dest = "codecs\lzma-wasm"; category = "codecs" },
    @{ name = "lzma1"; version = "0.8.0"; dest = "codecs\lzma1"; category = "codecs" },
    @{ name = "pdfjs-dist"; version = "5.4.149"; dest = "parsers\pdfjs-dist"; category = "parsers" },
    @{ name = "javascript-obfuscator"; version = "5.12.2"; dest = "parsers\javascript-obfuscator"; category = "parsers" }
)

foreach ($Spec in $DirectPackages) {
    Write-Host "Fetching $($Spec.name)@$($Spec.version)..."
    try {
        $Meta = Get-NpmPackageMeta -Name $Spec.name -Range $Spec.version
    } catch {
        Write-Host "Falling back to latest for $($Spec.name)..."
        $Meta = Get-NpmPackageMeta -Name $Spec.name -Range "latest"
    }
    $TargetDir = Join-Path $VendorDir $Spec.dest
    Download-And-Extract -TarballUrl $Meta.dist.tarball -DestDir $TargetDir
    $ManifestSummary[$Spec.category][$Spec.name] = $Meta.version
}

Write-Host "=== Resolving and downloading CodeMirror 6 packages ==="
$EditorSeeds = @(
    @{ name = "codemirror"; range = "6.0.2" },
    @{ name = "@codemirror/state"; range = "6.7.6" },
    @{ name = "@codemirror/view"; range = "6.44.4" },
    @{ name = "@codemirror/commands"; range = "latest" },
    @{ name = "@codemirror/language"; range = "latest" },
    @{ name = "@codemirror/search"; range = "latest" },
    @{ name = "@codemirror/autocomplete"; range = "latest" },
    @{ name = "@codemirror/lint"; range = "latest" },
    @{ name = "@codemirror/theme-one-dark"; range = "latest" },
    @{ name = "@codemirror/lang-javascript"; range = "latest" },
    @{ name = "@codemirror/lang-python"; range = "latest" },
    @{ name = "@codemirror/lang-java"; range = "latest" },
    @{ name = "@codemirror/lang-cpp"; range = "latest" },
    @{ name = "@codemirror/lang-rust"; range = "latest" },
    @{ name = "@codemirror/lang-json"; range = "latest" },
    @{ name = "@codemirror/lang-html"; range = "latest" },
    @{ name = "@codemirror/lang-xml"; range = "latest" },
    @{ name = "@codemirror/lang-markdown"; range = "latest" }
)

$Visited = @{}
$Queue = New-Object System.Collections.Queue
foreach ($Seed in $EditorSeeds) { $Queue.Enqueue($Seed) }

$ImportMap = [ordered]@{}

while ($Queue.Count -gt 0) {
    $Item = $Queue.Dequeue()
    $PkgName = $Item.name
    if ($Visited.ContainsKey($PkgName)) { continue }
    $Visited[$PkgName] = $true

    Write-Host "Resolving $PkgName ($($Item.range))..."
    $Meta = Get-NpmPackageMeta -Name $PkgName -Range $Item.range
    $SafeFolder = $PkgName -replace '/', '__'
    $PkgDest = Join-Path $VendorDir "editors\packages\$SafeFolder"
    Download-And-Extract -TarballUrl $Meta.dist.tarball -DestDir $PkgDest

    $PkgJsonPath = Join-Path $PkgDest "package.json"
    $PkgJson = Get-Content -Raw -Path $PkgJsonPath | ConvertFrom-Json
    $EntryRel = Resolve-EntryPath -PkgJson $PkgJson
    $EntryFull = Join-Path $PkgDest ($EntryRel -replace '/', '\')
    if (-not (Test-Path $EntryFull)) {
        throw "Resolved entry not found for ${PkgName}: $EntryFull"
    }

    $ImportUrl = "/vendor/editors/packages/$SafeFolder/$EntryRel"
    $ImportMap[$PkgName] = $ImportUrl

    # Add common subpath exports if present (e.g. @lezer/highlight, @codemirror/*)
    if ($PkgJson.exports -and ($PkgJson.exports -is [PSCustomObject])) {
        foreach ($Prop in $PkgJson.exports.PSObject.Properties) {
            $Key = $Prop.Name
            if ($Key -ne "." -and $Key.StartsWith("./") -and $Key -notmatch '\*') {
                $SubTarget = $Prop.Value
                $SubEntry = $null
                if ($SubTarget -is [string]) { $SubEntry = $SubTarget }
                elseif ($SubTarget.import) { $SubEntry = if ($SubTarget.import -is [string]) { $SubTarget.import } else { $SubTarget.import.default } }
                elseif ($SubTarget.default) { $SubEntry = $SubTarget.default }
                if ($SubEntry) {
                    $SubClean = $SubEntry -replace '^\./', ''
                    $SubName = "$PkgName/$($Key.Substring(2))"
                    $ImportMap[$SubName] = "/vendor/editors/packages/$SafeFolder/$SubClean"
                }
            }
        }
    }

    $ManifestSummary.editors[$PkgName] = $Meta.version

    if ($Meta.dependencies) {
        foreach ($DepProp in $Meta.dependencies.PSObject.Properties) {
            if (-not $Visited.ContainsKey($DepProp.Name)) {
                $Queue.Enqueue(@{ name = $DepProp.Name; range = $DepProp.Value })
            }
        }
    }
}

$ImportMapObj = @{ imports = $ImportMap }
$ImportMapPath = Join-Path $VendorDir "editors\importmap.json"
$ImportMapObj | ConvertTo-Json -Depth 5 | Set-Content -Path $ImportMapPath -Encoding UTF8

# Normalize extensionless relative ESM imports in zstd-wasm/dist/web for strict browser ESM
$ZstdWebDir = Join-Path $VendorDir "codecs\zstd-wasm\dist\web"
if (Test-Path $ZstdWebDir) {
    Get-ChildItem $ZstdWebDir -Recurse -Include *.js | ForEach-Object {
        $txt = Get-Content -Raw -Path $_.FullName
        $updated = $txt `
            -replace "from '\./module'", "from './module.js'" `
            -replace "from '\.\./module'", "from '../module.js'" `
            -replace "from '\./zstd'", "from './zstd.js'" `
            -replace "from '\.\./errors'", "from '../errors/index.js'" `
            -replace "from '\./simple/decompress'", "from './simple/decompress.js'" `
            -replace "from '\./simple/compress'", "from './simple/compress.js'" `
            -replace "from '\./simple/decompress_using_dict'", "from './simple/decompress_using_dict.js'" `
            -replace "from '\./simple/compress_using_dict'", "from './simple/compress_using_dict.js'"
        if ($updated -ne $txt) {
            Set-Content -Path $_.FullName -Value $updated -Encoding UTF8 -NoNewline
        }
    }
}

$VendorManifestPath = Join-Path $VendorDir "vendor-manifest.json"
$ManifestSummary | ConvertTo-Json -Depth 5 | Set-Content -Path $VendorManifestPath -Encoding UTF8

Remove-Item -Recurse -Force $TempDir -ErrorAction SilentlyContinue
Write-Host "Vendor setup complete! Import map saved to $ImportMapPath"
