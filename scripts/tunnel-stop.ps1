# Stops the BLACK UMBRA permanent tunnel stack (hidden runner, game server on
# port 3010, and this project's cloudflared tunnel). It also pauses the
# autostart watchdog until tunnel-stay starts the link again.
# Usage: npm run tunnel:stop
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'tunnel-common.ps1')
$root = Split-Path -Parent $PSScriptRoot
$tools = Join-Path $root '.tools'
$self = $PID

try {
  if (-not (Test-Path $tools)) { New-Item -ItemType Directory -Path $tools | Out-Null }
  Set-Content -Path (Join-Path $tools 'watch.off') -Value "Stopped by tunnel:stop at $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss'). Run tunnel:stay to start again." -Encoding UTF8
} catch { }

$byId = Get-ProcessTable
$rootN = Get-NormalizedPathText $root
$targets = New-Object System.Collections.Generic.HashSet[int]

foreach ($p in $byId.Values) {
  $id = [int]$p.ProcessId
  if ($id -eq $self) { continue }
  $cmd = if ($p.CommandLine) { $p.CommandLine } else { '' }
  $cmdN = Get-NormalizedPathText $cmd
  if ($p.Name -eq 'cloudflared.exe' -and $cmdN.Contains($rootN) -and $cmdN.Contains('cloudflared-named.yml')) {
    [void]$targets.Add($id)
  }
  if ($p.Name -match '^node(\.exe)?$' -and $cmdN.Contains($rootN) -and $cmd -match 'scripts[/\\]tunnel-run\.mjs') {
    [void]$targets.Add($id)
  }
  # The Black Umbra game server, including one started by npm start / start-local.
  if ($p.Name -match '^node(\.exe)?$' -and $cmdN.Contains($rootN) -and $cmd -match 'server[/\\]index\.ts') {
    [void]$targets.Add($id)
  }
}
foreach ($id in @(Get-PortOwnerIds -Port 3010)) {
  if (-not $byId.ContainsKey($id)) { continue }
  $p = $byId[$id]
  if ($p.Name -match '^node(\.exe)?$' -and (Test-OwnProcess -Process $p -Root $root)) {
    [void]$targets.Add($id)
  }
}

if ($targets.Count -eq 0) {
  'Nothing to stop: the Black Umbra tunnel is not running.'
  exit 0
}

# Drop targets that are children of another target; taskkill /T covers them.
$roots = @()
foreach ($id in @($targets)) {
  $cur = if ($byId.ContainsKey([int]$id)) { $byId[[int]$id] } else { $null }
  $covered = $false
  for ($i = 0; $i -lt 8 -and $cur; $i++) {
    $parId = [int]$cur.ParentProcessId
    if (-not $parId -or -not $byId.ContainsKey($parId)) { break }
    $par = $byId[$parId]
    if ($targets.Contains([int]$par.ProcessId)) { $covered = $true; break }
    $cur = $par
  }
  if (-not $covered) { $roots += [int]$id }
}

$failed = $false
foreach ($id in $roots) {
  $p = if ($byId.ContainsKey($id)) { $byId[$id] } else { $null }
  if (-not $p) { continue }
  $out = @(& taskkill.exe /PID $id /T /F 2>&1)
  if ($LASTEXITCODE -eq 0) {
    "Stopped $($p.Name) (pid $id)"
  } else {
    $failed = $true
    "Could not stop $($p.Name) (pid $id): $($out -join ' ')"
  }
}
if ($failed) { exit 1 }
