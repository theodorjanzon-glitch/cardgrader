<#
.SYNOPSIS
  Zero-install local web server for Card Grader (Windows PowerShell 5.1 or newer).

.DESCRIPTION
  Serves the .\webapp folder.

    http://localhost:<Port>           for using/testing the app on this PC
    https://<this-PC-IP>:<HttpsPort>  (with -Lan) so a phone on the same Wi-Fi can use its camera.
                                      Browsers only allow camera access on HTTPS pages, so a
                                      self-signed certificate is created on first run in .\.cert.
                                      Your phone shows a one-time "connection not private" warning
                                      that you have to accept (Advanced -> Proceed / Show details ->
                                      visit this website).

  Windows may ask whether PowerShell may accept connections on private networks - allow it,
  otherwise your phone cannot reach the server.

.EXAMPLE
  .\start.cmd                       (double-click: LAN + HTTPS mode for your phone)
  powershell -ExecutionPolicy Bypass -File serve.ps1 -Lan
  powershell -ExecutionPolicy Bypass -File serve.ps1 -Port 8080      (this PC only)
#>
[CmdletBinding()]
param(
  [int]$Port = 8080,
  [switch]$Lan,
  [int]$HttpsPort = 8443,
  [string]$BindAddress = '0.0.0.0',
  # Developer mode: enables POST /__save/<name>.stl (localhost only) used to export the jig STL files.
  [switch]$Dev
)

$ErrorActionPreference = 'Stop'
$Root = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot 'webapp'))
$StlDir = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot 'jig\stl'))

$Mime = @{
  '.html' = 'text/html; charset=utf-8'; '.htm' = 'text/html; charset=utf-8'
  '.js' = 'text/javascript; charset=utf-8'; '.mjs' = 'text/javascript; charset=utf-8'
  '.css' = 'text/css; charset=utf-8'; '.json' = 'application/json; charset=utf-8'
  '.webmanifest' = 'application/manifest+json; charset=utf-8'; '.svg' = 'image/svg+xml'
  '.png' = 'image/png'; '.jpg' = 'image/jpeg'; '.jpeg' = 'image/jpeg'; '.webp' = 'image/webp'
  '.ico' = 'image/x-icon'; '.stl' = 'model/stl'; '.txt' = 'text/plain; charset=utf-8'
  '.md' = 'text/markdown; charset=utf-8'; '.zip' = 'application/zip'
}
$Reasons = @{ 200 = 'OK'; 301 = 'Moved Permanently'; 400 = 'Bad Request'; 403 = 'Forbidden';
  404 = 'Not Found'; 405 = 'Method Not Allowed'; 413 = 'Payload Too Large'; 500 = 'Internal Server Error' }

function Get-LanIPs {
  $list = @()
  foreach ($nic in [System.Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces()) {
    if ($nic.OperationalStatus -ne 'Up' -or $nic.NetworkInterfaceType -eq 'Loopback') { continue }
    $props = $nic.GetIPProperties()
    $hasGateway = @($props.GatewayAddresses | Where-Object { $_.Address.ToString() -ne '0.0.0.0' }).Count -gt 0
    foreach ($ua in $props.UnicastAddresses) {
      $ip = $ua.Address
      if ($ip.AddressFamily -ne 'InterNetwork') { continue }
      $s = $ip.ToString()
      if ($s.StartsWith('169.254.') -or $s.StartsWith('127.')) { continue }
      $list += [pscustomobject]@{ IP = $s; Name = $nic.Name; Gateway = $hasGateway }
    }
  }
  # Interfaces with a default gateway (your real Wi-Fi / Ethernet) first.
  return @($list | Sort-Object -Property @{ Expression = 'Gateway'; Descending = $true }, IP)
}

# The certificate lives in your personal certificate store ("CardGrader local server"). It is NOT
# added to the trusted roots, which is why browsers show a warning. Remove it any time with:
#   Get-ChildItem Cert:\CurrentUser\My | ? FriendlyName -eq 'CardGrader local server' | Remove-Item
function Get-DevCertificate([string[]]$ips) {
  $name = 'CardGrader local server'
  $all = @(Get-ChildItem Cert:\CurrentUser\My | Where-Object { $_.FriendlyName -eq $name })
  foreach ($c in $all) {
    if (-not $c.HasPrivateKey -or $c.NotAfter -lt (Get-Date).AddDays(7)) { continue }
    $ext = $c.Extensions | Where-Object { $_.Oid.Value -eq '2.5.29.17' }
    $san = ''
    if ($ext) { $san = $ext.Format($false) }
    $missing = @($ips | Where-Object { $san -notmatch ('(^|[ =,])' + [regex]::Escape($_) + '($|[ ,])') })
    if ($missing.Count -eq 0) { return $c }
  }
  foreach ($c in $all) { Remove-Item -LiteralPath ('Cert:\CurrentUser\My\' + $c.Thumbprint) -ErrorAction SilentlyContinue }
  Write-Host 'Creating a self-signed HTTPS certificate for this PC (one time)...' -ForegroundColor Cyan
  $san = @('DNS=localhost', "DNS=$($env:COMPUTERNAME)", 'IPAddress=127.0.0.1') + ($ips | ForEach-Object { "IPAddress=$_" })
  return New-SelfSignedCertificate -Subject 'CN=CardGrader local server' -FriendlyName $name `
    -TextExtension @("2.5.29.17={text}$($san -join '&')") -CertStoreLocation 'Cert:\CurrentUser\My' `
    -KeyAlgorithm RSA -KeyLength 2048 -HashAlgorithm SHA256 -KeyExportPolicy NonExportable `
    -Provider 'Microsoft Enhanced RSA and AES Cryptographic Provider' -NotAfter (Get-Date).AddYears(2)
}

function Read-Request($stream) {
  $buf = New-Object byte[] 16384
  $ms = New-Object System.IO.MemoryStream
  $headerEnd = -1
  while ($headerEnd -lt 0) {
    $n = $stream.Read($buf, 0, $buf.Length)
    if ($n -le 0) { return $null }
    $ms.Write($buf, 0, $n)
    $headerEnd = [System.Text.Encoding]::ASCII.GetString($ms.ToArray()).IndexOf("`r`n`r`n")
    if ($headerEnd -lt 0 -and $ms.Length -gt 65536) { return $null }
  }
  $bytes = $ms.ToArray()
  $lines = [System.Text.Encoding]::ASCII.GetString($bytes, 0, $headerEnd) -split "`r`n"
  $first = $lines[0] -split ' '
  if ($first.Count -lt 2) { return $null }
  $headers = @{}
  for ($i = 1; $i -lt $lines.Count; $i++) {
    $k = $lines[$i].IndexOf(':')
    if ($k -gt 0) { $headers[$lines[$i].Substring(0, $k).Trim().ToLowerInvariant()] = $lines[$i].Substring($k + 1).Trim() }
  }
  $body = $null
  $len = 0
  if ($headers.ContainsKey('content-length')) { $len = [int64]$headers['content-length'] }
  if ($len -gt 64MB) { return @{ Method = $first[0]; Target = $first[1]; Headers = $headers; Body = $null; TooLarge = $true } }
  if ($len -gt 0) {
    $body = New-Object byte[] $len
    $have = $bytes.Length - ($headerEnd + 4)
    if ($have -gt 0) { [Array]::Copy($bytes, $headerEnd + 4, $body, 0, [Math]::Min($have, $len)) }
    $off = [Math]::Max(0, $have)
    while ($off -lt $len) {
      $n = $stream.Read($body, $off, $len - $off)
      if ($n -le 0) { throw 'Connection closed before the request body was complete' }
      $off += $n
    }
  }
  return @{ Method = $first[0]; Target = $first[1]; Headers = $headers; Body = $body; TooLarge = $false }
}

function New-Response([int]$status, [string]$type, [byte[]]$body, [string]$location = $null) {
  return @{ Status = $status; Type = $type; Body = $body; Location = $location }
}

function New-TextResponse([int]$status, [string]$text) {
  return New-Response $status 'text/plain; charset=utf-8' ([System.Text.Encoding]::UTF8.GetBytes($text))
}

function Get-Response($req, $client) {
  if ($req.TooLarge) { return New-TextResponse 413 'Payload too large' }
  $path = $req.Target.Split('?')[0]
  try { $path = [Uri]::UnescapeDataString($path) } catch { return New-TextResponse 400 'Bad path' }

  if ($req.Method -eq 'POST' -and $path.StartsWith('/__save/')) {
    if (-not $Dev) { return New-TextResponse 404 'Not found' }
    if (-not [System.Net.IPAddress]::IsLoopback($client.Client.RemoteEndPoint.Address)) { return New-TextResponse 403 'Forbidden' }
    $name = $path.Substring(8)
    if ($name -notmatch '^[A-Za-z0-9_\-\.]+\.stl$') { return New-TextResponse 400 'Only .stl file names are allowed' }
    if ($null -eq $req.Body) { return New-TextResponse 400 'Empty body' }
    New-Item -ItemType Directory -Force -Path $StlDir | Out-Null
    [System.IO.File]::WriteAllBytes((Join-Path $StlDir $name), $req.Body)
    return New-TextResponse 200 "saved $name ($($req.Body.Length) bytes)"
  }

  if ($req.Method -ne 'GET' -and $req.Method -ne 'HEAD') { return New-TextResponse 405 'Method not allowed' }
  if ($path.EndsWith('/')) { $path += 'index.html' }
  $rel = $path.TrimStart('/').Replace('/', '\')
  $full = [System.IO.Path]::GetFullPath((Join-Path $Root $rel))
  if (-not $full.StartsWith($Root, [StringComparison]::OrdinalIgnoreCase)) { return New-TextResponse 403 'Forbidden' }
  if (Test-Path -LiteralPath $full -PathType Container) { return New-Response 301 'text/plain' ([byte[]]@()) ($path + '/') }
  if (-not (Test-Path -LiteralPath $full -PathType Leaf)) { return New-TextResponse 404 "Not found: $path" }
  $ext = [System.IO.Path]::GetExtension($full).ToLowerInvariant()
  $type = $Mime[$ext]
  if (-not $type) { $type = 'application/octet-stream' }
  return New-Response 200 $type ([System.IO.File]::ReadAllBytes($full))
}

function Write-Response($stream, $req, $resp) {
  $len = 0
  if ($resp.Body) { $len = $resp.Body.Length }
  $sb = New-Object System.Text.StringBuilder
  [void]$sb.Append("HTTP/1.1 $($resp.Status) $($Reasons[$resp.Status])`r`n")
  [void]$sb.Append("Content-Type: $($resp.Type)`r`nContent-Length: $len`r`n")
  [void]$sb.Append("Cache-Control: no-store`r`nConnection: close`r`nX-Content-Type-Options: nosniff`r`n")
  if ($resp.Location) { [void]$sb.Append("Location: $($resp.Location)`r`n") }
  [void]$sb.Append("`r`n")
  $hb = [System.Text.Encoding]::ASCII.GetBytes($sb.ToString())
  $stream.Write($hb, 0, $hb.Length)
  if ($req.Method -ne 'HEAD' -and $len -gt 0) { $stream.Write($resp.Body, 0, $len) }
  $stream.Flush()
}

function Invoke-Client($client, [bool]$tls) {
  $stream = $null
  try {
    $client.NoDelay = $true
    $client.ReceiveTimeout = 5000
    $client.SendTimeout = 20000
    $stream = $client.GetStream()
    if ($tls) {
      $ssl = New-Object System.Net.Security.SslStream($stream, $false)
      $ssl.AuthenticateAsServer($script:Cert, $false, [System.Security.Authentication.SslProtocols]::Tls12, $false)
      $stream = $ssl
    }
    $req = Read-Request $stream
    if ($null -eq $req) { return }
    $resp = Get-Response $req $client
    Write-Response $stream $req $resp
    $color = 'DarkGray'
    if ($resp.Status -ge 400) { $color = 'Yellow' }
    Write-Host ("{0} {1,-4} {2} -> {3}" -f (Get-Date -Format 'HH:mm:ss'), $req.Method, $req.Target, $resp.Status) -ForegroundColor $color
  } catch {
    $msg = $_.Exception.Message
    if ($_.Exception.InnerException) { $msg = $_.Exception.InnerException.Message }
    if ($msg -notmatch 'forcibly closed|aborted|timed out|period of time|unexpected packet|EOF|0 bytes') {
      Write-Host "  ! $msg" -ForegroundColor DarkYellow
    }
  } finally {
    if ($stream) { try { $stream.Dispose() } catch {} }
    try { $client.Close() } catch {}
  }
}

if (-not (Test-Path -LiteralPath (Join-Path $Root 'index.html'))) {
  throw "Cannot find webapp\index.html next to serve.ps1 (looked in $Root)."
}

$listeners = New-Object System.Collections.ArrayList
$http = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, $Port)
$http.Start()
[void]$listeners.Add(@{ L = $http; Tls = $false })

$lanIPs = @()
if ($Lan) {
  $lanIPs = Get-LanIPs
  $script:Cert = Get-DevCertificate @($lanIPs | ForEach-Object { $_.IP })
  $https = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Parse($BindAddress), $HttpsPort)
  $https.Start()
  [void]$listeners.Add(@{ L = $https; Tls = $true })
}

Write-Host ''
Write-Host '  Card Grader is running' -ForegroundColor Green
Write-Host "  On this PC:   http://localhost:$Port/"
if ($Lan) {
  if ($lanIPs.Count -eq 0) { Write-Host '  (No network address found - is Wi-Fi/Ethernet connected?)' -ForegroundColor Yellow }
  $firstLan = $true
  foreach ($ip in $lanIPs) {
    $label = '  On phone:     '
    if (-not $firstLan) { $label = '  or try:       ' }
    Write-Host ("$label" + "https://$($ip.IP):$HttpsPort/   ($($ip.Name))") -ForegroundColor Cyan
    $firstLan = $false
  }
  Write-Host '  Phone and PC must be on the same Wi-Fi. Accept the certificate warning once on the phone.'
} else {
  Write-Host '  Tip: run with -Lan (or double-click start.cmd) to open it on your phone.' -ForegroundColor DarkGray
}
if ($Dev) { Write-Host '  Dev mode: POST /__save/<name>.stl enabled (localhost only)' -ForegroundColor DarkGray }
Write-Host '  Press Ctrl+C to stop.'
Write-Host ''

# Single-threaded event loop. Connections are only handled once the browser has sent data, so idle
# "pre-connect" sockets that browsers open speculatively can never stall the server.
$waiting = New-Object System.Collections.ArrayList
try {
  while ($true) {
    $busy = $false
    foreach ($entry in $listeners) {
      while ($entry.L.Pending()) {
        $c = $entry.L.AcceptTcpClient()
        [void]$waiting.Add(@{ C = $c; Tls = $entry.Tls; Since = [DateTime]::UtcNow })
        $busy = $true
      }
    }
    for ($i = $waiting.Count - 1; $i -ge 0; $i--) {
      $w = $waiting[$i]
      $ready = $false
      try { $ready = $w.C.Available -gt 0 } catch { $ready = $false }
      if ($ready) {
        $waiting.RemoveAt($i)
        Invoke-Client $w.C $w.Tls
        $busy = $true
      } elseif (([DateTime]::UtcNow - $w.Since).TotalSeconds -gt 20 -or -not $w.C.Connected) {
        $waiting.RemoveAt($i)
        try { $w.C.Close() } catch {}
      }
    }
    if (-not $busy) { Start-Sleep -Milliseconds 8 }
  }
} finally {
  foreach ($entry in $listeners) { try { $entry.L.Stop() } catch {} }
  foreach ($w in $waiting) { try { $w.C.Close() } catch {} }
}
