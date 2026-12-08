#!/usr/bin/env python3
"""Check that every docubot spec in this repo loads (Playwright --list), with no box and no run.

A syntax or import error in a spec or a docubot/lib module otherwise shows up only when a live chapter run starts.
Needs the docubot kit beside this repo (or DOCUBOT=<path>); prints "skipped" and passes when it is not there.
"""

from __future__ import annotations

import os
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
KIT = Path(os.environ.get("DOCUBOT") or ROOT.parent / "docubot")
PW = KIT / "node_modules" / ".bin" / "playwright"


def main() -> int:
    if not PW.exists():
        print(f"spec-load: skipped (no docubot kit at {KIT})")
        return 0
    # Only the specs this repo tracks: a local scratch spec (docubot/.scratch) is not the repo's to check.
    tracked = subprocess.run(["git", "ls-files", "docubot/*.spec.ts", "docubot/**/*.spec.ts"], cwd=ROOT,
                             capture_output=True, text=True, check=True).stdout.split()
    specs = sorted({re.sub(r"^docubot/", "", f) for f in tracked if "/.scratch/" not in f})
    p = subprocess.run(
        [str(PW), "test", "--config=playwright.config.ts", "--list", *specs],
        cwd=KIT, env={**os.environ, "DOCUBOT_TARGET": str(ROOT)},
        capture_output=True, text=True, check=False, timeout=300,
    )
    out = p.stdout + p.stderr
    want = len(specs)
    total = re.search(r"Total: \d+ tests? in \d+ files?", out)
    if p.returncode != 0 or not total or re.search(r"SyntaxError|^Error", out, re.M):
        lines = [ln for ln in out.splitlines() if re.search(r"Error|\.spec\.ts|\.ts:\d+", ln)]
        print("\n".join(lines[:15]) or out[-2000:], file=sys.stderr)
        print("spec-load: a spec does not load", file=sys.stderr)
        return 1
    files = int(re.search(r"in (\d+) files?", total.group(0)).group(1))
    if files != want:
        print(f"spec-load: {want} specs are tracked but {files} loaded", file=sys.stderr)
        return 1
    print(f"spec-load: OK ({total.group(0)})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
