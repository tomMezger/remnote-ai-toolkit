# Run from the repository root with PowerShell on Windows.
# Inputs are explicitly enumerated. The user's profile never enters either ZIP.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$NodeArchive,
    [string]$OutputDirectory = 'out'
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$nodeVersion = '26.13.1'
$archiveHash = 'E2EDDA75BFB089654705CF65A13B58933BFD5F57148E8EBDA916F58A2474F1F7'
$exeHash = 'F5109DC868EC38703AD8F305E0ACEECE717CB60D4889873F434017AF4E96CCCB'
if ((Get-FileHash -LiteralPath $NodeArchive).Hash -ne $archiveHash) {
    throw "Expected the official node-v$nodeVersion-win-x64.zip. Check SHASUMS256.txt on nodejs.org."
}
$source = (Resolve-Path -LiteralPath $NodeArchive).Path
$out = [IO.Path]::GetFullPath((Join-Path $PWD $OutputDirectory))
if (Test-Path -LiteralPath $out) { throw 'Choose a new output directory.' }
$null = [IO.Directory]::CreateDirectory($out)
$stage = Join-Path $out 'inputs'
$null = [IO.Directory]::CreateDirectory($stage)
$archive = [IO.Compression.ZipFile]::OpenRead($source)
try {
    foreach ($name in 'node.exe', 'LICENSE') {
        $entry = $archive.GetEntry("node-v$nodeVersion-win-x64/$name")
        [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, (Join-Path $stage $name))
    }
} finally { $archive.Dispose() }
$exe = Join-Path $stage 'node.exe'
$signature = Get-AuthenticodeSignature -LiteralPath $exe
if ((Get-FileHash -LiteralPath $exe).Hash -ne $exeHash -or $signature.Status -ne 'Valid' -or
    $signature.SignerCertificate.Subject -notmatch 'OpenJS Foundation') { throw 'Runtime verification failed.' }

& $exe 'scripts/build.mjs'
if ($LASTEXITCODE) { throw 'Build failed.' }
& $exe 'scripts/notices.mjs'
if ($LASTEXITCODE) { throw 'License check failed.' }
& $exe 'dist/toolkit.mjs' report --example (Join-Path $stage 'Sample.html')
if ($LASTEXITCODE) { throw 'Example generation failed.' }
$pkg = Get-Content -LiteralPath 'package.json' -Raw | ConvertFrom-Json
$manifest = (Get-Content -LiteralPath 'dist/plugin/manifest.json' -Raw | ConvertFrom-Json).version
$version = & $exe 'dist/toolkit.mjs' --version
if ($pkg.version -ne $version -or "$($manifest.major).$($manifest.minor).$($manifest.patch)" -ne $version) {
    throw 'Package, CLI and plugin versions must agree.'
}
$files = [ordered]@{
    'START HERE.txt' = 'packaging/START HERE.txt'
    'Sample.html' = (Join-Path $stage 'Sample.html')
    'LICENSE' = 'LICENSE'
    'THIRD_PARTY_NOTICES.txt' = 'build/THIRD_PARTY_NOTICES.txt'
    'toolkit.mjs' = 'dist/toolkit.mjs'
    'plugin/manifest.json' = 'dist/plugin/manifest.json'
    'plugin/index.html' = 'dist/plugin/index.html'
    'plugin/index.js' = 'dist/plugin/index.js'
    'plugin/index-sandbox.js' = 'dist/plugin/index-sandbox.js'
    'plugin/README.md' = 'dist/plugin/README.md'
}

function New-ToolkitArchive([string]$Name) {
    $target = Join-Path $out $Name
    $zip = [IO.Compression.ZipFile]::Open($target,[IO.Compression.ZipArchiveMode]::Create)
    try {
        foreach ($item in $files.GetEnumerator()) {
            $inputPath = (Resolve-Path -LiteralPath $item.Value).Path
            $entry = $zip.CreateEntry($item.Key, [IO.Compression.CompressionLevel]::Optimal)
            $entry.LastWriteTime = [DateTimeOffset]::Parse('2000-01-01T00:00:00Z')
            $stream = $entry.Open()
            try {
                $read = [IO.File]::OpenRead($inputPath)
                try { $read.CopyTo($stream) } finally { $read.Dispose() }
            } finally { $stream.Dispose() }
        }
    } finally { $zip.Dispose() }
    $sum = (Get-FileHash -LiteralPath $target).Hash.ToLowerInvariant()
    "$sum  $Name"
}
$checksums = @(New-ToolkitArchive 'RemNote-AI-Toolkit-Portable.zip')
$files['Toolkit.cmd'] = 'packaging/Toolkit.cmd'
$files['Start bridge.cmd'] = 'packaging/Start bridge.cmd'
$files['node.exe'] = $exe
$files['NODE-LICENSE.txt'] = Join-Path $stage 'LICENSE'
$checksums += New-ToolkitArchive 'RemNote-AI-Toolkit-Windows.zip'
[IO.File]::WriteAllLines((Join-Path $out 'SHA256SUMS.txt'), [string[]]$checksums, [Text.Encoding]::ASCII)
$checksums
