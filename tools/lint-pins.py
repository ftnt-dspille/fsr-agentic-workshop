#!/usr/bin/env python3
"""Install-line gate: the ``pip install`` line every page tells a student to run is real and consistent.

The proof runs used to take the toolkit from the operator's own checkout, so a page could pin a version
that was never published, or one with known breakage, and every chapter still passed. This gate checks the
pins themselves:

ERROR  pip-mismatch     two pages give different ``pip install`` requirement sets
ERROR  pin-unpublished  an ``==`` pin (or a ``>=`` floor) that PyPI does not have
ERROR  floor-too-low    a page floor below the floor the pinned toolkit itself declares
ERROR  prose-floor      a "<pkg> (X or newer)" sentence that disagrees with the pinned toolkit's floor

``--print`` prints the canonical requirement list (one per line) for docubot to install, and checks
nothing on PyPI. ``--offline`` skips the PyPI checks. Exit status 0 when there are no errors.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CONTENT = ROOT / "content"
PIP_RE = re.compile(r'pip install((?:\s+"[^"]+")+)')
REQ_RE = re.compile(r'"([A-Za-z0-9_.\-]+)(?:\[[A-Za-z0-9_,]+\])?\s*(==|>=)\s*([0-9][0-9A-Za-z.\-]*)"')
PROSE_RE = re.compile(r"([a-z][a-z0-9\-]+) \(([0-9]+\.[0-9]+\.[0-9]+) or newer\)")
TOOLKIT = "fsr-agentic-toolkit"


def vkey(v: str) -> tuple:
    return tuple(int(p) if p.isdigit() else 0 for p in re.split(r"[.\-]", v))


def page_pins() -> dict[str, list[tuple[str, str, str]]]:
    """{page: [(name, op, version), ...]} for every pip install line in content/."""
    out: dict[str, list[tuple[str, str, str]]] = {}
    for md in sorted(CONTENT.rglob("*.md")):
        for m in PIP_RE.finditer(md.read_text(encoding="utf-8")):
            reqs = [(n.lower(), op, v) for n, op, v in REQ_RE.findall(m.group(1))]
            if reqs:
                out.setdefault(str(md.relative_to(ROOT)), []).append(tuple(reqs))  # type: ignore[arg-type]
    return out


def pypi(name: str, version: str | None = None) -> dict | None:
    url = f"https://pypi.org/pypi/{name}/{version}/json" if version else f"https://pypi.org/pypi/{name}/json"
    try:
        with urllib.request.urlopen(url, timeout=20) as r:
            return json.load(r)
    except Exception:  # noqa: BLE001 - 404 or no network both read as "not there"
        return None


def declared_floors(info: dict) -> dict[str, str]:
    """``name>=X`` floors from a release's requires_dist (extras/markers ignored)."""
    floors: dict[str, str] = {}
    for req in info.get("info", {}).get("requires_dist") or []:
        if ";" in req:
            continue
        m = re.match(r"([A-Za-z0-9_.\-]+)\s*\(?\s*>=\s*([0-9][0-9A-Za-z.\-]*)", req)
        if m:
            floors[m.group(1).lower().replace("_", "-")] = m.group(2)
    return floors


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--print", action="store_true", help="print the canonical requirements and exit")
    ap.add_argument("--offline", action="store_true", help="skip the PyPI checks")
    a = ap.parse_args()

    pins = page_pins()
    sets = {line for lines in pins.values() for line in lines}
    errors: list[str] = []
    if not sets:
        errors.append("ERROR  pip-mismatch     no pip install line found in content/")
    elif len(sets) > 1:
        for page, lines in pins.items():
            for line in lines:
                errors.append(f"ERROR  pip-mismatch     {page}: {' '.join(n + op + v for n, op, v in line)}")
    canonical = sorted(next(iter(sets))) if sets else []

    if a.print:
        if errors:
            print("\n".join(errors), file=sys.stderr)
            return 1
        print("\n".join(f"{n}{op}{v}" for n, op, v in canonical))
        return 0

    if not a.offline and canonical:
        toolkit_floors: dict[str, str] = {}
        for name, op, ver in canonical:
            rel = pypi(name, ver)
            if rel is None:
                errors.append(f"ERROR  pin-unpublished  {name}{op}{ver}: PyPI has no {name} {ver}")
            elif name == TOOLKIT and op == "==":
                toolkit_floors = declared_floors(rel)
        for name, op, ver in canonical:
            want = toolkit_floors.get(name)
            if op == ">=" and want and vkey(ver) < vkey(want):
                errors.append(f"ERROR  floor-too-low    {name}>={ver}: {TOOLKIT} itself needs {name}>={want}")
        for md in sorted(CONTENT.rglob("*.md")):
            for pkg, ver in PROSE_RE.findall(md.read_text(encoding="utf-8")):
                want = toolkit_floors.get(pkg)
                if want and ver != want:
                    errors.append(f"ERROR  prose-floor      {md.relative_to(ROOT)}: says {pkg} {ver} or newer, "
                                  f"{TOOLKIT} needs {want}")

    print("\n".join(errors) if errors else
          f"lint-pins: OK ({len(pins)} pages agree: {' '.join(n + op + v for n, op, v in canonical)})")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
