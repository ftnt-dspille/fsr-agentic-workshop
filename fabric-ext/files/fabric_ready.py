#!/usr/bin/env python3
"""Wait until every VM of the fabric is fully installed and serving, before any extension step runs.

The controller (RedTeam_LXC) boots while the rest of the fabric is still installing, and nothing re-runs the
onboarding after the install finishes. So the first extension step waits here until each device answers its
REAL service, not just an open port:

  gates            HTTPS login page answers, SSH banner answers              (SOAR_GATES from onboard.env)
  FortiManager     JSON-RPC login succeeds                                    (FMG_IP / FMG_USER / FMG_PASSWORD)
  FortiAnalyzer    JSON-RPC login succeeds                                    (FAZ_IP / FAZ_USER / FAZ_PASSWORD)
  FortiSOAR        authenticated API read succeeds                            (/fabric/app/soar.env)
  others           TCP service answers           (FABRIC_READY_TCP in onboard.env, "name=ip:port ..."; optional)

Exit 0 when all are ready, 1 when the wait (FABRIC_READY_WAIT_S, default 90 min) runs out; the log names what
was still missing. Idempotent and quick once the fabric is up, so it is safe to run once per gate.
Log: /fabric/logs/ext-fabric-ready.log
"""
from __future__ import annotations

import os
import socket
import ssl
import sys
import time
import warnings
from datetime import datetime, timezone
from pathlib import Path

warnings.filterwarnings("ignore")

SOAR_ENV = Path("/fabric/app/soar.env")
LOG_FILE = Path("/fabric/logs/ext-fabric-ready.log")
POLL_S = 20


def log(msg: str) -> None:
    line = f"{datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')} {msg}"
    print(line, flush=True)
    try:
        LOG_FILE.parent.mkdir(parents=True, exist_ok=True)
        with LOG_FILE.open("a") as fh:
            fh.write(line + "\n")
    except OSError:
        pass  # logging must never decide the outcome


def load_env(path: Path) -> dict[str, str]:
    """Read KEY=VALUE lines (single-quoted values are fine) -- read, never sourced."""
    env: dict[str, str] = {}
    if not path.exists():
        return env
    for raw in path.read_text().splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        env[key.strip()] = value.strip().strip("'\"")
    return env


def tcp(ip: str, port: int) -> str | None:
    try:
        with socket.create_connection((ip, port), timeout=5):
            return None
    except OSError as e:
        return f"{ip}:{port} {e.__class__.__name__}"


def ssh_banner(ip: str) -> str | None:
    try:
        with socket.create_connection((ip, 22), timeout=8) as s:
            s.settimeout(8)
            return None if s.recv(64).startswith(b"SSH-") else f"{ip}:22 no SSH banner"
    except OSError as e:
        return f"{ip}:22 {e.__class__.__name__}"


def https_answers(ip: str) -> str | None:
    import requests
    try:
        r = requests.get(f"https://{ip}/", verify=False, timeout=10, allow_redirects=False)
        return None if r.status_code < 500 else f"https://{ip}/ HTTP {r.status_code}"
    except Exception as e:  # noqa: BLE001 - any failure means "not ready yet"
        return f"https://{ip}/ {e.__class__.__name__}"


def jsonrpc_login(ip: str, user: str, password: str) -> str | None:
    import requests
    s = requests.Session()
    s.trust_env, s.verify = False, False
    try:
        r = s.post(f"https://{ip}/jsonrpc", json={"id": 1, "method": "exec", "params": [
            {"url": "/sys/login/user", "data": {"user": user, "passwd": password}}]}, timeout=15).json()
        session = r.get("session")
        if not session:
            return f"{ip} JSON-RPC login refused"
        s.post(f"https://{ip}/jsonrpc", json={"id": 2, "method": "exec", "session": session,
                                              "params": [{"url": "/sys/logout"}]}, timeout=10)
        return None
    except Exception as e:  # noqa: BLE001
        return f"{ip} JSON-RPC {e.__class__.__name__}"


def soar_ready(env: dict[str, str]) -> str | None:
    base = env.get("FSR_BASE_URL") or ""
    if not (base and env.get("FSR_USERNAME") and env.get("FSR_PASSWORD")):
        return f"{SOAR_ENV} lacks FSR_BASE_URL / FSR_USERNAME / FSR_PASSWORD"
    try:
        from pyfsr import FortiSOAR
        extra = {"port": int(env["FSR_PORT"])} if env.get("FSR_PORT") else {}
        c = FortiSOAR(base, username=env["FSR_USERNAME"], password=env["FSR_PASSWORD"],
                      verify_ssl=str(env.get("FSR_VERIFY_SSL", "")).lower() == "true",
                      suppress_insecure_warnings=True, **extra)
        c.connectors.list_configured(refresh=True)
        return None
    except Exception as e:  # noqa: BLE001 - FortiSOAR still installing / starting
        return f"API not ready ({e.__class__.__name__}: {str(e)[:80]})"


def targets() -> dict[str, callable]:
    t: dict[str, callable] = {}
    # SOAR_GATES ("name=ip") in newer onboard.env files; older packed ones only have GATES ("ip:adom").
    gates = [p.partition("=")[::2] for p in (os.environ.get("SOAR_GATES") or "").split()] or \
        [(f"gate {g.partition(':')[0]}", g.partition(":")[0]) for g in (os.environ.get("GATES") or "").split()] or \
        ([(f"gate {os.environ['FGT_IP']}", os.environ["FGT_IP"])] if os.environ.get("FGT_IP") else [])
    for name, ip in gates:
        t[name] = lambda ip=ip: https_answers(ip) or ssh_banner(ip)
    for name, prefix in (("FortiManager", "FMG"), ("Enterprise_FortiAnalyzer", "FAZ")):
        ip, pw = os.environ.get(prefix + "_IP"), os.environ.get(prefix + "_PASSWORD")
        if ip and pw:
            t[name] = lambda ip=ip, pw=pw, u=os.environ.get(prefix + "_USER", "admin"): jsonrpc_login(ip, u, pw)
        elif ip:
            t[name] = lambda ip=ip: https_answers(ip)
    soar_env = load_env(SOAR_ENV)
    t["FortiSOAR"] = lambda: soar_ready(soar_env)
    for item in (os.environ.get("FABRIC_READY_TCP") or "").split():
        name, _, addr = item.partition("=")
        ip, _, port = addr.rpartition(":")
        t[name] = lambda ip=ip, port=int(port): tcp(ip, port)
    return t


def main() -> int:
    wait_s = int(os.environ.get("FABRIC_READY_WAIT_S") or 5400)
    pending = targets()
    log(f"waiting up to {wait_s // 60} min for the fabric: {', '.join(pending)}")
    start = time.time()
    last: dict[str, str] = {}
    while True:
        for name in list(pending):
            why = pending[name]()
            if why is None:
                log(f"ready: {name} ({int(time.time() - start)}s)")
                del pending[name]
                last.pop(name, None)
            elif last.get(name) != why:
                log(f"waiting: {name}: {why}")
                last[name] = why
        if not pending:
            log(f"OK: fabric fully installed and serving ({int(time.time() - start)}s)")
            return 0
        if time.time() - start >= wait_s:
            log(f"FAILED: still not ready after {wait_s // 60} min: "
                + "; ".join(f"{n}: {last.get(n, '?')}" for n in pending))
            return 1
        time.sleep(POLL_S)


if __name__ == "__main__":
    sys.exit(main())
