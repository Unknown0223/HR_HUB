# HR HUB + AKFA — yangi Hetzner VPS (Sales Arena dan alohida)

**Maqsad:** Railway (`hr-hubweb` / `hr-hubapi` / `hr-akfa`) → **bitta** ~$25 VPS da HR Hub + AKFA yonma-yon.  
**Tegilmaydi:** `salesarena.sale` / `157.180.116.50` (SALEC — alohida server).

## Silkalari (salesarena uslubi)

| | Sales Arena | HR Hub + AKFA |
|--|-------------|---------------|
| Veb | https://salesarena.sale | https://hrakfa.sale |
| API | https://api.salesarena.sale | https://api.hrakfa.sale |

DNS: [DOMEN_HRAKFA_SALE.md](./DOMEN_HRAKFA_SALE.md). VPS: `204.168.192.104`.

## Tavsiya etilgan tarif

| Plan | Resurs | ~narx |
|------|--------|--------|
| **CX43** (HEL1) | 8 vCPU / 16 GB / 160 GB | ~€16–18/oy + IPv4 ≈ **<$25** |

CX33 (8 GB) HR Hub (Postgres+Redis+MinIO+API+Web) uchun siqilishi mumkin — CX43 tanlang.

## Bir martalik qadamlar

### 1) Hetzner API token

[console.hetzner.cloud](https://console.hetzner.cloud) → **Security → API Tokens** → Read & Write.

```powershell
$env:HCLOUD_TOKEN = "..."   # faqat shu session
```

### 2) Server ochish

```powershell
cd d:\hr-hub
powershell -File .\scripts\hetzner\create-server.ps1 -Name hr-hub-akfa -Location hel1
```

IP chiqadi — keyingi buyruqlarga qo‘ying.

### 3) Env + dump

```powershell
# Domen bo‘lmasa vaqtincha IP (HTTPS ACME ishlamasligi mumkin — keyin domen)
powershell -File .\scripts\hetzner\make-env-from-railway.ps1 -WebHost <IP_YOKI_DOMEN> -ApiHost <IP_YOKI_api.domen>

powershell -File .\scripts\hetzner\dump-railway.ps1
```

Agar dump ichki hostga ulanolmasa: Railway → Postgres → **Public Networking** yoqing yoki `DATABASE_PUBLIC_URL` qo‘ying.

### 4) Deploy

```powershell
powershell -File .\scripts\hetzner\deploy.ps1 -HostName <IP> -Bootstrap
scp -i $env:USERPROFILE\.ssh\salec_hetzner .env.vps root@<IP>:/opt/hr-hub/.env.vps
# Domen bo‘lmaguncha:
powershell -File .\scripts\hetzner\deploy.ps1 -HostName <IP> -IpMode
```

### 5) Restore

```powershell
scp -i $env:USERPROFILE\.ssh\salec_hetzner backups\hrhub_railway_*.dump root@<IP>:/opt/hr-hub/backups/
ssh -i $env:USERPROFILE\.ssh\salec_hetzner root@<IP> "DUMP=/opt/hr-hub/backups/<file>.dump bash /opt/hr-hub/scripts/hetzner/restore-pg.sh"
```

API konteynerni qayta ishga tushiring (`compose restart api`).

### 6) DNS (tavsiya)

- `hr.…` → VPS A record  
- `api.hr.…` → VPS A record  
- `.env.vps` dagi `WEB_HOST` / `API_HOST` / `CORS` / `NEXT_PUBLIC_API_URL` ni yangilab **web** ni rebuild qiling.

### 7) Railway

Cutover smoke dan keyin **7 kun** saqlang, keyin o‘chiring.

## Stack fayllari

- `infra/docker-compose.vps.yml` — postgres, redis, nats, minio, api, web, caddy  
- `infra/caddy/Caddyfile` — TLS  
- `.env.vps.example` — shablon  
