# Publishes the latest built game and server files from this project into the
# stable public folder, restarts the stable tunnel stack, and checks that the
# public link serves the new game file with all 8 arenas and required vehicles.
# Usage: npm run tunnel:publish
param(
  [string]$Target = (Join-Path $env:USERPROFILE 'Black-Umbra-Public')
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$url = 'https://black-umbra.dcminer80.dpdns.org'
$requiredArenas = @(
  @{ Id = 'umbra_basin'; Name = 'Umbra Basin' },
  @{ Id = 'citadel_nine'; Name = 'Citadel Nine' },
  @{ Id = 'frostline'; Name = 'Frostline' },
  @{ Id = 'umbra_depths'; Name = 'Umbra Depths' },
  @{ Id = 'kestrel_airfield'; Name = 'Kestrel Airbase' },
  @{ Id = 'iron_harbor'; Name = 'Ironclad Dockyard' },
  @{ Id = 'cinder_reach'; Name = 'Cinder Reach' },
  @{ Id = 'harbor_zero'; Name = 'Harbor Zero' }
)
$requiredVehicleKinds = @('goliath', 'prowler', 'tank', 'gunship')

function Fail {
  param([string]$Message)
  Write-Host $Message
  exit 1
}

function Get-AssetPathFromHtml {
  param([string]$Html)
  if ([string]::IsNullOrEmpty($Html)) { return '' }
  $m = [regex]::Match($Html, '/assets/index-[A-Za-z0-9_-]+\.js')
  if ($m.Success) { return $m.Groups[0].Value }
  return ''
}

function Get-BodyLength {
  param($Response)
  if ($null -ne $Response.RawContentLength) { return [int64]$Response.RawContentLength }
  if ($null -ne $Response.Content) { return [int64]$Response.Content.Length }
  return 0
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

# Preflight: refuse to publish from an old checkout that lacks any of the 8
# arenas or the tank and gunship vehicle kinds (plus Goliath and Prowler).
# This runs BEFORE the build and BEFORE the stable server is stopped, so an
# old folder cannot replace a newer build.
$mapsSourcePath = Join-Path $rootFull 'shared\builtinMaps.ts'
$typesSourcePath = Join-Path $rootFull 'shared\types.ts'
$weaponsSourcePath = Join-Path $rootFull 'shared\weapons.ts'
foreach ($probe in @($mapsSourcePath, $typesSourcePath, $weaponsSourcePath)) {
  if (-not (Test-Path $probe)) {
    Fail ("Missing project source file: " + $probe + ". Run npm run tunnel:publish from the full game project folder. The stable server was not changed.")
  }
}
[string]$mapsSource = Get-Content $mapsSourcePath -Raw
[string]$typesSource = Get-Content $typesSourcePath -Raw
[string]$weaponsSource = Get-Content $weaponsSourcePath -Raw
$missingArenas = @()
foreach ($arena in $requiredArenas) {
  if (-not $mapsSource.Contains("id: '" + $arena.Id + "'")) {
    $missingArenas += ($arena.Name + ' (' + $arena.Id + ')')
  }
}
$missingVehicles = @()
foreach ($kind in $requiredVehicleKinds) {
  if (-not ($typesSource.Contains("'" + $kind + "'") -and $weaponsSource.Contains("kind: '" + $kind + "'"))) {
    $missingVehicles += $kind
  }
}
if ($missingArenas.Count -gt 0 -or $missingVehicles.Count -gt 0) {
  $missingParts = @()
  if ($missingArenas.Count -gt 0) { $missingParts += ('arenas: ' + ($missingArenas -join ', ')) }
  if ($missingVehicles.Count -gt 0) { $missingParts += ('vehicles: ' + ($missingVehicles -join ', ')) }
  $arenaList = ($requiredArenas | ForEach-Object { $_.Name + ' (' + $_.Id + ')' }) -join ', '
  Fail ('This project folder is an OLD build. Missing ' + ($missingParts -join '; ') + '. Required arenas in shared\builtinMaps.ts: ' + $arenaList + '. Required vehicle kinds in shared\types.ts and shared\weapons.ts: ' + ($requiredVehicleKinds -join ', ') + '. Update to the latest main build first. In the project folder run: git fetch origin; git switch main; git pull; then run npm run tunnel:publish again. The stable server was not changed.')
}
Write-Host 'Project source check passed: all 8 arenas (including Kestrel Airbase and Ironclad Dockyard) and the tank and gunship vehicles are present.'

Write-Host 'Checking the game build...'
& node (Join-Path $PSScriptRoot 'ensure-build.mjs')
if ($LASTEXITCODE -ne 0) {
  Fail 'The game build failed. The stable server was not changed.'
}
if (-not (Test-Path (Join-Path $rootFull 'dist\index.html'))) {
  Fail 'The game build has no dist\index.html. The stable server was not changed.'
}

$newAssetPath = ''
try {
  $newHtml = Get-Content (Join-Path $rootFull 'dist\index.html') -Raw -ErrorAction Stop
  $newAssetPath = Get-AssetPathFromHtml $newHtml
} catch { }
if (-not $newAssetPath) {
  Fail 'The built dist\index.html does not name a game file (assets/index-*.js). The stable server was not changed.'
}

# Record what the public link serves right now (old hash) so the summary can
# show old -> new. Fall back to the stable folder's built HTML when the public
# link is offline.
$oldAssetPath = ''
$stamp = (Get-Date).Ticks.ToString()
try {
  $oldHome = Invoke-WebRequest -UseBasicParsing -Uri ($url + '/?t=' + $stamp) -TimeoutSec 6 -ErrorAction Stop
  $oldAssetPath = Get-AssetPathFromHtml $oldHome.Content
} catch { }
if (-not $oldAssetPath) {
  try {
    $oldHtml = Get-Content (Join-Path $Target 'dist\index.html') -Raw -ErrorAction Stop
    $oldAssetPath = Get-AssetPathFromHtml $oldHtml
  } catch { }
}
if (-not $oldAssetPath) { $oldAssetPath = '(unknown)' }
Write-Host ("Old public game file: " + $oldAssetPath)
Write-Host ("New game file: " + $newAssetPath)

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

# Check the public link. Retry briefly while Cloudflare routes the new tunnel
# connection. The public page must point at the NEW asset hash, and that file
# must contain all 8 arena ids and the tank and gunship vehicle ids.
$healthOk = $false
$homeOk = $false
$homeAsset = ''
$homeAssetOk = $false
$assetOk = $false
$assetContentOk = $false
$missingAssetContent = @()
$allOk = $false
for ($i = 0; $i -lt 25 -and -not $allOk; $i++) {
  $stamp = (Get-Date).Ticks.ToString()
  if (-not $healthOk) {
    try {
      $r = Invoke-WebRequest -UseBasicParsing -Uri ($url + '/api/health?t=' + $stamp) -TimeoutSec 5 -ErrorAction Stop
      $healthOk = ($r.StatusCode -eq 200 -and $r.Content -match '"ok":true')
    } catch { $healthOk = $false }
  }
  if (-not $homeOk -or -not $homeAssetOk) {
    try {
      $r = Invoke-WebRequest -UseBasicParsing -Uri ($url + '/?t=' + $stamp) -TimeoutSec 6 -ErrorAction Stop
      $homeAsset = Get-AssetPathFromHtml $r.Content
      $homeOk = ($r.StatusCode -eq 200 -and $r.Content -match 'BLACK UMBRA')
      $homeAssetOk = ($homeAsset -eq $newAssetPath)
    } catch {
      $homeOk = $false
      $homeAssetOk = $false
    }
  }
  if (-not $assetOk -or -not $assetContentOk) {
    try {
      $r = Invoke-WebRequest -UseBasicParsing -Uri ($url + $newAssetPath + '?t=' + $stamp) -TimeoutSec 15 -ErrorAction Stop
      $assetOk = ($r.StatusCode -eq 200 -and (Get-BodyLength $r) -gt 1000)
      $missingAssetContent = @()
      foreach ($arena in $requiredArenas) {
        if ($r.Content.IndexOf($arena.Id, [System.StringComparison]::Ordinal) -lt 0) {
          $missingAssetContent += ($arena.Name + ' (' + $arena.Id + ')')
        }
      }
      foreach ($kind in $requiredVehicleKinds) {
        $kindPattern = 'kind\s*:\s*["'']' + $kind + '["'']'
        if ($r.Content -notmatch $kindPattern) {
          $missingAssetContent += $kind
        }
      }
      $assetContentOk = ($r.StatusCode -eq 200 -and $missingAssetContent.Count -eq 0)
    } catch {
      $assetOk = $false
      $assetContentOk = $false
      $missingAssetContent = @('game file download failed')
    }
  }
  $allOk = ($healthOk -and $homeOk -and $homeAssetOk -and $assetOk -and $assetContentOk)
  if (-not $allOk) { Start-Sleep -Seconds 1 }
}

if ($allOk) {
  Write-Host ("Published the latest game and server files to " + $Target)
  Write-Host ("Game file change: " + $oldAssetPath + " -> " + $newAssetPath)
  Write-Host ("Public link is ready: " + $url + "/ (serves " + $newAssetPath + " with all 8 arenas, including Kestrel Airbase and Ironclad Dockyard, plus the tank and gunship vehicles)")
  exit 0
}

$missing = @()
if (-not $healthOk) { $missing += '/api/health' }
if (-not $homeOk) { $missing += 'home page' }
if ($homeOk -and -not $homeAssetOk) {
  $servedLabel = 'unknown'
  if ($homeAsset) { $servedLabel = $homeAsset }
  $missing += ("public home page still serves " + $servedLabel + " instead of " + $newAssetPath)
}
if (-not $assetOk) { $missing += ("built game file " + $newAssetPath) }
if ($assetOk -and -not $assetContentOk) { $missing += ("required arena or vehicle ids missing inside " + $newAssetPath + ": " + ($missingAssetContent -join ', ')) }
Fail ("Files were copied and the stack started, but the public link check failed for: " + ($missing -join ', ') + ". Old file: " + $oldAssetPath + ". New file: " + $newAssetPath + ". Reload the public link with Ctrl+F5, or wait a minute for Cloudflare. See logs in " + $Target + "\.tools (watch.log and tunnel.log).")
