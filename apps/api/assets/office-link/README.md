# Office-link packages (Windows + Android)

| File | Purpose |
|------|---------|
| `HRHUB-Link-CLI.zip` | **Terminal-only** (~100 KB scripts). Used by `worklyn` — no GUI/Python embed |
| `HRHUB-Link-portable.zip` | Self-contained Windows GUI package (bundled Python + libraries, cloudflared) |
| `HRHUB-Link-Setup.exe` | Windows installer (same package + EULA, Start Menu, Apps list) |
| `HRHUB-Link-Android.apk` | Android office-link app |

API:
- `GET /api/attendance/office-link/download-bound` — tenant-bound Windows Setup.exe (zip faqat fallback)
- `GET /api/attendance/office-link/download-android` — Android APK

Windows tunnel: GUI «Internet tunnel» card + `service_worker.py` auto-heal
restart cloudflared and re-announce when quick tunnels die.

**Terminal (yengil, bir buyruq):** PowerShellda:

```powershell
iex ((iwr -useb https://raw.githubusercontent.com/Unknown0223/HR_HUB/main/tools/office-link/worklyn.ps1).Content.TrimStart([char]0xFEFF))
```

Yuklanadi: **`HRHUB-Link-CLI.zip` (~100 KB)** + `httpx`/`Pillow`. GUI 50 MB portable
**yuklanmaydi**. So‘raladi: **silka** → **admin parol** → **lokatsiya**. Keyin: `worklyn`.

**GUI package:** ships python.org embeddable runtime (`runtime\python`) with libraries.
`BOSHLASH.bat` / installer start `runtime\python\pythonw.exe office_link_app.py`.
Needs Edge WebView2 (built into Windows 10/11).

**Smart App Control:** the unsigned `HRHUB-Link-Setup.exe` may still be blocked
on PCs with SAC on — use the portable ZIP there (unpack → `BOSHLASH.bat`).

Rebuild Windows:
```
set NOPAUSE=1 && tools\office-link\pack-release.bat
set NOPAUSE=1 && tools\office-link\pack-setup.bat
copy tools\office-link\release\HRHUB-Link-portable.zip apps\api\assets\office-link\
```

Rebuild Android:
```
cd apps\office-link-mobile
flutter build apk --release --no-tree-shake-icons
copy build\app\outputs\flutter-apk\app-release.apk ..\..\apps\api\assets\office-link\HRHUB-Link-Android.apk
```
