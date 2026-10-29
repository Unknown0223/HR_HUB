from __future__ import annotations

import unittest
from unittest.mock import patch

import _pathsetup  # noqa: F401

from discovery import OK, VerifyResult
from session import OfficeLinkSession


class Faza2LinkTests(unittest.TestCase):
    """Provision configured path (rotate + register) — phase 2 link flow."""

    def test_link_requires_location(self):
        sess = OfficeLinkSession()
        sess.chosen = type(
            "D",
            (),
            {"host": "192.168.1.50", "port": 80},
        )()
        sess.verified = {"host": "192.168.1.50", "serialNumber": "SN"}
        sess.password = "GoodPass1"
        with patch("session.read_link_key", return_value="key"):
            r = sess.link_to_cloud()
        self.assertEqual(r.kind, "location")
        self.assertIn("Локация", r.message)

    def test_link_happy_path_message_russian(self):
        sess = OfficeLinkSession()
        sess.chosen = type(
            "D",
            (),
            {"host": "192.168.1.50", "port": 80},
        )()
        sess.verified = {
            "host": "192.168.1.50",
            "port": 80,
            "name": "Gate",
            "serialNumber": "SN",
            "model": "DS",
        }
        sess.password = "GoodPass1"
        sess.set_location_id("loc-1")

        class DummyBundle:
            def __init__(self):
                self.root = None
                self.gw = None
                self.tunnel = None
                self.tunnel_url = ""

            def stop(self):
                return None

        ok = VerifyResult(
            kind=OK,
            host="192.168.1.50",
            port=80,
            name="Gate",
            serialNumber="SN",
            model="DS",
        )
        dummy = DummyBundle()
        with patch("runtime_setup.ensure_tunnel_tools"), patch(
            "runtime_setup.ServiceBundle", return_value=dummy
        ), patch(
            "runtime_setup.start_tunnel",
            return_value=(object(), "https://abc.trycloudflare.com"),
        ), patch("api_client.ping", return_value=(200, {})), patch(
            "api_client.announce", return_value=(200, {})
        ), patch(
            "api_client.register_device",
            return_value=(
                200,
                {"device": {"id": "d1", "name": "Gate", "host": "192.168.1.50"}},
            ),
        ), patch("session.read_link_key", return_value="key"), patch(
            "provision.verify_password", return_value=ok
        ), patch(
            "passwords.change_admin_password",
            return_value={"ok": True, "message": "Пароль передан платформе"},
        ), patch(
            "passwords.generate_terminal_password", return_value="HrHub9xK2mP4q"
        ), patch("credential_store.save_device_credential"), patch(
            "device_email.apply_recovery_email_from_config",
            return_value={"ok": True},
        ), patch(
            "device_security.ensure_live_detection",
            return_value={"ok": True, "ready": True},
        ):
            r = sess.link_to_cloud()
        self.assertEqual(r.kind, "linked")
        self.assertTrue(
            ("Пароль" in r.message) or ("Parol" in r.message) or ("parol" in r.message.lower()),
            r.message,
        )


if __name__ == "__main__":
    unittest.main()
