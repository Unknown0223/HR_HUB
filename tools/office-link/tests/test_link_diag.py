"""link_diag — explain + scrub."""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from link_diag import explain, explain_http, scrub  # noqa: E402


def test_explain_not_linked():
    e = explain("deviceId yo‘q", context="not_linked")
    assert e["code"] == "not_linked"
    assert "Ulash" in e["hint"] or "ulang" in e["hint"].lower()
    assert e["detail"]


def test_explain_auth_401():
    e = explain_http(401, {"message": "bad key"}, context="sync_queue")
    assert e["code"] == "auth"
    assert "401" in e["detail"] or "kalit" in e["detail"].lower() or "pairing" in e["hint"].lower()


def test_explain_network():
    e = explain("Connection refused", http=0)
    assert e["code"] == "network"
    assert e["hint"]


def test_scrub_secrets():
    s = scrub("password=secret123 token=abc X-Device-Link-Key: xyz")
    assert "secret123" not in s
    assert "***" in s
