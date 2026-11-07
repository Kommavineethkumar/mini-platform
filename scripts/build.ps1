<#
.SYNOPSIS
  Build Mini from a clean checkout on Windows: UI, SDK and apps first (they are embedded), then the one binary.

.DESCRIPTION
  The same steps as scripts/build.sh.

    scripts\build.ps1             release build with the desktop window  -> target\release\mini.exe
    scripts\build.ps1 -Headless   release build without the window (servers, CI)
    scripts\build.ps1 -Debug      faster debug build

  Needs: Rust (https://rustup.rs) with the MSVC toolchain (Visual Studio Build Tools, "Desktop development with
  C++"), and Node.js 20 or newer. pnpm is enabled through Node's corepack. The window itself needs the
  Microsoft Edge WebView2 Runtime, which Windows 11 and current Windows 10 already have.

  If scripts are blocked on this PC:  powershell -ExecutionPolicy Bypass -File scripts\build.ps1
#>
param(
    [switch]$Headless,
    [switch]$Debug
)

$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')

function Add-ToolDir([string]$Tool, [string[]]$Dirs) {
    # Rust and Node are often installed without being on PATH in every shell: look in the usual places.
    if (Get-Command $Tool -ErrorAction SilentlyContinue) { return }
    foreach ($d in $Dirs) {
        if (-not $d) { continue }
        if ((Test-Path (Join-Path $d "$Tool.exe")) -or (Test-Path (Join-Path $d "$Tool.cmd"))) {
            $env:PATH = "$d;$env:PATH"
            Write-Host "using $Tool from $d"
            return
        }
    }
}

function Need([string]$Tool, [string]$Hint) {
    if (-not (Get-Command $Tool -ErrorAction SilentlyContinue)) {
        Write-Error "missing ${Tool}: $Hint"
        exit 1
    }
}

# A native command that fails must stop the build (PowerShell does not do that by itself).
function Run([string]$What, [scriptblock]$Command) {
    & $Command
    if ($LASTEXITCODE -ne 0) {
        Write-Error "$What failed (exit code $LASTEXITCODE)"
        exit $LASTEXITCODE
    }
}

Add-ToolDir 'cargo' @((Join-Path $env:USERPROFILE '.cargo\bin'))
$nodeDirs = @("$env:ProgramFiles\nodejs", "${env:ProgramFiles(x86)}\nodejs", (Join-Path $env:LOCALAPPDATA 'Programs\nodejs'))
if ($env:NVM_SYMLINK) { $nodeDirs += $env:NVM_SYMLINK }
Add-ToolDir 'node' $nodeDirs

Need 'cargo' 'install Rust from https://rustup.rs (choose the MSVC toolchain)'
Need 'node' 'install Node.js 20 or newer from https://nodejs.org'
if (-not (Get-Command pnpm -ErrorAction SilentlyContinue)) {
    Need 'corepack' 'install Node.js 20 or newer (it ships corepack)'
    Run 'corepack enable pnpm' { corepack enable pnpm }
}

Write-Host '==> JavaScript dependencies'
Run 'pnpm install' { pnpm install --frozen-lockfile }

Write-Host '==> SDK, UI kit, shell and apps'
Run 'pnpm build' { pnpm build }

Write-Host '==> mini binary'
$cargoArgs = @('build', '-p', 'mini')
if (-not $Debug) { $cargoArgs += '--release' }
if ($Headless) { $cargoArgs += '--no-default-features' }
Run 'cargo build' { cargo @cargoArgs }

$targetDir = if ($env:CARGO_TARGET_DIR) { $env:CARGO_TARGET_DIR } else { 'target' }
$profileDir = if ($Debug) { 'debug' } else { 'release' }
$out = Join-Path $targetDir "$profileDir\mini.exe"
Get-Item $out | Format-Table Name, @{ Label = 'MB'; Expression = { [math]::Round($_.Length / 1MB, 1) } } -AutoSize
Write-Host "Done: $out"
