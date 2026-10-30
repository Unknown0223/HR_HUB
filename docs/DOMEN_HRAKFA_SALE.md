# Domen: hrakfa.sale — DNS (salesarena.sale uslubi)

**Maqsad:** Sales Arena bilan bir xil nomlash:

| Loyiha | Veb | API |
|--------|-----|-----|
| Sales Arena | https://salesarena.sale | https://api.salesarena.sale |
| **HR Hub + AKFA** | https://hrakfa.sale | https://api.hrakfa.sale |

**Server IP:** `204.168.192.104` (Hetzner project `hr-hub-akfa`, Sales Arena dan alohida).

## Siz qilasiz (domen kabinetida)

`hrakfa.sale` ni sotib oling / biriktiring (salesarena.sale qayerda bo‘lsa, odatda shu registrar). **DNS / Manage DNS**:

| Tur | Host | Qiymat | TTL |
|-----|------|--------|-----|
| **A** | `@` (hrakfa.sale) | `204.168.192.104` | 300 / Auto |
| **A** | `api` | `204.168.192.104` | 300 / Auto |
| **A** | `www` (ixtiyoriy) | `204.168.192.104` | 300 / Auto |

Tekshiruv:

```powershell
nslookup hrakfa.sale
nslookup api.hrakfa.sale
```

Chatga: `DNS tayyor` — HTTPS (Let's Encrypt) yakunlanadi.

## Tayyor silkalari (DNS + deploy dan keyin)

| Nima | URL |
|------|-----|
| Veb login | https://hrakfa.sale/login |
| Veb | https://hrakfa.sale/ |
| API health | https://api.hrakfa.sale/api/health |
| API | https://api.hrakfa.sale |

DNS oldidan vaqtinchalik: `http://204.168.192.104/` · `http://204.168.192.104:3001/api/health`
