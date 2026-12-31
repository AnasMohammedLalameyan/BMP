# =============================================================================
#  Private Placement Compliance Management System - shared LAN server
# -----------------------------------------------------------------------------
#  Serves the app AND stores ONE shared copy of the data, so every user on the
#  network sees the same transactions / allottees / drafts and each other's changes.
#
#  Just double-click  "Start Private Placement Server.cmd"  on ONE always-on PC
#  (e.g. the office server). The first time, it asks Windows for permission once
#  (to allow other PCs to connect) - after that it's a plain double-click.
#
#  Everyone else opens the address this window prints, e.g. http://192.168.20.2:8123/
#
#  The shared data is kept in  ppcms-data.json  next to this script, and is
#  auto-backed-up into a  backups\  sub-folder. Back that folder up like any
#  firm document.
# =============================================================================
param(
  [int]    $Port      = 8123,
  [string] $Bind      = "localhost",                # "+" = share on the LAN (the launcher passes this)
  [switch] $OpenBrowser,                            # open the app on this PC once it starts
  [switch] $Setup,                                  # internal: run elevated to grant network access, then exit
  [switch] $Install,                                # register the always-on auto-start task, then exit
  [switch] $Uninstall,                              # remove the auto-start task, then exit
  [string] $Root      = "",                         # web root (auto-detected below: the folder with index.html)
  [string] $DataFile  = (Join-Path $PSScriptRoot "ppcms-data.json")
)
$ErrorActionPreference = "Stop"
# Web root = the folder that contains index.html. This script may sit in that folder OR in a
# "supporting files/" subfolder next to index.html - handle both.
if (-not $Root) {
  $Root = $PSScriptRoot
  if (-not (Test-Path (Join-Path $Root "index.html"))) {
    $parent = Split-Path $Root -Parent
    if ($parent -and (Test-Path (Join-Path $parent "index.html"))) { $Root = $parent }
  }
}
$RevFile  = "$DataFile.rev"
$enc      = New-Object System.Text.UTF8Encoding($false)
$TaskName = "BMP Private Placement Server"

function Test-Admin { ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltinRole]::Administrator) }
function Grant-Network($p) {   # one-time: allow LAN clients to connect + open the firewall (safe to re-run)
  cmd /c ('netsh http add urlacl url=http://+:' + $p + '/ user=Everyone') 2>&1 | Out-Null
  cmd /c ('netsh advfirewall firewall add rule name="PPCMS ' + $p + '" dir=in action=allow protocol=TCP localport=' + $p) 2>&1 | Out-Null
}
function Get-LanIPs {
  try { return @([System.Net.Dns]::GetHostAddresses([System.Net.Dns]::GetHostName()) | Where-Object { $_.AddressFamily -eq 'InterNetwork' -and $_.IPAddressToString -ne '127.0.0.1' -and $_.IPAddressToString -notlike '169.254.*' } | ForEach-Object { $_.IPAddressToString }) } catch { return @() }
}

# ---- -Setup: internal elevated one-time network grant (re-invoked via one UAC prompt) ----
if ($Setup) { Grant-Network $Port; exit 0 }

# ---- -Install / -Uninstall: manage the always-on auto-start task (self-elevates once) ----
if ($Install -or $Uninstall) {
  if (-not (Test-Admin)) {
    $a = @('-NoProfile','-ExecutionPolicy','Bypass','-File', ('"' + $PSCommandPath + '"'))
    if ($Install)   { $a += '-Install' }
    if ($Uninstall) { $a += '-Uninstall' }
    try { Start-Process powershell -Verb RunAs -ArgumentList $a }
    catch { Write-Host 'Administrator permission is required - please click Yes on the prompt.' -ForegroundColor Yellow; Read-Host 'Press Enter to close' }
    exit
  }
  if ($Uninstall) {
    try { Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue } catch {}
    try { Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction Stop; Write-Host "Auto-start removed. The server will no longer start on its own." -ForegroundColor Green }
    catch { Write-Host "No auto-start task was found - nothing to remove." -ForegroundColor Yellow }
    Write-Host ""; Read-Host 'Press Enter to close'; exit
  }
  # Install. Point the task at THIS script's own file. Resolve a UNC path to the local disk so
  # the SYSTEM account can read/write locally.
  $serve = $PSCommandPath
  if ($serve -match '^\\\\[^\\]+\\([^\\]+)\\?(.*)$') {
    $share = $matches[1]; $rest = $matches[2]
    try { $sm = Get-SmbShare -Name $share -ErrorAction Stop; if ($sm -and $sm.Path) { $serve = (Join-Path $sm.Path $rest) } } catch {}
  }
  if (-not (Test-Path -LiteralPath $serve)) { Write-Host "ERROR: serve-pp.ps1 not found at $serve" -ForegroundColor Red; Read-Host 'Press Enter to close'; exit 1 }
  if ($serve -like '\\*') { Write-Host "NOTE: running from a network path; if data can't be read, copy the folder to the server's local drive and re-run." -ForegroundColor Yellow }
  Write-Host "Granting one-time network permission + firewall rule..." -ForegroundColor Cyan
  Grant-Network $Port
  Write-Host "Registering the always-on auto-start task..." -ForegroundColor Cyan
  $argline   = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + $serve + '" -Bind + -Port ' + $Port
  $action    = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument $argline
  $trigger   = New-ScheduledTaskTrigger -AtStartup
  $principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
  $settings  = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
  Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null
  Write-Host "Starting the server now..." -ForegroundColor Cyan
  Start-ScheduledTask -TaskName $TaskName; Start-Sleep -Seconds 3
  $ok = $false
  try { if ((Invoke-WebRequest -UseBasicParsing -Uri ("http://localhost:$Port/api/rev") -TimeoutSec 5).StatusCode -eq 200) { $ok = $true } } catch {}
  $ips = Get-LanIPs
  Write-Host ""
  Write-Host "  ================================================================" -ForegroundColor Green
  Write-Host "   Auto-start installed - the server is always on from now." -ForegroundColor Green
  Write-Host "  ================================================================" -ForegroundColor Green
  Write-Host ""
  if ($ok) { Write-Host "   Running now and will restart on every reboot." -ForegroundColor Green }
  else     { Write-Host "   Task registered; if the app doesn't answer yet, reboot once." -ForegroundColor Yellow }
  Write-Host ""
  Write-Host "   Everyone opens (or use the desktop shortcut):" -ForegroundColor Cyan
  if ($ips.Count) { foreach ($ip in $ips) { Write-Host ("        http://" + $ip + ":" + $Port + "/") -ForegroundColor White } }
  else            { Write-Host "        http://<this-PC-IP>:$Port/" -ForegroundColor White }
  Write-Host ""
  Write-Host "   Sharing is ON. From now on, just open the dashboard normally -" -ForegroundColor Green
  Write-Host "   it will connect to the shared data by itself. You never run this again." -ForegroundColor Green
  Write-Host ""
  if ($ok) { try { Start-Process ("http://localhost:" + $Port + "/") } catch {} }   # open the dashboard now
  Read-Host 'Press Enter to close'; exit
}

# ---- Data helpers ----
function Get-Rev  { if (Test-Path $RevFile) { try { return [int](Get-Content $RevFile -Raw) } catch { return 0 } } return 0 }
function Set-Rev($n) { [System.IO.File]::WriteAllText($RevFile, "$n", $enc) }
function Read-Data { if (Test-Path $DataFile) { return [System.IO.File]::ReadAllText($DataFile, $enc) } return "" }
function Write-Data($s) {                            # atomic: temp then move
  $tmp = "$DataFile.tmp"
  [System.IO.File]::WriteAllText($tmp, $s, $enc)
  Move-Item -Force -LiteralPath $tmp -Destination $DataFile
}
function Backup-Data {                               # timestamped copy into backups\ (keep last 40)
  if (-not (Test-Path $DataFile)) { return }
  try {
    $bdir = Join-Path $PSScriptRoot "backups"
    if (-not (Test-Path $bdir)) { New-Item -ItemType Directory -Path $bdir -Force | Out-Null }
    $stamp = (Get-Date).ToString("yyyyMMdd-HHmmss")
    Copy-Item -LiteralPath $DataFile -Destination (Join-Path $bdir "ppcms-data-$stamp.json") -Force
    Get-ChildItem $bdir -Filter "ppcms-data-*.json" | Sort-Object LastWriteTime -Descending | Select-Object -Skip 40 | Remove-Item -Force -ErrorAction SilentlyContinue
  } catch {}
}

$mime = @{
  ".html"="text/html; charset=utf-8"; ".css"="text/css; charset=utf-8";
  ".js"="application/javascript; charset=utf-8"; ".json"="application/json; charset=utf-8";
  ".md"="text/plain; charset=utf-8"; ".svg"="image/svg+xml"; ".png"="image/png";
  ".jpg"="image/jpeg"; ".jpeg"="image/jpeg"; ".gif"="image/gif"; ".ico"="image/x-icon";
  ".wasm"="application/wasm"; ".gz"="application/gzip"; ".woff"="font/woff"; ".woff2"="font/woff2"
}

# ---- Start listening. If a LAN bind is blocked the first time, grant access once
#      (single UAC prompt) and retry; if that still fails, fall back to this-PC-only. ----
function New-Listener($bindHost) {
  $l = New-Object System.Net.HttpListener
  $l.Prefixes.Add("http://$bindHost`:$Port/")
  return $l
}
$listener = New-Listener $Bind
$started  = $false
try { $listener.Start(); $started = $true } catch {}

if (-not $started -and ($Bind -eq "+" -or $Bind -eq "*")) {
  Write-Host "First-time setup: allowing other PCs on the network to connect..." -ForegroundColor Cyan
  if (Test-Admin) {
    cmd /c "netsh http add urlacl url=http://+:$Port/ user=Everyone" 2>&1 | Out-Null
    cmd /c ('netsh advfirewall firewall add rule name="PPCMS ' + $Port + '" dir=in action=allow protocol=TCP localport=' + $Port) 2>&1 | Out-Null
  } else {
    try {
      Write-Host "  A Windows permission prompt will appear - click Yes (this is a one-time step)." -ForegroundColor Cyan
      $self = '"' + $PSCommandPath + '"'
      Start-Process powershell -Verb RunAs -Wait -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File',$self,'-Setup','-Port',"$Port")
    } catch { Write-Host "  (Permission was not granted - starting in this-PC-only mode.)" -ForegroundColor DarkYellow }
  }
  $listener = New-Listener $Bind
  try { $listener.Start(); $started = $true } catch {}
}

if (-not $started) {
  # Fall back to localhost so the host PC at least has a working app.
  try {
    $Bind = "localhost"
    $listener = New-Listener "localhost"
    $listener.Start(); $started = $true
    Write-Host "NOTE: Could not open the network address - running in this-PC-only mode." -ForegroundColor Yellow
    Write-Host "      (Other PCs won't be able to connect until network access is granted.)" -ForegroundColor Yellow
  } catch {
    Write-Host ""
    Write-Host "ERROR: Port $Port is already in use." -ForegroundColor Red
    Write-Host "The server may already be running in another window. Close it and try again," -ForegroundColor Yellow
    Write-Host "or pick a different port:  serve-pp.ps1 -Bind + -Port 8124" -ForegroundColor Yellow
    Write-Host ""
    Read-Host "Press Enter to close"
    exit 1
  }
}

Backup-Data                                            # snapshot on startup
$script:LastBackup = Get-Date

# ---- Friendly startup banner with the exact address to share ----
$lanIPs = Get-LanIPs
Write-Host ""
Write-Host "  ================================================================" -ForegroundColor Green
Write-Host "   Private Placement - shared server is RUNNING" -ForegroundColor Green
Write-Host "  ================================================================" -ForegroundColor Green
Write-Host ""
Write-Host "   On THIS PC, open:   http://localhost:$Port/"
if (($Bind -eq "+" -or $Bind -eq "*") -and $lanIPs.Count) {
  Write-Host ""
  Write-Host "   Everyone else on the office network opens:" -ForegroundColor Cyan
  foreach ($ip in $lanIPs) { Write-Host "        http://$ip`:$Port/" -ForegroundColor White }
  Write-Host ""
  Write-Host "   (Send that address to the team. It stays the same each day.)"
} elseif ($Bind -eq "+" -or $Bind -eq "*") {
  Write-Host "   Share this PC's address with the team:  http://<this-PC-IP>:$Port/"
}
$backDir = Join-Path $PSScriptRoot "backups"
$curRev  = Get-Rev
Write-Host ""
Write-Host "   Data file : $DataFile"
Write-Host "   Backups   : $backDir  (auto, keeps last 40)"
Write-Host "   Current revision: $curRev"
Write-Host ""
Write-Host "   Leave this window open. Close it (or press Ctrl+C) to stop the server." -ForegroundColor DarkGray
Write-Host ""

# Open the app on the host once, if asked.
if ($OpenBrowser) { try { Start-Process "http://localhost:$Port/" } catch {} }

function Send-Text($ctx, [int]$code, [string]$body, [string]$ctype, [hashtable]$headers) {
  $ctx.Response.StatusCode = $code
  if ($ctype) { $ctx.Response.ContentType = $ctype }
  $ctx.Response.Headers["Access-Control-Allow-Origin"]  = "*"
  $ctx.Response.Headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
  $ctx.Response.Headers["Access-Control-Allow-Headers"] = "Content-Type, X-Base-Rev"
  $ctx.Response.Headers["Access-Control-Expose-Headers"]= "X-Data-Rev"
  $ctx.Response.Headers["Cache-Control"]                = "no-store"
  if ($headers) { foreach ($k in $headers.Keys) { $ctx.Response.Headers[$k] = "$($headers[$k])" } }
  $bytes = $enc.GetBytes([string]$body)
  $ctx.Response.ContentLength64 = $bytes.Length
  if ($ctx.Request.HttpMethod -ne "HEAD") { $ctx.Response.OutputStream.Write($bytes, 0, $bytes.Length) }
  $ctx.Response.OutputStream.Close()
}

while ($listener.IsListening) {
  try {
    $ctx = $listener.GetContext()
    $ctx.Response.KeepAlive = $false
    $method = $ctx.Request.HttpMethod
    $path   = [System.Uri]::UnescapeDataString($ctx.Request.Url.AbsolutePath)

    if ($method -eq "OPTIONS") { Send-Text $ctx 204 "" $null $null; continue }

    # ---- Shared-data API ----
    if ($path -eq "/api/rev") {
      Send-Text $ctx 200 ("{""rev"":" + (Get-Rev) + "}") "application/json; charset=utf-8" $null
      continue
    }
    if ($path -eq "/api/data" -and ($method -eq "GET" -or $method -eq "HEAD")) {
      Send-Text $ctx 200 (Read-Data) "application/json; charset=utf-8" @{ "X-Data-Rev" = (Get-Rev) }
      continue
    }
    if ($path -eq "/api/data" -and $method -eq "POST") {
      $reader = New-Object System.IO.StreamReader($ctx.Request.InputStream, $ctx.Request.ContentEncoding)
      $body   = $reader.ReadToEnd(); $reader.Close()
      $cur    = Get-Rev
      $base   = 0; $h = $ctx.Request.Headers["X-Base-Rev"]; if ($h) { [void][int]::TryParse($h, [ref]$base) }
      if ($base -eq $cur) {                              # no one else changed it - accept
        Write-Data $body
        $new = $cur + 1; Set-Rev $new
        if (((Get-Date) - $script:LastBackup).TotalMinutes -ge 15) { Backup-Data; $script:LastBackup = Get-Date }
        Send-Text $ctx 200 ("{""ok"":true,""rev"":" + $new + "}") "application/json; charset=utf-8" @{ "X-Data-Rev" = $new }
      } else {                                           # conflict - return current state, client reloads
        Send-Text $ctx 409 (Read-Data) "application/json; charset=utf-8" @{ "X-Data-Rev" = $cur }
      }
      continue
    }

    # ---- Static files ----
    if ($path -eq "/") { $path = "/index.html" }
    $file = Join-Path $Root ($path.TrimStart("/"))
    if ((-not (Test-Path -LiteralPath $file -PathType Leaf)) -and ($path -like "/vendor/*")) {
      $alt = Join-Path (Split-Path $Root -Parent) ($path.TrimStart("/"))   # dev layout: vendor may sit one level up
      if (Test-Path -LiteralPath $alt -PathType Leaf) { $file = $alt }
    }
    if (Test-Path -LiteralPath $file -PathType Leaf) {
      $bytes = [System.IO.File]::ReadAllBytes($file)
      $ext = [System.IO.Path]::GetExtension($file).ToLower()
      if ($mime.ContainsKey($ext)) { $ctx.Response.ContentType = $mime[$ext] }
      $ctx.Response.Headers["Access-Control-Allow-Origin"] = "*"
      $ctx.Response.ContentLength64 = $bytes.Length
      if ($method -ne "HEAD") { $ctx.Response.OutputStream.Write($bytes, 0, $bytes.Length) }
      $ctx.Response.OutputStream.Close()
    } else {
      Send-Text $ctx 404 "Not found: $path" "text/plain; charset=utf-8" $null
    }
  } catch { try { $ctx.Response.OutputStream.Close() } catch {} }
}
