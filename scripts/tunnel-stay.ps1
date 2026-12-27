# Starts the BLACK UMBRA game server on 127.0.0.1:3010 and the fixed Cloudflare
# tunnel as a hidden background process. It keeps running after the terminal
# or Freebuff closes, until you run "npm run tunnel:stop".
# Usage: npm run tunnel:stay
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'tunnel-common.ps1')
$root = Split-Path -Parent $PSScriptRoot
$entry = Join-Path $PSScriptRoot 'tunnel-run.mjs'
$tools = Join-Path $root '.tools'
if (-not (Test-Path $tools)) { New-Item -ItemType Directory -Path $tools | Out-Null }
$log = Join-Path $tools 'tunnel.log'
$Port = 3010
$fixedUrl = 'https://black-umbra.dcminer80.dpdns.org'

# A manual start turns the autostart watchdog back on.
try { Remove-Item (Join-Path $tools 'watch.off') -Force -ErrorAction SilentlyContinue } catch { }

# Already running? Report the link without touching the log.
$tunnel = Get-TunnelProcess -Root $root
$server = Get-BlackUmbraServer -Root $root -Port $Port
if ($tunnel -and $server) {
  "The Black Umbra tunnel is already running (server pid $($server.ProcessId), tunnel pid $($tunnel.ProcessId))."
  $url = Get-GameLinkFromLogs -LogDir $tools
  if (-not $url) { $url = $fixedUrl }
  "Tunnel URL: $url"
  exit 0
}

# Stop a half-running stack or an old local server on port 3010 first.
$stopScript = Join-Path $PSScriptRoot 'tunnel-stop.ps1'
$ErrorActionPreference = 'Continue'
try { $null = @(& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $stopScript 2>&1) } catch { }
try { Remove-Item (Join-Path $tools 'watch.off') -Force -ErrorAction SilentlyContinue } catch { }
$ErrorActionPreference = 'Stop'
Start-Sleep -Milliseconds 700

# Fresh log; if the old log is locked, use a timestamped log file.
if (Test-Path $log) {
  try {
    Remove-Item $log -Force -ErrorAction Stop
  } catch {
    $log = Join-Path $tools ("tunnel-{0}.log" -f (Get-Date -Format 'yyyyMMdd-HHmmss'))
  }
}

$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
$node = if ($nodeCmd) { $nodeCmd.Source } else { 'C:\Program Files\nodejs\node.exe' }
$cmdline = 'cmd.exe /c ""' + $node + '" "' + $entry + '" > "' + $log + '" 2>&1"'
$startup = New-CimInstance -ClassName Win32_ProcessStartup -Property @{ ShowWindow = [uint16]0 } -ClientOnly
$res = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{
  CommandLine = $cmdline
  CurrentDirectory = $root
  ProcessStartupInformation = $startup
}
if ($res.ReturnValue -ne 0) {
  "Could not start the tunnel process (return code $($res.ReturnValue))."
  exit 1
}
"Started, process id $($res.ProcessId), return code $($res.ReturnValue)"

$url = $null
for ($i = 0; $i -lt 80; $i++) {
  Start-Sleep -Milliseconds 500
  $text = Read-SharedText -Path $log
  if (-not $text) { continue }
  $m = [regex]::Match($text, 'GAME_URL=(https://\S+)')
  if ($m.Success) { $url = $m.Groups[1].Value; break }
}
if (-not $url) {
  "No tunnel URL yet. See $log"
  exit 1
}
"Tunnel URL: $url"

# Wait until the local server and public link answer.
$localOk = $false
$publicOk = $false
for ($i = 0; $i -lt 60; $i++) {
  if (-not $localOk) {
    try {
      $r = Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:$Port/api/health" -TimeoutSec 3 -ErrorAction Stop
      $localOk = ($r.StatusCode -eq 200 -and $r.Content -match '"ok":true')
    } catch { }
  }
  if (-not $publicOk) {
    try {
      $r = Invoke-WebRequest -UseBasicParsing -Uri "$url/api/health" -TimeoutSec 5 -ErrorAction Stop
      $publicOk = ($r.StatusCode -eq 200 -and $r.Content -match '"ok":true')
    } catch { }
  }
  if ($localOk -and $publicOk) { break }
  Start-Sleep -Milliseconds 500
}
if ($localOk -and $publicOk) {
  "Public link is ready: $url"
} elseif ($localOk) {
  "Local server is ready. The public link did not answer yet. Check $log and try again in a moment."
} else {
  "The local server did not answer yet. See $log"
  exit 1
}
