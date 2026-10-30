# Railway API secrets → .env.vps (faylga yozadi, konsolga secret chiqarmaydi).
#   powershell -File .\scripts\hetzner\make-env-from-railway.ps1 -WebHost hr.example.com -ApiHost api.hr.example.com

param(
  [Parameter(Mandatory = $true)][string]$WebHost,
  [Parameter(Mandatory = $true)][string]$ApiHost,
  [string]$OutFile = "",
  [string]$AcmeEmail = "admin@example.com"
)

$ErrorActionPreference = "Stop"
$Root = Resolve-Path (Join-Path $PSScriptRoot "..\..")
if (-not $OutFile) { $OutFile = Join-Path $Root ".env.vps" }

Push-Location $Root
try {
  $raw = & npx --yes @railway/cli variables --json
  if ($LASTEXITCODE -ne 0) { throw "railway variables failed" }
  $j = $raw | ConvertFrom-Json
} finally {
  Pop-Location
}

function Rand([int]$n = 32) {
  $bytes = New-Object byte[] $n
  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  ($bytes | ForEach-Object { $_.ToString("x2") }) -join ""
}

$pgPass = Rand 24
$minioPass = Rand 24
$jwt = if ($j.JWT_SECRET) { [string]$j.JWT_SECRET } else { Rand 32 }
$punch = if ($j.PUNCH_INGEST_API_KEY) { [string]$j.PUNCH_INGEST_API_KEY } else { Rand 24 }
$dlink = if ($j.DEVICE_LINK_KEY) { [string]$j.DEVICE_LINK_KEY } else { Rand 24 }
$vault = if ($j.DEVICE_CREDENTIAL_VAULT_KEY) { [string]$j.DEVICE_CREDENTIAL_VAULT_KEY } else { $dlink }
$gw = if ($j.DEVICE_GW_URL) { [string]$j.DEVICE_GW_URL } else { "" }
$olv = if ($j.OFFICE_LINK_VERSION) { [string]$j.OFFICE_LINK_VERSION } else { "" }

$schemeWeb = if ($WebHost -match '^\d+\.\d+\.\d+\.\d+$') { "http" } else { "https" }
$schemeApi = if ($ApiHost -match '^\d+\.\d+\.\d+\.\d+$') { "http" } else { "https" }
# Bitta IP da Caddy ikkala host ni bir xil IP ga bog‘laydi — CORS web origin
$cors = "${schemeWeb}://${WebHost}"
$apiUrl = "${schemeApi}://${ApiHost}"
$webUrl = "${schemeWeb}://${WebHost}"

$lines = @(
  "WEB_HOST=$WebHost",
  "API_HOST=$ApiHost",
  "ACME_EMAIL=$AcmeEmail",
  "CORS_ORIGIN=$cors",
  "NEXT_PUBLIC_API_URL=$apiUrl",
  "API_PUBLIC_URL=$apiUrl",
  "WEB_PUBLIC_URL=$webUrl",
  "POSTGRES_USER=hrhub",
  "POSTGRES_PASSWORD=$pgPass",
  "POSTGRES_DB=hrhub",
  "MINIO_ROOT_USER=hrhubminio",
  "MINIO_ROOT_PASSWORD=$minioPass",
  "MINIO_BUCKET=hrhub",
  "JWT_SECRET=$jwt",
  "JWT_EXPIRES_IN=7d",
  "PUNCH_INGEST_API_KEY=$punch",
  "PUNCH_INGEST_RATE_LIMIT_PER_MIN=120",
  "DEVICE_LINK_KEY=$dlink",
  "DEVICE_CREDENTIAL_VAULT_KEY=$vault",
  "DEVICE_GW_URL=$gw",
  "FACE_PURGE_DAYS=90",
  "OFFICE_LINK_VERSION=$olv"
)

Set-Content -Path $OutFile -Value ($lines -join "`n") -Encoding utf8
Write-Host "Yozildi: $OutFile (JWT/punch Railway dan nusxa; PG/MinIO yangi)" -ForegroundColor Green
Write-Host "CORS=$cors API=$apiUrl" -ForegroundColor DarkGray
