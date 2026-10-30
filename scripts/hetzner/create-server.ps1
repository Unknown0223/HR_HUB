# HR HUB uchun yangi Hetzner CX43 (~€16–18/oy + IPv4, $25 dan past).
# Sales Arena (157.180.116.50) ga TEGMAYDI — alohida server.
#
# Talab:
#   $env:HCLOUD_TOKEN = "<Hetzner Cloud API token>"
#   SSH pubkey: ~/.ssh/salec_hetzner.pub (yoki -SshPubKey)
#
# Ishlatish:
#   powershell -File .\scripts\hetzner\create-server.ps1
#   powershell -File .\scripts\hetzner\create-server.ps1 -Name hr-hub-akfa -Location hel1

param(
  [string]$Name = "hr-hub-akfa",
  [string]$Location = "hel1",
  [string]$ServerType = "cx43",
  [string]$Image = "ubuntu-24.04",
  [string]$SshPubKey = "",
  [string]$ProjectHint = "HR_HUB"
)

$ErrorActionPreference = "Stop"

if (-not $env:HCLOUD_TOKEN) {
  throw "HCLOUD_TOKEN yoq. Hetzner Console → Security → API Tokens → Read & Write token yarating, keyin: `$env:HCLOUD_TOKEN='...'"
}

if (-not $SshPubKey) {
  $SshPubKey = Join-Path $env:USERPROFILE ".ssh\salec_hetzner.pub"
}
if (-not (Test-Path $SshPubKey)) {
  throw "SSH public key topilmadi: $SshPubKey"
}
$pub = (Get-Content $SshPubKey -Raw).Trim()
$headers = @{
  Authorization = "Bearer $($env:HCLOUD_TOKEN)"
  "Content-Type" = "application/json"
}

Write-Host "SSH key Hetzner ga yuklanmoqda (idempotent)..." -ForegroundColor Cyan
$keys = Invoke-RestMethod -Headers $headers -Uri "https://api.hetzner.cloud/v1/ssh_keys"
$keyId = ($keys.ssh_keys | Where-Object { $_.public_key.Trim() -eq $pub } | Select-Object -First 1).id
if (-not $keyId) {
  $body = @{ name = "hr-hub-deploy"; public_key = $pub } | ConvertTo-Json
  $created = Invoke-RestMethod -Method Post -Headers $headers -Uri "https://api.hetzner.cloud/v1/ssh_keys" -Body $body
  $keyId = $created.ssh_key.id
}
Write-Host "SSH key id: $keyId"

$existing = Invoke-RestMethod -Headers $headers -Uri "https://api.hetzner.cloud/v1/servers"
$dup = $existing.servers | Where-Object { $_.name -eq $Name } | Select-Object -First 1
if ($dup) {
  $ip = $dup.public_net.ipv4.ip
  Write-Host "Server allaqachon bor: $($dup.name) id=$($dup.id) ip=$ip" -ForegroundColor Yellow
  Write-Output @{ name = $dup.name; id = $dup.id; ipv4 = $ip }
  return
}

Write-Host "Yaratilmoqda: $Name ($ServerType @ $Location, $Image) — $ProjectHint" -ForegroundColor Cyan
$payload = @{
  name        = $Name
  server_type = $ServerType
  image       = $Image
  location    = $Location
  ssh_keys    = @([int]$keyId)
  start_after_create = $true
  labels      = @{ app = "hr-hub"; tenant = "akfa"; keep_away_from = "salesarena" }
  public_net  = @{ enable_ipv4 = $true; enable_ipv6 = $true }
} | ConvertTo-Json -Depth 5

$res = Invoke-RestMethod -Method Post -Headers $headers -Uri "https://api.hetzner.cloud/v1/servers" -Body $payload
$server = $res.server
$ip = $server.public_net.ipv4.ip
Write-Host "OK: $($server.name) id=$($server.id) ipv4=$ip" -ForegroundColor Green
Write-Host "Keyingi: .\scripts\hetzner\deploy.ps1 -HostName $ip"
Write-Output @{ name = $server.name; id = $server.id; ipv4 = $ip }
