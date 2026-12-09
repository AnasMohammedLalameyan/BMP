# =============================================================================
#  Board Meeting Management System - shared LAN server
# -----------------------------------------------------------------------------
#  Serves the app AND stores ONE shared copy of the data, so every user on the
#  network sees the same clients / meetings / drafts and each other's changes.
#
#  Run this on ONE always-on machine (e.g. the file server). Everyone else just
#  opens the URL it prints - no install needed (uses built-in Windows PowerShell).
#
#  USAGE (from this folder):
#     # Local test (only this PC):
#     powershell -ExecutionPolicy Bypass -File .\serve-bm.ps1
#
#     # Share on the network (run PowerShell AS ADMINISTRATOR the first time so
#     # Windows allows binding to all network cards):
#     powershell -ExecutionPolicy Bypass -File .\serve-bm.ps1 -Bind + -Port 8787
#
#  Then other users open:   http://<this-PC-IP>:8787/
#  (find the IP with `ipconfig`; e.g. http://192.168.20.2:8787/)
#
#  The shared data is kept in  bmms-data.json  next to this script (override with
#  -DataFile). Back that file up like any firm document.
# =============================================================================
param(
  [int]    $Port     = 8787,
  [string] $Bind     = "localhost",                            # use "+" to share on the LAN (needs admin)
  [string] $Root     = (Split-Path $PSScriptRoot -Parent),     # parent holds index.html; app.js/vendor live under "supporting files/"
  [string] $DataFile = (Join-Path $PSScriptRoot "bmms-data.json")  # shared data stays next to this script
)
$ErrorActionPreference = "Stop"
$RevFile = "$DataFile.rev"
$enc     = New-Object System.Text.UTF8Encoding($false)

function Get-Rev  { if (Test-Path $RevFile) { try { return [int](Get-Content $RevFile -Raw) } catch { return 0 } } return 0 }
function Set-Rev($n) { [System.IO.File]::WriteAllText($RevFile, "$n", $enc) }
function Read-Data { if (Test-Path $DataFile) { return [System.IO.File]::ReadAllText($DataFile, $enc) } return "" }
function Write-Data($s) {                            # atomic: temp then move
  $tmp = "$DataFile.tmp"
  [System.IO.File]::WriteAllText($tmp, $s, $enc)
  Move-Item -Force -LiteralPath $tmp -Destination $DataFile
}

$mime = @{
  ".html"="text/html; charset=utf-8"; ".css"="text/css; charset=utf-8";
  ".js"="application/javascript; charset=utf-8"; ".json"="application/json; charset=utf-8";
  ".md"="text/plain; charset=utf-8"; ".svg"="image/svg+xml"; ".png"="image/png";
  ".jpg"="image/jpeg"; ".jpeg"="image/jpeg"; ".gif"="image/gif"; ".ico"="image/x-icon";
  ".wasm"="application/wasm"; ".gz"="application/gzip"; ".woff"="font/woff"; ".woff2"="font/woff2"
}

$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add("http://$Bind`:$Port/")
try { $listener.Start() }
catch {
  Write-Host "ERROR: could not start on http://$Bind`:$Port/" -ForegroundColor Red
  if ($Bind -eq "+") {
    Write-Host "To share on the network, either run this PowerShell window AS ADMINISTRATOR," -ForegroundColor Yellow
    Write-Host "or grant the URL once (admin, one time):" -ForegroundColor Yellow
    Write-Host "   netsh http add urlacl url=http://+:$Port/ user=Everyone" -ForegroundColor Yellow
    Write-Host "and allow it through the firewall:" -ForegroundColor Yellow
    Write-Host "   netsh advfirewall firewall add rule name=`"BMMS $Port`" dir=in action=allow protocol=TCP localport=$Port" -ForegroundColor Yellow
  }
  throw
}
Write-Host "Board Meeting server running."             -ForegroundColor Green
Write-Host "  Serving : $Root"
Write-Host "  Data    : $DataFile  (rev $(Get-Rev))"
if ($Bind -eq "+") { Write-Host "  Open    : http://<this-PC-IP>:$Port/   (e.g. http://192.168.20.2:$Port/)" }
else               { Write-Host "  Open    : http://localhost:$Port/" }
Write-Host "Press Ctrl+C to stop."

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
      $alt = Join-Path (Split-Path $Root -Parent) ($path.TrimStart("/"))   # dev layout: vendor sits one level up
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
