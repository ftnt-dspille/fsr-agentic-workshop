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


def diff_ratio(a: Path, b: Path) -> float | None:
    """Fraction of clearly-changed pixels at review resolution; None when dims differ."""
    try:
        from PIL import Image, ImageChops
    except ImportError:
        return None
    ia, ib = Image.open(a).convert("RGB"), Image.open(b).convert("RGB")
    if ia.size != ib.size:
        return None
    w = 480
    ha = round(ia.height * w / ia.width)
    diff = ImageChops.difference(ia.resize((w, ha)), ib.resize((w, ha))).convert("L")
    changed = sum(diff.histogram()[24:])
    return changed / (w * ha)


def classify(renderer, shot_ids) -> list[dict]:
    """One row per content picture: page, png, provenance class, detail, paths."""
    rows = []
    for page in sorted(CONTENT.rglob("*.md")):
        text = page.read_text(encoding="utf-8")
        capture_ids = {m.group(2).strip().split()[0]
                       for m in MARKER_RE.finditer(text) if m.group(1) == "capture"}
        for ref in IMAGE_RE.findall(text):
            png_page = page.parent / ref
            stem = png_page.stem
            chapter = page.parent.name
            staging = STAGING / chapter / png_page.name
            base = {"page": page, "png": png_page, "chapter": chapter, "stem": stem}
            if png_page.exists():
                note = color_note(png_page)
                if note:
                    base["note"] = note
            if stem in capture_ids and staging.exists():
                same = md5(staging) == md5(png_page)
                rows.append({**base, "class": "docubot",
                             "detail": "captured==published" if same else "DRIFT (staging differs from published)",
                             "staging": staging, "drift": not same})
            elif stem in capture_ids:
                rows.append({**base, "class": "docubot", "detail": "no staging copy on this machine",
                             "staging": None, "drift": False})
            elif stem in shot_ids:
                entry = renderer.SHOTS.get(stem) or renderer.TRANSCRIPTS.get(stem)
                rows.append({**base, "class": "terminal-shots",
                             "detail": fresh_svg_equal(renderer, stem, entry),
                             "staging": None, "drift": False})
            else:
                rows.append({**base, "class": "unattested",
                             "detail": f"last commit {git_last_commit_date(png_page)}",
                             "staging": None, "drift": False})
    return rows


def color_note(png: Path) -> str | None:
    """A review nudge for an all-grey terminal picture: not a single colored pixel.

    A real terminal shows color as soon as a tool emits it (jq, a TUI, pyfsr's status
    colors); a tall capture with no colored pixel at all reads as a wall of white text.
    Short shots (a version line) are fine plain, so only pictures tall enough to be a
    reading surface are flagged. Needs Pillow; None when it is missing or the picture
    has color. Downsampled first, so subpixel antialiasing fringes do not count.
    """
    try:
        from PIL import Image
    except ImportError:
        return None
    with Image.open(png).convert("RGB") as im:
        w, h = im.size
        if h < 300:
            return None
        small = im.resize((max(1, w // 4), max(1, h // 4)))
        px = list(small.getdata())
        colored = sum(1 for r, g, b in px if max(r, g, b) - min(r, g, b) > 24)
    if colored >= len(px) * 0.01:
        return None
    return "all-white text (no ANSI color)"


GALLERY_CSS = """
body { font-family: -apple-system, 'Segoe UI', sans-serif; margin: 16px; background: #f5f5f7; color: #1d1d1f; }
h1 { font-size: 20px; } h1 { font-size: 24px; margin: 30px 0 4px; border-bottom: 2px solid #1d1d1f; padding-bottom: 4px; } h2 { font-size: 16px; margin: 22px 0 6px; } h3 { font-size: 13px; margin: 14px 0 4px; color: #555; }
.bar { position: sticky; top: 0; background: #f5f5f7ee; padding: 8px 0; border-bottom: 1px solid #ddd; z-index: 5; }
.chip { display: inline-block; border: 1px solid #bbb; border-radius: 12px; padding: 2px 10px; margin: 2px; cursor: pointer; background: #fff; font-size: 12px; }
.chip.on { background: #1d1d1f; color: #fff; border-color: #1d1d1f; }
.card { display: inline-block; vertical-align: top; margin: 8px; padding: 8px; background: #fff; border-radius: 8px;
        box-shadow: 0 1px 3px #0002; max-width: 46%; }
.pair { display: flex; gap: 8px; }
.card img { max-width: 100%; height: auto; display: block; border: 1px solid #e5e5ea; border-radius: 4px; }
.meta { font-size: 11px; color: #444; margin-top: 4px; word-break: break-all; }
.badge { display: inline-block; border-radius: 8px; padding: 1px 7px; font-size: 10px; margin-right: 4px; color: #fff; }
.b-fresh { background: #2e7d32; } .b-drift { background: #e65100; } .b-nolocal { background: #616161; }
.b-unatt { background: #b71c1c; } .b-tshot { background: #1565c0; } .b-manual { background: #6a1b9a; }
.pair figure { margin: 0; } .pair figcaption { font-size: 10px; color: #666; text-align: center; }
"""

GALLERY_JS = """
function show(cls, on) {
  document.querySelectorAll('[data-classes]').forEach(el => {
    const cs = el.getAttribute('data-classes').split(' ');
    el.style.display = (!on || cs.includes(cls)) ? '' : 'none';
  });
  document.querySelectorAll('.chip').forEach(c => c.classList.toggle('on', c.dataset.cls === cls && on));
}
"""


def write_gallery(rows: list[dict], manual_ids: dict[str, set[str]]) -> Path:
    """One self-contained review page: every picture inline, drift pairs side by side."""
    out_dir = REPO_ROOT / ".docubot" / "picture-review"
    out_dir.mkdir(parents=True, exist_ok=True)
    out = out_dir / "index.html"
    rel = lambda p: Path("..") / ".." / p.relative_to(REPO_ROOT)  # noqa: E731

    counts: dict[str, int] = {}
    for r in rows:
        counts[r["class"]] = counts.get(r["class"], 0) + 1

    chips = [("all", f"all {len(rows)}"), ("drift", "drift pairs"), ("fresh", "fresh"),
             ("nolocal", "no local copy"), ("unatt", "unattested"), ("tshot", "terminal-shots"),
             ("manual", "manual steps")]
    html = [f"<!doctype html><html><head><meta charset=utf-8><title>picture review</title>",
            f"<style>{GALLERY_CSS}</style></head><body>",
            "<h1>Picture review &mdash; fsr-agentic-workshop</h1>",
            '<div class="bar">', " ".join(f'<span class="chip" data-cls="{k}" onclick="show(\'{k}\', this.dataset.cls!==\'all\' || false)">{t}</span>' for k, t in chips),
            '<span style="font-size:11px;color:#666;margin-left:8px">' + " &middot; ".join(
                f"{k}: {counts.get(k, 0)}" for k in ("docubot", "terminal-shots", "unattested")) + "</span></div>"]

    page_key = None
    chapter_key = None
    for r in sorted(rows, key=lambda r: (r["page"].relative_to(CONTENT), r["png"].name)):
        page_rel = r["page"].relative_to(CONTENT)
        if page_rel.parts[0] != chapter_key:
            chapter_key = page_rel.parts[0]
            html.append(f"<h1>{chapter_key}</h1>")
        if page_rel != page_key:
            page_key = page_rel
            html.append(f"<h2>{page_rel}</h2>")
        stem, cls = r["stem"], r["class"]
        manual = stem in manual_ids.get(str(page_rel), set())
        classes = {"docubot": ("fresh" if r["detail"] == "captured==published" else
                               ("drift" if r["drift"] else "nolocal")),
                   "terminal-shots": "tshot", "unattested": "unatt"}[cls]
        badge = {"fresh": '<span class="badge b-fresh">fresh</span>',
                 "drift": '<span class="badge b-drift">drift</span>',
                 "nolocal": '<span class="badge b-nolocal">no local copy</span>',
                 "tshot": '<span class="badge b-tshot">terminal-shots</span>',
                 "unatt": '<span class="badge b-unatt">unattested</span>'}[classes]
        manual_badge = '<span class="badge b-manual">manual step</span>' if manual else ""
        data_cls = f"{classes}{' manual' if manual else ''}"
        src = rel(r["png"])
        meta = f"{r['png'].name} &mdash; {r['detail']}"
        if r.get("note"):
            meta += f' &mdash; <span style="color:#b71c1c;font-weight:600">{r["note"]}</span>'
        if r["drift"] and r["staging"] is not None:
            ratio = diff_ratio(r["staging"], r["png"])
            meta += f" &mdash; diff {ratio:.1%}" if ratio is not None else " &mdash; dimensions differ"
            html.append(
                f'<div class="card" data-classes="{data_cls}">{badge}{manual_badge}'
                f'<div class="pair">'
                f'<figure><a href="{rel(r["staging"])}" target="_blank"><img loading="lazy" src="{rel(r["staging"])}"></a><figcaption>staged (newer)</figcaption></figure>'
                f'<figure><a href="{src}" target="_blank"><img loading="lazy" src="{src}"></a><figcaption>published</figcaption></figure>'
                f'</div><div class="meta">{meta}</div></div>')
        else:
            html.append(
                f'<div class="card" data-classes="{data_cls}">{badge}{manual_badge}'
                f'<a href="{src}" target="_blank"><img loading="lazy" src="{src}"></a>'
                f'<div class="meta">{meta}</div></div>')
    html.append(f"<script>{GALLERY_JS}</script></body></html>")
    out.write_text("\n".join(html), encoding="utf-8")
    return out


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--json", action="store_true", help="machine-readable output")
    ap.add_argument("--gallery", action="store_true",
                    help=f"write a review contact sheet to {STAGING.parent / 'picture-review' / 'index.html'} "
                         "(needs Pillow for drift diff ratios)")
    args = ap.parse_args()

    renderer, shot_ids = load_renderer()
    rows = classify(renderer, shot_ids)

    # Step-proof coverage, from the same markers the gate reads.
    steps_total = steps_manual = 0
    manual_lines: list[str] = []
    manual_ids: dict[str, set[str]] = {}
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
                manual_ids.setdefault(str(page.relative_to(CONTENT)), set()).add(man.group(1))

    if args.gallery:
        out = write_gallery(rows, manual_ids)
        print(f"wrote {out}")
        print("open it in a browser: file://" + str(out))
        return 0

    if args.json:
        print(json.dumps({
            "pictures": [
                {"page": str(r["page"].relative_to(CONTENT)), "png": r["png"].name,
                 "class": r["class"], "detail": r["detail"]}
                for r in rows
            ],
            "steps": {"total": steps_total, "manual": steps_manual,
                      "manual_list": manual_lines},
        }, indent=1))
        return 0

    by_class: dict[str, list] = {}
    for r in rows:
        by_class.setdefault(r["class"], []).append(r)

    print(f"pictures: {len(rows)} total")
    for cls in ("docubot", "terminal-shots", "unattested"):
        items = by_class.get(cls, [])
        print(f"\n== {cls} ({len(items)}) ==")
        for r in sorted(items, key=lambda r: (r["page"].relative_to(CONTENT), r["png"].name)):
            d = r["detail"]
            if r.get("note"):
                d += f"  [{r['note']}]"
            flag = "!! " if d.startswith(("DRIFT", "stale", "no ")) else "   "
            print(f"{flag}{r['page'].relative_to(CONTENT)}  {r['png'].name}  [{d}]")

    print(f"\n== steps: {steps_total} total, {steps_total - steps_manual} spec-proven, {steps_manual} manual ==")
    for line in manual_lines:
        print("  -", line)
    return 0


if __name__ == "__main__":
    sys.exit(main())
