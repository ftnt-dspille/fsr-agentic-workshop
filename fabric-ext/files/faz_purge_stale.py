#!/usr/bin/env python3
"""Delete stale device rows from the lab FortiAnalyzer -- the leftovers of recreated devices.

Runs from the GitHub extension phase (fabric-ext/site.yml) on the onboarding controller LXC. Idempotent:
when there is nothing stale it is a quick no-op, so it is safe on every boot and for every gate.

The first-boot health check fails with "stale rows: ..." when the FortiAnalyzer's root-level device list
(``/dvmdb/device``) holds entries that are neither the three FortiGates nor the FortiMail. Those entries
appear when a device is reinstalled and re-registered: the new row carries the device's name, while the
old row lingers under its serial (for example a FortiMail's old ``FEVM...`` row next to the new
``Corporate_FortiMail``). The health check's own rule is what this purge applies, so the fix and the
check cannot drift apart:

  keep    the names in FAZ_STALE_KEEP (default: the lab's three gates and the FortiMail)
  delete  every other root-level device row, by name, through ``/dvm/cmd/del/device``

The gates' ADOM memberships are never touched: a row is only deleted when its NAME is not one of the
expected devices, so a gate that moved ADOMs is reported by the health check, not deleted here.

Inputs (from the environment the controller exports, or overrides):
  FAZ_USER, FAZ_PASSWORD   the FortiAnalyzer login (from onboard.env)
  FAZ_IP                   the FortiAnalyzer's private address (from onboard.env; reached from the
                           controller over the Management segment)
  FAZ_STALE_KEEP           optional space-separated keep-list, default
                           "Branch1 Branch2 Enterprise_Core Corporate_FortiMail"

Log: /fabric/logs/ext-faz-purge.log (also stdout, which the extension phase records).
Re-run on the guest with: systemctl start fsh-onboard.service
"""
from __future__ import annotations

import json
import os
import sys
import time
import warnings
from datetime import datetime, timezone
from pathlib import Path

warnings.filterwarnings("ignore")

LOG_FILE = Path("/fabric/logs/ext-faz-purge.log")
FORTIMAIL_SN_PREFIX = "FEVM"
DEFAULT_KEEP = "Branch1 Branch2 Enterprise_Core Corporate_FortiMail"
TASK_TIMEOUT_S = 180


def log(msg: str) -> None:
    line = f"{datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')} {msg}"
    print(line, flush=True)
    try:
        LOG_FILE.parent.mkdir(parents=True, exist_ok=True)
        with LOG_FILE.open("a") as fh:
            fh.write(line + "\n")
    except OSError:
        pass  # logging must never decide the outcome


def faz_session(base: str, user: str, password: str):
    import requests

    s = requests.Session()
    s.trust_env = False  # the controller's proxy env must not redirect lab traffic
    s.verify = False     # the lab FAZ certificate is self-signed
    r = s.post(f"{base}/jsonrpc", json={"id": 1, "method": "exec", "params": [
        {"url": "/sys/login/user", "data": {"user": user, "passwd": password}}]}, timeout=20).json()
    session = r.get("session")
    if not session:
        sys.exit(f"FAILED: FortiAnalyzer login at {base} refused ({json.dumps(r)[:120]})")

    def call(method: str, url: str, **params) -> dict:
        p: dict = {"url": url, **params}
        rr = s.post(f"{base}/jsonrpc", json={"jsonrpc": "2.0", "id": 2, "session": session,
                                             "method": method, "params": [p]}, timeout=30).json()
        res = rr.get("result")
        res = res[0] if isinstance(res, list) else res
        return res or {}

    def logout() -> None:
        try:
            s.post(f"{base}/jsonrpc", json={"id": 9, "method": "exec", "params": [
                {"url": "/sys/logout"}], "session": session}, timeout=10)
        except Exception:
            pass

    return call, logout


def wait_task(call, task, what: str) -> bool:
    deadline = time.time() + TASK_TIMEOUT_S
    while time.time() < deadline:
        d = call("get", f"/task/task/{task}").get("data") or {}
        if isinstance(d, dict) and d.get("state") in (4, "done"):
            return True
        time.sleep(3)
    log(f"FAILED: {what}: task {task} did not finish within {TASK_TIMEOUT_S}s")
    return False


def delete_row(call, name: str) -> bool:
    # /dvm/cmd/del/device takes the device NAME as a plain string; a list of {"name": ...} objects is
    # rejected with -20002 (invalid argument), and leaving out adom gives -10. If the single-device form
    # is still refused, fall back to the bulk form, which does take a member list.
    shapes = [
        ("/dvm/cmd/del/device", {"adom": "root", "device": name, "flags": ["create_task", "nonblocking"]}),
        ("/dvm/cmd/del/dev-list", {"adom": "root", "flags": ["create_task", "nonblocking"],
                                   "del-dev-member-list": [{"name": name, "vdom": "root"}]}),
    ]
    status: dict = {}
    for url, data in shapes:
        res = call("exec", url, data=data)
        status = res.get("status") or {}
        if status.get("code", -1) != 0:
            continue
        task = (res.get("data") or {}).get("taskid") if isinstance(res.get("data"), dict) else None
        return task is None or wait_task(call, task, f"deleting {name}")
    log(f"FAILED: deleting {name}: {status.get('message') or json.dumps(status)[:120]} "
        f"(code {status.get('code', -1)})")
    return False


def main() -> int:
    faz_ip = os.environ.get("FAZ_IP") or ""
    user = os.environ.get("FAZ_USER") or ""
    password = os.environ.get("FAZ_PASSWORD") or ""
    if not (faz_ip and user and password):
        sys.exit("FAZ_IP / FAZ_USER / FAZ_PASSWORD are not in the environment -- run through fsh-onboard.service")
    keep = set((os.environ.get("FAZ_STALE_KEEP") or DEFAULT_KEEP).split())

    call, logout = faz_session(f"https://{faz_ip}", user, password)
    try:
        rows = call("get", "/dvmdb/device", fields=["name", "sn"]).get("data") or []
        # FortiMail logs to FAZ on purpose, and FAZ auto-registers it under its serial (FEVM...), not its
        # hostname: never purge it, or it is deleted and re-registered on its next log upload.
        names = sorted({str(d["name"]) for d in rows
                        if d.get("name") and not str(d.get("sn") or "").startswith(FORTIMAIL_SN_PREFIX)})
        stale = [n for n in names if n not in keep]
        if not stale:
            log(f"OK: no stale device rows on the FortiAnalyzer at {faz_ip} ({len(names)} rows, all expected)")
            return 0
        log(f"stale device rows at {faz_ip}: {', '.join(stale)} (keeping: {', '.join(sorted(keep))})")
        ok = True
        for name in stale:
            if delete_row(call, name):
                log(f"deleted stale row {name}")
            else:
                ok = False
        left = {str(d["name"]) for d in
                (call("get", "/dvmdb/device", fields=["name"]).get("data") or []) if d.get("name")}
        still = [n for n in stale if n in left]
        if still:
            log(f"FAILED: {', '.join(still)} still present after the purge")
            ok = False
        log(f"{'OK' if ok else 'FAILED'}: stale-row purge on the FortiAnalyzer at {faz_ip}")
        return 0 if ok else 1
    finally:
        logout()


if __name__ == "__main__":
    sys.exit(main())
