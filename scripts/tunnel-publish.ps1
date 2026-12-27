# Publishes the latest built game and server files from this project into the
# stable public folder, restarts the stable tunnel stack, and checks the public
# link.
# Usage: npm run tunnel:publish
param(
  [string]$Target = (Join-Path $env:USERPROFILE 'Black-Umbra-Public')
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$url = 'https://black-umbra.dcminer80.dpdns.org'

function Fail {
  param([string]$Message)
  Write-Host $Message
  exit 1
}

$Target = [System.IO.Path]::GetFullPath($Target)
$rootFull = [System.IO.Path]::GetFullPath($root)
if ($rootFull.TrimEnd('\') -ieq $Target.TrimEnd('\')) {
  Fail 'Run "npm run tunnel:publish" from your game project folder, not from the stable folder itself.'
}
if (-not (Test-Path $Target)) { Fail "Stable folder not found: $Target" }
$stopScript = Join-Path $Target 'scripts\tunnel-stop.ps1'
$stayScript = Join-Path $Target 'scripts\tunnel-stay.ps1'
if (-not (Test-Path $stopScript) -or -not (Test-Path $stayScript)) {
  Fail "The stable folder is missing its tunnel scripts: $Target"
}
foreach ($name in @('dist', 'server', 'shared')) {
  if (-not (Test-Path (Join-Path $rootFull $name))) { Fail "Missing project folder: $name" }
}

Write-Host 'Checking the game build...'
& node (Join-Path $PSScriptRoot 'ensure-build.mjs')
if ($LASTEXITCODE -ne 0) {
  Fail 'The game build failed. The stable server was not changed.'
}
if (-not (Test-Path (Join-Path $rootFull 'dist\index.html'))) {
  Fail 'The game build has no dist\index.html. The stable server was not changed.'
}

function Copy-ProjectFolder {
  param([string]$Name)
  $src = Join-Path $rootFull $Name
  $dst = Join-Path $Target $Name
  $null = @(& robocopy.exe $src $dst /MIR /R:1 /W:1 /NFL /NDL /NJH /NJS /NP 2>&1)
  if ($LASTEXITCODE -ge 8) {
    throw "Could not copy $Name to $Target (robocopy exit code $LASTEXITCODE)."
  }
}

Write-Host "Stopping the stable tunnel stack in $Target ..."
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $stopScript
if ($LASTEXITCODE -ne 0) {
  Fail 'Could not stop the stable tunnel stack. Nothing was copied.'
}

Write-Host 'Copying dist, server, and shared files ...'
try {
  Copy-ProjectFolder 'dist'
  Copy-ProjectFolder 'server'
  Copy-ProjectFolder 'shared'
  # Keep the copied build newer than the stable folder's source files so its
  # start check does not rebuild an old client.
  (Get-Item (Join-Path $Target 'dist\index.html')).LastWriteTime = Get-Date
} catch {
  Write-Host $_.Exception.Message
  Write-Host 'Trying to start the stable stack again with its old files...'
  & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $stayScript
  exit 1
}

Write-Host 'Starting the stable tunnel stack...'
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $stayScript
if ($LASTEXITCODE -ne 0) {
  Fail 'The stable tunnel stack did not start. See the logs in the stable folder.'
}

# Check the public link and the new built game file. Retry briefly while
# Cloudflare routes the new tunnel connection.
$assetPath = ''
try {
  $html = Get-Content (Join-Path $Target 'dist\index.html') -Raw -ErrorAction Stop
  $m = [regex]::Match($html, '/assets/index-[A-Za-z0-9_-]+\.js')
  if ($m.Success) { $assetPath = $m.Groups[0].Value }
} catch { }

$healthOk = $false
$homeOk = $false
$assetOk = $false
for ($i = 0; $i -lt 20; $i++) {
  if (-not $healthOk) {
    try {
      $r = Invoke-WebRequest -UseBasicParsing -Uri "$url/api/health" -TimeoutSec 5 -ErrorAction Stop
      $healthOk = ($r.StatusCode -eq 200 -and $r.Content -match '"ok":true')
    } catch { $healthOk = $false }
  }
  if (-not $homeOk) {
    try {
      $r = Invoke-WebRequest -UseBasicParsing -Uri "$url/" -TimeoutSec 5 -ErrorAction Stop
      $homeOk = ($r.StatusCode -eq 200 -and $r.Content -match 'BLACK UMBRA')
    } catch { $homeOk = $false }
  }
  if (-not $assetOk -and $assetPath) {
    try {
      $r = Invoke-WebRequest -UseBasicParsing -Uri ($url + $assetPath) -TimeoutSec 10 -ErrorAction Stop
      $assetOk = ($r.StatusCode -eq 200 -and $r.RawContentLength -gt 1000)
    } catch { $assetOk = $false }
  }
  if ($healthOk -and $homeOk -and $assetOk) { break }
  Start-Sleep -Seconds 1
}

if ($healthOk -and $homeOk -and $assetOk) {
  Write-Host "Published the latest game and server files to $Target"
  Write-Host "Public link is ready: $url/"
  exit 0
}

$missing = @()
if (-not $healthOk) { $missing += '/api/health' }
if (-not $homeOk) { $missing += 'home page' }
if (-not $assetOk) { $missing += "built game file $assetPath" }
Fail ("Files were copied and the stack started, but the public link check failed for: " + ($missing -join ', ') + ". See logs in $Target\.tools.")
