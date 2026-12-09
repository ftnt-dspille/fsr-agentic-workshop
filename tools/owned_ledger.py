"""The ownership ledger: which objects on a box a workshop run created.

Cleanup never deletes by name alone. A creating step claims the object's id right after it is made (lab_setup.py
``claim``); teardown and reset delete only claimed ids (``owned-delete``, reset_lab.py). A same-named object that no
run claimed is someone else's (or an older run's): the tools refuse, say so, and never delete it.

File: ``<repo>/.docubot/owned.json`` (gitignored with the rest of ``.docubot/``), override with OWNED_LEDGER:

    {"<box>": {"<kind>": [{"id": "<uuid or module name>", "name": "<name>", "claimed": "<ISO time>"}, ...]}}

``<box>`` is the FSR_BASE_URL host. Kinds: see KINDS below.
The TypeScript twin is docubot/lib/owned.ts (chapter 10 dashboards use it); both read and write this same file.
"""

from __future__ import annotations

import json
import os
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlparse

REPO_ROOT = Path(__file__).resolve().parent.parent
LEDGER = Path(os.environ.get("OWNED_LEDGER") or REPO_ROOT / ".docubot" / "owned.json")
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
    LEDGER.parent.mkdir(parents=True, exist_ok=True)
    LEDGER.write_text(json.dumps(data, indent=1), encoding="utf-8")


def owned(box: str, kind: str) -> list[dict]:
    return list(load().get(box, {}).get(kind, []))


def claim(box: str, kind: str, obj_id: str, name: str, **extra: str) -> bool:
    """Record one object as created by a run. Returns False when it was already recorded. `extra` keeps e.g. module=."""
    if kind not in KINDS:
        raise ValueError(f"unknown ledger kind {kind!r}")
    data = load()
    rows = data.setdefault(box, {}).setdefault(kind, [])
    if any(r["id"] == obj_id for r in rows):
        return False
    rows.append({"id": obj_id, "name": name, **extra, "claimed": datetime.now(timezone.utc).isoformat(timespec="seconds")})
    _save(data)
    return True


def forget(box: str, kind: str, obj_id: str) -> None:
    data = load()
    rows = data.get(box, {}).get(kind, [])
    data.setdefault(box, {})[kind] = [r for r in rows if r["id"] != obj_id]
    _save(data)


def matches(name: str, want: str, prefix: bool) -> bool:
    return name.startswith(want) if prefix else name == want
