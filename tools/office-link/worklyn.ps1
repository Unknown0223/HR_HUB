# Worklyn Link — terminal bootstrap (iex | -File | worklyn.cmd)
# Manual $args parse: `& { param } @args` breaks -Silka/-AdminParol under -File.

$ErrorActionPreference = "Stop"

$Action = "all"
$Silka = ""
$AdminParol = ""
$Location = ""
$Tenant = ""
$Force = $false
$FailedOnly = $false
$Clock = $false
$NoQueue = $false
$InstallDir = ""
$Repo = "Unknown0223/HR_HUB"
$Branch = "main"

function Take-Value([object[]]$argv, [ref]$i) {
  # cmd %* often strips quotes → "Toshkent Office salom" becomes 3 tokens
  $i.Value++
  $parts = New-Object System.Collections.Generic.List[string]
  while ($i.Value -lt $argv.Count) {
    $t = [string]$argv[$i.Value]
    if ($t -match '^-') { break }
    $parts.Add($t)
    $i.Value++
  }
  return ($parts -join " ").Trim()
}

$argv = @($args)
$i = 0
while ($i -lt $argv.Count) {
  $tok = [string]$argv[$i]
  switch -Regex ($tok) {
    '^(?i)(install|connect|sync|status|logs|all|help)$' {
      $Action = $tok.ToLower(); $i++; continue
    }
    '^(?i)-Action$' { $Action = (Take-Value $argv ([ref]$i)).ToLower(); continue }
    '^(?i)-Command$' { $Action = (Take-Value $argv ([ref]$i)).ToLower(); continue }
    '^(?i)-Silka$' { $Silka = Take-Value $argv ([ref]$i); continue }
    '^(?i)-AdminParol$' { $AdminParol = Take-Value $argv ([ref]$i); continue }
    '^(?i)-Location$' { $Location = Take-Value $argv ([ref]$i); continue }
    '^(?i)-Tenant$' { $Tenant = Take-Value $argv ([ref]$i); continue }
    '^(?i)-InstallDir$' { $InstallDir = Take-Value $argv ([ref]$i); continue }
    '^(?i)-Repo$' { $Repo = Take-Value $argv ([ref]$i); continue }
    '^(?i)-Branch$' { $Branch = Take-Value $argv ([ref]$i); continue }
    '^(?i)-Force$' { $Force = $true; $i++; continue }
    '^(?i)-FailedOnly$' { $FailedOnly = $true; $i++; continue }
    '^(?i)-Clock$' { $Clock = $true; $i++; continue }
    '^(?i)-NoQueue$' { $NoQueue = $true; $i++; continue }
    default { $i++ }
  }
}

$Dest = if ($InstallDir) { $InstallDir } else { Join-Path $env:LOCALAPPDATA "HRHUB-Link" }
$BinDir = Join-Path $env:LOCALAPPDATA "HRHUB-Link\bin"
$CliZipUrl = "https://github.com/$Repo/raw/$Branch/apps/api/assets/office-link/HRHUB-Link-CLI.zip"
$CacheZip = Join-Path $env:TEMP "HRHUB-Link-CLI.zip"
$PyEmbedUrl = "https://www.python.org/ftp/python/3.12.10/python-3.12.10-embed-amd64.zip"
$GetPipUrl = "https://bootstrap.pypa.io/get-pip.py"

function Say([string]$m, [string]$c = "Cyan") { Write-Host $m -ForegroundColor $c }
function Ok([string]$m) { Write-Host "  OK  $m" -ForegroundColor Green }
function Warn([string]$m) { Write-Host "  !   $m" -ForegroundColor Yellow }
function Err([string]$m) { Write-Host "  XATO $m" -ForegroundColor Red }

function Get-SystemPython {
  $candidates = @()
  # Prefer known installs over WindowsApps python stub (breaks nested -File)
  foreach ($p in @(
    "$env:LOCALAPPDATA\Programs\Python\Python312\python.exe",
    "$env:LOCALAPPDATA\Programs\Python\Python313\python.exe",
    "$env:ProgramFiles\Python312\python.exe",
    "$env:ProgramFiles\Python311\python.exe"
  )) {
    if ($p -and (Test-Path $p)) { $candidates += @{ Exe = $p; Args = @() } }
  }
  $pyCmd = Get-Command python -EA SilentlyContinue
  if ($pyCmd -and $pyCmd.Source -notmatch 'WindowsApps') {
    $candidates += @{ Exe = $pyCmd.Source; Args = @() }
  }
  $launcher = Get-Command py -EA SilentlyContinue
  if ($launcher -and $launcher.Source -notmatch 'WindowsApps') {
    $candidates += @{ Exe = $launcher.Source; Args = @("-3.12") }
    $candidates += @{ Exe = $launcher.Source; Args = @("-3") }
  }
  foreach ($c in $candidates) {
    try {
      $out = & $c.Exe @($c.Args + @("-c", "import sys; assert sys.version_info[:2] >= (3, 10); print(sys.executable)")) 2>$null
      $exe = ($out | Select-Object -Last 1)
      if ($LASTEXITCODE -eq 0 -and $exe) {
        $path = $exe.ToString().Trim()
        if ($path -and $path -notmatch 'WindowsApps' -and (Test-Path $path)) { return $path }
      }
    } catch { }
  }
  return $null
}

function Get-Python([string]$root) {
  $sysPy = Get-SystemPython
  if ($sysPy) { return $sysPy }
  foreach ($p in @(
    (Join-Path $root "runtime\python\python.exe"),
    (Join-Path $env:LOCALAPPDATA "Programs\HRHUB-Link\runtime\python\python.exe")
  )) { if (Test-Path $p) { return $p } }
  return $null
}

function Install-Shim([string]$root) {
  New-Item -ItemType Directory -Force -Path $BinDir | Out-Null
  $ps1 = Join-Path $root "worklyn.ps1"
  # %* keeps args; use -File so console IO stays attached for python input()
  @"
@echo off
setlocal
powershell -NoProfile -ExecutionPolicy Bypass -File "$ps1" %*
exit /b %ERRORLEVEL%
"@ | Set-Content (Join-Path $BinDir "worklyn.cmd") -Encoding ASCII
  $up = [Environment]::GetEnvironmentVariable("Path", "User")
  if (-not $up) { $up = "" }
  $parts = @($up -split ";" | Where-Object { $_ -and $_.Trim() })
  if ($parts -notcontains $BinDir) {
    [Environment]::SetEnvironmentVariable("Path", (($parts + $BinDir) -join ";"), "User")
    $env:Path = "$BinDir;$env:Path"
  }
  Ok "worklyn buyrugi tayyor"
}

function Download-File([string]$url, [string]$out, [string]$label) {
  Say "Yuklanmoqda: $label" "DarkGray"
  Say "  $url" "DarkGray"
  $curl = Get-Command curl.exe -EA SilentlyContinue
  if ($curl) {
    & curl.exe -L --fail --retry 3 --retry-delay 1 -o $out --progress-bar $url
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path $out)) {
      throw "Yuklab bolmadi: $label (kod $LASTEXITCODE)"
    }
  } else {
    Invoke-WebRequest -Uri $url -OutFile $out -UseBasicParsing -TimeoutSec 300
  }
}

function Ensure-EmbedPython([string]$root) {
  $pyDir = Join-Path $root "runtime\python"
  $pyExe = Join-Path $pyDir "python.exe"
  if (Test-Path $pyExe) { return $pyExe }

  Say "Tizimda Python yoq — engil embed (~12 MB) yuklanadi..."
  $rt = Join-Path $root "runtime"
  New-Item -ItemType Directory -Force -Path $rt | Out-Null
  $z = Join-Path $env:TEMP "python-embed-worklyn.zip"
  Download-File $PyEmbedUrl $z "Python embed"
  if (Test-Path $pyDir) { Remove-Item $pyDir -Recurse -Force -EA SilentlyContinue }
  New-Item -ItemType Directory -Force -Path $pyDir | Out-Null
  Expand-Archive -Path $z -DestinationPath $pyDir -Force
  Remove-Item $z -Force -EA SilentlyContinue

  $pth = Get-ChildItem $pyDir -Filter "python*._pth" | Select-Object -First 1
  if ($pth) {
    Set-Content $pth.FullName -Value "python312.zip`r`n.`r`nLib\site-packages`r`nimport site`r`n" -Encoding ASCII
  }
  $getPip = Join-Path $rt "get-pip.py"
  Download-File $GetPipUrl $getPip "get-pip"
  & $pyExe $getPip --no-warn-script-location 2>&1 | Out-Null
  Remove-Item $getPip -Force -EA SilentlyContinue
  if (-not (Test-Path $pyExe)) { throw "Python embed o‘rnatilmadi" }
  Ok "Python embed tayyor"
  return $pyExe
}

function Ensure-Deps([string]$py, [string]$root) {
  $prev = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    $probe = & $py -c "import httpx,PIL; print('ok')" 2>$null
    if (($probe | Out-String).Trim() -eq "ok") { Ok "Kutubxonalar bor (httpx, Pillow)"; return }
    Say "Kerakli kutubxonalar (httpx, Pillow)..."
    $req = Join-Path $root "requirements-cli.txt"
    if (Test-Path $req) {
      & $py -m pip install --disable-pip-version-check -q -r $req 2>&1 | Out-Null
    } else {
      & $py -m pip install --disable-pip-version-check -q "httpx>=0.27" "Pillow>=10" 2>&1 | Out-Null
    }
    if ($LASTEXITCODE -ne 0) { throw "pip install muvaffaqiyatsiz" }
    $probe2 = & $py -c "import httpx,PIL; print('ok')" 2>$null
    if (($probe2 | Out-String).Trim() -ne "ok") { throw "httpx/Pillow import tekshiruvi yiqildi" }
    Ok "Kutubxonalar o‘rnatildi"
  } finally {
    $ErrorActionPreference = $prev
  }
}

function Install-Package {
  Say ""
  Say "=== Worklyn Link (terminal, yengil) ==="
  Say "Papka: $Dest"

  New-Item -ItemType Directory -Force -Path $Dest | Out-Null
  New-Item -ItemType Directory -Force -Path (Join-Path $Dest "data") | Out-Null
  New-Item -ItemType Directory -Force -Path (Join-Path $Dest "runtime") | Out-Null

  $cli = Join-Path $Dest "office_link_cli.py"
  if (Test-Path $cli) {
    Say "Skriptlar bor — yangilanmoqda..." "DarkGray"
  }

  if ((Test-Path $CacheZip) -and (Get-Item $CacheZip).Length -gt 10KB -and (Get-Item $CacheZip).Length -lt 5MB) {
    Ok ("Kesh: {0:N0} KB" -f ((Get-Item $CacheZip).Length / 1KB))
  } else {
    Download-File $CliZipUrl $CacheZip "CLI paket (~100 KB)"
  }
  if (-not (Test-Path $CacheZip) -or (Get-Item $CacheZip).Length -lt 5KB) {
    throw "CLI zip yuklanmadi"
  }
  Ok ("CLI zip: {0:N0} KB" -f ((Get-Item $CacheZip).Length / 1KB))

  $tmp = Join-Path $env:TEMP ("wl-cli-" + [guid]::NewGuid().ToString("n"))
  New-Item -ItemType Directory -Force -Path $tmp | Out-Null
  Expand-Archive -Path $CacheZip -DestinationPath $tmp -Force
  $payload = $tmp
  if (Test-Path (Join-Path $tmp "HRHUB-Link\office_link_cli.py")) {
    $payload = Join-Path $tmp "HRHUB-Link"
  } elseif (-not (Test-Path (Join-Path $tmp "office_link_cli.py"))) {
    $hit = Get-ChildItem $tmp -Recurse -Filter "office_link_cli.py" -EA SilentlyContinue | Select-Object -First 1
    if ($hit) { $payload = $hit.Directory.FullName }
  }
  if (-not (Test-Path (Join-Path $payload "office_link_cli.py"))) {
    throw "CLI paket buzilgan"
  }

  Get-ChildItem $payload -Force | ForEach-Object {
    Copy-Item $_.FullName $Dest -Recurse -Force
  }
  Remove-Item $tmp -Recurse -Force -EA SilentlyContinue

  $py = Get-Python $Dest
  if (-not $py) { $py = Ensure-EmbedPython $Dest }
  else { Ok "Python: $py" }
  Ensure-Deps $py $Dest

  $cf = Join-Path $Dest "runtime\cloudflared.exe"
  if (Test-Path $cf) {
    Ok ("Tunnel dasturi bor ({0:N0} MB) — qayta yuklanmaydi" -f ((Get-Item $cf).Length / 1MB))
  } else {
    Warn "Tunnel (cloudflared) connect paytida bir marta yuklanadi (~50 MB)"
  }

  Install-Shim $Dest
  Ok "Tayyor (yengil CLI)"
  return $Dest
}

function Invoke-Cli([string]$root, [string]$cmd) {
  $py = Get-Python $root
  if (-not $py) { throw "Python topilmadi — worklyn install" }
  $cli = Join-Path $root "office_link_cli.py"
  if (-not (Test-Path $cli)) { throw "office_link_cli.py yoq — worklyn install" }
  $a = @($cli, $cmd, "--root", $root)
  if ($cmd -eq "connect") {
    Say ""
    Say "=== Ulash: silka -> parol -> lokatsiya ==="
    if ($Silka) { $a += @("--silka", $Silka); Say "  Silka: $Silka" "DarkGray" }
    if ($AdminParol) { $a += @("--admin-parol", $AdminParol); Say "  Parol: ****" "DarkGray" }
    if ($Location) { $a += @("--location", $Location); Say "  Lokatsiya: $Location" "DarkGray" }
    if ($Tenant) { $a += @("--tenant", $Tenant) }
  } elseif ($cmd -eq "sync") {
    Say ""
    Say "=== Sinhron ==="
    if ($Force) { $a += "--force" }
    if ($FailedOnly) { $a += "--failed-only" }
    if ($Clock) { $a += "--clock" }
    if ($NoQueue) { $a += "--no-queue" }
  }
  $prev = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    $env:PYTHONIOENCODING = "utf-8"
    $env:PYTHONUTF8 = "1"
    if ($cmd -eq "connect") {
      # Write a .bat and run it: reliable console IO + quoting under -File/cmd.
      $bat = Join-Path $env:TEMP "worklyn-run.bat"
      $quoted = foreach ($x in $a) {
        '"' + (([string]$x) -replace '"', '""') + '"'
      }
      $pyQuoted = '"' + ($py -replace '"', '""') + '"'
      @(
        "@echo off"
        "set PYTHONIOENCODING=utf-8"
        "set PYTHONUTF8=1"
        "$pyQuoted $($quoted -join ' ')"
        "exit /b %ERRORLEVEL%"
      ) | Set-Content -Path $bat -Encoding ASCII
      $p = Start-Process -FilePath "cmd.exe" -ArgumentList @("/c", "`"$bat`"") -NoNewWindow -Wait -PassThru
      $code = 0
      if ($p -and $null -ne $p.ExitCode) { $code = [int]$p.ExitCode }
      return $code
    }
    $out = & $py @a 2>&1
    $code = [int]$LASTEXITCODE
    foreach ($line in @($out)) {
      if ($null -eq $line) { continue }
      if ($line -is [System.Management.Automation.ErrorRecord]) {
        Write-Host $line.ToString()
      } else {
        Write-Host ([string]$line)
      }
    }
    return $code
  } finally {
    $ErrorActionPreference = $prev
  }
}

if ($Action -eq "help") {
  Write-Host @"
worklyn — terminal (yengil, ~100 KB skriptlar)

  iex ((iwr -useb https://raw.githubusercontent.com/Unknown0223/HR_HUB/main/tools/office-link/worklyn.ps1).Content.TrimStart([char]0xFEFF))

  worklyn
  worklyn connect -Silka "https://..." -AdminParol "..." -Location "tashkent salom"
  worklyn install | sync | status | logs
"@
  return
}

try {
  $root = $Dest
  $need = ($Action -in @("install", "all")) -or -not (Test-Path (Join-Path $Dest "office_link_cli.py"))
  if ($need) { $root = Install-Package }
  else { Install-Shim $Dest }

  if ($Action -eq "install") {
    Ok "Tayyor. Keyin: worklyn   yoki   worklyn connect"
    return
  }

  $cmd = switch ($Action) {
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
