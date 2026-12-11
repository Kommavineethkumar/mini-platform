<#
.SYNOPSIS
  Offline installer tests for Windows PowerShell 5.1 and PowerShell 7.

.DESCRIPTION
    pwsh -NoProfile -File tools/test-install.ps1

  Exercises temporary local releases, upgrades, ownership, signature checks, and a loopback download.
  On Windows it also checks download marks. Real signature tests use minisign when available.
  Tests keep PATH, shortcuts, uninstall registration, and WebView2 installation untouched.
#>
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$installer = Join-Path $root 'scripts/install.ps1'
$onWindows = [Environment]::OSVersion.Platform -eq [PlatformID]::Win32NT
$pwsh = (Get-Process -Id $PID).Path
$work = Join-Path ([IO.Path]::GetTempPath()) ('mini-test-ps-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $work | Out-Null

$script:pass = 0
$script:fail = 0
function Ok([string]$What) { $script:pass++; Write-Host "  ok    $What" }
function Bad([string]$What, [string]$Detail = '') { $script:fail++; Write-Host "  FAIL  $What"; if ($Detail) { ($Detail -split "`n") | ForEach-Object { Write-Host "        $_" } } }
function Check([string]$What, [bool]$Cond, [string]$Detail = '') { if ($Cond) { Ok $What } else { Bad $What $Detail } }

# Make-Release DIR VERSION [-NoWindows]: portable zip with a fake exe, and SHA256SUMS
function Make-Release([string]$Dir, [string]$Version, [switch]$NoWindows) {
    New-Item -ItemType Directory -Force -Path $Dir | Out-Null
    if ($NoWindows) {
        Set-Content -Path (Join-Path $Dir "Mini-$Version-linux-x64.tar.gz") -Value 'not a windows build'
    } else {
        $stage = Join-Path $work "stage-$Version-$([guid]::NewGuid().ToString('N').Substring(0,6))"
        New-Item -ItemType Directory -Force -Path (Join-Path $stage 'Mini') | Out-Null
        Set-Content -Path (Join-Path $stage 'Mini/mini.exe') -Value "fake mini.exe $Version"
        Set-Content -Path (Join-Path $stage 'Mini/WebView2Loader.dll') -Value 'fake loader'
        Set-Content -Path (Join-Path $stage 'Mini/Mini (portable).cmd') -Value '@echo off'
        Set-Content -Path (Join-Path $stage 'Mini/README.txt') -Value 'portable readme'
        Compress-Archive -Path (Join-Path $stage 'Mini') -DestinationPath (Join-Path $Dir "Mini-$Version-windows-x64-portable.zip") -CompressionLevel Optimal
        Set-Content -Path (Join-Path $Dir "Mini-$Version-linux-x64.tar.gz") -Value 'linux, ignored'
    }
    $lines = Get-ChildItem -LiteralPath $Dir -File | Where-Object { $_.Name -ne 'SHA256SUMS' } | ForEach-Object {
        "$((Get-FileHash -Algorithm SHA256 -LiteralPath $_.FullName).Hash.ToLower())  $($_.Name)"
    }
    [IO.File]::WriteAllText((Join-Path $Dir 'SHA256SUMS'), (($lines -join "`n") + "`n"))
}

# Run-Install ARGS...: returns @{ Code; Out }. Always the safe switches unless -Raw.
function Run-Install([string[]]$ArgList, [string]$Script = $installer, [hashtable]$Env = @{}) {
    $old = @{}
    $Env.GetEnumerator() | ForEach-Object { $old[$_.Key] = [Environment]::GetEnvironmentVariable($_.Key); [Environment]::SetEnvironmentVariable($_.Key, $_.Value) }
    try {
        if (-not $onWindows) { $env:MINI_TEST_ANY_OS = '1' }
        # Windows PowerShell represents redirected native stderr as error records.
        $ErrorActionPreference = 'Continue'
        $out = & $pwsh -NoProfile -File $Script @ArgList 2>&1 | ForEach-Object { $_.ToString() } | Out-String -Width 4096
        return @{ Code = $LASTEXITCODE; Out = $out }
    } finally {
        $Env.Keys | ForEach-Object { [Environment]::SetEnvironmentVariable($_, $old[$_]) }
        $env:MINI_TEST_ANY_OS = $null
    }
}
$safe = @('-NoPath', '-NoShortcut', '-NoRegister', '-SkipWebView2')

function Tree-Hash([string]$Dir) {
    (Get-ChildItem -LiteralPath $Dir -Recurse -File | Sort-Object FullName | ForEach-Object {
        "$($_.FullName.Substring($Dir.Length)) $((Get-FileHash -Algorithm SHA256 -LiteralPath $_.FullName).Hash)"
    }) -join "`n"
}

try {
    Write-Host "== install.ps1 under PowerShell $($PSVersionTable.PSVersion) =="
    $rel1 = Join-Path $work 'rel-1.2.3'; Make-Release $rel1 '1.2.3'
    $rel2 = Join-Path $work 'rel-1.2.4'; Make-Release $rel2 '1.2.4'
    $dir = Join-Path $work 'Programs/Mini'

    # parse check of the script itself
    $errs = $null; $tok = $null
    $ast = [System.Management.Automation.Language.Parser]::ParseFile($installer, [ref]$tok, [ref]$errs)
    Check 'install.ps1 parses without errors' ($errs.Count -eq 0) ($errs | Out-String)

    if ($onWindows) {
        $zip = Join-Path $rel1 'Mini-1.2.3-windows-x64-portable.zip'
        $zone = "[ZoneTransfer]`r`nZoneId=4`r`nHostUrl=https://example.invalid/release`r`n"
        Set-Content -LiteralPath $zip -Stream Zone.Identifier -Value $zone -Encoding Unicode -NoNewline
    }

    # fresh install
    $r = Run-Install (@('-ReleaseBase', $rel1, '-InstallDir', $dir) + $safe)
    Check 'fresh install exits 0' ($r.Code -eq 0) $r.Out
    Check 'mini.exe installed' (Test-Path (Join-Path $dir 'mini.exe'))
    Check 'WebView2Loader.dll installed' (Test-Path (Join-Path $dir 'WebView2Loader.dll'))
    Check 'portable launcher not installed' (-not (Test-Path (Join-Path $dir 'Mini (portable).cmd')))
    Check 'SHA-256 was checked' ($r.Out -match 'SHA-256 ok')
    Check 'no-key build discloses missing authentication' ($r.Out -match 'cannot authenticate the manifest')
    Check 'offers the browser installer' ($r.Out -match 'browser' -and $r.Out -match 'windows-x64-setup.exe')
    Check 'skip WebView2 suppresses reminder' ($r.Out -notmatch 'Evergreen Runtime')
    if ($onWindows) {
        $bytes = if ($PSVersionTable.PSVersion.Major -ge 6) { @{ AsByteStream = $true } } else { @{ Encoding = 'Byte' } }
        $expected = [Convert]::ToBase64String((Get-Content -LiteralPath $zip -Stream Zone.Identifier -Raw @bytes))
        foreach ($name in 'mini.exe', 'WebView2Loader.dll') {
            $actual = Get-Content -LiteralPath (Join-Path $dir $name) -Stream Zone.Identifier -Raw @bytes
            Check "local archive preserves exact restricted-zone bytes on $name" ([Convert]::ToBase64String($actual) -ceq $expected)
        }
    }
    Check 'next steps printed' ($r.Out -match 'Next:')
    Check 'mentions Smart App Control honestly' ($r.Out -match 'Smart App Control')
    Check 'version read from the file name' ($r.Out -match 'Mini 1\.2\.3 is installed')
    $un = Join-Path $dir 'uninstall.ps1'
    Check 'uninstall.ps1 written' (Test-Path $un)
    $e2 = $null; $t2 = $null
    [void][System.Management.Automation.Language.Parser]::ParseFile($un, [ref]$t2, [ref]$e2)
    Check 'uninstall.ps1 is valid PowerShell' ($e2.Count -eq 0) ($e2 | Out-String)
    $unText = Get-Content -Raw $un
    Check 'uninstall.ps1 carries Remove-Mini and the PATH helper' (($unText -match 'function Remove-Mini') -and ($unText -match 'function Remove-UserPathEntry') -and ($unText -match 'param\(\[string\]\$Dir'))
    Check 'no temporary folders left behind' (@(Get-ChildItem (Split-Path $dir) -Filter 'mini-install-*' -ErrorAction SilentlyContinue).Count -eq 0)

    # again: idempotent
    $before = Tree-Hash $dir
    $r = Run-Install (@('-ReleaseBase', $rel1, '-InstallDir', $dir) + $safe)
    Check 'second run exits 0' ($r.Code -eq 0) $r.Out
    Check 'second run changes nothing' ((Tree-Hash $dir) -eq $before)
    Check 'no .old folders left' (@(Get-ChildItem (Split-Path $dir) -Filter 'Mini.old-*').Count -eq 0)

    # upgrade
    $r = Run-Install (@('-ReleaseBase', $rel2, '-InstallDir', $dir) + $safe)
    Check 'upgrade exits 0' ($r.Code -eq 0) $r.Out
    Check 'upgrade installed 1.2.4' ((Get-Content -Raw (Join-Path $dir 'mini.exe')) -match '1\.2\.4')

    $testScript = Join-Path $work 'release-installer.ps1'
    $installerText = [IO.File]::ReadAllText($installer)
    $signed = Join-Path $work 'signed'
    Make-Release $signed '1.2.5'
    $signedArgs = @('-ReleaseBase', $signed, '-InstallDir', $dir) + $safe
    $before = Tree-Hash $dir
    $installerText.Replace('@MINI_MINISIGN_PUBKEY@', 'testkey') | Set-Content -LiteralPath $testScript
    $r = Run-Install $signedArgs -Script $testScript
    Check 'configured key requires signature before asset selection' ($r.Code -ne 0 -and $r.Out -match 'required SHA256SUMS.minisig' -and $r.Out -notmatch 'Downloading Mini') $r.Out
    $sig = Join-Path $signed 'SHA256SUMS.minisig'
    Set-Content -LiteralPath $sig -Value 'invalid'
    $r = Run-Install $signedArgs -Script $testScript -Env @{ PATH = $work }
    Check 'configured key requires minisign on PATH' ($r.Code -ne 0 -and $r.Out -match 'requires minisign on PATH') $r.Out
    Check 'missing verification prerequisites preserve installed version' ((Tree-Hash $dir) -eq $before)
    $minisign = Get-Command minisign -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($minisign) {
        $pub = Join-Path $work 'test.pub'
        $secret = Join-Path $work 'test.key'
        $manifest = Join-Path $signed 'SHA256SUMS'
        & $minisign.Source -G -W -p $pub -s $secret | Out-Null
        if ($LASTEXITCODE -ne 0) { throw 'Could not generate test signing key.' }
        & $minisign.Source -S -s $secret -m $manifest -x $sig
        if ($LASTEXITCODE -ne 0) { throw 'Could not sign test manifest.' }
        $installerText.Replace('@MINI_MINISIGN_PUBKEY@', (Get-Content -LiteralPath $pub)[1]) | Set-Content -LiteralPath $testScript
        $r = Run-Install $signedArgs -Script $testScript
        Check 'valid signature permits upgrade' ($r.Code -eq 0 -and $r.Out -match 'Minisign verified' -and $r.Out -match 'Mini 1\.2\.5 is installed') $r.Out
        $before = Tree-Hash $dir
        Set-Content -LiteralPath $manifest -Value 'edited after signing'
        $r = Run-Install $signedArgs -Script $testScript
        Check 'altered manifest rejected before parsing' ($r.Code -ne 0 -and $r.Out -match 'verification of SHA256SUMS failed') $r.Out
        Check 'invalid signature preserves installed version' ((Tree-Hash $dir) -eq $before)
    } else { Write-Host '  skip  cryptographic signature tests (minisign missing)' }

    # a wrong checksum is refused and the old install is untouched
    $bad = Join-Path $work 'rel-bad'; Make-Release $bad '1.2.3'
    $sumsPath = Join-Path $bad 'SHA256SUMS'
    $text = (Get-Content -Raw $sumsPath) -replace '^[0-9a-f]{64}', ('0' * 64)
    # replace the hash on the windows line specifically
    $text = (Get-Content $sumsPath | ForEach-Object { if ($_ -match 'windows-x64-portable') { ('0' * 64) + '  ' + ($_ -split '\s+', 2)[1] } else { $_ } }) -join "`n"
    [IO.File]::WriteAllText($sumsPath, $text + "`n")
    $before = Tree-Hash $dir
    $r = Run-Install (@('-ReleaseBase', $bad, '-InstallDir', $dir) + $safe)
    Check 'checksum mismatch exits non-zero' ($r.Code -ne 0) $r.Out
    Check 'mismatch message says nothing was installed' ($r.Out -match 'does not match' -and $r.Out -match 'Nothing was installed')
    Check 'old install untouched after a refused install' ((Tree-Hash $dir) -eq $before)

    # a tampered zip with honest SHA256SUMS of the original
    $tamper = Join-Path $work 'rel-tamper'; Copy-Item -Recurse $rel1 $tamper
    Add-Content -Path (Join-Path $tamper 'Mini-1.2.3-windows-x64-portable.zip') -Value 'x'
    $r = Run-Install (@('-ReleaseBase', $tamper, '-InstallDir', $dir) + $safe)
    Check 'tampered zip is refused' (($r.Code -ne 0) -and ($r.Out -match 'does not match')) $r.Out

    # no Windows build in the release
    $none = Join-Path $work 'rel-none'; Make-Release $none '1.2.3' -NoWindows
    $r = Run-Install (@('-ReleaseBase', $none, '-InstallDir', $dir) + $safe)
    Check 'release without a Windows build gives a clear error' (($r.Code -ne 0) -and ($r.Out -match 'no Windows x64 build')) $r.Out

    # missing SHA256SUMS
    $empty = Join-Path $work 'rel-empty'; New-Item -ItemType Directory -Force -Path $empty | Out-Null
    $r = Run-Install (@('-ReleaseBase', $empty, '-InstallDir', $dir) + $safe)
    Check 'missing SHA256SUMS is an error' (($r.Code -ne 0) -and ($r.Out -match 'SHA256SUMS')) $r.Out

    # installed by the Windows installer: do not touch
    $nsis = Join-Path $work 'nsis/Mini'; New-Item -ItemType Directory -Force -Path $nsis | Out-Null
    Set-Content -Path (Join-Path $nsis 'uninstall.exe') -Value 'nsis'
    $r = Run-Install (@('-ReleaseBase', $rel1, '-InstallDir', $nsis) + $safe)
    Check 'refuses to replace an install made by setup.exe' (($r.Code -ne 0) -and ($r.Out -match 'Windows installer') -and (Test-Path (Join-Path $nsis 'uninstall.exe'))) $r.Out
    $r = Run-Install (@('-Uninstall', '-InstallDir', $nsis) + $safe)
    Check 'refuses to uninstall an install made by setup.exe' (($r.Code -ne 0) -and (Test-Path (Join-Path $nsis 'uninstall.exe'))) $r.Out

    # http download from a local server
    $py = Get-Command python3 -ErrorAction SilentlyContinue
    if (-not $py) { $py = Get-Command python -ErrorAction SilentlyContinue }
    if ($py) {
        $port = Get-Random -Minimum 20000 -Maximum 40000
        $srv = Start-Process -FilePath $py.Source -ArgumentList '-I', '-m', 'http.server', "$port", '--bind', '127.0.0.1' -WorkingDirectory $rel2 -PassThru -RedirectStandardOutput (Join-Path $work 'srv.out') -RedirectStandardError (Join-Path $work 'srv.err')
        try {
            Start-Sleep -Milliseconds 800
            $dir2 = Join-Path $work 'http/Mini'
            $r = Run-Install (@('-ReleaseBase', "http://127.0.0.1:$port", '-InstallDir', $dir2) + $safe)
            Check 'install over http' (($r.Code -eq 0) -and ((Get-Content -Raw (Join-Path $dir2 'mini.exe')) -match '1\.2\.4')) $r.Out
            if ($onWindows -and $r.Code -eq 0) {
                foreach ($name in 'mini.exe', 'WebView2Loader.dll') {
                    $actual = Get-Content -LiteralPath (Join-Path $dir2 $name) -Stream Zone.Identifier -Raw
                    Check "HTTP download marks $name" ($actual -match '(?m)^ZoneId=3\s*$')
                }
            }
        } finally { Stop-Process -Id $srv.Id -Force -ErrorAction SilentlyContinue }
    } else { Write-Host '  skip  http test (python3 missing)' }

    # Exercise missing-runtime guidance with no registry entries or external network access.
    $offlineScript = Join-Path $work 'offline-installer.ps1'
    $stubs = @'
function Invoke-WebRequest { throw 'Offline test' }
function Get-ItemProperty { return $null }
'@
    $offlineText = $installerText.Insert($ast.EndBlock.Statements[0].Extent.StartOffset, $stubs + "`n")
    $offlineText | Set-Content -LiteralPath $offlineScript
    $r = Run-Install (@('-ReleaseBase', $rel2, '-InstallDir', $dir, '-NoPath', '-NoShortcut', '-NoRegister')) -Script $offlineScript
    Check 'missing WebView2 directs user to Microsoft Evergreen' ($r.Code -eq 0 -and $r.Out -match 'https://developer.microsoft.com/microsoft-edge/webview2/') $r.Out

    if ($onWindows) {
        # Use an ephemeral signing key to construct real subject DNs. Mock only the OS trust verdict and launch.
        $webScript = Join-Path $work 'webview-installer.ps1'
        $webStubs = @'
function Get-ItemProperty { return $null }
function Invoke-WebRequest([string]$OutFile, [string]$Uri, [switch]$UseBasicParsing) {
    if ($Uri -ne 'https://go.microsoft.com/fwlink/p/?LinkId=2124703') { throw "Unexpected URL: $Uri" }
    Set-Content -LiteralPath $OutFile -Value 'inert test payload'
    Set-Content -LiteralPath $OutFile -Stream Zone.Identifier -Encoding Unicode -Value "[ZoneTransfer]`r`nZoneId=4" -NoNewline
}
function Get-AuthenticodeSignature {
    [pscustomobject]@{ Status = $env:TEST_STATUS; SignatureType = $env:TEST_TYPE
        SignerCertificate = [Security.Cryptography.X509Certificates.X509Certificate2]::new($env:TEST_CERT) }
}
function Start-Process([string]$FilePath, [string[]]$ArgumentList, [switch]$PassThru, [switch]$Wait) {
    Set-Content -LiteralPath $env:TEST_LAUNCH -Value (Get-Content -LiteralPath $FilePath -Stream Zone.Identifier -Raw)
    [pscustomobject]@{ ExitCode = 0 }
}
'@
        $installerText.Insert($ast.EndBlock.Statements[0].Extent.StartOffset, $webStubs + "`n") | Set-Content -LiteralPath $webScript
        $exact = 'CN=Microsoft Corporation, O=Microsoft Corporation'
        $cases = @(
            @('exact Microsoft publisher', $exact, 'Valid', 'Authenticode', $true),
            @('organization suffix', 'CN=Microsoft Corporation, O=Microsoft Corporation Labs', 'Valid', 'Authenticode', $false),
            @('signer suffix', 'CN=Microsoft Corporation Labs, O=Microsoft Corporation', 'Valid', 'Authenticode', $false),
            @('Microsoft name in OU', 'CN=Other, OU=Microsoft Corporation, O=Microsoft Corporation', 'Valid', 'Authenticode', $false),
            @('OU masquerading as organization', 'CN=Microsoft Corporation, OU=Microsoft Corporation', 'Valid', 'Authenticode', $false),
            @('quoted organization text in OU', 'CN=Microsoft Corporation, OU="Other, O=Microsoft Corporation", O=Other', 'Valid', 'Authenticode', $false),
            @('catalog-only signature', $exact, 'Valid', 'Catalog', $false),
            @('invalid embedded signature', $exact, 'HashMismatch', 'Authenticode', $false)
        )
        $key = [Security.Cryptography.ECDsaCng]::new()
        try {
            $generator = [Security.Cryptography.X509Certificates.X509SignatureGenerator]::CreateForECDsa($key)
            foreach ($case in $cases) {
                $label, $subject, $status, $type, $allow = $case
                $request = [Security.Cryptography.X509Certificates.CertificateRequest]::new($subject, $key, [Security.Cryptography.HashAlgorithmName]::SHA256)
                $now = [DateTimeOffset]::UtcNow
                $cert = $request.Create($request.SubjectName, $generator, $now.AddDays(-1), $now.AddDays(1), [byte[]]@(1))
                $certPath = Join-Path $work 'leaf.cer'
                try { [IO.File]::WriteAllBytes($certPath, $cert.RawData) } finally { $cert.Dispose() }
                $launch = Join-Path $work "$label.launch"
                $r = Run-Install (@('-ReleaseBase', $rel2, '-InstallDir', $dir, '-NoPath', '-NoShortcut', '-NoRegister')) -Script $webScript -Env @{
                    TEST_CERT = $certPath; TEST_STATUS = $status; TEST_TYPE = $type; TEST_LAUNCH = $launch
                }
                $fallback = $r.Out -match 'https://developer.microsoft.com/microsoft-edge/webview2/'
                Check "WebView2 launch decision for $label" ($r.Code -eq 0 -and (Test-Path $launch) -eq $allow -and $fallback -ne $allow) $r.Out
                if ($allow -and (Test-Path $launch)) {
                    Check 'download preserves existing UTF-16 restricted-zone mark' ((Get-Content -Raw $launch).TrimEnd() -ceq "[ZoneTransfer]`r`nZoneId=4")
                }
            }
        } finally { $key.Dispose() }
    }

    # repository and URL logic: no network needed, the error message names the URL it tried
    $r = Run-Install (@('-InstallDir', (Join-Path $work 'x/Mini')) + $safe) -Env @{ MINI_REPO = '' }
    Check 'unfilled placeholder is a clear error' (($r.Code -ne 0) -and ($r.Out -match 'does not know which repository')) $r.Out
    $r = Run-Install (@('-InstallDir', (Join-Path $work 'x/Mini'), '-Repo', 'not-a-repo') + $safe)
    Check 'a malformed repository is rejected' (($r.Code -ne 0) -and ($r.Out -match 'owner/name')) $r.Out
    $r = Run-Install (@('-InstallDir', (Join-Path $work 'x/Mini'), '-Repo', 'acme/mini') + $safe) -Script $offlineScript
    Check 'latest URL is releases/latest/download' ($r.Out -match [regex]::Escape('https://github.com/acme/mini/releases/latest/download')) $r.Out
    $r = Run-Install (@('-InstallDir', (Join-Path $work 'x/Mini'), '-Repo', 'acme/mini', '-Version', 'v1.2.3') + $safe) -Script $offlineScript
    Check '-Version v1.2.3 uses releases/download/v1.2.3' ($r.Out -match [regex]::Escape('https://github.com/acme/mini/releases/download/v1.2.3')) $r.Out
    $filled = Join-Path $work 'install-filled.ps1'
    $offlineText.Replace('@MINI_REPO@', 'octo/hello') | Set-Content -Path $filled
    $r = Run-Install (@('-InstallDir', (Join-Path $work 'x/Mini')) + $safe) -Script $filled
    Check 'a filled-in script uses its own repository' ($r.Out -match [regex]::Escape('https://github.com/octo/hello/releases/latest/download')) $r.Out

    # uninstall
    mkdir (Join-Path $work 'userdata') | Out-Null
    $r = Run-Install (@('-Uninstall', '-InstallDir', $dir) + $safe)
    Check 'uninstall exits 0' ($r.Code -eq 0) $r.Out
    Check 'install folder removed' (-not (Test-Path $dir))
    Check 'uninstall says data is untouched' ($r.Out -match 'data was not touched')
    $r = Run-Install (@('-Uninstall', '-InstallDir', $dir) + $safe)
    Check 'uninstall twice is fine' (($r.Code -eq 0) -and ($r.Out -match 'nothing to remove')) $r.Out
    $r = Run-Install (@('-ReleaseBase', $rel2, '-InstallDir', $dir) + $safe)
    Check 'install after uninstall works' (($r.Code -eq 0) -and (Test-Path (Join-Path $dir 'mini.exe'))) $r.Out

    # What the installer registers (the Settings > Apps entry and mini:// links), written under a throwaway key so the
    # real ones of whoever runs this stay as they are.
    if ($onWindows) {
        $regRoot = 'HKCU:\Software\MiniInstallTest-' + [guid]::NewGuid().ToString('N')
        $regEnv = @{ MINI_TEST_REGISTRY_ROOT = $regRoot }
        $registering = @('-NoPath', '-NoShortcut', '-SkipWebView2')
        $urlKey = "$regRoot\Classes\mini"
        $commandKey = "$urlKey\shell\open\command"
        $appsKey = "$regRoot\Microsoft\Windows\CurrentVersion\Uninstall\Mini"
        $linkDir = Join-Path $work 'links dir\Mini'
        $linkExe = Join-Path $linkDir 'mini.exe'
        try {
            $r = Run-Install (@('-ReleaseBase', $rel2, '-InstallDir', $linkDir) + $registering) -Env $regEnv
            Check 'install that registers exits 0' ($r.Code -eq 0) $r.Out
            Check 'the Settings > Apps entry names the install folder' ((Test-Path $appsKey) -and ((Get-ItemProperty $appsKey).InstallLocation -ieq $linkDir))
            Check 'mini:// is registered as a URL protocol' ((Test-Path $urlKey) -and ($null -ne (Get-Item $urlKey).GetValue('URL Protocol')) -and ((Get-Item $urlKey).GetValue('') -eq 'URL:Mini link'))
            $command = if (Test-Path $commandKey) { (Get-Item $commandKey).GetValue('') } else { '(no command key)' }
            Check 'a mini:// link starts the installed mini.exe with the address as one quoted argument' ($command -ieq "`"$linkExe`" `"%1`"") "command: $command"

            $r = Run-Install (@('-Uninstall', '-InstallDir', $linkDir) + $registering) -Env $regEnv
            Check 'uninstall removes the mini:// registration' (($r.Code -eq 0) -and -not (Test-Path $urlKey)) $r.Out
            Check 'uninstall removes the Settings > Apps entry' (-not (Test-Path $appsKey))

            # a handler that starts a mini.exe somewhere else belongs to another install
            $r = Run-Install (@('-ReleaseBase', $rel2, '-InstallDir', $linkDir) + $registering) -Env $regEnv
            Set-Item -Path $commandKey -Value '"C:\Elsewhere\Mini\mini.exe" "%1"'
            $r = Run-Install (@('-Uninstall', '-InstallDir', $linkDir) + $registering) -Env $regEnv
            Check "uninstall leaves another install's mini:// registration alone" (($r.Code -eq 0) -and (Test-Path $commandKey)) $r.Out

            $r = Run-Install (@('-ReleaseBase', $rel2, '-InstallDir', $linkDir) + $safe) -Env $regEnv
            Remove-Item -Path $regRoot -Recurse -Force
            $r = Run-Install (@('-ReleaseBase', $rel2, '-InstallDir', $linkDir) + $safe) -Env $regEnv
            Check '-NoRegister registers nothing' (($r.Code -eq 0) -and -not (Test-Path $regRoot)) $r.Out
        }
        finally {
            Remove-Item -Path $regRoot -Recurse -Force -ErrorAction SilentlyContinue
        }
    }

    # on a real Linux/macOS pwsh without the test switch, the script must refuse politely
    if (-not $IsWindows -and $PSVersionTable.PSVersion.Major -ge 6) {
        $o = & $pwsh -NoProfile -File $installer -ReleaseBase $rel1 2>&1 | Out-String
        Check 'refuses to run on a non-Windows system' ($o -match 'for Windows')
    }
}
finally {
    Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
}

Write-Host ''
Write-Host "passed: $($script:pass), failed: $($script:fail)"
if ($script:fail -gt 0) { exit 1 }
