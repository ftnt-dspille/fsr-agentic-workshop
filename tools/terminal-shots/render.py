#!/usr/bin/env python3
"""Render the workshop's terminal screenshots from scrubbed, deterministic output.

Local tool, no box needed: it monkeypatches pyfsr's `agent init` verification
with demo data, records the real CLI output with rich, and writes an SVG per
shot. With a converter available (rsvg-convert, cairosvg, or playwright) it
also writes the PNG straight into the chapter page bundle and you can remove
the id from tools/pending-captures.txt.

Usage:
    python3 tools/terminal-shots/render.py [--png]

Requires: pip install pyfsr[mcp] rich
"""

from __future__ import annotations

import argparse
import contextlib
import io
import shutil
import subprocess
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
OUT = REPO_ROOT / "tools" / "terminal-shots" / "out"

#: shot id -> (chapter dir, argv for pyfsr)
SHOTS = {
    "fsa06-03-agent-init": (
        "06-setup-agent",
        ["agent", "init", "--url", "fortisoar.example.com", "--api-key", "<your-api-key>", "--no-verify-ssl"],
    ),
}

#: shot id -> (chapter dir, [(kind, text)]). kind "cmd" is a bold-green prompt
#: line, "out" is plain output. These are scrubbed transcripts of real output
#: (no box, no secrets): host is a documentation name, the token and task id are
#: placeholders. The values below are the real shape returned by an 8.0.1 box.
#: An optional third element is the SVG window title (default "pyfsr").
TRANSCRIPTS = {
    "fsa01-02-instances-add": (
        "01-intro",
        [
            ("cmd", "pyfsr instances add lab"),
            ("out", "FortiSOAR or FortiSOC URL (e.g. fortisoar.example.com): fortisoar.example.com"),
            ("out", "Sign in with an API key? (FortiSOC uses an API key) (y/n) [y]: n"),
            ("out", "Username: analyst"),
            ("out", "Password for analyst: "),
            ("out", "Verify the TLS certificate? Answer n for a lab box with a self-signed certificate (y/n) [y]: n"),
            ("out", "lab: connected to https://fortisoar.example.com (FortiSOAR 8.0.0, user:analyst)"),
            ("out", "saved lab to ~/.pyfsr/instances.toml as the default"),
            ("out", "credentials: ~/.pyfsr/lab.env (mode 600)"),
            ("out", "use it: --instance lab"),
        ],
        "pyfsr",
    ),
    "fsa04-01-trigger-result": (
        "04-build-your-own-agent",
        [
            ("cmd", "# Trigger the agent (note the plural /ai/agents), then poll for the result"),
            ('cmd', 'curl -X POST "$FSR/ai/agents/workshop_hello_agent/trigger" \\'),
            ('cmd', '  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \\'),
            ('cmd', "  -d '{\"entity\": \"host-01.example.com\"}'"),
            ("out", '{"task_id": "7699779e-9c17-...", "status": "pending"}'),
            ("out", ""),
            ('cmd', 'curl "$FSR/ai/agents/$TASK/status" -H "Authorization: Bearer $TOKEN"'),
            ("out", '{"task_id": "7699779e-9c17-...", "status": "completed"}'),
            ("out", ""),
            ('cmd', 'curl "$FSR/ai/agents/$TASK/result" -H "Authorization: Bearer $TOKEN"'),
            ("out", "{"),
            ("out", '  "answer": "hello from the workshop agent for entity: host-01.example.com",'),
            ("out", '  "confidence": "low",'),
            ("out", '  "evidence": ["fixed response; this agent makes no LLM call"],'),
            ("out", '  "logs": [],'),
            ("out", '  "phases": []'),
            ("out", "}"),
        ],
        "agent trigger",
    ),
}


def fake_verify(args):  # noqa: ANN001 - mirrors agent_setup._verify
    return {"loginid": "analyst", "email": "analyst@example.com"}


def render(shot: str, argv: list[str]) -> Path:
    from rich.console import Console

    from pyfsr.cli import agent_setup
    from pyfsr.cli.__main__ import main

    agent_setup._verify = fake_verify  # deterministic demo output, no box

    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        main(argv)
    console = Console(record=True, width=100, file=io.StringIO())
    console.print(f"$ pyfsr {' '.join(argv)}", style="bold green")
    console.print(buf.getvalue())
    OUT.mkdir(parents=True, exist_ok=True)
    svg = OUT / f"{shot}.svg"
    svg.write_text(console.export_svg(title="pyfsr"))
    return svg


def render_transcript(shot: str, lines: list[tuple[str, str]], title: str = "pyfsr") -> Path:
    from rich.console import Console

    console = Console(record=True, width=100, file=io.StringIO())
    for kind, text in lines:
        if kind == "cmd":
            console.print(f"$ {text}", style="bold green")
        else:
            console.print(text, highlight=False)
    OUT.mkdir(parents=True, exist_ok=True)
    svg = OUT / f"{shot}.svg"
    svg.write_text(console.export_svg(title=title))
    return svg


def autocrop(png: Path, pad: int = 16) -> None:
    """Trim the solid letterbox border a square-thumbnail backend (qlmanage -s)
    leaves around the terminal window, then re-add `pad` px as a TRANSPARENT
    border so the shot floats on the docs theme's own background (light or
    dark) instead of carrying a baked-in white frame. Best effort: without
    Pillow, keep the full canvas rather than fail."""
    try:
        from PIL import Image, ImageChops
    except Exception:  # noqa: BLE001 -- Pillow is an optional render-time extra
        return
    im = Image.open(png).convert("RGBA")
    bg = Image.new("RGBA", im.size, im.getpixel((0, 0)))  # the corner = border fill
    bbox = ImageChops.difference(im, bg).convert("L").getbbox()
    if not bbox:
        return
    left, top, right, bottom = bbox
    box = (max(0, left - pad), max(0, top - pad),
           min(im.width, right + pad), min(im.height, bottom + pad))
    cropped = im.crop(box)
    out = Image.new("RGBA", (cropped.width + 2 * pad, cropped.height + 2 * pad), (0, 0, 0, 0))
    out.paste(cropped, (pad, pad))
    out.save(png)


def to_png(svg: Path, png: Path) -> bool:
    if not _to_png_raw(svg, png):
        return False
    autocrop(png)
    return True


def _to_png_raw(svg: Path, png: Path) -> bool:
    if shutil.which("rsvg-convert"):
        subprocess.run(["rsvg-convert", "-o", str(png), str(svg)], check=True)
        return True
    try:
        import cairosvg

        cairosvg.svg2png(url=str(svg), write_to=str(png), scale=2.0)
        return True
    except (ImportError, OSError):  # OSError: cairo system library missing
        pass
    if sys.platform == "darwin" and shutil.which("qlmanage"):
        import tempfile

        with tempfile.TemporaryDirectory() as td:
            subprocess.run(
                ["qlmanage", "-t", "-s", "1600", str(svg), "-o", td],
                check=True,
                capture_output=True,
            )
            thumb = Path(td) / f"{svg.name}.png"
            if thumb.exists():
                shutil.copy(thumb, png)
                return True
    try:
        from playwright.sync_api import sync_playwright

        with sync_playwright() as p:
            browser = p.chromium.launch()
            page = browser.new_page(viewport={"width": 1000, "height": 800})
            page.goto(svg.resolve().as_uri())
            el = page.locator("svg").first
            el.screenshot(path=str(png))
            browser.close()
        return True
    except ImportError:
        return False


def main_cli() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--png", action="store_true", help="also convert into the page bundles")
    ap.add_argument("--only", action="append", default=[],
                    help="render only these shot ids (repeatable); default: all")
    args = ap.parse_args()
    wanted = set(args.only) or None
    missing_converter = False
    rendered = [(shot, chapter, render(shot, argv)) for shot, (chapter, argv) in SHOTS.items()
                if wanted is None or shot in wanted]
    for shot, entry in TRANSCRIPTS.items():
        chapter, lines = entry[0], entry[1]
        title = entry[2] if len(entry) > 2 else "pyfsr"
        rendered.append((shot, chapter, render_transcript(shot, lines, title)))
    for shot, chapter, svg in rendered:
        print(f"wrote {svg}")
        if args.png:
            png = REPO_ROOT / "content" / chapter / f"{shot}.png"
            if to_png(svg, png):
                print(f"wrote {png} - remove {shot} from tools/pending-captures.txt")
            else:
                missing_converter = True
                print(f"no SVG-to-PNG backend (rsvg-convert, cairosvg or playwright); kept {svg}")
    return 1 if missing_converter else 0


if __name__ == "__main__":
    sys.exit(main_cli())
