param([string]$DataDirectory, [string]$CodexPath, [switch]$PrepareOnly)
$ErrorActionPreference = 'Stop'
$installer = Join-Path $PSScriptRoot 'install.mjs'
$nodePath = (Get-Command node.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
$installerArgs = @($installer)
if ($DataDirectory) { $installerArgs += @('--data', $DataDirectory) }
if ($CodexPath) { $installerArgs += @('--codex', $CodexPath) }
if ($PrepareOnly) { $installerArgs += '--prepare-only' }
& $nodePath @installerArgs
exit $LASTEXITCODE
