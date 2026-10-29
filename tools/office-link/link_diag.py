"""
Worklyn Link — batafsil xato tushuntirish + fayl loglari.

Har bir xato: title (qisqa) + detail (nima bo‘ldi) + hint (nima qilish).
Log: <install>/data/logs/worklyn-YYYYMMDD.log (yoki AppData).
"""
from __future__ import annotations

import logging
import re
import threading
from datetime import datetime
from logging.handlers import RotatingFileHandler
from pathlib import Path
from typing import Any

_lock = threading.Lock()
_configured_root: str | None = None


def log_dir(root: Path | None = None) -> Path:
    from paths import data_dir, find_root

    d = data_dir(root or find_root()) / "logs"
    d.mkdir(parents=True, exist_ok=True)
    return d


def log_file_path(root: Path | None = None) -> Path:
    day = datetime.now().strftime("%Y-%m-%d")
    return log_dir(root) / f"worklyn-{day}.log"


def setup_logging(root: Path | None = None, *, also_console: bool = False) -> Path:
    """Idempotent file logger for worklyn / face_sync / service_worker."""
    global _configured_root
    from paths import find_root

    root = root or find_root()
    path = log_file_path(root)
    key = str(path.resolve())
    with _lock:
        if _configured_root == key:
            return path
        root_logger = logging.getLogger()
        # Avoid duplicate handlers on re-entry
        for h in list(root_logger.handlers):
            if getattr(h, "_worklyn_log", False):
                root_logger.removeHandler(h)
        fmt = logging.Formatter(
            "%(asctime)s [%(levelname)s] %(name)s: %(message)s",
            datefmt="%Y-%m-%d %H:%M:%S",
        )
        fh = RotatingFileHandler(
            path,
            maxBytes=2_000_000,
            backupCount=5,
            encoding="utf-8",
        )
        fh.setFormatter(fmt)
        fh.setLevel(logging.DEBUG)
        fh._worklyn_log = True  # type: ignore[attr-defined]
        root_logger.addHandler(fh)
        root_logger.setLevel(logging.DEBUG)
        if also_console:
            ch = logging.StreamHandler()
            ch.setFormatter(fmt)
            ch.setLevel(logging.INFO)
            ch._worklyn_log = True  # type: ignore[attr-defined]
            root_logger.addHandler(ch)
        _configured_root = key
    logging.getLogger("link_diag").info("Log fayl: %s", path)
    return path


def read_recent_logs(root: Path | None = None, *, limit: int = 80) -> dict[str, Any]:
    path = log_file_path(root)
    if not path.is_file():
        return {"ok": True, "path": str(path), "lines": [], "message": "Log hali yo‘q"}
    try:
        text = path.read_text(encoding="utf-8", errors="replace")
        lines = [ln for ln in text.splitlines() if ln.strip()]
        return {"ok": True, "path": str(path), "lines": lines[-max(1, limit) :]}
    except OSError as exc:
        return {"ok": False, "path": str(path), "lines": [], "message": str(exc)}


def _base(
    code: str,
    title: str,
    detail: str,
    hint: str,
    *,
    raw: str = "",
    http: int | None = None,
) -> dict[str, Any]:
    out: dict[str, Any] = {
        "code": code,
        "title": title,
        "detail": detail,
        "hint": hint,
        "raw": (raw or "")[:500],
    }
    if http is not None:
        out["http"] = int(http)
    return out


def explain(
    raw: str = "",
    *,
    http: int | None = None,
    context: str = "",
) -> dict[str, Any]:
    """Map HTTP / message / context → human explanation (UZ/RU mix, operator-friendly)."""
    text = (raw or "").strip()
    low = text.lower()
    ctx = (context or "").strip().lower()
    code_http = int(http or 0)

    if ctx in ("not_linked", "no_device") or "deviceid" in low and ("yo‘q" in low or "yo'q" in low or "ulash" in low):
        return _base(
            "not_linked",
            "Qurilma ulanmagan",
            "Bu kompyuterda hali Ulash qilinmagan — deviceId / credential topilmadi.",
            "Avval Link yoki `worklyn connect` orqali terminalni ulang, keyin sync qiling.",
            raw=text,
        )
    if ctx in ("no_credentials",) or "link.key" in low or "pairing" in low and "kerak" in low:
        return _base(
            "no_credentials",
            "Ulanish kaliti yo‘q",
            "Serverga so‘rov yuborish uchun DEVICE_LINK_KEY (link.key) yoki pairing token kerak.",
            "Web → Связь с офисом dan pairing token oling yoki admin DEVICE_LINK_KEY ni link.key ga yozing.",
            raw=text,
        )
    if ctx in ("no_host", "clock_no_host") or ("host" in low and "password" in low):
        return _base(
            "no_host",
            "Terminal manzili yo‘q",
            "LAN IP yoki qurilma paroli saqlanmagan — vaqt/yuz sync qilib bo‘lmaydi.",
            "Qayta Ulash qiling yoki «Восстановление сети» ni ishga tushiring.",
            raw=text,
        )

    if code_http == 0 or "connect" in low or "refused" in low or "timed out" in low or "timeout" in low:
        return _base(
            "network",
            "Serverga ulanish yo‘q",
            f"API javob bermadi ({text or 'connection error'}). Internet, VPN yoki API URL noto‘g‘ri bo‘lishi mumkin.",
            "Silka (API/Web URL) ni tekshiring; ofis PCdan brauzerda API ochilishini ko‘ring; firewallni tekshiring.",
            raw=text,
            http=code_http or None,
        )
    if code_http in (401, 403) or "unauthorized" in low or "forbidden" in low or "bad key" in low:
        return _base(
            "auth",
            "Ruxsat rad etildi",
            f"Server kalit/pairing ni qabul qilmadi (HTTP {code_http or '401/403'}). {text}".strip(),
            "DEVICE_LINK_KEY Railway/API da mosligini tekshiring yoki yangi pairing token oling (15 daqiqa).",
            raw=text,
            http=code_http or None,
        )
    if code_http == 404 or "not found" in low:
        return _base(
            "not_found",
            "Resurs topilmadi",
            f"API 404 qaytardi: {text or 'not found'}. deviceId eski yoki server yangilanmagan bo‘lishi mumkin.",
            "Web → Qurilmalar dan qurilmani tekshiring; Linkni qayta ulang; API deploy yangiligini kuting.",
            raw=text,
            http=404,
        )
    if code_http in (408, 425, 429, 502, 503, 504) or "temporar" in low or "unavailable" in low:
        return _base(
            "server_busy",
            "Server band yoki vaqtincha ishlamayapti",
            f"HTTP {code_http}: {text or 'temporary error'}. Bir ozdan keyin qayta urinib ko‘ring.",
            "1–2 daqiqa kutib «Обновить» / `worklyn sync` ni takrorlang. Agar davom etsa — Railway loglarni ko‘ring.",
            raw=text,
            http=code_http or None,
        )

    if "неверный пароль" in low or "wrong password" in low or "unauthorized" in ctx:
        return _base(
            "bad_password",
            "Terminal paroli noto‘g‘ri",
            "Hikvision admin paroli mos kelmadi (bu Web login emas).",
            "Terminalning joriy admin parolini kiriting; bloklangan bo‘lsa kutib yoki «Сбросить блокировку».",
            raw=text,
        )
    if "не в сети" in low or "offline" in low or "not in network" in low:
        return _base(
            "device_offline",
            "Terminal tarmoqda yo‘q",
            "Qurilma LAN da javob bermadi (o‘chiq, boshqa Wi‑Fi yoki IP o‘zgargan).",
            "Kabel/Wi‑Fi ni tekshiring; Linkda qayta qidiruv; IP o‘zgagan bo‘lsa «Восстановить сеть».",
            raw=text,
        )
    if "pillow" in low:
        return _base(
            "pillow",
            "Rasm qisqartirish kutubxonasi yo‘q",
            "Katta yuz rasmi uchun Pillow kerak; paket to‘liq emas bo‘lishi mumkin.",
            "To‘liq Worklyn paketini qayta o‘rnating (`worklyn install`) yoki runtime ga Pillow qo‘shing.",
            raw=text,
        )
    if "pending-faces" in low or ctx == "pending_faces":
        return _base(
            "pending_faces",
            "Yuzlar navbati olinmadi",
            f"Serverdan pending-faces o‘qilmadi: {text}",
            "API va link.key ni tekshiring; Webda «Синхронизировать» bosilganini tasdiqlang.",
            raw=text,
            http=code_http or None,
        )
    if ctx == "sync_queue" or "navbat" in low:
        return _base(
            "sync_queue",
            "Sync navbatiga qo‘yilmadi",
            f"POST /sync muvaffaqiyatsiz: {text}",
            "Lokatsiya biriktirilganini va API kalitini tekshiring; keyin qayta urinib ko‘ring.",
            raw=text,
            http=code_http or None,
        )
    if ctx == "sync_progress":
        return _base(
            "sync_progress",
            "Progress o‘qilmadi",
            f"sync-progress so‘rovi xato: {text}",
            "Internet/API URL ni tekshiring. Log: data\\logs\\worklyn-*.log",
            raw=text,
            http=code_http or None,
        )
    if ctx == "clock" or "sync_clock" in low:
        return _base(
            "clock",
            "Vaqt sinxronlanmadi",
            f"Terminal soati yangilanmadi: {text}",
            "PC va terminal bir LAN da ekanini va admin parol to‘g‘riligini tekshiring.",
            raw=text,
            http=code_http or None,
        )
    if ctx == "timeout" or "vaqt tugadi" in low:
        return _base(
            "timeout",
            "Vaqt tugadi",
            "Sync uzoq davom etdi; qolgan yuzlar fon worker yoki keyingi `worklyn sync` da ketishi mumkin.",
            "Link/worker ochiqligini tekshiring; `worklyn sync --no-queue` bilan davom ettiring.",
            raw=text,
        )
    if ctx in ("sync_failed", "face_enroll"):
        return _base(
            "sync_failed",
            "Yuz sync xatosi",
            text or "Bir yoki bir nechta yuz terminalga yozilmadi.",
            "Xato qatorini Sync panelida ko‘ring; `worklyn sync --failed-only` yoki Web «Повторить». Log: data\\logs.",
            raw=text,
        )

    # Face enroll / ISAPI snippets
    if "disconnect" in low or "connection reset" in low:
        return _base(
            "isapi_disconnect",
            "Terminal uzildi",
            f"ISAPI aloqa uzildi: {text}. DS-K1T ba’zan katta rasmda TCP ni uzadi.",
            "Qayta urinish avtomatik; baribir bo‘lmasa — rasmni kichikroq qilib Webda qayta yuklang.",
            raw=text,
        )

    title = "Xato"
    if context:
        title = f"Xato ({context})"
    detail = text or "Noma’lum xato"
    hint = "Batafsil: data\\logs\\worklyn-*.log faylini oching yoki `worklyn status` qiling."
    return _base("unknown", title, detail, hint, raw=text, http=code_http or None)


def explain_http(http: int, data: Any = None, *, context: str = "") -> dict[str, Any]:
    msg = ""
    if isinstance(data, dict):
        msg = str(data.get("message") or data.get("error") or data.get("raw") or "")
    elif data is not None:
        msg = str(data)
    return explain(msg, http=http, context=context)


def attach_error(payload: dict[str, Any], err: dict[str, Any]) -> dict[str, Any]:
    """Merge explanation into a result dict; keep short message for badges."""
    out = dict(payload)
    out["error"] = err
    out["message"] = err.get("title") or out.get("message") or ""
    # Full text for CLI / alerts
    parts = [err.get("title") or "", err.get("detail") or "", err.get("hint") or ""]
    out["messageFull"] = "\n".join(p for p in parts if p)
    out["hint"] = err.get("hint") or ""
    out["detail"] = err.get("detail") or ""
    return out


def alert_from_error(err: dict[str, Any], *, kind: str = "danger") -> dict[str, Any]:
    path = ""
    try:
        path = str(log_file_path())
    except Exception:
        path = ""
    text = err.get("title") or "Xato"
    detail = err.get("detail") or ""
    hint = err.get("hint") or ""
    return {
        "text": text,
        "detail": detail,
        "hint": hint,
        "logPath": path,
        "kind": kind,
        "code": err.get("code") or "",
    }


def log_exception(logger: logging.Logger, msg: str, exc: BaseException) -> None:
    logger.exception("%s: %s", msg, exc)


_SECRET_RE = re.compile(
    r"(password|passwd|pwd|token|link\.key|authorization|x-device-link-key)\s*[=:]\s*\S+",
    re.I,
)


def scrub(text: str) -> str:
    return _SECRET_RE.sub(r"\1=***", text or "")
