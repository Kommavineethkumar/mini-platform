@echo off
rem Double-click to build (first time only), start the demo portal and open Mini. Closing Mini stops the portal.
rem The same as scripts/run-demo.sh. The steps are PowerShell, kept below the marker line so this stays one file.
set "MINI_CMD=%~f0"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$f = [IO.File]::ReadAllText($env:MINI_CMD); Invoke-Expression ($f.Substring($f.LastIndexOf('#--' + 'PS--#') + 8))"
if errorlevel 1 pause
exit /b %errorlevel%
#--PS--#
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $env:MINI_CMD
Set-Location $root

$bin = Join-Path $root 'target\release\mini.exe'
if (-not (Test-Path $bin)) {
    Write-Host '==> First run: building Mini (a few minutes)'
    & (Join-Path $root 'scripts\build.ps1')
    if (-not (Test-Path $bin)) { throw 'The build did not produce target\release\mini.exe' }
}

$data = Join-Path $env:USERPROFILE 'mini-demo-portal'
New-Item -ItemType Directory -Force -Path $data | Out-Null
$accounts = Join-Path $data 'demo-accounts.txt'
$log = Join-Path $data 'portal.log'
$errLog = Join-Path $data 'portal.err.log'

$portal = Start-Process -FilePath $bin -WindowStyle Hidden -PassThru `
    -ArgumentList @('portal', '--data', $data, '--listen', '127.0.0.1:7420', '--seed-demo') `
    -RedirectStandardOutput $log -RedirectStandardError $errLog
try {
    $up = $false
    for ($i = 0; $i -lt 50 -and -not $up; $i++) {
        try { $up = [bool](Select-String -Path $log -Pattern 'Mini portal running' -Quiet) } catch { }
        if (-not $up) {
            if ($portal.HasExited) {
                Write-Host 'The demo portal did not start:'
                Get-Content $log, $errLog -ErrorAction SilentlyContinue
                throw 'The demo portal did not start.'
            }
            Start-Sleep -Milliseconds 200
        }
    }

    # Passwords are printed only when the demo accounts are first created: keep them.
    $text = @(Get-Content $log -ErrorAction SilentlyContinue)
    if (($text -match 'acme\.test') -and -not ($text -match 'unchanged')) {
        $text | Where-Object { $_ -match 'acme\.test|demo accounts' } | Set-Content -Path $accounts
    }
    Write-Host ''
    Write-Host 'Demo portal: http://127.0.0.1:7420'
    if (Test-Path $accounts) { Get-Content $accounts; Write-Host "(saved in $accounts)" }
    Write-Host ''
    Write-Host 'In Mini: Settings > Accounts > Connect a portal > http://127.0.0.1:7420, then admin@acme.test and its password.'
    Write-Host '==> Opening Mini'
    Start-Process -FilePath $bin -Wait
}
finally {
    if (-not $portal.HasExited) { Stop-Process -Id $portal.Id -Force -ErrorAction SilentlyContinue }
}
