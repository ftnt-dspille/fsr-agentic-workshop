#!/usr/bin/env python3
"""Turn a picture split into parts (<stem>-partN.png, from docubot's capture) into a carousel on its page.

    python3 tools/carousel-parts.py <page.md> <stem> [--autoplay false] [--height 600px] [--dry-run]

For the page's `![...](<stem>.png...)` picture and its `<!-- capture: <stem> -->` marker, it:
  - writes the slide list into the page's front matter under the key <stem with _>: one entry per part, image
    <stem>-partN.png, caption "Part N of M" (the carousel shortcode reads that key by name);
  - replaces the picture line with `{{< carousel name="<stem with _>" height="..." autoplay="false" >}}`;
  - replaces the marker with one `<!-- capture: <stem>-partN -->` per part, so lint-steps still sees each part's PNG.
Parts are found on disk: every <stem>-partN.png in the page's folder, in order. The page must already have them.
Autoplay defaults to off: a conversation must not advance by itself. Pass --autoplay true for a non-chat carousel.
"""
from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path


def parts_on_disk(folder: Path, stem: str) -> list[str]:
    found = []
    for p in folder.glob(f"{stem}-part*.png"):
        m = re.fullmatch(re.escape(stem) + r"-part(\d+)\.png", p.name)
        if m:
            found.append((int(m.group(1)), p.name))
    return [name for _, name in sorted(found)]


def split_front_matter(text: str) -> tuple[str, str]:
    if not text.startswith("---"):
        raise SystemExit("page has no front matter")
    end = text.index("\n---", 3)
    return text[: end + 4], text[end + 4 :]


def carousel_name(stem: str) -> str:
    """The carousel's name and its front-matter key: the capture id with underscores (unique per capture on a page)."""
    return stem.replace("-", "_")


def slide_block(stem: str, parts: list[str]) -> str:
    lines = [f"{stem}:"]
    for i, name in enumerate(parts, 1):
        lines.append(f"  - image: {name}")
        lines.append(f'    caption: "Part {i} of {len(parts)}"')
    return "\n".join(lines) + "\n"


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("page")
    ap.add_argument("stem")
    ap.add_argument("--autoplay", default="false", choices=["true", "false"])
    ap.add_argument("--height", default="600px")
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args()
    page = Path(a.page)
    parts = parts_on_disk(page.parent, a.stem)
    if len(parts) < 2:
        raise SystemExit(f"{a.stem}: fewer than two parts on disk in {page.parent}")
    text = page.read_text()
    front, body = split_front_matter(text)
    # The picture line: the first markdown image of this stem (its ?height suffix is optional).
    pic = re.compile(r"^!\[[^\]]*\]\(" + re.escape(a.stem) + r"\.png(?:\?[^)]*)?\)[ \t]*$", re.M)
    if not pic.search(body):
        raise SystemExit(f"{a.stem}: no picture line `![..]({a.stem}.png)` in {page}")
    name = carousel_name(a.stem)
    carousel = f'{{{{< carousel name="{name}" height="{a.height}" autoplay="{a.autoplay}" >}}}}'
    body = pic.sub(carousel, body, count=1)
    # Front matter: the slide list under the stem key (replace an existing one).
    key = re.compile(r"^" + re.escape(name) + r":\n(?:  .*\n?)*", re.M)
    block = slide_block(name, parts)
    if key.search(front):
        front = key.sub(block, front, count=1)
    else:
        front = front[: -len("\n---")] + "\n" + block + "---"
    # Markers: one per part.
    marker = re.compile(r"^<!-- capture: " + re.escape(a.stem) + r" -->\n", re.M)
    markers = "".join(f"<!-- capture: {p[:-4]} -->\n" for p in parts)
    if marker.search(body):
        body = marker.sub(markers, body, count=1)
    else:
        body = markers + body
    out = front + body
    if a.dry_run:
        sys.stdout.write(out[: 1200] + "\n...\n")
        return 0
    page.write_text(out)
    print(f"{page}: {a.stem} -> carousel of {len(parts)} part(s), autoplay={a.autoplay}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
