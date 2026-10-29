"""Build lightweight terminal-only zip (scripts + deps list, no GUI/Python embed)."""
from __future__ import annotations

import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
OUT = ROOT.parent.parent / "apps" / "api" / "assets" / "office-link" / "HRHUB-Link-CLI.zip"

# Minimal set for connect / sync / status / logs (no GUI, no device-gw).
FILES = [
    "office_link_cli.py",
    "face_sync.py",
    "link_diag.py",
    "api_client.py",
    "auth_lock.py",
    "auto_resume.py",
    "credential_store.py",
    "device_email.py",
    "device_push.py",
    "device_security.py",
    "discovery.py",
    "face_agent.py",
    "isapi_http.py",
    "passwords.py",
    "paths.py",
    "provision.py",
    "punch_proxy.py",
    "runtime_setup.py",
    "session.py",
    "tunnel_watch.py",
    "config.json",
    "worklyn.ps1",
    "requirements-cli.txt",
]


def main() -> int:
    missing = [f for f in FILES if not (ROOT / f).is_file()]
    if missing:
        print("missing:", ", ".join(missing))
        return 1
    OUT.parent.mkdir(parents=True, exist_ok=True)
    if OUT.exists():
        OUT.unlink()
    with zipfile.ZipFile(OUT, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for name in FILES:
            zf.write(ROOT / name, f"HRHUB-Link/{name}")
    kb = OUT.stat().st_size / 1024
    print(f"CLI zip ok files={len(FILES)} size={kb:.1f} KB path={OUT}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
