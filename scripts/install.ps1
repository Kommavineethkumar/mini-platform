<#
.SYNOPSIS
  Install Mini on Windows 10 or 11 for the current user. No administrator rights, no installer program.

.DESCRIPTION
  In your browser, open https://mini-platform-downloads.web.app/, download Mini-<version>-windows-x64-setup.exe,
  and open it from Downloads. Follow the Windows security prompts and your organization's policy.
  To use this script where policy permits, save and inspect it first, then run .\install.ps1.

  What it does
    1. finds the release (the latest, or -Version X), downloads SHA256SUMS and the portable zip,
       verifies SHA256SUMS with Minisign when a release key is configured, and checks the zip hash before extraction
    2. installs to %LOCALAPPDATA%\Programs\Mini (replacing an older copy of itself in one step)
    3. adds a Start menu shortcut, puts the folder on YOUR PATH (not the machine's), and registers an uninstall entry
       under HKCU so Settings > Apps > Mini works, and mini:// links so one clicked in another program opens in Mini
    4. checks for the WebView2 Runtime and, when missing, verifies Microsoft's signed Evergreen bootstrapper
       before running it. If automatic installation fails, the script prints Microsoft's download page.
  Running it again updates in place. It changes nothing system-wide and turns no Windows protection off.
  Mini's data is never removed.

  The script preserves the Windows download mark (Mark of the Web) on installed release files.
  SmartScreen, Smart App Control, or an organization policy may warn or block installation or launch.

.PARAMETER Version
  Install this version (0.2.0 or v0.2.0) instead of the latest release. Also read from $env:MINI_VERSION.

.PARAMETER Uninstall
  Remove the copy of Mini installed by this script.

.PARAMETER Repo
  GitHub owner/name that publishes the releases. Filled in when the release is made; $env:MINI_REPO overrides it.

.PARAMETER ReleaseBase
  A base URL or a local folder that holds SHA256SUMS and the release files, instead of GitHub (tests, mirrors).
  Also read from $env:MINI_RELEASE_BASE.

.PARAMETER InstallDir
  Where to install. Default %LOCALAPPDATA%\Programs\Mini.

.PARAMETER NoPath
  Do not touch your PATH.

.PARAMETER NoShortcut
  Do not make a Start menu shortcut.

.PARAMETER NoRegister
  Do not add Mini to Settings > Apps (the HKCU uninstall entry) and do not register mini:// links.
  uninstall.ps1 is still written next to mini.exe.

.PARAMETER SkipWebView2
  Skip WebView2 Runtime detection and installation.
#>
param(
    [string]$Version = $env:MINI_VERSION,
    [switch]$Uninstall,
    [string]$Repo = $env:MINI_REPO,
    [string]$ReleaseBase = $env:MINI_RELEASE_BASE,
    [string]$InstallDir = '',
    [switch]$NoPath,
    [switch]$NoShortcut,
    [switch]$NoRegister,
    [switch]$SkipWebView2
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'   # the progress bar makes Invoke-WebRequest very slow in Windows PowerShell 5.1
try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch { }

# MINI_TEST_ANY_OS=1 skips the "is this Windows" checks so that tools/test-install.ps1 can run the download, verify,
# unpack and replace logic under PowerShell on Linux. Nothing else uses it.
$TestAnyOs = ($env:MINI_TEST_ANY_OS -eq '1')
if (-not $TestAnyOs -and $env:OS -ne 'Windows_NT') { throw 'install.ps1 is for Windows. On macOS or Linux use install.sh.' }

# release.yml replaces the word between the at-signs with the repository that publishes this file.
$DefaultRepo = '@MINI_REPO@'
$releaseKey = '@MINI_MINISIGN_PUBKEY@'

# What is registered for this user: the Settings > Apps entry and mini:// links (the keys packaging/windows/mini.nsi
# writes too). MINI_TEST_REGISTRY_ROOT moves both for tools/test-install.ps1, which must not touch the real ones of
# the person running the tests.
$RegistryRoot = if ($env:MINI_TEST_REGISTRY_ROOT) { $env:MINI_TEST_REGISTRY_ROOT } else { 'HKCU:\Software' }
$UninstallKey = "$RegistryRoot\Microsoft\Windows\CurrentVersion\Uninstall\Mini"
$UrlKey = "$RegistryRoot\Classes\mini"
$WebView2Client = '{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}'

function Say {
    param([string]$Text)
    Write-Host $Text
}

function Normalize-Dir {
    param([string]$Path)
    return ([IO.Path]::GetFullPath($Path)).TrimEnd('\')
}

# ---------------------------------------------------------------- the user's PATH (registry, so %VARS% stay unexpanded)
function Get-UserPathRaw {
    $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment')
    if (-not $key) { return '' }
    try { return [string]$key.GetValue('Path', '', [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames) }
    finally { $key.Close() }
}

function Set-UserPathRaw {
    param([string]$Value)
    $key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Environment')
    try { $key.SetValue('Path', $Value, [Microsoft.Win32.RegistryValueKind]::ExpandString) }
    finally { $key.Close() }
}

# Tell running programs (Explorer, new terminals) that the environment changed.
function Send-EnvironmentChange {
    if (-not ('MiniInstall.Native' -as [type])) {
        Add-Type -Namespace MiniInstall -Name Native -MemberDefinition '[DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Auto)] public static extern IntPtr SendMessageTimeout(IntPtr hWnd, uint Msg, UIntPtr wParam, string lParam, uint fuFlags, uint uTimeout, out UIntPtr lpdwResult);'
    }
    $result = [UIntPtr]::Zero
    [void][MiniInstall.Native]::SendMessageTimeout([IntPtr]0xffff, 0x1A, [UIntPtr]::Zero, 'Environment', 2, 5000, [ref]$result)
}

function Remove-UserPathEntry {
    param([string]$Dir)
    $want = (Normalize-Dir $Dir).ToLowerInvariant()
    $parts = @((Get-UserPathRaw) -split ';' | Where-Object { $_ -ne '' })
    $kept = @($parts | Where-Object {
        $expanded = [Environment]::ExpandEnvironmentVariables($_).TrimEnd('\').ToLowerInvariant()
        $expanded -ne $want
    })
    if ($kept.Count -ne $parts.Count) {
        Set-UserPathRaw ($kept -join ';')
        Send-EnvironmentChange
    }
}

# ---------------------------------------------------------------- removal (also copied into uninstall.ps1)
function Remove-Mini {
    param([string]$Dir, [switch]$KeepPath, [switch]$KeepShortcut, [switch]$KeepRegistry, [switch]$Pause)
    $Dir = Normalize-Dir $Dir
    # Never delete a folder that is not a Mini install (for example -Dir pointing at a home or Programs folder).
    if ((Test-Path -LiteralPath $Dir) -and -not (Test-Path -LiteralPath (Join-Path $Dir 'mini.exe'))) {
        throw "$Dir does not contain mini.exe, so it does not look like a Mini install. Nothing was removed."
    }
    # A folder that is the current directory cannot be deleted; leave it only if we are inside it.
    if ((Get-Location).ProviderPath.StartsWith($Dir, [StringComparison]::OrdinalIgnoreCase)) { Set-Location ([IO.Path]::GetTempPath()) }
    if (Test-Path -LiteralPath $Dir) {
        $running = @()
        try {
            $running = @(Get-Process -Name mini -ErrorAction SilentlyContinue | Where-Object {
                try { $_.Path -and $_.Path.StartsWith($Dir, [StringComparison]::OrdinalIgnoreCase) } catch { $false }
            })
        } catch { }
        if ($running.Count -gt 0) { throw "Mini is running. Close it and run this again." }
    }
    $programs = [Environment]::GetFolderPath('Programs')
    if (-not $KeepShortcut -and $programs) {
        $shortcut = Join-Path $programs 'Mini.lnk'
        if (Test-Path -LiteralPath $shortcut) {
            # only the shortcut that points into this folder
            $target = ''
            try { $target = (New-Object -ComObject WScript.Shell).CreateShortcut($shortcut).TargetPath } catch { }
            if ($target -and $target.StartsWith($Dir, [StringComparison]::OrdinalIgnoreCase)) { Remove-Item -LiteralPath $shortcut -Force }
        }
    }
    if (-not $KeepPath) { Remove-UserPathEntry $Dir }
    if (-not $KeepRegistry) {
        $root = if ($env:MINI_TEST_REGISTRY_ROOT) { $env:MINI_TEST_REGISTRY_ROOT } else { 'HKCU:\Software' }
        $keyPath = "$root\Microsoft\Windows\CurrentVersion\Uninstall\Mini"
        if (Test-Path $keyPath) {
            $loc = (Get-ItemProperty -Path $keyPath -ErrorAction SilentlyContinue).InstallLocation
            if ($loc -and ((Normalize-Dir $loc) -ieq $Dir)) { Remove-Item -Path $keyPath -Recurse -Force }
        }
        # mini:// links, when they start the mini.exe in this folder (another install's handler is left alone)
        $urlKey = "$root\Classes\mini"
        $commandKey = Join-Path $urlKey 'shell\open\command'
        if (Test-Path $commandKey) {
            $command = (Get-Item -Path $commandKey).GetValue('')
            $mine = '"' + (Join-Path $Dir 'mini.exe') + '"'
            if ($command -and $command.StartsWith($mine, [StringComparison]::OrdinalIgnoreCase)) { Remove-Item -Path $urlKey -Recurse -Force }
        }
    }
    if (Test-Path -LiteralPath $Dir) {
        try { Remove-Item -LiteralPath $Dir -Recurse -Force }
        catch {
            # This very script lives in the folder and may still be open: let a helper finish the job a moment later.
            Start-Process -FilePath "$env:SystemRoot\System32\cmd.exe" -WindowStyle Hidden `
                -ArgumentList '/c', "ping 127.0.0.1 -n 3 >nul & rd /s /q `"$Dir`""
        }
        Say "Removed $Dir"
    } else {
        Say "Mini was not found in $Dir - nothing to remove."
    }
    Say "Your data was not touched (it is in your user profile: %USERPROFILE%\.local\share\mini)."
    if ($Pause) { Start-Sleep -Seconds 2 }
}

# ---------------------------------------------------------------- where Mini goes
if (-not $InstallDir) { $InstallDir = Join-Path (Join-Path $env:LOCALAPPDATA 'Programs') 'Mini' }
$InstallDir = Normalize-Dir $InstallDir
if ($env:MINI_UNINSTALL -eq '1') { $Uninstall = $true }

if ($Uninstall) {
    if (Test-Path -LiteralPath (Join-Path $InstallDir 'uninstall.exe')) {
        throw "Mini in $InstallDir was installed by the Windows installer (setup.exe). Remove it in Settings > Apps > Installed apps > Mini."
    }
    Remove-Mini -Dir $InstallDir -KeepPath:$NoPath -KeepShortcut:$NoShortcut -KeepRegistry:$NoRegister
    return
}

# ---------------------------------------------------------------- checks before anything is downloaded
if (-not $TestAnyOs) {
    if (-not [Environment]::Is64BitOperatingSystem) { throw 'Mini needs 64-bit Windows 10 (version 1809 or newer) or Windows 11.' }
    if ([Environment]::OSVersion.Version.Build -lt 17763) { throw 'Mini needs Windows 10 version 1809 (build 17763) or newer.' }
}

# A copy put there by the Windows installer has its own uninstaller; do not replace it behind its back.
if (Test-Path -LiteralPath (Join-Path $InstallDir 'uninstall.exe')) {
    throw "Mini is already installed in $InstallDir by the Windows installer (setup.exe). Update it with the new setup.exe, or uninstall it first in Settings > Apps."
}
if (-not $NoRegister -and (Test-Path $UninstallKey)) {
    $existing = (Get-ItemProperty -Path $UninstallKey -ErrorAction SilentlyContinue)
    if ($existing -and $existing.UninstallString -and ($existing.UninstallString -match 'uninstall\.exe') -and -not $existing.InstalledBy) {
        throw 'Mini is already installed by the Windows installer (setup.exe). Uninstall it in Settings > Apps first, or update it with the new setup.exe.'
    }
}

$Version = ([string]$Version).Trim().TrimStart('v')
$base = $ReleaseBase
if (-not $base) {
    $repo = if ($Repo) { $Repo } else { $DefaultRepo }
    if (-not $repo -or $repo.StartsWith('@')) {
        throw 'This copy of install.ps1 does not know which repository to use. Get it from a release page, or set $env:MINI_REPO = "owner/name".'
    }
    if ($repo -notmatch '^[^/\s]+/[^/\s]+$') { throw "MINI_REPO must look like owner/name, not '$repo'." }
    if ($Version) { $base = "https://github.com/$repo/releases/download/v$Version" }
    else { $base = "https://github.com/$repo/releases/latest/download" }
}
$base = $base.TrimEnd('/', '\')

$onWindows = [Environment]::OSVersion.Platform -eq [PlatformID]::Win32NT
$streamEncoding = if ($PSVersionTable.PSVersion.Major -ge 6) { @{ AsByteStream = $true } } else { @{ Encoding = 'Byte' } }
$manualInstall = 'For manual installation, open https://mini-platform-downloads.web.app/ in your browser and download Mini-<version>-windows-x64-setup.exe.'

function Get-ZoneMark([string]$Path) {
    if ($onWindows -and (Get-Item -LiteralPath $Path -Stream '*' | Where-Object Stream -eq 'Zone.Identifier')) {
        return ,([byte[]](Get-Content -LiteralPath $Path -Stream Zone.Identifier -Raw @streamEncoding))
    }
}

function Set-ZoneMark([string]$Path, [byte[]]$Mark) {
    try {
        Set-Content -LiteralPath $Path -Stream Zone.Identifier -Value $Mark @streamEncoding
        $actual = Get-ZoneMark $Path
        if ($null -eq $actual -or [Convert]::ToBase64String($actual) -cne [Convert]::ToBase64String($Mark)) {
            throw 'The destination did not retain the Zone.Identifier stream.'
        }
    } catch {
        throw "Could not preserve the Windows download mark on $Path ($($_.Exception.Message)). $manualInstall"
    }
}

function Get-Download([string]$Uri, [string]$Dest) {
    Invoke-WebRequest -UseBasicParsing -Uri $Uri -OutFile $Dest
    if ($onWindows) {
        # Some PowerShell versions already mark downloads. Keep their provenance and any restricted zone.
        $mark = Get-ZoneMark $Dest
        if (-not $mark.Length) {
            Set-ZoneMark $Dest ([Text.Encoding]::ASCII.GetBytes("[ZoneTransfer]`r`nZoneId=3`r`n"))
        }
    }
}

function Assert-WebView2Publisher($Signature) {
    $leaf = $Signature.SignerCertificate
    $publisher = 'Microsoft Corporation'
    if ($Signature.Status -ne 'Valid' -or $Signature.SignatureType -ne 'Authenticode' -or -not $leaf) {
        throw 'The bootstrapper requires a valid embedded Authenticode signature.'
    }
    if (-not [string]::Equals($leaf.GetNameInfo('SimpleName', $false), $publisher, [StringComparison]::Ordinal)) {
        throw 'The bootstrapper signer name does not match Microsoft Corporation.'
    }
    # Ask Windows for the subject attributes by OID. Other RDN values may contain quoted commas or "O=".
    if (-not ('MiniInstall.CertificateName' -as [type])) {
        Add-Type -Namespace MiniInstall -Name CertificateName -MemberDefinition @'
[DllImport("crypt32.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
private static extern int CertGetNameStringW(IntPtr certificate, int type, int flags,
    [MarshalAs(UnmanagedType.LPStr)] string oid, System.Text.StringBuilder value, int size);

public static bool SubjectEquals(IntPtr certificate, string oid, string expected) {
    int size = CertGetNameStringW(certificate, 3, 0, oid, null, 0); // CERT_NAME_ATTR_TYPE
    if (size != expected.Length + 1) return false;
    var value = new System.Text.StringBuilder(size);
    return CertGetNameStringW(certificate, 3, 0, oid, value, size) == size &&
        String.Equals(value.ToString(), expected, StringComparison.Ordinal);
}
'@
    }
    if (-not [MiniInstall.CertificateName]::SubjectEquals($leaf.Handle, '2.5.4.10', $publisher) -or
        -not [MiniInstall.CertificateName]::SubjectEquals($leaf.Handle, '2.5.4.3', $publisher)) {
        throw 'The bootstrapper signer requires the Microsoft Corporation organization and common name.'
    }
}

# Get-ReleaseFile NAME DEST: copy (local folder) or download (URL) $base/NAME to DEST.
function Get-ReleaseFile([string]$Name, [string]$Dest) {
    if ($base -match '^https?://') {
        Get-Download "$base/$Name" $Dest
    } else {
        $folder = if ($base -match '^file:') { ([Uri]$base).LocalPath } else { $base }
        $src = Join-Path $folder $Name
        if (-not (Test-Path -LiteralPath $src)) { throw "not found: $src" }
        $mark = Get-ZoneMark $src
        Copy-Item -LiteralPath $src -Destination $Dest
        if ($null -ne $mark) { Set-ZoneMark $Dest $mark }
    }
}

# Stage on the installation volume so the final rename retains alternate data streams.
$work = Join-Path (Split-Path -Parent $InstallDir) ('mini-install-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $work | Out-Null
$oldDir = $null
try {
    $wantText = if ($Version) { $Version } else { '(latest release)' }
    Say "Looking for Mini $wantText for Windows x64 ..."
    $sums = Join-Path $work 'SHA256SUMS'
    try { Get-ReleaseFile 'SHA256SUMS' $sums } catch { throw "Could not get SHA256SUMS from $base ($($_.Exception.Message))." }

    if ($releaseKey -and $releaseKey -cne ('@' + 'MINI_MINISIGN_PUBKEY' + '@')) {
        $signature = Join-Path $work 'SHA256SUMS.minisig'
        try { Get-ReleaseFile 'SHA256SUMS.minisig' $signature }
        catch { throw "Could not get the required SHA256SUMS.minisig ($($_.Exception.Message))." }
        $minisign = Get-Command minisign -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
        if (-not $minisign) { throw "Verifying this release requires minisign on PATH. $manualInstall" }
        & $minisign.Source -V -q -P $releaseKey -m $sums -x $signature
        if ($LASTEXITCODE -ne 0) { throw 'Minisign verification of SHA256SUMS failed. Nothing was installed.' }
        Say 'Minisign verified SHA256SUMS with the release key.'
    } else {
        Write-Warning 'No release key configured. The SHA-256 check cannot authenticate the manifest.'
    }

    # The checksum file lists every file in the release: the name, and with it the version, is read from there.
    $entries = @(Get-Content -LiteralPath $sums | ForEach-Object {
        if ($_ -match '^([0-9a-fA-F]{64})\s+\*?(.+?)\s*$') { [pscustomobject]@{ Hash = $Matches[1].ToLowerInvariant(); Name = $Matches[2] } }
    })
    $asset = @($entries | Where-Object { $_.Name -match '^Mini-[a-zA-Z0-9.+_-]+-windows-x64-portable\.zip$' } | Sort-Object Name | Select-Object -Last 1)
    if ($asset.Count -eq 0) {
        throw "This release has no Windows x64 build. SHA256SUMS lists: $(($entries | ForEach-Object { $_.Name }) -join ', ')"
    }
    $asset = $asset[0]
    $relVersion = ($asset.Name -replace '^Mini-(.+)-windows-x64-portable\.zip$', '$1')

    Say "Downloading $($asset.Name) ..."
    $zip = Join-Path $work $asset.Name
    Get-ReleaseFile $asset.Name $zip
    $got = (Get-FileHash -Algorithm SHA256 -LiteralPath $zip).Hash.ToLowerInvariant()
    if ($got -ne $asset.Hash) {
        throw "SHA-256 of $($asset.Name) does not match SHA256SUMS (expected $($asset.Hash), got $got). Nothing was installed."
    }
    Say 'SHA-256 ok.'

    $stage = Join-Path $work 'x'
    Expand-Archive -LiteralPath $zip -DestinationPath $stage -Force
    $src = Join-Path $stage 'Mini'
    if (-not (Test-Path -LiteralPath (Join-Path $src 'mini.exe'))) { throw "$($asset.Name) does not contain Mini\mini.exe" }
    # The portable launcher keeps data next to the program; an installed Mini keeps it in the user profile.
    Remove-Item -LiteralPath (Join-Path $src 'Mini (portable).cmd') -Force -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath (Join-Path $src 'README.txt') -Force -ErrorAction SilentlyContinue

    # Only ever replace a folder that is empty or already a Mini install.
    if ((Test-Path -LiteralPath $InstallDir) -and -not (Test-Path -LiteralPath (Join-Path $InstallDir 'mini.exe')) -and
        @(Get-ChildItem -LiteralPath $InstallDir -Force -ErrorAction SilentlyContinue).Count -gt 0) {
        throw "$InstallDir already exists and is not a Mini install. Choose another folder with -Dir. Nothing was changed."
    }
    # Mini must not be running from the folder we are about to replace.
    if (Test-Path -LiteralPath $InstallDir) {
        $running = @()
        try {
            $running = @(Get-Process -Name mini -ErrorAction SilentlyContinue | Where-Object {
                try { $_.Path -and $_.Path.StartsWith($InstallDir, [StringComparison]::OrdinalIgnoreCase) } catch { $false }
            })
        } catch { }
        if ($running.Count -gt 0) { throw 'Mini is running. Close it (also from the tray) and run this again. Nothing was changed.' }
    }

    $mark = Get-ZoneMark $zip
    if ($null -ne $mark) {
        Get-ChildItem -LiteralPath $src -Recurse -File -Force | ForEach-Object { Set-ZoneMark $_.FullName $mark }
    }

    # Swap in two renames, so a failure never leaves half an install behind.
    if (Test-Path -LiteralPath $InstallDir) {
        $oldDir = "$InstallDir.old-" + [guid]::NewGuid().ToString('N').Substring(0, 8)
        Move-Item -LiteralPath $InstallDir -Destination $oldDir
    }
    try { Move-Item -LiteralPath $src -Destination $InstallDir }
    catch {
        if ($oldDir -and (Test-Path -LiteralPath $oldDir)) { Move-Item -LiteralPath $oldDir -Destination $InstallDir; $oldDir = $null }
        throw
    }
    if ($oldDir) { Remove-Item -LiteralPath $oldDir -Recurse -Force -ErrorAction SilentlyContinue; $oldDir = $null }
    $exe = Join-Path $InstallDir 'mini.exe'

    # ---- Start menu, PATH
    if (-not $NoShortcut) {
        $lnk = Join-Path ([Environment]::GetFolderPath('Programs')) 'Mini.lnk'
        $shell = New-Object -ComObject WScript.Shell
        $link = $shell.CreateShortcut($lnk)
        $link.TargetPath = $exe
        $link.WorkingDirectory = $env:USERPROFILE
        $link.IconLocation = "$exe,0"
        $link.Description = 'A browser, an AI agent, a terminal and notes in one window'
        $link.Save()
    }
    $pathNote = ''
    if (-not $NoPath) {
        $have = @((Get-UserPathRaw) -split ';' | Where-Object { $_ -ne '' } | ForEach-Object { [Environment]::ExpandEnvironmentVariables($_).TrimEnd('\').ToLowerInvariant() })
        if ($have -notcontains $InstallDir.ToLowerInvariant()) {
            $current = Get-UserPathRaw
            $new = if ($current) { $current.TrimEnd(';') + ';' + $InstallDir } else { $InstallDir }
            Set-UserPathRaw $new
            Send-EnvironmentChange
            $pathNote = 'Open a new terminal to use the "mini" command.'
        }
        if (($env:Path -split ';') -notcontains $InstallDir) { $env:Path = $env:Path.TrimEnd(';') + ';' + $InstallDir }
    }

    # ---- uninstall.ps1 (made from this script's own functions, so it works offline) and the Settings > Apps entry
    $names = 'Say', 'Normalize-Dir', 'Get-UserPathRaw', 'Set-UserPathRaw', 'Send-EnvironmentChange', 'Remove-UserPathEntry', 'Remove-Mini'
    $functions = foreach ($n in $names) { "function $n {`r`n" + (Get-Command $n -CommandType Function).ScriptBlock.ToString() + "`r`n}`r`n" }
    $un = "param([switch]`$Quiet)`r`n`$ErrorActionPreference = 'Stop'`r`n" + ($functions -join '') +
          "try { Remove-Mini -Dir `$PSScriptRoot -Pause:(-not `$Quiet) } catch { Write-Host `"error: `$(`$_.Exception.Message)`"; if (-not `$Quiet) { Start-Sleep -Seconds 5 }; exit 1 }`r`n"
    $unPath = Join-Path $InstallDir 'uninstall.ps1'
    [IO.File]::WriteAllText($unPath, $un, (New-Object Text.UTF8Encoding $true))
    $psExe = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
    $sizeKb = [int]((Get-ChildItem -LiteralPath $InstallDir -Recurse -File | Measure-Object -Property Length -Sum).Sum / 1KB)
    if (-not $NoRegister) {
        New-Item -Path $UninstallKey -Force | Out-Null
        $props = @{
            DisplayName          = 'Mini'
            DisplayVersion       = $relVersion
            Publisher            = 'Mini'
            InstallLocation      = $InstallDir
            DisplayIcon          = "$exe,0"
            UninstallString      = "`"$psExe`" -NoProfile -File `"$unPath`""
            QuietUninstallString = "`"$psExe`" -NoProfile -File `"$unPath`" -Quiet"
            InstalledBy          = 'install.ps1'
        }
        foreach ($k in $props.Keys) { New-ItemProperty -Path $UninstallKey -Name $k -Value $props[$k] -PropertyType String -Force | Out-Null }
        New-ItemProperty -Path $UninstallKey -Name 'NoModify' -Value 1 -PropertyType DWord -Force | Out-Null
        New-ItemProperty -Path $UninstallKey -Name 'NoRepair' -Value 1 -PropertyType DWord -Force | Out-Null
        New-ItemProperty -Path $UninstallKey -Name 'EstimatedSize' -Value $sizeKb -PropertyType DWord -Force | Out-Null

        # mini:// links: Windows starts this command for one clicked in another program, with the address as the one
        # argument. A " in an address ends that argument early; mini.exe reads the first argument only.
        $commandKey = Join-Path $UrlKey 'shell\open\command'
        New-Item -Path $commandKey -Force | Out-Null
        New-Item -Path (Join-Path $UrlKey 'DefaultIcon') -Force | Out-Null
        Set-Item -Path $UrlKey -Value 'URL:Mini link'
        New-ItemProperty -Path $UrlKey -Name 'URL Protocol' -Value '' -PropertyType String -Force | Out-Null
        Set-Item -Path (Join-Path $UrlKey 'DefaultIcon') -Value "$exe,0"
        Set-Item -Path $commandKey -Value "`"$exe`" `"%1`""
    }

    # ---- the window's engine
    $webNote = ''
    if (-not $SkipWebView2) {
        $keys = @(
            "HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\$WebView2Client",
            "HKLM:\SOFTWARE\Microsoft\EdgeUpdate\Clients\$WebView2Client",
            "HKCU:\Software\Microsoft\EdgeUpdate\Clients\$WebView2Client"
        )
        $have = $false
        foreach ($k in $keys) {
            $pv = (Get-ItemProperty -Path $k -ErrorAction SilentlyContinue).pv
            if ($pv -and $pv -ne '0.0.0.0') { $have = $true; break }
        }
        if (-not $have) {
            $boot = Join-Path $work 'MicrosoftEdgeWebview2Setup.exe'
            try {
                Get-Download 'https://go.microsoft.com/fwlink/p/?LinkId=2124703' $boot
                # Keep the verified file read-only through process creation.
                $guard = [IO.File]::Open($boot, 'Open', 'Read', 'Read')
                try {
                    Assert-WebView2Publisher (Get-AuthenticodeSignature -LiteralPath $boot)
                    $process = Start-Process -FilePath $boot -ArgumentList '/silent', '/install' -PassThru -Wait
                    if ($process.ExitCode -ne 0) { throw "The bootstrapper exited with code $($process.ExitCode)." }
                } finally { $guard.Dispose() }
            } catch {
                $webNote = "WebView2 installation failed ($($_.Exception.Message)). Get the Evergreen Runtime from https://developer.microsoft.com/microsoft-edge/webview2/ before starting Mini."
            }
        }
    }

    Say ''
    Say "Mini $relVersion is installed: $InstallDir"
    Say ''
    Say 'Next:'
    if (-not $NoShortcut) { Say '  - Open Mini from the Start menu (type "Mini").' } else { Say "  - Start it with: $exe" }
    if ($pathNote) { Say "  - $pathNote" }
    if ($webNote) { Write-Warning $webNote }
    Say '  - Windows SmartScreen, Smart App Control, or organization policy may warn or block launch.'
    Say "  - $manualInstall"
    Say '  - Update: run the same command again. Remove: Settings > Apps > Mini, or run this script with -Uninstall.'
}
finally {
    if ($oldDir -and (Test-Path -LiteralPath $oldDir) -and -not (Test-Path -LiteralPath $InstallDir)) {
        Move-Item -LiteralPath $oldDir -Destination $InstallDir -ErrorAction SilentlyContinue   # put the old version back
    }
    Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
}
