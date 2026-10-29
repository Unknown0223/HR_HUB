# `worklyn` — terminal orqali yengil o‘rnatish

## Birinchi marta (ofis PC)

PowerShell (**Admin shart emas**):

```powershell
iex ((iwr -useb https://raw.githubusercontent.com/Unknown0223/HR_HUB/main/tools/office-link/worklyn.ps1).Content.TrimStart([char]0xFEFF))
```

Ketma-ketlik:

1. GitHubdan **`HRHUB-Link-CLI.zip` (~100 KB)** — faqat skriptlar (GUI 50 MB portable **emas**)
2. Tizimdagi Python ishlatiladi (yo‘q bo‘lsa — ~12 MB embed)
3. `httpx` + `Pillow` (`pip`)
4. `worklyn` PATH ga qo‘shiladi
5. **Silka** → **Admin parol** → **Lokatsiya**
6. LAN → ulash → tunnel (cloudflared faqat kerak bo‘lsa, bir marta)

## Keyingi marta

```powershell
worklyn
worklyn connect
worklyn install
worklyn sync              # yuzlar
worklyn sync -Clock       # + terminal vaqti
worklyn status
worklyn logs
```

### Sinhron

- **Web** «Синхронизировать» yoki **Link** Sync panel
- **Terminal** `worklyn sync`
- Xatolar: title + detail; log: `data\logs\worklyn-YYYY-MM-DD.log`

Parametrlar (ixtiyoriy):

```powershell
worklyn connect -Silka "..." -AdminParol "..." -Location "..."
worklyn sync -Force -FailedOnly
```

### Papka

`%LOCALAPPDATA%\HRHUB-Link` — skriptlar, `data\`, `runtime\cloudflared.exe` (agar tunnel kerak bo‘lsa).

GUI ilova alohida: `HRHUB-Link-Setup.exe` / portable zip.
