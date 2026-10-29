"""face_sync helper — progress snapshot + run loop with mocks."""
from __future__ import annotations

import sys
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import face_sync  # noqa: E402


def test_derive_snapshot_idle_without_device(tmp_path: Path):
    with patch.object(face_sync, "_ctx", return_value={
        "root": tmp_path,
        "api": "http://api.test",
        "tenant": "demo",
        "key": "k",
        "pairing": None,
        "device_id": "",
        "host": "",
        "port": 80,
        "username": "admin",
        "password": "",
    }):
        snap = face_sync.snapshot_progress(tmp_path)
    assert snap["ok"] is False
    blob = f"{snap.get('message')} {snap.get('detail')} {(snap.get('error') or {})}"
    assert "ulanmagan" in blob.lower() or "ulash" in blob.lower() or "device" in blob.lower()


def test_snapshot_maps_server_progress(tmp_path: Path):
    with patch.object(face_sync, "_ctx", return_value={
        "root": tmp_path,
        "api": "http://api.test",
        "tenant": "demo",
        "key": "secret",
        "pairing": None,
        "device_id": "dev1",
        "host": "192.168.1.10",
        "port": 80,
        "username": "admin",
        "password": "x",
    }), patch.object(
        face_sync,
        "sync_progress",
        return_value=(
            200,
            {
                "running": True,
                "phase": "awaiting_office_agent",
                "percent": 40,
                "synced": 8,
                "total": 20,
                "pending": 12,
                "syncing": 0,
                "failed": 0,
                "message": "Agent kutilmoqda",
                "currentNames": ["Ali"],
            },
        ),
    ):
        snap = face_sync.snapshot_progress(tmp_path)
    assert snap["ok"] is True
    assert snap["percent"] == 40
    assert snap["mode"] == "agent"
    assert snap["pending"] == 12


def test_run_face_sync_drains_until_idle(tmp_path: Path):
    calls = {"n": 0}
    progress_events: list[dict] = []

    def fake_queue(*_a, **_kw):
        return {"ok": True, "queued": True}

    def fake_snap(_root=None):
        calls["n"] += 1
        if calls["n"] < 3:
            return {
                "ok": True,
                "running": True,
                "phase": "awaiting_office_agent",
                "percent": 10 * calls["n"],
                "synced": calls["n"],
                "total": 5,
                "pending": 5 - calls["n"],
                "syncing": 0,
                "failed": 0,
                "message": "uploading",
                "mode": "agent",
            }
        return {
            "ok": True,
            "running": False,
            "phase": "completed",
            "percent": 100,
            "synced": 5,
            "total": 5,
            "pending": 0,
            "syncing": 0,
            "failed": 0,
            "message": "done",
            "mode": "idle",
        }

    def fake_drain(_root=None):
        return {"upsertOk": 1, "upsertFail": 0, "deleteOk": 0, "pending": 0}

    with patch.object(face_sync, "queue_sync", side_effect=fake_queue), patch.object(
        face_sync, "snapshot_progress", side_effect=fake_snap
    ), patch.object(face_sync, "drain_once", side_effect=fake_drain), patch.object(
        face_sync.time, "sleep", return_value=None
    ):
        result = face_sync.run_face_sync(
            tmp_path,
            queue=True,
            idle_rounds=1,
            on_progress=progress_events.append,
        )

    assert result["ok"] is True
    assert result["ticks"] >= 1
    assert result["upsertOk"] >= 1
    assert any(e.get("done") for e in progress_events)


def test_queue_sync_http_error(tmp_path: Path):
    with patch.object(face_sync, "_ctx", return_value={
        "root": tmp_path,
        "api": "http://api.test",
        "tenant": "demo",
        "key": "k",
        "pairing": None,
        "device_id": "dev1",
        "host": "1.1.1.1",
        "port": 80,
        "username": "admin",
        "password": "p",
    }), patch.object(
        face_sync, "queue_face_sync", return_value=(401, {"message": "bad key"})
    ):
        out = face_sync.queue_sync(tmp_path)
    assert out["ok"] is False
    blob = f"{out.get('message')} {out.get('detail')} {out.get('messageFull')} {(out.get('error') or {})}"
    assert "bad key" in blob.lower() or "ruxsat" in blob.lower() or "401" in blob
