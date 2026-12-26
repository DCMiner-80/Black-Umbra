# Starts BLACK UMBRA on a local server at http://localhost:3010.
# Run from the project folder with: powershell -ExecutionPolicy Bypass -File .\start-local.ps1
# Or double-click start-local.cmd.

$ErrorActionPreference = "Stop"
Set-Location -LiteralPath $PSScriptRoot

if (-not (Test-Path -LiteralPath (Join-Path $PSScriptRoot "package.json"))) {
  Write-Host "package.json was not found in $PSScriptRoot. Put this script in the game folder." -ForegroundColor Red
  exit 1
}

if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
  Write-Host "Node.js and npm are required. Install Node.js 20.19 or newer, then run this script again." -ForegroundColor Red
  exit 1
}

if (-not (Test-Path -LiteralPath (Join-Path $PSScriptRoot "node_modules"))) {
  Write-Host "Installing packages..." -ForegroundColor Cyan
  npm install
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

Write-Host "Building the game..." -ForegroundColor Cyan
npm run build
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

if ([string]::IsNullOrWhiteSpace($env:DEVELOPER_GOD_KEY)) {
  $secure = Read-Host "Enter your private developer key for god mode (leave blank to play without god mode)" -AsSecureString
  if ($secure.Length -gt 0) {
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try {
      $env:DEVELOPER_GOD_KEY = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
    } finally {
      [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
    }
  }
}

$url = "http://localhost:3010"
Start-Job -ScriptBlock {
  param($target)
  Start-Sleep -Seconds 4
  Start-Process $target
} -ArgumentList $url | Out-Null

Write-Host ""
$env:HOST = "127.0.0.1"
$env:PORT = "3010"

Write-Host "Starting BLACK UMBRA at $url" -ForegroundColor Green
if ([string]::IsNullOrWhiteSpace($env:DEVELOPER_GOD_KEY)) {
  Write-Host "God mode is locked because no developer key was entered."
} else {
  Write-Host "God mode is unlocked. Use the same key in Settings -> Developer."
}
Write-Host "Press Ctrl+C in this window to stop the server."
Write-Host ""

npm start
