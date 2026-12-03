$ErrorActionPreference = 'Stop'
$packageRoot = if (Test-Path -LiteralPath (Join-Path $PSScriptRoot 'plugins')) { Join-Path $PSScriptRoot 'plugins\branchline' } else { Split-Path $PSScriptRoot }
$nodePath = (Get-Command node.exe -ErrorAction Stop).Source
$env:BRANCHLINE_DATA_DIR = Join-Path $packageRoot '.branchline-preview'
Write-Output 'Open http://127.0.0.1:4318 . This is a local preview with synthetic example conversations.'
& $nodePath (Join-Path $packageRoot 'dist\server.cjs') --preview --demo
