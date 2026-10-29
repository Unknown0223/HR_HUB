"""
Face + clock sync helper for Worklyn Link.

Works:
  - with Link GUI / service_worker running (drains queue faster),
  - without them (one-shot CLI / desktop button still enrolls on LAN),
  - when server pushes via tunnel (helper mainly polls progress).

Progress source of truth = GET office-link/.../sync-progress (same as Web).
Errors: link_diag.explain → title / detail / hint + file log.
"""
from __future__ import annotations

import logging
import time
from datetime import datetime, timedelta, timezone
from typing import Any, Callable

from api_client import is_success, queue_face_sync, sync_progress
from credential_store import read_device_credential
from link_diag import (
    attach_error,
    explain,
    explain_http,
    setup_logging,
    scrub,
)
from paths import (
    find_root,
    load_config,
    load_service_config,
    read_link_key,
    read_pairing_token,
)

logger = logging.getLogger("face_sync")

ProgressFn = Callable[[dict[str, Any]], None]


def _ctx(root=None) -> dict[str, Any]:
    root = root or find_root()
    try:
        setup_logging(root)
    except Exception:
        pass
    cfg = load_config(root)
    svc = load_service_config(root) or {}
    cred = read_device_credential(root) or {}
    api = str(svc.get("apiUrl") or cfg.get("apiUrl") or "").rstrip("/")
    tenant = str(svc.get("tenantCode") or cfg.get("tenantCode") or "demo")
    device_id = str(cred.get("deviceId") or svc.get("deviceId") or "").strip()
    host = str(cred.get("host") or svc.get("host") or "").strip()
    port = int(cred.get("port") or svc.get("port") or 80)
    username = str(cred.get("username") or svc.get("username") or "admin").strip() or "admin"
    password = str(cred.get("password") or "").strip()
    key = read_link_key(root)
    pairing = read_pairing_token(root) or None
    return {
        "root": root,
        "api": api,
        "tenant": tenant,
        "key": key,
        "pairing": pairing,
        "device_id": device_id,
        "host": host,
        "port": port,
        "username": username,
        "password": password,
    }


def snapshot_progress(root=None) -> dict[str, Any]:
    """Poll server sync-progress (+ local credential hints)."""
    c = _ctx(root)
    out: dict[str, Any] = {
        "ok": False,
        "running": False,
        "phase": "idle",
        "percent": 0,
        "synced": 0,
        "total": 0,
        "pending": 0,
        "failed": 0,
        "message": "",
        "deviceId": c["device_id"],
        "host": c["host"],
        "hasCredentials": bool(c["key"] or c["pairing"]),
        "mode": "unknown",
    }
    if not c["api"] or not c["device_id"]:
        err = explain("Ulash qilinmagan (deviceId yo‘q)", context="not_linked")
        logger.warning("snapshot: %s", err["title"])
        return attach_error(out, err)
    if not c["key"] and not c["pairing"]:
        err = explain("link.key yoki pairing token kerak", context="no_credentials")
        logger.warning("snapshot: %s", err["title"])
        return attach_error(out, err)
    code, data = sync_progress(
        c["api"],
        c["key"],
        c["tenant"],
        device_id=c["device_id"],
        pairing_token=c["pairing"],
    )
    if not is_success(code) or not isinstance(data, dict):
        err = explain_http(code, data, context="sync_progress")
        logger.error(
            "sync-progress HTTP %s device=%s api=%s — %s",
            code,
            c["device_id"],
            c["api"],
            scrub(err.get("detail") or ""),
        )
        return attach_error(out, err)
    out.update(
        {
            "ok": True,
            "running": bool(data.get("running")),
            "phase": str(data.get("phase") or "idle"),
            "percent": int(data.get("percent") or 0),
            "synced": int(data.get("synced") or 0),
            "total": int(data.get("total") or 0),
            "pending": int(data.get("pending") or 0),
            "syncing": int(data.get("syncing") or 0),
            "failed": int(data.get("failed") or 0),
            "done": int(data.get("done") or 0),
            "message": str(data.get("message") or ""),
            "currentNames": data.get("currentNames") or [],
            "failures": data.get("failures") or [],
            "inFlight": bool(data.get("inFlight")),
        }
    )
    # Enrich per-employee failures with hints
    enriched = []
    for row in out["failures"] if isinstance(out["failures"], list) else []:
        if not isinstance(row, dict):
            continue
        fe = explain(str(row.get("error") or ""), context="face_enroll")
        enriched.append(
            {
                **row,
                "detail": fe.get("detail"),
                "hint": fe.get("hint"),
                "code": fe.get("code"),
            }
        )
    if enriched:
        out["failures"] = enriched
    remaining = out["pending"] + int(out.get("syncing") or 0)
    phase = out["phase"]
    if phase == "awaiting_office_agent" or (remaining > 0 and not out.get("inFlight")):
        out["mode"] = "agent"
    elif out["running"] or remaining > 0:
        out["mode"] = "server"
    else:
        out["mode"] = "idle"
    return out


def queue_sync(root=None, *, force: bool = False, failed_only: bool = False) -> dict[str, Any]:
    c = _ctx(root)
    if not c["api"] or not c["device_id"]:
        err = explain("Ulash qilinmagan", context="not_linked")
        logger.warning("queue: %s", err["title"])
        return attach_error({"ok": False}, err)
    if not c["key"] and not c["pairing"]:
        err = explain("link.key yoki pairing token kerak", context="no_credentials")
        logger.warning("queue: %s", err["title"])
        return attach_error({"ok": False}, err)
    logger.info(
        "queue sync device=%s force=%s failedOnly=%s api=%s",
        c["device_id"],
        force,
        failed_only,
        c["api"],
    )
    code, data = queue_face_sync(
        c["api"],
        c["key"],
        c["tenant"],
        device_id=c["device_id"],
        force=force,
        failed_only=failed_only,
        pairing_token=c["pairing"],
    )
    if not is_success(code):
        err = explain_http(code, data, context="sync_queue")
        logger.error("queue failed HTTP %s — %s", code, scrub(err.get("detail") or ""))
        return attach_error({"ok": False, "http": code}, err)
    logger.info("queue OK device=%s response_keys=%s", c["device_id"], list(data) if isinstance(data, dict) else type(data))
    if isinstance(data, dict):
        return {"ok": True, **data}
    return {"ok": True, "raw": data}


def drain_once(root=None) -> dict[str, Any]:
    """One LAN enroll cycle (same as service_worker). Safe if tunnel also pushes."""
    from face_agent import tick_once

    tick = tick_once(root)
    msg = str(tick.get("message") or "")
    if not tick.get("ok") and msg:
        # soft — empty queue is normal
        if "HTTP" in msg or "no " in msg.lower():
            err = explain(msg, context="pending_faces")
            tick = attach_error(tick, err)
            logger.warning(
                "drain: %s | upsert=%s/%s del=%s",
                err.get("title"),
                tick.get("upsertOk"),
                tick.get("upsertFail"),
                tick.get("deleteOk"),
            )
    else:
        logger.debug(
            "drain ok pending=%s upsertOk=%s upsertFail=%s",
            tick.get("pending"),
            tick.get("upsertOk"),
            tick.get("upsertFail"),
        )
    return tick


def sync_clock_local(root=None) -> dict[str, Any]:
    """Set terminal clock via LAN ISAPI (no Web/GW required)."""
    c = _ctx(root)
    if not c["host"] or not c["password"]:
        err = explain("host/password yo‘q — avval Ulash", context="clock_no_host")
        logger.warning("clock: %s", err["title"])
        return attach_error({"ok": False}, err)
    from isapi_http import digest_httpx

    now = datetime.now(timezone.utc) + timedelta(hours=5)
    local = now.strftime("%Y-%m-%dT%H:%M:%S")
    xml = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        "<Time>"
        "<timeMode>manual</timeMode>"
        f"<localTime>{local}+05:00</localTime>"
        "<timeZone>CST-5:00:00</timeZone>"
        "</Time>"
    )
    try:
        code, text = digest_httpx(
            c["host"],
            c["port"],
            "PUT",
            "/ISAPI/System/time",
            c["username"],
            c["password"],
            content=xml.encode("utf-8"),
            content_type="application/xml",
            timeout=(5.0, 20.0),
            retries=2,
        )
        if 200 <= int(code or 0) < 400:
            logger.info("clock OK host=%s local=%s", c["host"], local)
            return {
                "ok": True,
                "message": f"Vaqt yangilandi: {local} (+05:00)",
                "localTime": local,
                "detail": f"Terminal {c['host']}:{c['port']} soati qo‘lda o‘rnatildi (UTC+5).",
                "hint": "Webda ham «Синхронизировать часы» bor — LAN yo‘q bo‘lsa tunnel orqali.",
            }
        err = explain_http(code, text, context="clock")
        logger.error("clock HTTP %s host=%s — %s", code, c["host"], scrub(str(text)[:160]))
        return attach_error({"ok": False, "http": code}, err)
    except Exception as exc:
        err = explain(str(exc), context="clock")
        logger.exception("clock exception host=%s", c["host"])
        return attach_error({"ok": False}, err)


def run_face_sync(
    root=None,
    *,
    force: bool = False,
    failed_only: bool = False,
    queue: bool = True,
    max_seconds: float = 1800.0,
    idle_rounds: int = 4,
    on_progress: ProgressFn | None = None,
) -> dict[str, Any]:
    """
    Queue (optional) + drain pending faces until done or timeout.
    """
    root = root or find_root()
    setup_logging(root)
    started = time.monotonic()
    summary: dict[str, Any] = {
        "ok": False,
        "queued": False,
        "ticks": 0,
        "upsertOk": 0,
        "upsertFail": 0,
        "deleteOk": 0,
        "message": "",
    }
    logger.info(
        "run_face_sync start force=%s failed_only=%s queue=%s",
        force,
        failed_only,
        queue,
    )

    if queue:
        q = queue_sync(root, force=force, failed_only=failed_only)
        summary["queued"] = bool(q.get("ok"))
        summary["queue"] = q
        if not q.get("ok"):
            err = q.get("error") or explain(str(q.get("message") or ""), context="sync_queue")
            summary = attach_error(summary, err if isinstance(err, dict) else explain(str(err)))
            logger.error("run_face_sync abort queue: %s", summary.get("messageFull") or summary.get("message"))
            if on_progress:
                on_progress({**snapshot_progress(root), "local": summary, "error": summary.get("error")})
            return summary

    quiet = 0
    last_tick_err: dict[str, Any] | None = None
    while True:
        prog = snapshot_progress(root)
        if on_progress:
            payload = {**prog, "local": dict(summary)}
            if last_tick_err:
                payload["lastTickError"] = last_tick_err
            on_progress(payload)

        remaining = int(prog.get("pending") or 0) + int(prog.get("syncing") or 0)
        running = bool(prog.get("running"))
        phase = str(prog.get("phase") or "")

        if remaining > 0 or phase in ("awaiting_office_agent", "queuing", "uploading", "purging"):
            tick = drain_once(root)
            summary["ticks"] += 1
            summary["upsertOk"] += int(tick.get("upsertOk") or 0)
            summary["upsertFail"] += int(tick.get("upsertFail") or 0)
            summary["deleteOk"] += int(tick.get("deleteOk") or 0)
            if tick.get("error"):
                last_tick_err = tick["error"]
            did_work = (
                int(tick.get("upsertOk") or 0)
                + int(tick.get("upsertFail") or 0)
                + int(tick.get("deleteOk") or 0)
                + int(tick.get("deleteFail") or 0)
                + int(tick.get("purgeOk") or 0)
            ) > 0
            pending_local = int(tick.get("pending") or 0)
            if did_work or pending_local > 0:
                quiet = 0
            else:
                quiet += 1
            time.sleep(0.35 if did_work else 0.8)
        else:
            quiet += 1
            time.sleep(0.6)

        if time.monotonic() - started > max_seconds:
            err = explain(
                f"synced={prog.get('synced')} pending={remaining}",
                context="timeout",
            )
            summary = attach_error(summary, err)
            summary["ok"] = int(prog.get("synced") or 0) > 0
            logger.warning("run_face_sync timeout: %s", err["detail"])
            break

        if remaining == 0 and not running and phase in ("completed", "idle", "failed", ""):
            if quiet >= idle_rounds:
                failed = int(prog.get("failed") or 0)
                synced = int(prog.get("synced") or 0)
                total = int(prog.get("total") or 0)
                summary["ok"] = failed == 0 or synced > 0
                if phase == "failed" or (failed and synced == 0):
                    err = explain(
                        str(prog.get("message") or "Sync xato bilan tugadi"),
                        context="sync_failed",
                    )
                    # Attach first failure hint if present
                    fails = prog.get("failures") if isinstance(prog.get("failures"), list) else []
                    if fails and isinstance(fails[0], dict):
                        err["detail"] = (
                            f"{err['detail']}\nMasalan: {fails[0].get('name')}: "
                            f"{fails[0].get('error') or fails[0].get('detail') or ''}"
                        )
                        if fails[0].get("hint"):
                            err["hint"] = str(fails[0]["hint"])
                    summary = attach_error(summary, err)
                    summary["ok"] = False
                    logger.error("run_face_sync failed: %s", scrub(summary.get("messageFull") or ""))
                elif failed:
                    summary["message"] = f"Tayyor: {synced}/{total}, xato: {failed}"
                    summary["detail"] = (
                        f"{synced} ta yuz yuklandi, {failed} ta xato. "
                        "Xato qatorlarini Web yoki Link Sync panelida ko‘ring."
                    )
                    summary["hint"] = "Faqat xatolarni qayta: worklyn sync --failed-only yoki Web «Повторить»."
                    logger.warning("run_face_sync partial ok synced=%s failed=%s", synced, failed)
                else:
                    summary["message"] = prog.get("message") or f"Tayyor: {synced}/{total or synced}"
                    summary["detail"] = "Barcha navbatdagi yuzlar terminalga yozildi."
                    summary["hint"] = "Tekshirish: terminalda yuzlar ro‘yxati yoki Web status."
                    logger.info("run_face_sync OK synced=%s/%s", synced, total)
                break

    final = snapshot_progress(root)
    summary["progress"] = final
    if on_progress:
        on_progress({**final, "local": dict(summary), "done": True, "error": summary.get("error")})
    return summary
