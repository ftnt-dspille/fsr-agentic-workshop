#!/usr/bin/env python3
"""Audit every picture in content/: where it came from, and whether it still matches its source.

Three provenance classes:

  docubot        the page has a ``<!-- capture: <id> -->`` marker for the png's stem and a
                 staging copy exists under .docubot/staging/<chapter>/ (a docubot spec run
                 wrote it: a real interaction with the box, gated and scrubbed).
                 Freshness: md5(staging) vs md5(content) -- DRIFT means staging was
                 re-captured (or content edited) after the publish.
  terminal-shots the png's stem is a shot id in tools/terminal-shots/render.py
                 (SHOTS or TRANSCRIPTS): a deterministic local render of a scrubbed
                 transcript. Freshness: a fresh SVG render must equal the tracked
                 tools/terminal-shots/out/<id>.svg byte for byte.
  unattested     neither: a hand-placed picture with no marker and no renderer entry.
                 Nothing in the repo can vouch for what it shows; git's last-touch date
                 is its only age signal. These are the audit's finding to close.

Also reports the step-proof coverage: steps the specs prove vs steps marked ``manual:``.

Usage:
    python3 tools/audit-pictures.py [--json]
"""

from __future__ import annotations

import argparse
import hashlib
import importlib.util
import json
import re
import subprocess
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
CONTENT = REPO_ROOT / "content"
STAGING = REPO_ROOT / ".docubot" / "staging"
OUT_SVGS = REPO_ROOT / "tools" / "terminal-shots" / "out"

# Same marker grammar lint-steps.py owns; loaded from it so the two never diverge.
_spec = importlib.util.spec_from_file_location("lint_steps", REPO_ROOT / "tools" / "lint-steps.py")
_lint = importlib.util.module_from_spec(_spec)
sys.modules[_spec.name] = _lint
_spec.loader.exec_module(_lint)

MARKER_RE = _lint.MARKER_RE
IMAGE_RE = re.compile(r"!\[[^\]]*\]\(([^)]+\.png)(?:\?[^)]*)?\)")


def md5(path: Path) -> str:
    return hashlib.md5(path.read_bytes()).hexdigest()


def load_renderer():
    spec = importlib.util.spec_from_file_location("render", REPO_ROOT / "tools" / "terminal-shots" / "render.py")
    mod = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = mod
    spec.loader.exec_module(mod)
    ids = set(mod.SHOTS) | set(mod.TRANSCRIPTS)
    return mod, ids


def git_last_commit_date(path: Path) -> str:
    out = subprocess.run(
        ["git", "log", "-1", "--format=%cs", "--", str(path)],
        cwd=REPO_ROOT, capture_output=True, text=True,
    ).stdout.strip()
    return out or "never committed"


def fresh_svg_equal(mod, shot: str, entry) -> str:
    """Re-render the transcript/shot SVG in memory and compare to the tracked out/<id>.svg.

    Only transcripts re-render without a pyfsr module patch; SHOTS entries that
    reference modules the current pyfsr no longer ships report as stale-render.
    """
    tracked = OUT_SVGS / f"{shot}.svg"
    if not tracked.exists():
        return "no tracked svg"
    if shot not in mod.TRANSCRIPTS:
        return "stale-render (SHOTS entry not re-runnable; see render.py)"
    try:
        from rich.console import Console
    except ImportError:
        return "unverifiable (pip install rich to re-render)"
    import io
    chapter, lines = entry[0], entry[1]
    console = Console(record=True, width=100, file=io.StringIO())
    for kind, text in lines:
        if kind == "cmd":
            console.print(f"$ {text}", style="bold green")
        else:
            console.print(text, highlight=False)
    svg = console.export_svg(title=entry[2] if len(entry) > 2 else "pyfsr")
    return "current" if svg == tracked.read_text(encoding="utf-8") else "DRIFT (re-render differs from tracked svg)"


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--json", action="store_true", help="machine-readable output")
    args = ap.parse_args()

    renderer, shot_ids = load_renderer()

    rows = []  # (page, png, class, detail)
    for page in sorted(CONTENT.rglob("*.md")):
        text = page.read_text(encoding="utf-8")
        capture_ids = {m.group(2).strip().split()[0]
                       for m in MARKER_RE.finditer(text) if m.group(1) == "capture"}
        for ref in IMAGE_RE.findall(text):
            png_page = page.parent / ref
            stem = png_page.stem
            chapter = page.parent.name
            staging = STAGING / chapter / png_page.name
            if stem in capture_ids and staging.exists():
                detail = ("captured==published" if md5(staging) == md5(png_page)
                          else "DRIFT (staging differs from published)")
                rows.append((page, png_page.name, "docubot", detail))
            elif stem in capture_ids:
                rows.append((page, png_page.name, "docubot", "no staging copy on this machine"))
            elif stem in shot_ids:
                entry = renderer.SHOTS.get(stem) or renderer.TRANSCRIPTS.get(stem)
                rows.append((page, png_page.name, "terminal-shots", fresh_svg_equal(renderer, stem, entry)))
            else:
                rows.append((page, png_page.name, "unattested", f"last commit {git_last_commit_date(png_page)}"))

    # Step-proof coverage, from the same markers the gate reads.
    steps_total = steps_manual = 0
    manual_lines = []
    for page in sorted(CONTENT.rglob("*.md")):
        for m in MARKER_RE.finditer(page.read_text(encoding="utf-8")):
            if m.group(1) != "step":
                continue
            steps_total += 1
            body = m.group(2).strip()
            man = _lint.MANUAL_RE.match(body)
            if man and man.group(2):
                steps_manual += 1
                manual_lines.append(f"{page.relative_to(CONTENT)}: {man.group(1)} manual: {man.group(2)}")

    if args.json:
        print(json.dumps({
            "pictures": [
                {"page": str(p.relative_to(CONTENT)), "png": n, "class": c, "detail": d}
                for p, n, c, d in rows
            ],
            "steps": {"total": steps_total, "manual": steps_manual,
                      "manual_list": manual_lines},
        }, indent=1))
        return 0

    by_class: dict[str, list] = {}
    for p, n, c, d in rows:
        by_class.setdefault(c, []).append((p, n, d))

    print(f"pictures: {len(rows)} total")
    for cls in ("docubot", "terminal-shots", "unattested"):
        items = by_class.get(cls, [])
        print(f"\n== {cls} ({len(items)}) ==")
        for p, n, d in sorted(items):
            flag = "!! " if d.startswith(("DRIFT", "stale", "no ")) else "   "
            print(f"{flag}{p.relative_to(CONTENT)}  {n}  [{d}]")

    print(f"\n== steps: {steps_total} total, {steps_total - steps_manual} spec-proven, {steps_manual} manual ==")
    for line in manual_lines:
        print("  -", line)
    return 0


if __name__ == "__main__":
    sys.exit(main())
