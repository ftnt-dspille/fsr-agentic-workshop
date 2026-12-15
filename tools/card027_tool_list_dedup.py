#!/usr/bin/env python3
"""LIVE TOOL. Remove one inactive duplicate row from the TOOL_LIST org-context record.

Queue card 027 / task 46: an A/B test run left an inactive duplicate
"Workshop host lookup" row (Active = No) in TOOL_LIST beside the shipped active
one. This removes exactly the row given in --row, and only when it is inactive
and its active twin stays:

    python3 tools/card027_tool_list_dedup.py \
        --row "| Workshop host lookup | Workshop Hello Agent | host | No |"

Guards:
- --row must end with "| No |" (an inactive row); an active row is refused.
- The row is matched as a whole stripped line, so nothing else in the record
  changes.
- The edit is written only if the row's active twin (the same cells with
  "| Yes |") is still present afterwards; otherwise it aborts without writing,
  so a one-of-a-kind row can never be removed by mistake.

The read is lab_setup.existing_org_context and the write is the same
client.put on the record's @id that lab_setup.py's tool-list-row verbs use
(pyfsr has no organizational-context method; that is the repo's own path for
it). Idempotent: with the row already gone it prints "skip (absent)".
"""

from __future__ import annotations

import argparse
import os
import sys

sys.dont_write_bytecode = True  # a cleanup run must not leave tools/__pycache__ behind

import lab_setup  # the repo's live tool: org-context read helper  # noqa: E402

import pyfsr  # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--row", required=True,
                        help="the exact TOOL_LIST row line to remove; must end with '| No |'")
    args = parser.parse_args()

    row = args.row.strip()
    if not row.endswith("| No |"):
        print("refused: --row must be an inactive row (end with '| No |'); this tool never removes an active row")
        return 1
    twin = row[: -len("| No |")] + "| Yes |"

    client = pyfsr.FortiSOAR.from_env()
    print("box:", os.environ.get("FSR_BASE_URL"))
    rec = lab_setup.existing_org_context(client).get(("INFRA_INFO", "TOOL_LIST"))
    if rec is None:
        print("TOOL_LIST: NOT FOUND; nothing changed")
        return 1
    content = rec.get("content") or ""
    if row not in (ln.strip() for ln in content.split("\n")):
        print("skip (absent): the row is not in TOOL_LIST; nothing to do")
        return 0
    kept = "\n".join(ln for ln in content.split("\n") if ln.strip() != row)
    if twin not in kept:
        print("ABORT: the row has no active twin left after the edit; nothing written")
        return 1
    client.put(rec["@id"], data={"content": kept.rstrip() + "\n"})
    print("removed: the inactive duplicate row; the active twin row is kept")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
