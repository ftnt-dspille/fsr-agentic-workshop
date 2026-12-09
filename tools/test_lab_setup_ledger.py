"""Unit tests for the ownership verbs in tools/lab_setup.py (claim, owned-delete, adopt) and the failure reason.

The box is stubbed: _live answers from a fixture list and _delete_one records what it would delete. The ledger file is a
temp file. Nothing touches a box or the real .docubot/owned.json.

Run: python3 -m unittest tools/test_lab_setup_ledger.py
"""

from __future__ import annotations

import contextlib
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import lab_setup  # noqa: E402
import owned_ledger  # noqa: E402

BOX = "box.test"
BEACON = "Beaconing from web-server-01"
SINCE = "2026-01-01T12:00:00.892Z"
EPOCH_AFTER = 1767268801.5           # 2026-01-01 12:00:01 UTC, after SINCE
EPOCH_BEFORE = 1767225600.516171  # 2026-01-01 00:00:00 UTC, before SINCE


class LedgerTestCase(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        for patcher in (mock.patch.object(owned_ledger, "LEDGER", Path(self._tmp.name) / "owned.json"),
                        mock.patch.object(lab_setup, "BOX", BOX)):
            patcher.start()
            self.addCleanup(patcher.stop)
        self.deleted: list[tuple[str, str]] = []
        self.box: list[dict] = []   # what _live answers: the box's objects of the kind asked for

        def fake_live(client, kind, name, prefix):
            return [r for r in self.box if r["kind"] == kind and
                    (r["name"].startswith(name) if prefix else r["name"] == name)]

        def fake_delete(client, kind, obj_id):
            self.deleted.append((kind, obj_id))
            self.box[:] = [r for r in self.box if not (r["kind"] == kind and r["id"] == obj_id)]

        for patcher in (mock.patch.object(lab_setup, "_live", side_effect=fake_live),
                        mock.patch.object(lab_setup, "_delete_one", side_effect=fake_delete)):
            patcher.start()
            self.addCleanup(patcher.stop)

    def run_verb(self, fn, *args):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = fn(None, *args)
        return code, out.getvalue()

    def put(self, kind, obj_id, name, created=None, **extra):
        self.box.append({"kind": kind, "id": obj_id, "name": name, "created": created, **extra})


class ClaimWindowTests(LedgerTestCase):
    def test_epoch_alert_created_after_since_is_claimed(self):
        # The regression: box alerts answer epoch numbers, and the claim used to crash parsing them as ISO.
        self.put("alert", "a-1", BEACON, created=EPOCH_AFTER)
        code, out = self.run_verb(lab_setup.cmd_claim, "alert", BEACON, False, SINCE)
        self.assertEqual(code, 0)
        self.assertIn("claim alert 'Beaconing from web-server-01': 1 new", out)
        self.assertEqual([r["id"] for r in owned_ledger.owned(BOX, "alert")], ["a-1"])

    def test_epoch_alert_created_before_since_is_not_claimed(self):
        self.put("alert", "a-0", BEACON, created=EPOCH_BEFORE)
        code, out = self.run_verb(lab_setup.cmd_claim, "alert", BEACON, False, SINCE)
        self.assertEqual(code, 0)
        self.assertEqual(owned_ledger.owned(BOX, "alert"), [])

    def test_iso_created_is_compared_too(self):
        self.put("workflow", "w-1", "Diagnose Practice", created="2026-01-01T12:10:00+00:00")
        self.run_verb(lab_setup.cmd_claim, "workflow", "Diagnose Practice", False, SINCE)
        self.assertEqual([r["id"] for r in owned_ledger.owned(BOX, "workflow")], ["w-1"])

    def test_unreadable_creation_time_is_skipped_with_a_reason_when_a_window_is_set(self):
        self.put("alert", "a-2", BEACON, created="garbage")
        _, out = self.run_verb(lab_setup.cmd_claim, "alert", BEACON, False, SINCE)
        self.assertIn("no readable creation time", out)
        self.assertEqual(owned_ledger.owned(BOX, "alert"), [])

    def test_without_since_every_match_is_claimed(self):
        self.put("alert", "a-3", BEACON, created=None)
        self.run_verb(lab_setup.cmd_claim, "alert", BEACON, False, None)
        self.assertEqual([r["id"] for r in owned_ledger.owned(BOX, "alert")], ["a-3"])

    def test_bad_since_is_a_clear_error(self):
        with self.assertRaises(SystemExit) as cm:
            lab_setup.cmd_claim(None, "alert", BEACON, False, "yesterday")
        self.assertIn("--since must be an ISO-8601 time", str(cm.exception))


class OwnedDeleteTests(LedgerTestCase):
    def test_deletes_only_claimed_objects(self):
        self.put("alert", "a-1", BEACON, created=EPOCH_AFTER)
        owned_ledger.claim(BOX, "alert", "a-1", BEACON)
        code, out = self.run_verb(lab_setup.cmd_owned_delete, "alert", BEACON, False)
        self.assertEqual(code, 0, out)
        self.assertEqual(self.deleted, [("alert", "a-1")])
        self.assertEqual(owned_ledger.owned(BOX, "alert"), [])

    def test_unclaimed_match_is_refused_with_the_adopt_command_and_nothing_is_deleted(self):
        self.put("alert", "a-9", BEACON, created=EPOCH_AFTER, sourceIp="198.51.100.7")
        code, out = self.run_verb(lab_setup.cmd_owned_delete, "alert", BEACON, False)
        self.assertEqual(code, 1)
        self.assertIn("REFUSED: alert 'Beaconing from web-server-01' is on the box", out)
        self.assertIn("python3 tools/lab_setup.py adopt alert 'Beaconing from web-server-01' --confirm", out)
        self.assertEqual(self.deleted, [])

    def test_adopt_command_quotes_names_and_keeps_prefix(self):
        cmd = lab_setup.adopt_command("alert", "Suspicious login", True)
        self.assertEqual(cmd, "python3 tools/lab_setup.py adopt alert 'Suspicious login' --prefix --confirm")

    def test_connector_with_the_shipped_fixture_version_is_claimed_by_provenance(self):
        # dad-joke was installed before the ledger existed. The committed fixture is dad-joke 1.0.0, so the box copy is ours.
        self.put("connector", "dad-joke@1.0.0", "dad-joke")
        code, out = self.run_verb(lab_setup.cmd_owned_delete, "connector", "dad-joke", False)
        self.assertEqual(code, 0, out)
        self.assertIn("claimed by provenance: connector 'dad-joke'", out)
        self.assertEqual(self.deleted, [("connector", "dad-joke@1.0.0")])

    def test_connector_at_another_version_is_refused(self):
        self.put("connector", "dad-joke@9.9.9", "dad-joke")
        code, out = self.run_verb(lab_setup.cmd_owned_delete, "connector", "dad-joke", False)
        self.assertEqual(code, 1)
        self.assertIn("REFUSED", out)
        self.assertEqual(self.deleted, [])

    def test_connector_with_no_committed_fixture_is_refused(self):
        self.put("connector", "some-hub-connector@1.0.0", "some-hub-connector")
        code, _ = self.run_verb(lab_setup.cmd_owned_delete, "connector", "some-hub-connector", False)
        self.assertEqual(code, 1)
        self.assertEqual(self.deleted, [])

    def test_seed_alert_with_the_seed_sourceip_is_claimed_by_provenance(self):
        self.put("alert", "a-7", BEACON, created=EPOCH_BEFORE, sourceIp="203.0.113.99")
        code, out = self.run_verb(lab_setup.cmd_owned_delete, "alert", BEACON, False)
        self.assertEqual(code, 0, out)
        self.assertIn("the seed creates this alert with sourceIp 203.0.113.99", out)
        self.assertEqual(self.deleted, [("alert", "a-7")])

    def test_alert_named_like_a_seed_but_with_another_sourceip_is_refused(self):
        self.put("alert", "a-8", BEACON, created=EPOCH_BEFORE, sourceIp="198.51.100.7")
        code, _ = self.run_verb(lab_setup.cmd_owned_delete, "alert", BEACON, False)
        self.assertEqual(code, 1)
        self.assertEqual(self.deleted, [])


class AdoptTests(LedgerTestCase):
    def test_without_confirm_lists_and_records_nothing(self):
        self.put("alert", "a-1", BEACON, created=EPOCH_AFTER, sourceIp="198.51.100.7")
        code, out = self.run_verb(lab_setup.cmd_adopt, "alert", BEACON, False, None, False)
        self.assertEqual(code, 0)
        self.assertIn("would adopt alert: Beaconing from web-server-01", out)
        self.assertIn("nothing recorded", out)
        self.assertEqual(owned_ledger.owned(BOX, "alert"), [])

    def test_with_confirm_records_then_owned_delete_removes_it(self):
        self.put("alert", "a-1", BEACON, created=EPOCH_AFTER, sourceIp="198.51.100.7")
        self.run_verb(lab_setup.cmd_adopt, "alert", BEACON, False, None, True)
        self.assertEqual([r["id"] for r in owned_ledger.owned(BOX, "alert")], ["a-1"])
        code, _ = self.run_verb(lab_setup.cmd_owned_delete, "alert", BEACON, False)
        self.assertEqual(code, 0)
        self.assertEqual(self.deleted, [("alert", "a-1")])

    def test_since_window_limits_what_is_adopted(self):
        self.put("alert", "a-old", BEACON, created=EPOCH_BEFORE)
        self.put("alert", "a-new", BEACON, created=EPOCH_AFTER)
        self.run_verb(lab_setup.cmd_adopt, "alert", BEACON, False, SINCE, True)
        self.assertEqual([r["id"] for r in owned_ledger.owned(BOX, "alert")], ["a-new"])

    def test_nothing_to_adopt_says_so(self):
        _, out = self.run_verb(lab_setup.cmd_adopt, "alert", BEACON, False, None, True)
        self.assertIn("nothing unclaimed matches", out)


class FailureReasonTests(LedgerTestCase):
    def test_an_unexpected_error_prints_its_real_reason_on_stdout(self):
        # The step reads stdout when a verb fails. Before the fix a crash put only a traceback on stderr and the step
        # showed "failed:" with nothing after it.
        with mock.patch.object(lab_setup, "build_client", return_value=object()), \
                mock.patch.object(lab_setup, "_live", side_effect=ValueError("Invalid isoformat string: '1767268800.1'")), \
                mock.patch.object(lab_setup, "resolve_env", return_value={}), \
                contextlib.redirect_stderr(io.StringIO()):
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                code = lab_setup.main(["claim", "alert", BEACON, "--since", SINCE])
        self.assertEqual(code, 1)
        self.assertIn("lab_setup claim failed: ValueError: Invalid isoformat string", out.getvalue())


if __name__ == "__main__":
    unittest.main()
