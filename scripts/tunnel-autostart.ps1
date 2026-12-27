# Registers a Windows scheduled task that keeps the permanent BLACK UMBRA
# Cloudflare link online (https://black-umbra.dcminer80.dpdns.org).
# The task runs scripts/tunnel-watch.vbs at Windows logon and every minute.
# Usage: npm run tunnel:autostart
#        npm run tunnel:autostart:off
param([switch]$Uninstall)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$watch = Join-Path $PSScriptRoot 'tunnel-watch.ps1'
$launcher = Join-Path $PSScriptRoot 'tunnel-watch.vbs'
$taskName = 'Black Umbra Tunnel'
$user = "$env:USERDOMAIN\$env:USERNAME"

if ($Uninstall) {
  $task = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
  if (-not $task) {
    'Autostart is not installed.'
    exit 0
  }
  Unregister-ScheduledTask -TaskName $taskName -Confirm:$false
  'Autostart removed. The tunnel stays up until you run "npm run tunnel:stop" or restart the computer.'
  exit 0
}

if (-not (Test-Path $watch)) {
  "Missing $watch"
  exit 1
}
if (-not (Test-Path $launcher)) {
  "Missing $launcher"
  exit 1
}

$arg = '//B //Nologo "' + $launcher + '"'
$action = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument $arg -WorkingDirectory $root
$logon = New-ScheduledTaskTrigger -AtLogOn -User $user
$repeat = New-ScheduledTaskTrigger -Once -At ((Get-Date).AddMinutes(1)) -RepetitionInterval (New-TimeSpan -Minutes 1)
$repeat.Repetition.StopAtDurationEnd = $false
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 5)
$principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited

try {
  Register-ScheduledTask -TaskName $taskName -Action $action -Trigger @($logon, $repeat) -Settings $settings -Principal $principal -Description 'Keeps the BLACK UMBRA game link (black-umbra.dcminer80.dpdns.org) online. Checks the local game server and Cloudflare tunnel every minute and starts them again when they stop.' -Force | Out-Null
} catch {
  "Could not register the task: $($_.Exception.Message)"
  'Run this from a PowerShell window opened as administrator.'
  exit 1
}

"Autostart installed: task `"$taskName`"."
"  - Starts at Windows logon for $user."
'  - Checks the game server and tunnel every minute and restarts them when they stop.'
'  - Runs in the background with no window.'
"  - Works while $user is signed in, the computer is on and the internet works."
'  - Turn it off with: npm run tunnel:autostart:off'
'  - Restart log: .tools/watch.log'
