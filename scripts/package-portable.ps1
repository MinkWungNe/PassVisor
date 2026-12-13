# Packages a clean True Portable distribution of PassVisor for Windows x64.
# Usage (from repo root, after running `npm run build:portable`):
#   powershell -ExecutionPolicy Bypass -File scripts/package-portable.ps1

$ErrorActionPreference = "Stop"

$ExeSource = "src-tauri\target\release\passvisor.exe"
if (-not (Test-Path $ExeSource)) {
  throw "Missing $ExeSource. Run 'npm run build:portable' first."
}

$OutDir = ".builds\PassVisor-v0.2.0-x64-portable"
$ZipPath = ".builds\PassVisor-v0.2.0-x64-portable.zip"

if (Test-Path $OutDir) { Remove-Item -Recurse -Force $OutDir }
New-Item -ItemType Directory -Force -Path (Join-Path $OutDir "data") | Out-Null

Copy-Item $ExeSource -Destination (Join-Path $OutDir "passvisor.exe") -Force
Set-Content -Path (Join-Path $OutDir "portable.flag") -Value "PassVisor Portable Mode Marker" -NoNewline
Set-Content -Path (Join-Path $OutDir "README-PORTABLE.txt") -Value @"
PassVisor v0.2.0 (True Portable Edition)
========================================
Because 'portable.flag' (and/or the 'data\' directory) sits next to passvisor.exe,
your encrypted vault database (.\data\vault.db) and WebView2 cache (.\data\webview\)
are stored exclusively inside this folder.

Deleting this folder removes all PassVisor data from the host machine.
"@

if (Test-Path $ZipPath) { Remove-Item -Force $ZipPath }
Compress-Archive -Path "$OutDir\*" -DestinationPath $ZipPath -Force

Write-Host "Packaged Portable ZIP: $ZipPath"
