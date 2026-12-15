#!/usr/bin/env python3
"""LIVE TOOL (read-only). Cleanup proof snapshot for queue card 027 / task 46.

The card removes ch08 A/B test leftovers from a workshop box: alerts named like
"<name-contains>" created inside a one-day window, and an inactive duplicate
row in the TOOL_LIST org-context record. This script prints the state a
before/after proof needs, and changes nothing:

    python3 tools/card027_cleanup_snapshot.py \
        --name-contains "Suspicious login on jump-host-01" \
        --window-day 2026-12-13

It prints, for the box FSR_* points at:

1. every alert whose name contains NAME (server-side contains match, plus a
   Python startswith backstop), with its createDate in UTC and whether it falls
   on WINDOW-DAY, and the count inside the window. Deletion must be limited to
   the in-window rows; rows outside it are someone else's and stay.
2. the TOOL_LIST (INFRA_INFO) org-context record: its data rows, and the rows
   whose text contains NAME.
3. whether the playbook PLAYBOOK (default "Tag New Alerts", the chapter 8
   trigger playbook a cleanup must leave active) exists and is active.

Reads go through pyfsr only: client.records(...).iterate(...where_body...).
The org-context read is lab_setup.existing_org_context (pyfsr has no
organizational-context method; lab_setup.py is the repo's own path for it).
"""

from __future__ import annotations

import argparse
import datetime
import os
import sys

sys.dont_write_bytecode = True  # a proof run must not leave tools/__pycache__ behind

import lab_setup  # the repo's live tool: org-context read helper  # noqa: E402

import pyfsr  # noqa: E402


def _created_utc(value) -> datetime.datetime | None:
    """A box createDate (epoch seconds/milliseconds or ISO-8601) as aware UTC."""
    try:
        when = lab_setup.owned_ledger.created_at(value)
    except (TypeError, ValueError, OSError):
        return None
    return when


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--name-contains", required=True,
                        help="alert name text to search for (server-side contains)")
    parser.add_argument("--window-day", required=True,
                        help="the cleanup window day, YYYY-MM-DD; alerts created this day are in window")
    parser.add_argument("--playbook", default="Tag New Alerts",
                        help="playbook whose active state the snapshot reports (default: Tag New Alerts)")
    args = parser.parse_args()

    window_day = datetime.date.fromisoformat(args.window_day)
    client = pyfsr.FortiSOAR.from_env()
    print("box:", os.environ.get("FSR_BASE_URL"))

    # 1. alerts: server-side contains, then the case-sensitive startswith backstop
    recs = client.records("alerts")
    rows = list(recs.iterate(recs.where_body(f"name ~ '{args.name_contains}'"), raw=True))
    rows = [r for r in rows if str(r.get("name") or "").startswith(args.name_contains)
            or args.name_contains.lower() in str(r.get("name") or "")]
    rows.sort(key=lambda r: str(r.get("createDate")))
    in_window = 0
    print(f"alerts matching name ~ {args.name_contains!r}: {len(rows)}")
    for r in rows:
        when = _created_utc(r.get("createDate"))
        flag = "IN-WINDOW" if when and when.date() == window_day else "outside "
        if when and when.date() == window_day:
            in_window += 1
        print(f"  [{flag}] {when.isoformat() if when else 'unreadable'}  {r.get('uuid')}  {r.get('name')!r}")
    print(f"alerts created {args.window_day} in the window: {in_window}")

    # 2. TOOL_LIST org-context record
    tool = lab_setup.existing_org_context(client).get(("INFRA_INFO", "TOOL_LIST"))
    if tool is None:
        print("TOOL_LIST: NOT FOUND")
    else:
        content = tool.get("content") or ""
        data = [ln for ln in content.split("\n") if ln.strip().startswith("|") and "---" not in ln][1:]
        lookup = [ln for ln in data if args.name_contains in ln or "Workshop host lookup" in ln]
        print(f"TOOL_LIST uuid: {tool.get('uuid')}")
        print(f"TOOL_LIST data rows: {len(data)}")
        print(f"TOOL_LIST matching rows: {len(lookup)}")
        for ln in lookup:
            print(f"  {ln}")

    # 3. the playbook a cleanup must leave active
    wf = client.records("workflows")
    hits = list(wf.iterate(wf.where_body(f"name = '{args.playbook}'"), raw=True))
    for w in hits:
        active = w.get("isActive", w.get("active"))
        print(f"playbook {args.playbook!r}: uuid={w.get('uuid')} active={active}")
    if not hits:
        print(f"playbook {args.playbook!r}: NOT FOUND")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
