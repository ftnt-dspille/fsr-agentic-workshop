"""Unit tests for tools/owned_ledger.py: the ledger file and the box time parser. No box, no network.

Run: python3 -m unittest tools/test_owned_ledger.py
"""

from __future__ import annotations

import json
import sys
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import owned_ledger  # noqa: E402


class CreatedAtTests(unittest.TestCase):
    def test_epoch_seconds_float_is_the_box_alert_form(self):
        # An epoch-seconds createDate in the form the box answers for alerts.
        got = owned_ledger.created_at(1767268800.162877)
        self.assertEqual(got, datetime(2026, 1, 1, 12, 0, 0, 162877, tzinfo=timezone.utc))

    def test_epoch_milliseconds_is_scaled_down(self):
        self.assertEqual(owned_ledger.created_at(1767268800162),
                         datetime(2026, 1, 1, 12, 0, 0, 162000, tzinfo=timezone.utc))

    def test_numeric_string_is_epoch(self):
        self.assertEqual(owned_ledger.created_at("1767268800"), datetime(2026, 1, 1, 12, 0, 0, tzinfo=timezone.utc))

    def test_iso_with_z_and_fraction(self):
        self.assertEqual(owned_ledger.created_at("2026-01-01T12:00:00.892Z"),
                         datetime(2026, 1, 1, 12, 0, 0, 892000, tzinfo=timezone.utc))

    def test_iso_with_offset_keeps_its_instant(self):
        got = owned_ledger.created_at("2026-01-01T07:00:00-05:00")
        self.assertEqual(got, datetime(2026, 1, 1, 12, 0, 0, tzinfo=timezone.utc))

    def test_naive_iso_is_taken_as_utc(self):
        self.assertEqual(owned_ledger.created_at("2026-01-01T12:00:00"),
                         datetime(2026, 1, 1, 12, 0, 0, tzinfo=timezone.utc))

    def test_unreadable_values_are_none(self):
        for value in (None, "", "not a time", True, {"x": 1}):
            with self.subTest(value=value):
                self.assertIsNone(owned_ledger.created_at(value))


class LedgerFileTests(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.path = Path(self._tmp.name) / "owned.json"
        patcher = mock.patch.object(owned_ledger, "LEDGER", self.path)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.addCleanup(self._tmp.cleanup)

    def test_claim_then_owned_then_forget(self):
        self.assertTrue(owned_ledger.claim("box.test", "alert", "a-1", "Beaconing from web-server-01"))
        self.assertEqual([r["id"] for r in owned_ledger.owned("box.test", "alert")], ["a-1"])
        owned_ledger.forget("box.test", "alert", "a-1")
        self.assertEqual(owned_ledger.owned("box.test", "alert"), [])

    def test_claim_is_idempotent_per_id(self):
        self.assertTrue(owned_ledger.claim("box.test", "alert", "a-1", "x"))
        self.assertFalse(owned_ledger.claim("box.test", "alert", "a-1", "x"))
        self.assertEqual(len(owned_ledger.owned("box.test", "alert")), 1)

    def test_ledger_is_per_box(self):
        owned_ledger.claim("box.one", "alert", "a-1", "x")
        self.assertEqual(owned_ledger.owned("box.two", "alert"), [])

    def test_extra_keeps_module_for_records(self):
        owned_ledger.claim("box.test", "record", "r-1", "Open case 1", module="cases")
        self.assertEqual(owned_ledger.owned("box.test", "record")[0]["module"], "cases")

    def test_unknown_kind_is_refused(self):
        with self.assertRaises(ValueError):
            owned_ledger.claim("box.test", "widget", "w-1", "x")

    def test_file_shape_matches_the_typescript_twin(self):
        owned_ledger.claim("box.test", "connector", "dad-joke@1.0.0", "dad-joke")
        data = json.loads(self.path.read_text(encoding="utf-8"))
        self.assertEqual(data["box.test"]["connector"][0]["id"], "dad-joke@1.0.0")
        self.assertIn("claimed", data["box.test"]["connector"][0])

    def test_matches_exact_and_prefix(self):
        self.assertTrue(owned_ledger.matches("Suspicious login burst", "Suspicious login", True))
        self.assertFalse(owned_ledger.matches("Suspicious login burst", "Suspicious login", False))
        self.assertTrue(owned_ledger.matches("Suspicious login", "Suspicious login", False))


if __name__ == "__main__":
    unittest.main()
