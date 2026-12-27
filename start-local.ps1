# Starts BLACK UMBRA on a local server at http://localhost:3010.
# Run from the project folder with: powershell -ExecutionPolicy Bypass -File .\start-local.ps1
# Or double-click start-local.cmd.

$ErrorActionPreference = "Stop"
Set-Location -LiteralPath $PSScriptRoot

$port = 3010
$url = "http://localhost:$port"
$ipv4Url = "http://127.0.0.1:$port"
$healthUrl = "$ipv4Url/api/health"

if (-not (Test-Path -LiteralPath (Join-Path $PSScriptRoot "package.json"))) {
  Write-Host "package.json was not found in $PSScriptRoot. Put this script in the game folder." -ForegroundColor Red
  exit 1
}

if (-not (Get-Command npm -ErrorAction SilentlyContinue) -or -not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Host "Node.js and npm are required. Install Node.js 20.19 or newer, then run this script again." -ForegroundColor Red
  exit 1
}

$nodeVersionText = ""
try {
  $nodeVersionText = (& node --version 2>$null | Out-String).Trim()
} catch {
  $nodeVersionText = ""
}
$nodeVersion = $null
if ($nodeVersionText -match '^v?(\d+\.\d+\.\d+)') {
  try { $nodeVersion = [version]$Matches[1] } catch { $nodeVersion = $null }
}
if ($null -eq $nodeVersion) {
  Write-Host "Node.js was not found. Install Node.js 20.19 or newer, then run this script again." -ForegroundColor Red
  exit 1
}
$nodeSupported = (($nodeVersion -ge [version]"20.19.0" -and $nodeVersion -lt [version]"21.0.0") -or ($nodeVersion -ge [version]"22.12.0"))
if (-not $nodeSupported) {
  Write-Host "Node.js $nodeVersionText is not supported. Install Node.js 20.19 or newer (22.12 or newer also works), then run this script again." -ForegroundColor Red
  exit 1
}

$nodeModules = Join-Path $PSScriptRoot "node_modules"
if (-not (Test-Path -LiteralPath (Join-Path $nodeModules "tsx")) -or -not (Test-Path -LiteralPath (Join-Path $nodeModules "vite"))) {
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
  try {
    $lines = New-Object System.Collections.Generic.List[string]
    if (Test-Path -LiteralPath $Path) {
      try {
        foreach ($existing in [IO.File]::ReadAllLines($Path)) {
          if ($existing -notmatch '^\s*(?:export\s+)?DEVELOPER_MODE_KEY\s*=') { $lines.Add($existing) }
        }
      } catch {
        # Start a clean key file if the old one cannot be read.
      }
    }
    $clean = ($Key -replace "[\r\n]", "").Trim()
    $lines.Add("DEVELOPER_MODE_KEY=$clean")
    [IO.File]::WriteAllLines($Path, $lines.ToArray(), (New-Object System.Text.UTF8Encoding($false)))
    return $true
  } catch {
    return $false
  }
}

function Get-ListeningProcessIds {
  param([int]$Port)
  $ids = @()
  if (Get-Command Get-NetTCPConnection -ErrorAction SilentlyContinue) {
    $connections = @(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue)
    foreach ($conn in $connections) {
      if ($conn.OwningProcess) { $ids += [int]$conn.OwningProcess }
    }
  } else {
    $netstatLines = @(netstat -ano -p tcp 2>$null)
    $pattern = '^\s*TCP\s+\S+:' + $Port + '\s+\S+\s+\S+\s+(\d+)\s*$'
    foreach ($line in $netstatLines) {
      if ($line -match $pattern) { $ids += [int]$Matches[1] }
    }
  }
  return @($ids | Sort-Object -Unique)
}

function Get-ProcessNameForId {
  param([int]$OwnerPid)
  $proc = Get-Process -Id $OwnerPid -ErrorAction SilentlyContinue
  if ($proc) { return $proc.ProcessName }
  return "unknown"
}

function Stop-ExistingLocalServer {
  $owners = @(Get-ListeningProcessIds -Port $port)
  foreach ($ownerPid in $owners) {
    $procInfo = $null
    try {
      if (Get-Command Get-CimInstance -ErrorAction SilentlyContinue) {
        $procInfo = Get-CimInstance Win32_Process -Filter "ProcessId = $ownerPid" -ErrorAction SilentlyContinue
      } else {
        $procInfo = Get-WmiObject Win32_Process -Filter "ProcessId = $ownerPid" -ErrorAction SilentlyContinue
      }
    } catch {
      $procInfo = $null
    }
    if ($procInfo -and $procInfo.CommandLine -and $procInfo.CommandLine -match 'server[\\/]index\.ts') {
      Stop-Process -Id $ownerPid -Force -ErrorAction SilentlyContinue
    }
  }
  for ($i = 0; $i -lt 20; $i++) {
    if (@(Get-ListeningProcessIds -Port $port).Count -eq 0) { break }
    Start-Sleep -Milliseconds 250
  }
}

function Start-BrowserWhenReady {
  param([string]$HealthUrl, [string]$Target)
  Start-Job -ScriptBlock {
    param($HealthUrl, $Target)
    for ($i = 0; $i -lt 180; $i++) {
      try {
        $request = [System.Net.HttpWebRequest]::Create($HealthUrl)
        $request.Proxy = $null
        $request.Timeout = 2000
        $response = $request.GetResponse()
        $status = [int]$response.StatusCode
        $response.Close()
        if ($status -eq 200) {
          Start-Process $Target
          return
        }
      } catch {
        # The server is still starting or building.
      }
      Start-Sleep -Milliseconds 500
    }
  } -ArgumentList $HealthUrl, $Target | Out-Null
}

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
          if (Save-DeveloperKey -Path $keyFile -Key $env:DEVELOPER_MODE_KEY) {
            $keySource = "new"
          } else {
            $keySource = "environment"
            Write-Host "The Developer Mode key could not be saved to .env.local. It will work for this run only." -ForegroundColor Yellow
          }
        }
      } finally {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
      }
    }
  }
}

$env:HOST = "127.0.0.1"
$env:PORT = "$port"

Stop-ExistingLocalServer
$remaining = @(Get-ListeningProcessIds -Port $port)
if ($remaining.Count -gt 0) {
  $holders = @()
  foreach ($ownerPid in $remaining) {
    $holders += "$(Get-ProcessNameForId -OwnerPid $ownerPid) (PID $ownerPid)"
  }
  Write-Host "Port $port is already in use by $($holders -join ', '). Close that app, then run this launcher again." -ForegroundColor Red
  exit 1
}

Write-Host ""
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
Write-Host "The game builds when files changed, then opens in your browser when the server is ready."
Write-Host "If the browser does not open, go to $url (or $ipv4Url)."
Write-Host "Keep this window open while you play. Press Ctrl+C to stop the server."
Write-Host ""

Start-BrowserWhenReady -HealthUrl $healthUrl -Target $url
npm start
