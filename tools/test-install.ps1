<#
.SYNOPSIS
  Offline test of scripts/install.ps1 under PowerShell 7 (Linux, macOS or Windows).

.DESCRIPTION
    pwsh -NoProfile -File tools/test-install.ps1

  Builds a fake release (a portable zip with a fake mini.exe, SHA256SUMS), points -ReleaseBase at it, and runs the
  installer into a temporary folder with MINI_TEST_ANY_OS=1 and -NoPath -NoShortcut -NoRegister -SkipWebView2, so
  it covers the parts that do not need Windows: choosing the file, the SHA-256 check and refusing a bad one, unpacking,
  replacing an old install, idempotence, uninstall, the repository and URL logic, and that the generated
  uninstall.ps1 is valid PowerShell. It does NOT cover the registry (PATH, Settings > Apps), the Start menu shortcut,
  WebView2 or SmartScreen: those run only on Windows (release.yml runs the installer on a windows-2022 runner).
#>
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$installer = Join-Path $root 'scripts/install.ps1'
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
        $env:MINI_TEST_ANY_OS = '1'
        $out = & $pwsh -NoProfile -File $Script @ArgList 2>&1 | Out-String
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
    [void][System.Management.Automation.Language.Parser]::ParseFile($installer, [ref]$tok, [ref]$errs)
    Check 'install.ps1 parses without errors' ($errs.Count -eq 0) ($errs | Out-String)

    # fresh install
    $r = Run-Install (@('-ReleaseBase', $rel1, '-InstallDir', $dir) + $safe)
    Check 'fresh install exits 0' ($r.Code -eq 0) $r.Out
    Check 'mini.exe installed' (Test-Path (Join-Path $dir 'mini.exe'))
    Check 'WebView2Loader.dll installed' (Test-Path (Join-Path $dir 'WebView2Loader.dll'))
    Check 'portable launcher not installed' (-not (Test-Path (Join-Path $dir 'Mini (portable).cmd')))
    Check 'SHA-256 was checked' ($r.Out -match 'SHA-256 ok')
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
    Check 'no temporary folders left behind' (@(Get-ChildItem ([IO.Path]::GetTempPath()) -Filter 'mini-install-*' -ErrorAction SilentlyContinue).Count -eq 0)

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
    if ($py) {
        $port = Get-Random -Minimum 20000 -Maximum 40000
        $srv = Start-Process -FilePath $py.Source -ArgumentList '-I', '-m', 'http.server', "$port", '--bind', '127.0.0.1', '--directory', $rel2 -PassThru -RedirectStandardOutput (Join-Path $work 'srv.out') -RedirectStandardError (Join-Path $work 'srv.err')
        try {
            Start-Sleep -Milliseconds 800
            $dir2 = Join-Path $work 'http/Mini'
            $r = Run-Install (@('-ReleaseBase', "http://127.0.0.1:$port", '-InstallDir', $dir2) + $safe)
            Check 'install over http' (($r.Code -eq 0) -and ((Get-Content -Raw (Join-Path $dir2 'mini.exe')) -match '1\.2\.4')) $r.Out
        } finally { Stop-Process -Id $srv.Id -Force -ErrorAction SilentlyContinue }
    } else { Write-Host '  skip  http test (python3 missing)' }

    # repository and URL logic: no network needed, the error message names the URL it tried
    $r = Run-Install (@('-InstallDir', (Join-Path $work 'x/Mini')) + $safe) -Env @{ MINI_REPO = '' }
    Check 'unfilled placeholder is a clear error' (($r.Code -ne 0) -and ($r.Out -match 'does not know which repository')) $r.Out
    $r = Run-Install (@('-InstallDir', (Join-Path $work 'x/Mini'), '-Repo', 'not-a-repo') + $safe)
    Check 'a malformed repository is rejected' (($r.Code -ne 0) -and ($r.Out -match 'owner/name')) $r.Out
    $r = Run-Install (@('-InstallDir', (Join-Path $work 'x/Mini'), '-Repo', 'acme/mini') + $safe)
    Check 'latest URL is releases/latest/download' ($r.Out -match [regex]::Escape('https://github.com/acme/mini/releases/latest/download')) $r.Out
    $r = Run-Install (@('-InstallDir', (Join-Path $work 'x/Mini'), '-Repo', 'acme/mini', '-Version', 'v1.2.3') + $safe)
    Check '-Version v1.2.3 uses releases/download/v1.2.3' ($r.Out -match [regex]::Escape('https://github.com/acme/mini/releases/download/v1.2.3')) $r.Out
    $filled = Join-Path $work 'install-filled.ps1'
    (Get-Content -Raw $installer).Replace('@MINI_REPO@', 'octo/hello') | Set-Content -Path $filled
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
