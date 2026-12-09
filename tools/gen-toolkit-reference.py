#!/usr/bin/env python3
"""Write content/13-reference/03-tools-and-skills.md from the pinned toolkit's own listings.

Run after the toolkit pin changes:  python3 tools/gen-toolkit-reference.py
It reads `fsr-agentic-toolkit tools` and `fsr-agentic-toolkit skills` from .page-venv, so the page always matches
what students install. Nothing touches a box.
"""

from __future__ import annotations

import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CLI = ROOT / ".page-venv" / "bin" / "fsr-agentic-toolkit"
OUT = ROOT / "content" / "13-reference" / "03-tools-and-skills.md"

TIER = {"1": "Reads", "2": "Changes the box", "3": "Changes the box; asks for confirm"}
# Tools whose only write is a folder on your own machine (the toolkit marks them as writes so clients ask first).
LOCAL_WRITE = {"scaffold_connector", "scaffold_widget", "bump_widget"}


def run(*args: str) -> str:
    return subprocess.run([str(CLI), *args], capture_output=True, text=True, check=True).stdout


def first_sentence(text: str) -> str:
    text = text.strip().rstrip(".")
    m = re.match(r"(.+?[.:;])\s", text + " ")
    s = (m.group(1) if m else text).rstrip(".:;")
    return s.replace("|", "\\|")


def tools() -> list[tuple[str, str, str]]:
    rows = []
    for line in run("tools").splitlines():
        m = re.match(r"^(\w+)\s+tier (\d)\s+(.*)$", line)
        if m:
            rows.append((m.group(1), m.group(2), first_sentence(m.group(3))))
    return rows


def skills() -> list[tuple[str, str]]:
    rows = []
    for line in run("skills").splitlines():
        m = re.match(r"^([a-z][\w-]+)\s{2,}(.*)$", line)
        if m:
            rows.append((m.group(1), m.group(2).strip().replace("|", "\\|")))
    return rows


def main() -> int:
    t, s = tools(), skills()
    if not t or not s:
        print("the toolkit listed no tools or no skills; is .page-venv installed?", file=sys.stderr)
        return 1
    lines = [
        "---",
        "title: Toolkit Tools and Skills",
        "linkTitle: Tools and Skills",
        "weight: 30",
        'description: "Every tool the fsr-agentic-toolkit gives your agent, and every skill it installs."',
        "---",
        "",
        "Your agent never needs this list: it reads the tools from the toolkit and picks one by itself. Use it to "
        "understand what you see in an agent's answer, or to know what to ask for.",
        "",
        "## Skills",
        "",
        "A skill is a short guide the toolkit installs into your agent (Claude Code, Codex, GitHub Copilot CLI, OpenCode "
        "or FortiAgent). The agent loads one by itself when a task fits, for example **debug-and-repair** when a "
        "playbook fails.",
        "",
        "| Skill | When the agent uses it |",
        "|---|---|",
        *[f"| **{n}** | {d} |" for n, d in s],
        "",
        "## Tools",
        "",
        "A tool is one action the agent can take on FortiSOAR. **Reads** never change anything. Every tool that "
        "changes the box goes through your agent's approval prompt; the ones marked *asks for confirm* also need an "
        "explicit confirm in the call.",
        "",
        f"The toolkit has {len(t)} tools. The first few are workflows: one call that does a whole job and proves it.",
        "",
        "| Tool | What it does | Effect |",
        "|---|---|---|",
        *[f"| `{n}` | {d} | {'Writes files on your machine' if n in LOCAL_WRITE else TIER.get(tier, tier)} |" for n, tier, d in t],
        "",
        "To see the same list on your laptop, with each tool's arguments, run `fsr-agentic-toolkit tools`. "
        "`fsr-agentic-toolkit skills` lists the skills.",
        "",
    ]
    OUT.write_text("\n".join(lines), encoding="utf-8")
    print(f"wrote {OUT.relative_to(ROOT)}: {len(t)} tools, {len(s)} skills")
    return 0


if __name__ == "__main__":
    sys.exit(main())
