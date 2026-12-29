#!/usr/bin/env python3
"""One-command workshop setup: toolkit, box registration, lab settings and alerts, agent wiring.

Safe to run again. Run it from anywhere: python3 setup_lab.py
"""
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
PACKAGES = ["fsr-agentic-toolkit==0.4.41", "pyfsr>=0.38.12"]


def main() -> int:
    if sys.version_info < (3, 11):
        sys.exit("Python 3.11 or later is needed.")
    bin_dir = ROOT / ".venv" / ("Scripts" if os.name == "nt" else "bin")
    python = str(bin_dir / "python")

    def run(*cmd: str) -> int:
        return subprocess.call(list(cmd), cwd=ROOT)

    def step(title: str, *cmd: str) -> None:
        print(f"\n== {title}")
        if run(*cmd):
            sys.exit(f"\nStopped at: {title}. Fix the error above, then run this again.")

    if not (bin_dir.parent / "pyvenv.cfg").exists():
        step("Creating the Python environment", sys.executable, "-m", "venv", ".venv")
    step("Installing the toolkit", python, "-m", "pip", "install", "-q", *PACKAGES)

    import tomllib

    path = Path(os.environ.get("PYFSR_INSTANCES") or "~/.pyfsr/instances.toml").expanduser()
    data = tomllib.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    if "lab" not in (data.get("instances") or data):
        step("Connecting to your box", str(bin_dir / "pyfsr"), "instances", "add", "lab")

    print("\nSet up your box now? This installs the Agentic Assistant, changes lab settings and creates 9 alerts.")
    failed = 0
    if input("[Y/n] ").strip().lower() in ("", "y", "yes"):
        print("\n== Setting up the lab on your box")
        failed = run(python, "tools/lab_setup.py", "--instance", "lab", "prepare")
    else:
        print("Skipped. Run this again when you want the box set up.")
    step("Connecting your agent", str(bin_dir / "fsr-agentic-toolkit"), "install")

    if failed:
        print("\nSetup finished with problems: read the lines above, then run this again.")
        return 1
    print("\nSetup complete. Open a new chat in your agent.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
