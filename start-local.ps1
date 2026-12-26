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

function Get-SavedDeveloperKey {
  param([string]$Path)
  if (-not (Test-Path -LiteralPath $Path)) { return "" }
  try {
    foreach ($line in [IO.File]::ReadAllLines($Path)) {
      $trim = $line.Trim()
      if ($trim -match '^(?:export\s+)?DEVELOPER_MODE_KEY\s*=\s*(.*)$') {
        $value = $Matches[1].Trim()
        if ($value.Length -ge 2 -and (($value.StartsWith('"') -and $value.EndsWith('"')) -or ($value.StartsWith("'") -and $value.EndsWith("'")))) {
          $value = $value.Substring(1, $value.Length - 2).Trim()
        }
        if (-not [string]::IsNullOrWhiteSpace($value)) { return $value }
      }
    }
  } catch {
    # Ignore a broken local key file and ask for the key again.
  }
  return ""
}

function Save-DeveloperKey {
  param([string]$Path, [string]$Key)
  $lines = @()
  if (Test-Path -LiteralPath $Path) {
    try {
      $lines = @([IO.File]::ReadAllLines($Path) | Where-Object { $_ -notmatch '^\s*(?:export\s+)?DEVELOPER_MODE_KEY\s*=' })
    } catch {
      $lines = @()
    }
  }
  $clean = ($Key -replace "[\r\n]", "").Trim()
  $lines += "DEVELOPER_MODE_KEY=$clean"
  [IO.File]::WriteAllLines($Path, $lines, (New-Object System.Text.UTF8Encoding($false)))
}

function Stop-ExistingLocalServer {
  $connections = Get-NetTCPConnection -LocalPort 3010 -State Listen -ErrorAction SilentlyContinue
  foreach ($conn in $connections) {
    $proc = Get-CimInstance Win32_Process -Filter "ProcessId = $($conn.OwningProcess)" -ErrorAction SilentlyContinue
    if ($proc -and $proc.CommandLine -and $proc.CommandLine -match 'server[\\/]index\.ts') {
      Stop-Process -Id $conn.OwningProcess -Force -ErrorAction SilentlyContinue
    }
  }
  Start-Sleep -Milliseconds 600
}

Write-Host "Building the game..." -ForegroundColor Cyan
npm run build
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

$keyFile = Join-Path $PSScriptRoot ".env.local"
$keySource = ""
if (-not [string]::IsNullOrWhiteSpace($env:DEVELOPER_MODE_KEY)) {
  $keySource = "environment"
} else {
  $savedKey = Get-SavedDeveloperKey -Path $keyFile
  if (-not [string]::IsNullOrWhiteSpace($savedKey)) {
    $env:DEVELOPER_MODE_KEY = $savedKey
    $keySource = "saved"
  } else {
    Write-Host "Developer Mode needs your private key once. It is saved in a gitignored local file and loaded automatically after this." -ForegroundColor Cyan
    $secure = Read-Host "Enter your private Developer Mode key (leave blank to play without Developer Mode)" -AsSecureString
    if ($secure.Length -gt 0) {
      $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
      try {
        $entered = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
        if (-not [string]::IsNullOrWhiteSpace($entered)) {
          $env:DEVELOPER_MODE_KEY = $entered.Trim()
          Save-DeveloperKey -Path $keyFile -Key $env:DEVELOPER_MODE_KEY
          $keySource = "new"
        }
      } finally {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
      }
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

Stop-ExistingLocalServer

Write-Host "Starting BLACK UMBRA at $url" -ForegroundColor Green
if ([string]::IsNullOrWhiteSpace($env:DEVELOPER_MODE_KEY)) {
  Write-Host "Developer Mode is locked because no developer key was entered."
} else {
  if ($keySource -eq "new") {
    Write-Host "Developer Mode key saved to .env.local (gitignored). Future starts load it automatically." -ForegroundColor Green
  } elseif ($keySource -eq "saved") {
    Write-Host "Developer Mode is unlocked with your saved local key." -ForegroundColor Green
  } else {
    Write-Host "Developer Mode is unlocked from DEVELOPER_MODE_KEY." -ForegroundColor Green
  }
  Write-Host "Use the same key in Settings -> Developer."
}
Write-Host "Press Ctrl+C in this window to stop the server."
Write-Host ""

npm start
