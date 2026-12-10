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


class ModuleDeleteTests(LedgerTestCase):
    """The module delete: drop the orphaned tables when the instance has an appliance profile, else the non-dropping delete;
    and the owned-delete read-back is what the box lists, never what the delete calls implied."""

    class _Admin:
        def __init__(self, fail_drop: bool):
            self.calls: list[bool] = []
            self.fail_drop = fail_drop

        def delete_module(self, module, drop_orphan_tables, publish, remove_from_nav):
            self.calls.append(drop_orphan_tables)
            if drop_orphan_tables and self.fail_drop:
                raise ValueError("FAILED delete module: drop_orphan_tables=True needs a client built from an instance registry alias "
                                 "with an [instances.<alias>.appliance] SSH profile")

    class _Client:
        def __init__(self, admin):
            self.modules_admin = admin

    def test_no_appliance_profile_falls_back_to_the_non_dropping_delete(self):
        admin = self._Admin(fail_drop=True)
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            lab_setup.delete_module(self._Client(admin), "device_inventory")
        self.assertEqual(admin.calls, [True, False])
        self.assertIn("orphaned tables are kept", out.getvalue())

    def test_with_a_profile_the_dropping_delete_is_used_alone(self):
        admin = self._Admin(fail_drop=False)
        lab_setup.delete_module(self._Client(admin), "device_inventory")
        self.assertEqual(admin.calls, [True])

    def test_module_already_gone_after_the_dropping_call_counts_as_deleted(self):
        class Gone(self._Admin):
            def delete_module(self, module, drop_orphan_tables, **k):
                self.calls.append(drop_orphan_tables)
                if drop_orphan_tables:
                    raise RuntimeError("drop_orphan_tables needs an appliance SSH profile")
                raise RuntimeError(f"module '{module}' not found in staging or published")
        admin = Gone(True)
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            lab_setup.delete_module(self._Client(admin), "device_inventory")
        self.assertEqual(admin.calls, [True, False])
        self.assertIn("already removed", out.getvalue())

    def test_other_errors_are_not_swallowed(self):
        class Boom(self._Admin):
            def delete_module(self, *a, **k):
                raise RuntimeError("the box refused the delete")
        with self.assertRaises(RuntimeError):
            lab_setup.delete_module(self._Client(Boom(False)), "device_inventory")

    def test_an_unclaimed_module_is_refused_before_any_delete(self):
        self.put("module", "device_inventory", "device_inventory")
        def gone(client, kind, obj_id):
            raise RuntimeError("drop refused")
        with mock.patch.object(lab_setup, "_delete_one", side_effect=gone):
            code, out = self.run_verb(lab_setup.cmd_owned_delete, "module", "device_inventory", False)
        # claimed-free box: the module is unclaimed here, so the step refuses before any delete (the ledger's rule)
        self.assertEqual(code, 1)
        self.assertIn("REFUSED", out)

    def test_read_back_is_real_when_a_claimed_module_fails_to_delete(self):
        self.put("module", "device_inventory", "device_inventory")
        owned_ledger.claim(BOX, "module", "device_inventory", "device_inventory")
        def fails(client, kind, obj_id):
            raise RuntimeError("drop refused")
        with mock.patch.object(lab_setup, "_delete_one", side_effect=fails):
            code, out = self.run_verb(lab_setup.cmd_owned_delete, "module", "device_inventory", False)
        self.assertEqual(code, 1)
        self.assertIn("still present on the box: ['device_inventory']", out)

    def test_read_back_none_present_after_a_failed_call_is_reported_as_read(self):
        self.put("module", "device_inventory", "device_inventory")
        owned_ledger.claim(BOX, "module", "device_inventory", "device_inventory")
        def gone_but_raised(client, kind, obj_id):
            self.box.clear()
            raise RuntimeError("cleanup warning")
        with mock.patch.object(lab_setup, "_delete_one", side_effect=gone_but_raised):
            code, out = self.run_verb(lab_setup.cmd_owned_delete, "module", "device_inventory", False)
        self.assertEqual(code, 1)
        self.assertIn("read back: none present, but 1 delete call(s) failed", out)

    def test_an_unreadable_box_is_an_unknown_result_not_an_empty_list(self):
        self.put("module", "device_inventory", "device_inventory")
        owned_ledger.claim(BOX, "module", "device_inventory", "device_inventory")
        calls = {"n": 0}
        def read(client, kind, name, prefix):
            calls["n"] += 1
            if calls["n"] == 1:
                return [r for r in self.box if r["kind"] == kind and r["name"] == name]
            raise ConnectionError("box unreachable")
        with mock.patch.object(lab_setup, "_live", side_effect=read), \
                mock.patch.object(lab_setup, "_delete_one", side_effect=lambda c, k, i: self.box.clear()):
            code, out = self.run_verb(lab_setup.cmd_owned_delete, "module", "device_inventory", False)
        self.assertEqual(code, 1)
        self.assertIn("could not read the box back", out)
        self.assertNotIn("none present", out)


if __name__ == "__main__":
    unittest.main()


class ResetAlertsTests(LedgerTestCase):
    """reset-alerts owns the demo alerts by name: one copy each, Open; duplicates go whoever made them; others untouched."""

    def reset(self, rows):
        updates, deletes = [], []
        client = mock.MagicMock()
        client.records.return_value.update.side_effect = lambda uuid, data: updates.append((uuid, data["status"]))

        def delete(uuid, hard=False):
            deletes.append(uuid)
            rows[:] = [r for r in rows if r["uuid"] != uuid]
        client.records.return_value.delete.side_effect = delete
        named = lambda c, name: [r for r in rows if r["name"] == name]
        out = io.StringIO()
        with mock.patch.object(lab_setup, "alerts_named", side_effect=named), \
                mock.patch.object(lab_setup, "cmd_seed", return_value=0) as seed, contextlib.redirect_stdout(out):
            code = lab_setup.cmd_reset_alerts(client)
        return code, out.getvalue(), updates, deletes, seed

    def demo_rows(self):
        return [{"uuid": f"u{i}", "name": d["name"], "createDate": i} for i, d in enumerate(lab_setup.DEMO_ALERTS)]

    def test_clean_box_reopens_each_once(self):
        rows = self.demo_rows()
        code, out, updates, deletes, seed = self.reset(rows)
        self.assertEqual(code, 0, out)
        self.assertEqual(deletes, [])
        self.assertEqual(sorted(u for u, _ in updates), sorted(r["uuid"] for r in self.demo_rows()))
        self.assertTrue(all(st == "Open" for _, st in updates))
        seed.assert_not_called()

    def test_duplicates_go_even_unclaimed_oldest_kept(self):
        rows = self.demo_rows()
        rows.append({"uuid": "newer-copy", "name": BEACON, "createDate": 999})   # no run claimed it
        code, out, updates, deletes, _ = self.reset(rows)
        self.assertEqual(code, 0, out)
        self.assertEqual(deletes, ["newer-copy"])
        self.assertNotIn("newer-copy", [u for u, _ in updates])
        kept = next(r["uuid"] for r in self.demo_rows() if r["name"] == BEACON)
        self.assertIn((kept, "Open"), updates)
        self.assertTrue(any(e["id"] == kept for e in owned_ledger.owned(BOX, "alert")))

    def test_other_alerts_untouched(self):
        rows = self.demo_rows() + [{"uuid": "hand-made", "name": "Someone else's alert", "createDate": 5}]
        _, _, updates, deletes, _ = self.reset(rows)
        self.assertNotIn("hand-made", deletes)
        self.assertNotIn("hand-made", [u for u, _ in updates])

    def test_missing_demo_alert_is_seeded(self):
        rows = self.demo_rows()[1:]
        _, _, _, _, seed = self.reset(rows)
        seed.assert_called_once()
