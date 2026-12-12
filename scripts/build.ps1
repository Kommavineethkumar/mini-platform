<#
.SYNOPSIS
  Fast, worktree-safe build for Mini on Windows: delegates to tools/build.mjs (with NTFS hardlink seed + bundled rust-lld).

.DESCRIPTION
    scripts\build.ps1             fast local release build   -> target\release\mini.exe
    scripts\build.ps1 -Debug      fast debug build           -> target\debug\mini.exe
    scripts\build.ps1 -Dist       full fat-LTO shipping build
    scripts\build.ps1 -Headless   build without the window (servers, CI)
    scripts\build.ps1 -Prune      reclaim stale build caches
#>
param(
    [switch]$Headless,
    [switch]$Debug,
    [switch]$Dist,
    [switch]$Prune,
    [switch]$VerboseBuild,
    [switch]$Force
)

$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')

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

function Get-NodeMajor([string]$NodeExe) {
    try {
        $v = (& $NodeExe -p "process.versions.node.split('.')[0]" 2>$null)
        return [int]$v
    } catch {
        return 0
    }
}

function Ensure-Node20 {
    $cur = Get-Command node -ErrorAction SilentlyContinue
    if ($cur -and (Get-NodeMajor $cur.Source) -ge 20) { return }
    $candidates = @()
    if ($env:NVM_SYMLINK) { $candidates += $env:NVM_SYMLINK }
    $nvmRoot = Join-Path $env:LOCALAPPDATA 'nvm'
    if (Test-Path $nvmRoot) {
        Get-ChildItem $nvmRoot -Directory -ErrorAction SilentlyContinue | Sort-Object Name -Descending | ForEach-Object {
            $candidates += $_.FullName
        }
    }
    $candidates += @(
        "$env:ProgramFiles\nodejs",
        "${env:ProgramFiles(x86)}\nodejs",
        (Join-Path $env:LOCALAPPDATA 'Programs\nodejs')
    )
    foreach ($d in $candidates) {
        if (-not $d) { continue }
        $exe = Join-Path $d 'node.exe'
        if ((Test-Path $exe) -and (Get-NodeMajor $exe) -ge 20) {
            $env:PATH = "$d;$env:PATH"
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

Add-ToolDir 'cargo' @((Join-Path $env:USERPROFILE '.cargo\bin'))
Ensure-Node20
Add-ToolDir 'pnpm' @(
    (Join-Path $env:LOCALAPPDATA 'pnpm'),
    (Join-Path $env:APPDATA 'npm')
)

Need 'cargo' 'install Rust from https://rustup.rs (choose the MSVC toolchain)'
Need 'node' 'install Node.js 20 or newer from https://nodejs.org'
if ((Get-NodeMajor (Get-Command node).Source) -lt 20) {
    Write-Error "node $(node -v) is too old: install Node.js 20 or newer"
    exit 1
}
if (-not (Get-Command pnpm -ErrorAction SilentlyContinue)) {
    Need 'corepack' 'install Node.js 20 or newer (it ships corepack)'
    & corepack enable pnpm
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

$buildArgs = @('tools/build.mjs')
if ($Debug) { $buildArgs += '--debug' }
elseif ($Dist) { $buildArgs += '--dist' }
if ($Headless) { $buildArgs += '--headless' }
if ($Prune) { $buildArgs += '--prune' }
if ($VerboseBuild) { $buildArgs += '--verbose' }
if ($Force) { $buildArgs += '--force' }

& node @buildArgs
exit $LASTEXITCODE
