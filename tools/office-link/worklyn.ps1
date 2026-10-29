<#
.SYNOPSIS
  Worklyn Link — oddiy o‘rnatish + ulash (irm | iex).

.EXAMPLE
  irm https://raw.githubusercontent.com/Unknown0223/HR_HUB/main/tools/office-link/worklyn.ps1 | iex
#>

# irm|iex: param faqat scriptblock ichida (top-level #Requires/#param YO‘Q).
& {
param(
  [ValidateSet("install", "connect", "sync", "status", "logs", "all", "help")]
  [string]$Command = "all",
  [string]$Silka = "",
  [string]$AdminParol = "",
  [string]$Location = "",
  [string]$Tenant = "",
  [switch]$Force,
  [switch]$FailedOnly,
  [switch]$Clock,
  [switch]$NoQueue,
  [string]$InstallDir = "",
  [string]$Repo = "Unknown0223/HR_HUB",
  [string]$Branch = "main"
)

$ErrorActionPreference = "Stop"
$Dest = if ($InstallDir) { $InstallDir } else { Join-Path $env:LOCALAPPDATA "Programs\HRHUB-Link" }
$BinDir = Join-Path $env:LOCALAPPDATA "HRHUB-Link\bin"
$ZipUrl = "https://github.com/$Repo/raw/$Branch/apps/api/assets/office-link/HRHUB-Link-portable.zip"
$CacheZip = Join-Path $env:TEMP "HRHUB-Link-portable.zip"

function Say([string]$m, [string]$c = "Cyan") { Write-Host $m -ForegroundColor $c }
function Ok([string]$m) { Write-Host "  OK  $m" -ForegroundColor Green }
function Warn([string]$m) { Write-Host "  !   $m" -ForegroundColor Yellow }
function Err([string]$m) { Write-Host "  XATO $m" -ForegroundColor Red }

function Get-Python([string]$root) {
  foreach ($p in @(
    (Join-Path $root "runtime\python\python.exe"),
    (Join-Path $root "runtime\python\pythonw.exe")
  )) { if (Test-Path $p) { return $p } }
  $c = Get-Command python -EA SilentlyContinue
  if ($c) { return $c.Source }
  return $null
}

function Install-Shim([string]$root) {
  New-Item -ItemType Directory -Force -Path $BinDir | Out-Null
  @"
@echo off
powershell -NoProfile -ExecutionPolicy Bypass -File "$root\worklyn.ps1" %*
"@ | Set-Content (Join-Path $BinDir "worklyn.cmd") -Encoding ASCII
  $up = [Environment]::GetEnvironmentVariable("Path", "User")
  if (-not $up) { $up = "" }
  $parts = @($up -split ";" | Where-Object { $_ -and $_.Trim() })
  if ($parts -notcontains $BinDir) {
    [Environment]::SetEnvironmentVariable("Path", (($parts + $BinDir) -join ";"), "User")
    $env:Path = "$BinDir;$env:Path"
  }
  Ok "worklyn buyrug'i tayyor"
}

function Download-Zip {
  # Kesh: allaqachon yuklangan katta zip bo‘lsa — qayta yuklamaymiz
  if ((Test-Path $CacheZip) -and (Get-Item $CacheZip).Length -gt 20MB) {
    Ok ("Keshdan: {0:N0} MB" -f ((Get-Item $CacheZip).Length / 1MB))
    return $CacheZip
  }
  Say "Yuklanmoqda (~50 MB, bir marta)…"
  Say "  $ZipUrl" "DarkGray"
  # curl — tezroq va progress ko‘rinadi (Windows 10+).
  $curl = Get-Command curl.exe -EA SilentlyContinue
  if ($curl) {
    & curl.exe -L --fail --retry 3 --retry-delay 2 -o $CacheZip --progress-bar $ZipUrl
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path $CacheZip)) {
      throw "curl yuklab bo‘lmadi (kod $LASTEXITCODE)"
    }
  } else {
    # Fallback: BITS yoki IWR
    try {
      Start-BitsTransfer -Source $ZipUrl -Destination $CacheZip -ErrorAction Stop
    } catch {
      Invoke-WebRequest -Uri $ZipUrl -OutFile $CacheZip -UseBasicParsing -TimeoutSec 900
    }
  }
  if (-not (Test-Path $CacheZip) -or (Get-Item $CacheZip).Length -lt 5MB) {
    throw "Zip yuklanmadi yoki juda kichik"
  }
  Ok ("Yuklandi: {0:N0} MB" -f ((Get-Item $CacheZip).Length / 1MB))
  return $CacheZip
}

function Install-Package {
  Say ""
  Say "=== Worklyn Link — o‘rnatish ==="
  Say "Papka: $Dest"

  # Allaqachon o‘rnatilgan bo‘lsa — faqat nozik skriptlarni yangilaymiz (tez)
  $cli = Join-Path $Dest "office_link_cli.py"
  $app = Join-Path $Dest "office_link_app.py"
  if ((Test-Path $app) -and (Test-Path (Join-Path $Dest "runtime\python\python.exe"))) {
    Say "Paket bor — faqat CLI yangilanadi…" "DarkGray"
    foreach ($f in @("worklyn.ps1", "office_link_cli.py", "face_sync.py", "link_diag.py")) {
      try {
        $u = "https://raw.githubusercontent.com/$Repo/$Branch/tools/office-link/$f"
        Invoke-WebRequest -Uri $u -OutFile (Join-Path $Dest $f) -UseBasicParsing -TimeoutSec 60
      } catch { }
    }
    Install-Shim $Dest
    Ok "Yangilandi (to‘liq qayta yuklash shart emas)"
    return $Dest
  }

  $zip = Download-Zip
  $tmp = Join-Path $env:TEMP ("wl-" + [guid]::NewGuid().ToString("n"))
  New-Item -ItemType Directory -Force -Path $tmp | Out-Null
  Say "Ochilmoqda…"
  Expand-Archive -Path $zip -DestinationPath $tmp -Force

  $payload = $tmp
  if (Test-Path (Join-Path $tmp "HRHUB-Link\office_link_app.py")) {
    $payload = Join-Path $tmp "HRHUB-Link"
  } elseif (-not (Test-Path (Join-Path $tmp "office_link_app.py"))) {
    $hit = Get-ChildItem $tmp -Recurse -Filter "office_link_app.py" -EA SilentlyContinue | Select-Object -First 1
    if ($hit) { $payload = $hit.Directory.FullName }
  }
  if (-not (Test-Path (Join-Path $payload "office_link_app.py"))) {
    throw "Paket buzilgan — office_link_app.py yo‘q"
  }

  # Eng yangi CLI (kichik fayllar)
  foreach ($f in @("worklyn.ps1", "office_link_cli.py", "face_sync.py", "link_diag.py")) {
    try {
      $u = "https://raw.githubusercontent.com/$Repo/$Branch/tools/office-link/$f"
      Invoke-WebRequest -Uri $u -OutFile (Join-Path $payload $f) -UseBasicParsing -TimeoutSec 60
    } catch { }
  }

  $dataBackup = $null
  if (Test-Path (Join-Path $Dest "data")) {
    $dataBackup = Join-Path $tmp "data-bak"
    Copy-Item (Join-Path $Dest "data") $dataBackup -Recurse -Force
  }
  New-Item -ItemType Directory -Force -Path $Dest | Out-Null
  Get-ChildItem $Dest -Force -EA SilentlyContinue | Where-Object { $_.Name -ne "data" } | ForEach-Object {
    Remove-Item $_.FullName -Recurse -Force -EA SilentlyContinue
  }
  Copy-Item (Join-Path $payload "*") $Dest -Recurse -Force
  if ($dataBackup) {
    New-Item -ItemType Directory -Force -Path (Join-Path $Dest "data") | Out-Null
    Copy-Item (Join-Path $dataBackup "*") (Join-Path $Dest "data") -Recurse -Force -EA SilentlyContinue
  }
  Remove-Item $tmp -Recurse -Force -EA SilentlyContinue
  Install-Shim $Dest
  Ok "O‘rnatildi: $Dest"
  return $Dest
}

function Invoke-Cli([string]$root, [string]$cmd) {
  $py = Get-Python $root
  if (-not $py) { throw "Python topilmadi — worklyn install" }
  $cli = Join-Path $root "office_link_cli.py"
  if (-not (Test-Path $cli)) { throw "office_link_cli.py yo‘q" }
  $a = @($cli, $cmd, "--root", $root)
  if ($cmd -eq "connect") {
    Say "`n=== Ulash: silka → parol → lokatsiya ==="
    if ($Silka) { $a += @("--silka", $Silka) }
    if ($AdminParol) { $a += @("--admin-parol", $AdminParol) }
    if ($Location) { $a += @("--location", $Location) }
    if ($Tenant) { $a += @("--tenant", $Tenant) }
  } elseif ($cmd -eq "sync") {
    Say "`n=== Sinhron ==="
    if ($Force) { $a += "--force" }
    if ($FailedOnly) { $a += "--failed-only" }
    if ($Clock) { $a += "--clock" }
    if ($NoQueue) { $a += "--no-queue" }
  }
  & $py @a
  return $LASTEXITCODE
}

if ($Command -eq "help") {
  @"
worklyn — oddiy o‘rnatish

  irm https://raw.githubusercontent.com/Unknown0223/HR_HUB/main/tools/office-link/worklyn.ps1 | iex

  worklyn
  worklyn connect | sync | status | logs | install

Birinchi marta ~50 MB bir marta yuklanadi (kesh: %TEMP%). Keyin tez.
Ulashdan keyin Webda «Подтвердить привязку» + bildirishnoma keladi.
"@ | Write-Host
  return
}

try {
  $root = $Dest
  $need = ($Command -in @("install", "all")) -or -not (Test-Path (Join-Path $Dest "office_link_app.py"))
  if ($need) { $root = Install-Package }
  else { Install-Shim $Dest }

  if ($Command -eq "install") {
    Ok "Tayyor. Keyin: worklyn   yoki   worklyn connect"
    return
  }

  $cmd = switch ($Command) {
    "sync" { "sync" }
    "status" { "status" }
    "logs" { "logs" }
    default { "connect" }
  }
  $code = Invoke-Cli $root $cmd
  if ($code -and $code -ne 0) { exit $code }
} catch {
  Err $_.Exception.Message
  exit 1
}
} @args
