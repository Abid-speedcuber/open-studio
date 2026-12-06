# marjuk06 start
<#
.SYNOPSIS
    Build and package Open Studio for Windows from PowerShell.
.DESCRIPTION
    Installs dependencies if needed, compiles the web and Electron bundles,
    audits licenses, packages the Windows portable build, and generates the
    NSIS installer (Open-Studio-<version>-Setup-x64.exe) for x64 targets.
#>
param(
    [ValidateSet('x64', 'arm64')]
    [string]$Arch = $(if ($env:STUDIO_BUILD_ARCH) { $env:STUDIO_BUILD_ARCH } else { 'x64' })
)

$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

$env:STUDIO_BUILD_ARCH = $Arch

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    $defaultNodeDir = 'C:\Program Files\nodejs'
    if (Test-Path (Join-Path $defaultNodeDir 'node.exe')) {
        $env:PATH = "$defaultNodeDir;$env:PATH"
    } else {
        throw 'Node.js 24+ is required. Install Node.js and ensure it is on PATH.'
    }
}

$nodeMajor = [int]((node -v).TrimStart('v').Split('.')[0])
if ($nodeMajor -lt 24) {
    throw "Node.js 24+ is required (found v$nodeMajor)."
}

if (-not (Test-Path 'node_modules')) {
    Write-Host 'Installing npm dependencies...'
    & npm.cmd ci
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

$steps = @(
    @('setup:desktop'),
    @('build:desktop'),
    @('audit:licenses')
)

foreach ($step in $steps) {
    & npm.cmd run @step
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

$ffmpegInfo = Join-Path $PSScriptRoot "build\tools\ffmpeg\win32-$Arch\build-info.json"
if (-not (Test-Path $ffmpegInfo)) {
    & node scripts/prepare-ffmpeg.mjs --windows
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

& node scripts/package-desktop.mjs --windows
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

if ($Arch -eq 'x64') {
    & npm.cmd run package:windows-installer
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}
# marjuk06end
