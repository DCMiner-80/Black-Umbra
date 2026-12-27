# Shared helpers for the BLACK UMBRA permanent Cloudflare tunnel scripts.
# Only processes that belong to this project folder are matched.

function Get-NormalizedPathText {
  param([string]$Text)
  if (-not $Text) { return '' }
  return ($Text -replace '\\', '/').ToLowerInvariant()
}

function Get-PortOwnerIds {
  param([int]$Port = 3010)
  $ids = @()
  try {
    $ids = @(Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction Stop | ForEach-Object { [int]$_.OwningProcess })
  } catch {
    try {
      foreach ($line in @(netstat.exe -ano -p tcp 2>$null)) {
        if ($line -match '^\s*TCP\s+\S+:(\d+)\s+\S+\s+LISTENING\s+(\d+)\s*$' -and [int]$Matches[1] -eq $Port) {
          $ids += [int]$Matches[2]
        }
      }
    } catch { }
  }
  return @($ids | Where-Object { $_ -gt 4 } | Select-Object -Unique)
}

function Get-ProcessTable {
  $byId = @{}
  foreach ($p in @(Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId, Name, CommandLine)) {
    $byId[[int]$p.ProcessId] = $p
  }
  return $byId
}

function Test-OwnProcess {
  param($Process, [string]$Root)
  if (-not $Process -or -not $Process.CommandLine) { return $false }
  return (Get-NormalizedPathText $Process.CommandLine).Contains((Get-NormalizedPathText $Root))
}

# The cloudflared process that runs THIS project's .tools/cloudflared-named.yml.
function Get-TunnelProcess {
  param([string]$Root)
  $rootN = Get-NormalizedPathText $Root
  foreach ($p in @(Get-CimInstance Win32_Process -Filter "Name='cloudflared.exe'" -ErrorAction SilentlyContinue)) {
    if (-not $p.CommandLine) { continue }
    $cmd = Get-NormalizedPathText $p.CommandLine
    if ($cmd.Contains($rootN) -and $cmd.Contains('cloudflared-named.yml')) { return $p }
  }
  return $null
}

# The local BLACK UMBRA game server listening on port 3010.
function Get-BlackUmbraServer {
  param([string]$Root, [int]$Port = 3010)
  $table = Get-ProcessTable
  foreach ($id in @(Get-PortOwnerIds -Port $Port)) {
    if (-not $table.ContainsKey($id)) { continue }
    $p = $table[$id]
    if ($p.Name -notmatch '^node(\.exe)?$') { continue }
    if (Test-OwnProcess -Process $p -Root $Root) { return $p }
    # Windows can hide a child command line; check up to four parents.
    $cur = $p
    for ($i = 0; $i -lt 4; $i++) {
      $parId = [int]$cur.ParentProcessId
      if (-not $parId -or -not $table.ContainsKey($parId)) { break }
      $par = $table[$parId]
      if (Test-OwnProcess -Process $par -Root $Root) { return $p }
      $cur = $par
    }
  }
  return $null
}

# The node process that owns scripts/tunnel-run.mjs (parent of the server and tunnel).
function Get-TunnelRunnerProcess {
  param([string]$Root)
  $rootN = Get-NormalizedPathText $Root
  foreach ($p in @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue)) {
    if (-not $p.CommandLine) { continue }
    $cmd = Get-NormalizedPathText $p.CommandLine
    if ($cmd.Contains($rootN) -and $cmd -match 'scripts/tunnel-run\.mjs') { return $p }
  }
  return $null
}

# Reads a text file while another process may still have it open for writing.
function Read-SharedText {
  param([string]$Path)
  try {
    $fs = [System.IO.File]::Open($Path, 'Open', 'Read', 'ReadWrite')
    try {
      $sr = New-Object System.IO.StreamReader($fs, [System.Text.Encoding]::UTF8)
      return $sr.ReadToEnd()
    } finally {
      $fs.Dispose()
    }
  } catch {
    return ''
  }
}

# Finds the fixed public link in the tunnel log.
function Get-GameLinkFromLogs {
  param([string]$LogDir)
  if (-not (Test-Path $LogDir)) { return $null }
  $files = @(Get-ChildItem -Path $LogDir -File -Filter 'tunnel*.log' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending)
  foreach ($f in $files) {
    $text = Read-SharedText -Path $f.FullName
    if (-not $text) { continue }
    $m = [regex]::Match($text, 'GAME_URL=(https://\S+)')
    if ($m.Success) { return $m.Groups[1].Value }
  }
  return $null
}
