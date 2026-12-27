# Checks that the BLACK UMBRA game server (port 3010) and its own Cloudflare
# tunnel are running. If either is down, it restarts both with tunnel-stop.ps1
# and tunnel-stay.ps1. The Windows task "Black Umbra Tunnel" runs this every
# minute and at logon. It pauses while .tools/watch.off exists.
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'tunnel-common.ps1')
$root = Split-Path -Parent $PSScriptRoot
$tools = Join-Path $root '.tools'
$watchLog = Join-Path $tools 'watch.log'
$pauseFile = Join-Path $tools 'watch.off'
$stopScript = Join-Path $PSScriptRoot 'tunnel-stop.ps1'
$stayScript = Join-Path $PSScriptRoot 'tunnel-stay.ps1'
$Port = 3010

function Write-WatchLog {
  param([string]$Text)
  try {
    if (-not (Test-Path $tools)) { New-Item -ItemType Directory -Path $tools | Out-Null }
    if (Test-Path $watchLog) {
      $len = (Get-Item $watchLog -ErrorAction SilentlyContinue).Length
      if ($len -gt 262144) {
        $lines = @(Get-Content $watchLog -ErrorAction SilentlyContinue | Select-Object -Last 400)
        Set-Content -Path $watchLog -Value $lines -Encoding UTF8
      }
    }
    Add-Content -Path $watchLog -Value ("{0} {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Text) -Encoding UTF8
  } catch { }
}

if (Test-Path $pauseFile) { exit 0 }

$server = Get-BlackUmbraServer -Root $root -Port $Port
$tunnel = Get-TunnelProcess -Root $root
$httpOk = $false
if ($server) {
  try {
    $r = Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:$Port/api/health" -TimeoutSec 5 -ErrorAction Stop
    $httpOk = ($r.StatusCode -eq 200 -and $r.Content -match '"ok":true')
  } catch {
    $httpOk = $false
  }
}

if ($server -and $tunnel -and $httpOk) { exit 0 }

$why = @()
if (-not $server) { $why += 'game server is not running' }
elseif (-not $httpOk) { $why += 'game server does not answer' }
if (-not $tunnel) { $why += 'tunnel is not running' }
Write-WatchLog ("Problem: {0}. Restarting the game server and tunnel." -f ($why -join ', '))

$ErrorActionPreference = 'Continue'
try {
  $stopOut = @(& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $stopScript 2>&1)
  foreach ($line in $stopOut) { Write-WatchLog ("  stop: " + [string]$line) }
} catch {
  Write-WatchLog ("  stop failed: " + $_.Exception.Message)
}
# tunnel:stop pauses the watchdog. This restart must not leave it paused.
Remove-Item $pauseFile -Force -ErrorAction SilentlyContinue
Start-Sleep -Milliseconds 700

try {
  $startOut = @(& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $stayScript 2>&1)
  foreach ($line in $startOut) { Write-WatchLog ("  start: " + [string]$line) }
} catch {
  Write-WatchLog ("  start failed: " + $_.Exception.Message)
  exit 1
}

Start-Sleep -Seconds 3
$server2 = Get-BlackUmbraServer -Root $root -Port $Port
$tunnel2 = Get-TunnelProcess -Root $root
if ($server2 -and $tunnel2) {
  Write-WatchLog ("Restarted: game server pid {0}, tunnel pid {1}." -f $server2.ProcessId, $tunnel2.ProcessId)
  exit 0
}
Write-WatchLog ("Restart did not work yet (server: {0}, tunnel: {1}). The next check will try again." -f [bool]$server2, [bool]$tunnel2)
exit 1
