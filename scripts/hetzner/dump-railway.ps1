# Railway Postgres dump (Windows + Docker). Parol/URL chiqarilmaydi.
# Talab: railway CLI login, Docker Desktop, linked HR_HUB project.
#
#   powershell -File .\scripts\hetzner\dump-railway.ps1
#
# Ichki host (*.railway.internal) uchun SSH tunnel ochiladi:
#   railway connect Postgres --tunnel-only

param(
  [string]$OutDir = "",
  [int]$TunnelPort = 15432
)

$ErrorActionPreference = "Stop"
$Root = Resolve-Path (Join-Path $PSScriptRoot "..\..")
if (-not $OutDir) { $OutDir = Join-Path $Root "backups" }
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

$name = "hrhub_railway_{0:yyyyMMdd_HHmmss}.dump" -f (Get-Date)
$outFile = Join-Path $OutDir $name

function Stop-TunnelProcess {
  param($Proc)
  if ($Proc -and -not $Proc.HasExited) {
    Stop-Process -Id $Proc.Id -Force -ErrorAction SilentlyContinue
  }
  Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -match 'railway.*connect' } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
}

Push-Location $Root
$tunnel = $null
try {
  Write-Host "Railway variables olinmoqda (chiqarilmaydi)..." -ForegroundColor Cyan
  $raw = & npx --yes @railway/cli variables --json
  if ($LASTEXITCODE -ne 0) { throw "railway variables failed" }
  $j = $raw | ConvertFrom-Json
  $dbUrl = [string]$j.DATABASE_URL
  if (-not $dbUrl) { throw "DATABASE_URL topilmadi (api service linked?)" }

  $usePublic = $false
  if ($j.DATABASE_PUBLIC_URL) {
    $dbUrl = [string]$j.DATABASE_PUBLIC_URL
    $usePublic = $true
  }

  $uriProbe = [Uri]($dbUrl -replace '^postgresql:', 'http:' -replace '^postgres:', 'http:')
  $needsTunnel = (-not $usePublic) -and ($uriProbe.Host -match 'railway\.internal')

  if ($needsTunnel) {
    Write-Host "Ichki host — SSH tunnel :$TunnelPort ..." -ForegroundColor Cyan
    Get-NetTCPConnection -LocalPort $TunnelPort -ErrorAction SilentlyContinue |
      ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }

    $tunnelOut = Join-Path $env:TEMP "railway-tunnel.out.log"
    $tunnelErr = Join-Path $env:TEMP "railway-tunnel.err.log"
    Remove-Item $tunnelOut, $tunnelErr -ErrorAction SilentlyContinue
    $tunnel = Start-Process -FilePath "cmd.exe" `
      -ArgumentList @("/c", "npx --yes @railway/cli connect Postgres --tunnel-only -P $TunnelPort") `
      -PassThru -NoNewWindow `
      -RedirectStandardOutput $tunnelOut `
      -RedirectStandardError $tunnelErr

    $ready = $false
    for ($i = 0; $i -lt 45; $i++) {
      Start-Sleep -Seconds 2
      try {
        $c = New-Object System.Net.Sockets.TcpClient
        $iar = $c.BeginConnect("127.0.0.1", $TunnelPort, $null, $null)
        $ok = $iar.AsyncWaitHandle.WaitOne(400)
        if ($ok -and $c.Connected) { $c.Close(); $ready = $true; break }
        $c.Close()
      } catch {}
      if ($tunnel.HasExited) { break }
    }
    if (-not $ready) {
      Get-Content $tunnelOut, $tunnelErr -ErrorAction SilentlyContinue | Write-Host
      throw "Railway SSH tunnel ochilmadi (port $TunnelPort)"
    }

    $userInfo = $uriProbe.UserInfo
    $dbName = $uriProbe.AbsolutePath.TrimStart('/').Split('?')[0]
    $dbUrl = "postgresql://${userInfo}@host.docker.internal:${TunnelPort}/${dbName}"
  }

  $envFile = Join-Path $env:TEMP ("hrhub-dump-{0}.env" -f [guid]::NewGuid().ToString("n"))
  try {
    Set-Content -Path $envFile -Value "DATABASE_URL=$dbUrl" -Encoding ascii
    # Railway Postgres 18 — client ham 18 bo‘lishi kerak
    Write-Host "pg_dump (Docker postgres:18)..." -ForegroundColor Cyan
    $dockerCmd = @(
      "run", "--rm",
      "--env-file", $envFile,
      "-v", "${OutDir}:/backup"
    )
    if ($needsTunnel) {
      $dockerCmd += @("--add-host=host.docker.internal:host-gateway")
    }
    $dockerCmd += @(
      "postgres:18-alpine",
      "sh", "-c", "pg_dump `"$DATABASE_URL`" -Fc -f /backup/$name"
    )
    & docker @dockerCmd
    if ($LASTEXITCODE -ne 0) {
      throw "pg_dump muvaffaqiyatsiz (exit $LASTEXITCODE)."
    }
  } finally {
    if (Test-Path $envFile) { Remove-Item $envFile -Force -ErrorAction SilentlyContinue }
  }
} finally {
  Stop-TunnelProcess $tunnel
  Pop-Location
}

$item = Get-Item $outFile
Write-Host ("OK: {0} ({1:N1} MB)" -f $item.FullName, ($item.Length / 1MB)) -ForegroundColor Green
Write-Output $item.FullName
