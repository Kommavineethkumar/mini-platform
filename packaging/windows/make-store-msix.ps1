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

# The pictures for every display scale (make_store_assets.py). resources.pri tells Windows about them. Without MakePri
# only the plain names in the manifest are found, so the 100 % pictures take those names.
$assets = (New-Item -Type Directory -Path (Join-Path $Payload 'Assets')).FullName
Copy-Item -Path (Join-Path $PSScriptRoot 'store-assets\*.png') -Destination $assets
$stage = Split-Path $Payload
$makePri = Join-Path (Split-Path $makeAppx) 'makepri.exe'
$priFile = Join-Path $Payload 'resources.pri'
$listed = $false
if (Test-Path -LiteralPath $makePri) {
    $priConfig = Join-Path $stage 'priconfig.xml'
    & $makePri createconfig /cf $priConfig /dq en-us /pv 10.0.0 /o
    if ($LASTEXITCODE -eq 0) {
        # One package holds every scale, so the resources must not be split into one file for each scale.
        [xml]$pri = Get-Content -LiteralPath $priConfig -Raw
        foreach ($node in @($pri.SelectNodes('//packaging'))) { [void]$node.ParentNode.RemoveChild($node) }
        $pri.Save($priConfig)
        & $makePri new /pr $Payload /cf $priConfig /mn (Join-Path $Payload 'AppxManifest.xml') /of $priFile /o
        $listed = $LASTEXITCODE -eq 0
    }
}
if (-not $listed) {
    Write-Warning 'MakePri.exe is not beside MakeAppx.exe, or it failed: the package uses only the 100 % pictures.'
    Remove-Item -LiteralPath $priFile -Force -ErrorAction SilentlyContinue
    foreach ($picture in Get-ChildItem -LiteralPath $assets -Filter '*.scale-100.png') {
        Copy-Item -LiteralPath $picture.FullName -Destination (Join-Path $assets ($picture.Name -replace '\.scale-100\.png$', '.png'))
    }
}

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
