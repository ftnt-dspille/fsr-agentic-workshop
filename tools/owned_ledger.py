"""The ownership ledger: which objects on a box a workshop run created.

Cleanup never deletes by name alone. A creating step claims the object's id right after it is made (lab_setup.py
``claim``); teardown and reset delete only claimed ids (``owned-delete``, reset_lab.py). A same-named object that no
run claimed is someone else's (or an older run's): the tools refuse, say so, and never delete it.

File: ``<repo>/.docubot/owned.json`` (gitignored with the rest of ``.docubot/``), override with OWNED_LEDGER:

    {"<box>": {"<kind>": [{"id": "<uuid or module name>", "name": "<name>", "claimed": "<ISO time>"}, ...]}}

Two ways an object gets in: a run claims what it made (claim, claim-record), or a person adopts a same-named object a run
made after checking it (adopt --confirm). A connector or seed alert whose box copy matches the chapter's committed fixture
or seed spec (provenance, lab_setup.py) is claimed on the spot by owned-delete. Nothing else is deleted by name.

``<box>`` is the FSR_BASE_URL host. Kinds: see KINDS below.
The TypeScript twin is docubot/lib/owned.ts (chapter 10 dashboards use it); both read and write this same file.
"""

from __future__ import annotations

import contextlib
import json
import os
import re
import shutil
import time
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlparse

REPO_ROOT = Path(__file__).resolve().parent.parent
# One ledger per machine, shared by every checkout and worktree of this repo (entries are keyed by box inside), so a claim
# made from one checkout is seen by a run from another. DOCUBOT_LEDGER_DIR or OWNED_LEDGER override it.
LEDGER_DIR = Path(os.environ.get("DOCUBOT_LEDGER_DIR") or Path.home() / ".docubot" / "ledgers" / "fsr-agentic-workshop")
LEDGER = Path(os.environ.get("OWNED_LEDGER") or LEDGER_DIR / "owned.json")
KINDS = ("alert", "workflow", "collection", "schedule", "module", "dashboard",  # dashboard: chapter 10 (owned.ts)
         "user", "connector", "picklist", "picklist_value", "record")
# id per kind: user = person uuid; connector = "name@version"; picklist = the list's @id; picklist_value = the item's @id
# (name "<list>/<value>"); record = the record uuid (name = its field value, module = its module).


def box_key(base_url: str | None) -> str:
    base = (base_url or "").strip()
    if not base:
        return "default"
    return urlparse(base).netloc or base.rstrip("/")


def load() -> dict:
    try:
        return json.loads(LEDGER.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def _save(data: dict) -> None:
    """Write the whole ledger atomically (temp file + rename). Callers hold _locked() for their read-modify-write."""
    LEDGER.parent.mkdir(parents=True, exist_ok=True)
    tmp = LEDGER.with_name(f"{LEDGER.name}.{os.getpid()}.tmp")
    tmp.write_text(json.dumps(data, indent=1), encoding="utf-8")
    os.replace(tmp, LEDGER)


@contextlib.contextmanager
def _locked(timeout: float = 30.0):
    """An exclusive lock directory next to the ledger (the same protocol the kit's step-results writer uses, owned.json.lock
    with a pid file): two agents on one box claim at once, and an unlocked read-modify-write lost the other's claim
    (found live: 6 of 13 alert claims gone after a parallel pass). A lock whose owner pid is dead is taken over."""
    lock = LEDGER.with_name(f"{LEDGER.name}.lock")
    lock.parent.mkdir(parents=True, exist_ok=True)
    deadline = time.time() + timeout
    while True:
        try:
            os.mkdir(lock)
            (lock / "pid").write_text(str(os.getpid()), encoding="utf-8")
            break
        except FileExistsError:
            try:
                owner = int((lock / "pid").read_text(encoding="utf-8"))
            except (OSError, ValueError):
                owner = 0   # the owner is still writing its pid
            if owner and not _pid_alive(owner):
                shutil.rmtree(lock, ignore_errors=True)
                continue
            if time.time() > deadline:
                raise TimeoutError(f"ledger lock {lock} held by pid {owner} for {timeout:.0f}s")
            time.sleep(0.025)
    try:
        yield
    finally:
        shutil.rmtree(lock, ignore_errors=True)


def _pid_alive(pid: int) -> bool:
    try:
        os.kill(pid, 0)
        return True
    except PermissionError:
        return True
    except OSError:
        return False


def owned(box: str, kind: str) -> list[dict]:
    return list(load().get(box, {}).get(kind, []))


def claim(box: str, kind: str, obj_id: str, name: str, **extra: str) -> bool:
    """Record one object as created by a run. Returns False when it was already recorded. `extra` keeps e.g. module=."""
    if kind not in KINDS:
        raise ValueError(f"unknown ledger kind {kind!r}")
    with _locked():
        data = load()
        rows = data.setdefault(box, {}).setdefault(kind, [])
        if any(r["id"] == obj_id for r in rows):
            return False
        rows.append({"id": obj_id, "name": name, **extra, "claimed": datetime.now(timezone.utc).isoformat(timespec="seconds")})
        _save(data)
    return True


def forget(box: str, kind: str, obj_id: str) -> None:
    with _locked():
        data = load()
        rows = data.get(box, {}).get(kind, [])
        data.setdefault(box, {})[kind] = [r for r in rows if r["id"] != obj_id]
        _save(data)


def matches(name: str, want: str, prefix: bool) -> bool:
    return name.startswith(want) if prefix else name == want


def created_at(value) -> datetime | None:
    """A box createDate as an aware UTC datetime, or None when it cannot be read.

    The box is not consistent: alerts answer epoch numbers (seconds, or milliseconds above 1e11), other modules answer
    ISO-8601 strings. A missing or unreadable time is None; the caller decides what that means (claim skips the object).
    """
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, (int, float)) or (isinstance(value, str) and re.fullmatch(r"\s*\d+(\.\d+)?\s*", value)):
        seconds = float(value)
        if seconds > 1e11:
            seconds /= 1000.0
        return datetime.fromtimestamp(seconds, timezone.utc)
    text = str(value).strip().replace("Z", "+00:00")
    try:
        when = datetime.fromisoformat(text)
    except ValueError:
        return None
    return when if when.tzinfo else when.replace(tzinfo=timezone.utc)
