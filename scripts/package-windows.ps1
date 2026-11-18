<#
.SYNOPSIS
  Package Mini on Windows: a portable zip and a per-user NSIS installer, signed when a certificate is configured.

.DESCRIPTION
    scripts\package-windows.ps1                 build (MSVC, release) and package into dist\
    scripts\package-windows.ps1 -SkipBuild      package target\x86_64-pc-windows-msvc\release\mini.exe as it is
    scripts\package-windows.ps1 -SkipUi         the UI is already built (pnpm build)
    scripts\package-windows.ps1 -NoInstaller    only the portable zip
    scripts\package-windows.ps1 -Exe C:\path\mini.exe   package a binary you built yourself
    scripts\package-windows.ps1 -SkipBuild -Store       create an unsigned Store MSIX (packaging/windows/STORE.md)
    scripts\package-windows.ps1 -SkipBuild -StoreRehearsal   exercise the same SDK path with a local test identity

  Output (default dist\):
    Mini-<version>-windows-x64-portable.zip     mini.exe, a launcher that keeps data in .\data, README.txt
    Mini-<version>-windows-x64-setup.exe        per-user installer (no administrator prompt)
    SHA256SUMS

  Needs: Rust (MSVC toolchain), Node.js 20+, and NSIS (https://nsis.sourceforge.io, `choco install nsis`) for the
  installer. The MSVC build links WebView2's loader statically, so there is no WebView2Loader.dll to ship.

  Signing (optional; without it the files are unsigned and SmartScreen warns until the download has a reputation).
  Set ONE of these:
    MINI_AZ_SIGN_DLIB + MINI_AZ_SIGN_METADATA   Azure Artifact Signing (formerly Trusted Signing): path to
                                                Azure.CodeSigning.Dlib.dll and to the metadata .json. Sign-in comes
                                                from the usual Azure environment (AZURE_CLIENT_ID, ...).
    MINI_WIN_PFX_BASE64 + MINI_WIN_PFX_PASSWORD  a code-signing certificate as a base64 .pfx and its password.
  MINI_WIN_TIMESTAMP_URL overrides the timestamp server (default http://timestamp.digicert.com, or Microsoft's for
  Azure Artifact Signing).

#>
param(
    [switch]$SkipBuild,
    [switch]$SkipUi,
    [switch]$NoInstaller,
    [switch]$NoWebView2,
    [string]$Exe = '',
    [string]$Target = 'x86_64-pc-windows-msvc',
    [string]$Out = '',
    [switch]$Store,
    [switch]$StoreRehearsal
)

$ErrorActionPreference = 'Stop'
if ($Store -and $StoreRehearsal) { throw 'Choose either -Store or -StoreRehearsal.' }
$makeMsix = $Store -or $StoreRehearsal
$Root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
Set-Location $Root
if (-not $Out) { $Out = Join-Path $Root 'dist' }
New-Item -ItemType Directory -Force -Path $Out | Out-Null
$Out = (Resolve-Path $Out).Path

function Run([string]$What, [scriptblock]$Command) {
    & $Command
    if ($LASTEXITCODE -ne 0) {
        Write-Error "$What failed (exit code $LASTEXITCODE)"
        exit $LASTEXITCODE
    }
}

function Add-ToolDir([string]$Tool, [string[]]$Dirs) {
    if (Get-Command $Tool -ErrorAction SilentlyContinue) { return }
    foreach ($d in $Dirs) {
        if (-not $d) { continue }
        if ((Test-Path (Join-Path $d "$Tool.exe")) -or (Test-Path (Join-Path $d "$Tool.cmd"))) {
            $env:PATH = "$d;$env:PATH"
            return
        }
    }
}
Add-ToolDir 'cargo' @((Join-Path $env:USERPROFILE '.cargo\bin'))
Add-ToolDir 'node' @("$env:ProgramFiles\nodejs", "${env:ProgramFiles(x86)}\nodejs", (Join-Path $env:LOCALAPPDATA 'Programs\nodejs'))
Add-ToolDir 'makensis' @("${env:ProgramFiles(x86)}\NSIS", "$env:ProgramFiles\NSIS")

# The crate version: the same number `mini --version` prints.
$pkgid = (cargo pkgid -p mini) | Select-Object -First 1
$Version = ($pkgid -replace '.*[#@]', '').Trim()
if (-not $Version) { Write-Error 'could not read the version from cargo'; exit 1 }
$Numeric = if ($Version -match '^(\d+)\.(\d+)\.(\d+)') { "$($Matches[1]).$($Matches[2]).$($Matches[3]).0" } else { '0.0.0.0' }
$Name = 'Mini'
$Base = "$Name-$Version-windows-x64"
$PkgDir = Join-Path $Root 'packaging\windows'
# The third-party licence notices (tools/third-party-notices.mjs); every package carries a copy.
$Notices = Join-Path $Root 'THIRD_PARTY_NOTICES.md'
$LicenseFile = Join-Path $Root 'LICENSE'
$NoticeFile = Join-Path $Root 'NOTICE'
foreach ($f in @($LicenseFile, $NoticeFile)) { if (-not (Test-Path $f) -or (Get-Item $f).Length -eq 0) { Write-Error "$f is missing or empty"; exit 1 } }
if (-not (Test-Path $Notices) -or (Get-Item $Notices).Length -eq 0) { Write-Error 'THIRD_PARTY_NOTICES.md is missing or empty; run: node tools/third-party-notices.mjs'; exit 1 }
$Stage = Join-Path $Out ('.stage-windows-' + [guid]::NewGuid())
New-Item -ItemType Directory -Force -Path (Join-Path $Stage $Name) | Out-Null

# ---------------------------------------------------------------- signing
$SignTool = $null
function Find-SignTool {
    $cmd = Get-Command signtool.exe -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }
    $kits = Join-Path ${env:ProgramFiles(x86)} 'Windows Kits\10\bin'
    if (Test-Path $kits) {
        $found = Get-ChildItem -Path $kits -Recurse -Filter signtool.exe -ErrorAction SilentlyContinue |
            Where-Object { $_.FullName -match '\\x64\\' } | Sort-Object FullName -Descending | Select-Object -First 1
        if ($found) { return $found.FullName }
    }
    return $null
}
$SigningMode = 'none'
$PfxPath = $null
$signCmd = $null
if (-not $makeMsix) {
    if ($env:MINI_AZ_SIGN_DLIB -and $env:MINI_AZ_SIGN_METADATA) { $SigningMode = 'azure' }
    elseif ($env:MINI_WIN_PFX_BASE64 -and $env:MINI_WIN_PFX_PASSWORD) { $SigningMode = 'pfx' }
}
if ($SigningMode -ne 'none') {
    $SignTool = Find-SignTool
    if (-not $SignTool) { Write-Error 'signing is configured but signtool.exe was not found (install the Windows SDK)'; exit 1 }
    if ($SigningMode -eq 'pfx') {
        $PfxPath = Join-Path $env:TEMP ("mini-sign-" + [guid]::NewGuid().ToString('N') + '.pfx')
        [IO.File]::WriteAllBytes($PfxPath, [Convert]::FromBase64String($env:MINI_WIN_PFX_BASE64))
    }
} elseif (-not $makeMsix) {
    Write-Warning 'No signing configuration (MINI_AZ_SIGN_* or MINI_WIN_PFX_*): the files will be unsigned.'
}

function Sign-File([string]$Path) {
    if ($SigningMode -eq 'none') { return }
    Write-Host "==> signing $(Split-Path $Path -Leaf)"
    if ($SigningMode -eq 'azure') {
        $ts = if ($env:MINI_WIN_TIMESTAMP_URL) { $env:MINI_WIN_TIMESTAMP_URL } else { 'http://timestamp.acs.microsoft.com' }
        Run 'signtool' { & $SignTool sign /v /fd SHA256 /tr $ts /td SHA256 /dlib $env:MINI_AZ_SIGN_DLIB /dmdf $env:MINI_AZ_SIGN_METADATA $Path }
    } else {
        $ts = if ($env:MINI_WIN_TIMESTAMP_URL) { $env:MINI_WIN_TIMESTAMP_URL } else { 'http://timestamp.digicert.com' }
        Run 'signtool' { & $SignTool sign /fd SHA256 /tr $ts /td SHA256 /f $PfxPath /p $env:MINI_WIN_PFX_PASSWORD $Path }
    }
    Run 'signtool verify' { & $SignTool verify /pa $Path }
}

function Record-Checksum([string]$Path) {
    $sums = Join-Path $Out 'SHA256SUMS'
    $leaf = Split-Path $Path -Leaf
    $lines = @()
    if (Test-Path $sums) { $lines = @(Get-Content $sums | Where-Object { $_ -notmatch ("  " + [regex]::Escape($leaf) + '$') }) }
    $hash = (Get-FileHash -Algorithm SHA256 $Path).Hash.ToLower()
    $lines += "$hash  $leaf"
    # LF endings and no BOM, so sha256sum -c accepts the file everywhere.
    [IO.File]::WriteAllText($sums, (($lines -join "`n") + "`n"), (New-Object Text.UTF8Encoding $false))
}

try {
    # ---------------------------------------------------------------- 1. build
    if (-not $Exe) {
        if (-not $SkipBuild) {
            if (-not $SkipUi) {
                if (-not (Get-Command pnpm -ErrorAction SilentlyContinue)) { Run 'corepack enable pnpm' { corepack enable pnpm } }
                Write-Host '==> JavaScript dependencies'
                Run 'pnpm install' { pnpm install --frozen-lockfile }
                Write-Host '==> SDK, UI kit, shell and apps'
                Run 'pnpm build' { pnpm build }
            }
            Write-Host "==> cargo build --release -p mini --target $Target"
            Run 'cargo build' { cargo build --release --locked -p mini --target $Target }
        }
        $targetDir = if ($env:CARGO_TARGET_DIR) { $env:CARGO_TARGET_DIR } else { Join-Path $Root 'target' }
        $Exe = Join-Path $targetDir "$Target\release\mini.exe"
    }
    if (-not (Test-Path $Exe)) { Write-Error "binary not found: $Exe"; exit 1 }
    $Exe = (Resolve-Path -LiteralPath $Exe).Path
    $Loader = Join-Path (Split-Path $Exe -Parent) 'WebView2Loader.dll'
    if (-not (Test-Path $Loader)) { $Loader = $null }

    $dir = Join-Path $Stage $Name
    Copy-Item $Exe (Join-Path $dir 'mini.exe')
    if ($Loader) { Copy-Item $Loader $dir }
    Copy-Item $Notices (Join-Path $dir 'THIRD_PARTY_NOTICES.md')
    Copy-Item $LicenseFile (Join-Path $dir 'LICENSE.txt')
    Copy-Item $NoticeFile (Join-Path $dir 'NOTICE.txt')
    if ($makeMsix) {
        if ($Target -eq 'x86_64-pc-windows-gnu' -and -not $Loader) { throw 'Place the x64 WebView2Loader.dll beside the MinGW executable.' }
        $suffix = if ($StoreRehearsal) { 'store-rehearsal' } else { 'store' }
        $msix = Join-Path $Out "$Base-$suffix.msix"
        & (Join-Path $PkgDir 'make-store-msix.ps1') -Payload $dir -Output $msix -AppVersion $Version -Rehearsal:$StoreRehearsal
        Record-Checksum $msix
        Write-Host "==> unsigned MSIX: $msix"
        return
    }

    # ---------------------------------------------------------------- 2. portable zip
    Sign-File (Join-Path $dir 'mini.exe')
    Copy-Item (Join-Path $PkgDir 'Mini (portable).cmd') $dir
    Copy-Item (Join-Path $PkgDir 'README.txt') $dir
    $zip = Join-Path $Out "$Base-portable.zip"
    if (Test-Path $zip) { Remove-Item -Force $zip }
    Compress-Archive -Path $dir -DestinationPath $zip -CompressionLevel Optimal
    Record-Checksum $zip
    Write-Host "==> portable zip: $zip ($([math]::Round((Get-Item $zip).Length / 1MB, 1)) MB)"

    # ---------------------------------------------------------------- 3. installer
    if (-not $NoInstaller) {
        $makensis = Get-Command makensis -ErrorAction SilentlyContinue
        if (-not $makensis) {
            Write-Warning 'makensis not found (choco install nsis): skipping the installer'
        } else {
            $nsisArgs = @('/V2', "/DVERSION=$Version", "/DVERSION_NUMERIC=$Numeric",
                          "/DEXE=$(Join-Path $dir 'mini.exe')", "/DOUTFILE=$(Join-Path $Out "$Base-setup.exe")",
                          "/DICON=$(Join-Path $Root 'assets\brand\mini.ico')",
                          "/DWELCOME_BMP=$(Join-Path $PkgDir 'welcome.bmp')", "/DHEADER_BMP=$(Join-Path $PkgDir 'header.bmp')")
            if ($Loader) { $nsisArgs += "/DLOADER_DLL=$Loader" }
            $nsisArgs += "/DNOTICES=$(Join-Path $dir 'THIRD_PARTY_NOTICES.md')", "/DLICENSE_TXT=$(Join-Path $dir 'LICENSE.txt')", "/DNOTICE_TXT=$(Join-Path $dir 'NOTICE.txt')"
            if (-not $NoWebView2) {
                $cache = Join-Path $Root 'target\package-cache'
                New-Item -ItemType Directory -Force -Path $cache | Out-Null
                $wv2 = Join-Path $cache 'MicrosoftEdgeWebview2Setup.exe'
                if (-not (Test-Path $wv2) -or (Get-Item $wv2).Length -eq 0) {
                    Write-Host "==> downloading Microsoft's WebView2 Evergreen bootstrapper"
                    try { Invoke-WebRequest -UseBasicParsing -Uri 'https://go.microsoft.com/fwlink/p/?LinkId=2124703' -OutFile $wv2 }
                    catch { Write-Warning 'could not download the bootstrapper; the installer will download it when it runs'; Remove-Item -Force $wv2 -ErrorAction SilentlyContinue }
                }
                if (Test-Path -LiteralPath $wv2) {
                    # Verify the exact staged copy consumed by NSIS, including on cache hits.
                    $bootstrapper = Join-Path $Stage 'MicrosoftEdgeWebview2Setup.exe'
                    Copy-Item -LiteralPath $wv2 -Destination $bootstrapper
                    $sig = Get-AuthenticodeSignature -LiteralPath $bootstrapper
                    if ($sig.Status -eq 'Valid' -and $sig.SignatureType -eq 'Authenticode' -and
                        $sig.SignerCertificate.Subject -ceq 'CN=Microsoft Corporation, O=Microsoft Corporation, L=Redmond, S=Washington, C=US') {
                        $nsisArgs += "/DWEBVIEW2=$bootstrapper"
                    } else {
                        Write-Warning 'Omitting the unverified WebView2 bootstrapper. Setup will verify a fresh download on Windows.'
                    }
                }
            }
            if ($SigningMode -ne 'none') {
                # makensis signs the generated uninstaller by running this batch file (see !uninstfinalize in mini.nsi).
                # It lives in %TEMP% and is deleted in `finally`; with a .pfx it carries the password for that long.
                $signCmd = Join-Path $env:TEMP ("mini-sign-" + [guid]::NewGuid().ToString('N') + '.cmd')
                $line = if ($SigningMode -eq 'azure') {
                    "`"$SignTool`" sign /fd SHA256 /tr http://timestamp.acs.microsoft.com /td SHA256 /dlib `"$($env:MINI_AZ_SIGN_DLIB)`" /dmdf `"$($env:MINI_AZ_SIGN_METADATA)`" `"%~1`""
                } else {
                    "`"$SignTool`" sign /fd SHA256 /tr http://timestamp.digicert.com /td SHA256 /f `"$PfxPath`" /p `"$($env:MINI_WIN_PFX_PASSWORD)`" `"%~1`""
                }
                Set-Content -Path $signCmd -Value "@echo off`r`n$line`r`n" -Encoding ASCII
                $nsisArgs += "/DSIGN_SCRIPT=$signCmd"
            }
            Write-Host '==> makensis'
            Run 'makensis' { & $makensis.Source @nsisArgs (Join-Path $PkgDir 'mini.nsi') }
            $setup = Join-Path $Out "$Base-setup.exe"
            Sign-File $setup
            Record-Checksum $setup
            Write-Host "==> installer: $setup ($([math]::Round((Get-Item $setup).Length / 1MB, 1)) MB)"
        }
    }
}
finally {
    if ($PfxPath -and (Test-Path $PfxPath)) { Remove-Item -Force $PfxPath }
    if ($signCmd -and (Test-Path $signCmd)) { Remove-Item -Force $signCmd }
    # Windows can briefly hold the unpacked executable after its version check.
    for ($attempt = 1; Test-Path -LiteralPath $Stage; $attempt++) {
        try { Remove-Item -LiteralPath $Stage -Recurse -Force }
        catch {
            if ($attempt -ge 8) { throw }
            Start-Sleep -Milliseconds 250
        }
    }
}
Get-ChildItem $Out -Filter "$Base*" | Format-Table Name, @{ Label = 'MB'; Expression = { [math]::Round($_.Length / 1MB, 1) } } -AutoSize
