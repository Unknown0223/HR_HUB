# HR HUB kodini yangi Hetzner VPS ga chiqarish (Sales Arena ga tegmaydi).
# Talab: SSH BatchMode (kalit), Docker VPS da.
#
#   powershell -File .\scripts\hetzner\deploy.ps1 -HostName <IP>
#   powershell -File .\scripts\hetzner\deploy.ps1 -HostName <IP> -Bootstrap

param(
  [Parameter(Mandatory = $true)][string]$HostName,
  [string]$User = "root",
  [string]$SshKey = "",
  [string]$RemoteRoot = "/opt/hr-hub",
  [switch]$Bootstrap,
  [switch]$NoCache,
  # Domen yo‘q: web :80, api :3001 (TLS yo‘q)
  [switch]$IpMode
)

$ErrorActionPreference = "Stop"
$Root = Resolve-Path (Join-Path $PSScriptRoot "..\..")

if (-not $SshKey) {
  $SshKey = Join-Path $env:USERPROFILE ".ssh\salec_hetzner"
}
if (-not (Test-Path $SshKey)) {
  throw "SSH kalit topilmadi: $SshKey"
}

$sshBase = @(
  "-i", $SshKey,
  "-o", "BatchMode=yes",
  "-o", "StrictHostKeyChecking=accept-new",
  "-o", "ConnectTimeout=25"
)
$remote = "${User}@${HostName}"

function Invoke-Remote {
  param([Parameter(Mandatory)][string]$Script)
  $b64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(($Script -replace "`r`n", "`n")))
  & ssh @sshBase $remote "echo $b64 | base64 -d > /tmp/hrhub-remote.sh && bash /tmp/hrhub-remote.sh"
  if ($LASTEXITCODE -ne 0) { throw "Remote buyruq xato (exit $LASTEXITCODE)" }
}

Write-Host "== SSH $remote ==" -ForegroundColor Cyan
& ssh @sshBase $remote "uname -a"
if ($LASTEXITCODE -ne 0) { throw "SSH ulanmadi" }

if ($Bootstrap) {
  Write-Host "== Bootstrap ==" -ForegroundColor Cyan
  $boot = Get-Content (Join-Path $PSScriptRoot "bootstrap-ubuntu.sh") -Raw
  Invoke-Remote $boot
}

Write-Host "== Sync repo → $RemoteRoot ==" -ForegroundColor Cyan
$tar = Join-Path $env:TEMP "hr-hub-deploy.tar.gz"
if (Test-Path $tar) { Remove-Item $tar -Force }

$excludes = @(
  "--exclude=node_modules",
  "--exclude=.next",
  "--exclude=dist",
  "--exclude=coverage",
  "--exclude=.git",
  "--exclude=.turbo",
  "--exclude=*.log",
  "--exclude=.env",
  "--exclude=.env.local",
  "--exclude=.env.prod",
  "--exclude=.env.vps",
  "--exclude=backups",
  "--exclude=apps/mobile",
  "--exclude=apps/office-link-mobile",
  "--exclude=tools/office-link/release",
  "--exclude=.agents"
)

Push-Location $Root
try {
  & tar -czf $tar @excludes .
  if ($LASTEXITCODE -ne 0) { throw "tar xato" }
} finally {
  Pop-Location
}

Invoke-Remote "mkdir -p $RemoteRoot"
& scp @sshBase $tar "${remote}:/tmp/hr-hub-deploy.tar.gz"
if ($LASTEXITCODE -ne 0) { throw "scp xato" }

Invoke-Remote @"
set -euo pipefail
mkdir -p $RemoteRoot
tar -xzf /tmp/hr-hub-deploy.tar.gz -C $RemoteRoot
rm -f /tmp/hr-hub-deploy.tar.gz
if [[ ! -f $RemoteRoot/.env.vps ]]; then
  echo "WARNING: $RemoteRoot/.env.vps yoq — avval scp qiling yoki .env.vps.example dan yarating"
fi
"@

$buildFlag = if ($NoCache) { "--no-cache" } else { "" }
$composeFiles = "-f infra/docker-compose.vps.yml"
if ($IpMode) { $composeFiles = "-f infra/docker-compose.vps.yml -f infra/docker-compose.vps.ip.yml" }

Write-Host "== docker compose up ==" -ForegroundColor Cyan
Invoke-Remote @"
set -euo pipefail
cd $RemoteRoot
if [[ ! -f .env.vps ]]; then
  echo "STOP: .env.vps kerak" >&2
  exit 2
fi
docker compose $composeFiles --env-file .env.vps up -d --build $buildFlag
docker compose $composeFiles --env-file .env.vps ps
"@

if ($IpMode) {
  Write-Host "Deploy tugadi (IP mode). Web: http://${HostName}/  API: http://${HostName}:3001/api/health" -ForegroundColor Green
} else {
  Write-Host "Deploy tugadi. Domen + Caddy TLS. Smoke WEB_HOST / API_HOST." -ForegroundColor Green
}
