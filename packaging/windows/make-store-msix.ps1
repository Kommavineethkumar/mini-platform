# Called by scripts/package-windows.ps1 with a fresh payload in its private staging directory.
param(
    [Parameter(Mandatory)][string]$Payload,
    [Parameter(Mandatory)][string]$Output,
    [Parameter(Mandatory)][string]$AppVersion,
    [switch]$Rehearsal
)
$ErrorActionPreference = 'Stop'
if ($Rehearsal) {
    $identity = 'Mini.LocalPackagingRehearsal'
    $publisher = 'CN=Local Packaging Rehearsal'
    $publisherName = 'Local Packaging Rehearsal'
    $displayName = 'Mini Packaging Rehearsal'
    $version = '1.0.0.0'
} else {
    foreach ($key in 'IDENTITY', 'PUBLISHER', 'PUBLISHER_DISPLAY_NAME', 'DISPLAY_NAME', 'VERSION') {
        if ([string]::IsNullOrWhiteSpace([Environment]::GetEnvironmentVariable("MINI_STORE_$key"))) {
            throw "Set MINI_STORE_$key (see packaging/windows/STORE.md)."
        }
    }
    $identity = $env:MINI_STORE_IDENTITY
    $publisher = $env:MINI_STORE_PUBLISHER
    $publisherName = $env:MINI_STORE_PUBLISHER_DISPLAY_NAME
    $displayName = $env:MINI_STORE_DISPLAY_NAME
    $version = $env:MINI_STORE_VERSION
}
if ($version -notmatch '^[1-9][0-9]{0,4}\.(0|[1-9][0-9]{0,4})\.(0|[1-9][0-9]{0,4})\.0$' -or
    ([version]$version).Major -gt 65535 -or ([version]$version).Minor -gt 65535 -or ([version]$version).Build -gt 65535) {
    throw 'Store version must be major.minor.build.0 with major >= 1 and each component <= 65535.'
}
$makeAppx = (Get-Command makeappx.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source
if (-not $makeAppx) {
    $kits = Join-Path ${env:ProgramFiles(x86)} 'Windows Kits\10\bin'
    $makeAppx = Get-ChildItem "$kits\10.*\x64\makeappx.exe" -ErrorAction SilentlyContinue |
        Sort-Object { [version]$_.Directory.Parent.Name } -Descending | Select-Object -First 1 -ExpandProperty FullName
}
if (-not $makeAppx) { throw 'Windows SDK MakeAppx.exe is required. Add its bin directory to PATH.' }

$exe = Join-Path $Payload 'mini.exe'
$pe = [IO.BinaryReader]::new([IO.File]::OpenRead($exe))
try {
    $pe.BaseStream.Position = 0x3c
    $pe.BaseStream.Position = $pe.ReadInt32()
    if ($pe.ReadUInt32() -ne 0x4550 -or $pe.ReadUInt16() -ne 0x8664) { throw 'Expected an x64 Windows PE executable.' }
} finally { $pe.Dispose() }

[xml]$manifest = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'AppxManifest.xml') -Raw
$package = $manifest.Package
$package.Identity.SetAttribute('Name', $identity)
$package.Identity.SetAttribute('Publisher', $publisher)
$package.Identity.SetAttribute('Version', $version)
$package.Properties.DisplayName = $displayName
$package.Properties.PublisherDisplayName = $publisherName
$package.Applications.Application.VisualElements.SetAttribute('DisplayName', $displayName)
$manifest.Save((Join-Path $Payload 'AppxManifest.xml'))

Add-Type -AssemblyName System.Drawing
$assets = New-Item -Type Directory -Path (Join-Path $Payload 'Assets')
$source = [Drawing.Image]::FromFile((Join-Path $PSScriptRoot '..\..\assets\brand\png\flat\icon_256.png'))
try {
    foreach ($logo in @{ StoreLogo = 50; Square150 = 150; Square44 = 44 }.GetEnumerator()) {
        $bitmap = [Drawing.Bitmap]::new($source, $logo.Value, $logo.Value)
        try { $bitmap.Save((Join-Path $assets.FullName ($logo.Key + '.png')), [Drawing.Imaging.ImageFormat]::Png) }
        finally { $bitmap.Dispose() }
    }
} finally { $source.Dispose() }

$stage = Split-Path $Payload
$candidate = Join-Path $stage 'candidate.msix'
$unpacked = Join-Path $stage 'unpacked'
& $makeAppx pack /d $Payload /p $candidate /h SHA256
if ($LASTEXITCODE -ne 0) { throw "MakeAppx pack failed ($LASTEXITCODE)." }
& $makeAppx unpack /p $candidate /d $unpacked
if ($LASTEXITCODE -ne 0) { throw "MakeAppx unpack failed ($LASTEXITCODE)." }
foreach ($file in Get-ChildItem -LiteralPath $Payload -Recurse -File) {
    $relative = $file.FullName.Substring($Payload.Length + 1)
    $copy = Join-Path $unpacked $relative
    if ((Get-FileHash -LiteralPath $copy).Hash -ne (Get-FileHash -LiteralPath $file.FullName).Hash) {
        throw "Round-trip content mismatch: $relative"
    }
}
$actual = & (Join-Path $unpacked 'mini.exe') --version
if ($LASTEXITCODE -ne 0 -or "$actual" -cne "mini $AppVersion") {
    throw "Unpacked CLI version check failed: expected mini $AppVersion, got '$actual' (exit $LASTEXITCODE)."
}
Move-Item -LiteralPath $candidate -Destination $Output -Force
