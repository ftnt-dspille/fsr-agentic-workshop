#!/usr/bin/env python3
"""Give FortiSOAR an API key on every lab FortiGate and a working fortigatev2 configuration for each.

    FGT_PASSWORD=... python topologies/fsr_agentic_lab/scripts/soar_gate_keys.py \
        --env <soar .env> --pod <pod host> --gate Branch1=11000 --gate Branch2=11001 --gate Enterprise_Core=11003 \
        [--https Branch1=13000 ...] [--default Enterprise_Core] [--env-out <file>] [--connector-dir <folder>]

Per gate (``NAME=SSH_PORT[:ENV_PREFIX]``, prefix default ``FGT_<NAME>``). Where the gate is reached:
  --pod HOST                 the default host for SSH and the REST check (workstation: the pod, forwarded ports)
  --host NAME=HOST           this gate's host, when it is not the pod (in-lab: the gate's own management address)
  --https NAME=PORT          the gate's HTTPS port for the REST check (default 443; workstation: the pod's HTTPS forward)
  --address NAME=ADDR        the address FortiSOAR connects to (default: the management IP in this topology's intent.yaml)
  1. accprofile ``soar_contain``: firewall, UTM, user-and-authentication and security-fabric read-write -- block IP
     writes the ban list (``user/banned``), which FortiOS gates behind the user-and-authentication group, not
     firewall/UTM; quarantine, URL/app block; system, network and log read-only.
  2. api-user ``soar-contain`` with that profile, trusted from the lab's private ranges.
  3. a fresh API key (re-running ROTATES it). The key must answer on the gate's REST API (bearer check, with backoff)
     before it is written; then the fortigatev2 configuration named after the gate is written on FortiSOAR and
     health-checked, with backoff, because FortiSOAR can report "Wrong API key provided" for a few seconds after the
     gate starts accepting the key. ``--env-out`` also stores it as ``FGT_<NAME>_API_KEY`` in that env file.
  ``--soar-wait SECONDS`` keeps retrying the first FortiSOAR call until it answers (the in-lab step runs at boot).

FortiOS 8.0 asks for the current admin password at a TTY both when an api-user is committed and on
``execute api-user generate-key``. Piped CLI cannot answer, and the abandoned edit leaves a "temporary entry" that
blocks every later edit, so this drives an interactive pty and answers the prompts (it clears a stale temporary
entry first). Keys and passwords are never printed.

--env: FSR_BASE_URL, FSR_PORT, FSR_USERNAME, FSR_PASSWORD (single-quoted values are fine; read, never sourced).
FGT_PASSWORD: the gates' admin password (the fabric's device password), from the environment.
SSH password answers come from ``sshpw`` when it is on PATH (askpass wrapper, reads SSHPASS); otherwise a private
SSH_ASKPASS helper in a 0700 temp dir does the same job (the in-lab guest has no sshpw).
"""
from __future__ import annotations

import argparse
import fcntl
import os
import pty
import re
import select
import shutil
import ssl
import struct
import subprocess
import sys
import tempfile
import termios
import time
import urllib.error
import urllib.request
import warnings
from datetime import datetime, timezone
from pathlib import Path

warnings.filterwarnings("ignore")
TOPO = Path(__file__).resolve().parent.parent
PROFILE, USER = "soar_contain", "soar-contain"
CLI = f"""config system accprofile
edit "{PROFILE}"
set fwgrp read-write
set utmgrp read-write
set secfabgrp read-write
set authgrp read-write
set sysgrp read
set netgrp read
set loggrp read
next
end
diagnose sys cmdb force-delete-temp system.api-user {USER}
config system api-user
edit "{USER}"
set accprofile "{PROFILE}"
config trusthost
edit 1
set ipv4-trusthost 10.0.0.0 255.0.0.0
next
edit 2
set ipv4-trusthost 172.16.0.0 255.240.0.0
next
edit 3
set ipv4-trusthost 192.168.0.0 255.255.0.0
next
end
next
end
execute api-user generate-key {USER}""".splitlines()

# The gates rate-limit management HTTP per source. The SOAR's health-check retry bursts (and any other
# auth burst from one address) can trip that limiter, after which the gate answers every request from
# that source with an empty 401 even though the key and the api-user trusthosts are fine. Exempt
# authentication requests so retry bursts cannot lock a caller out of a gate.
GLOBAL_CLI = """config system global
    set admin-http-rate-limit-exempt-auth enable
end""".splitlines()
SSH_OPTS = ["-o", "StrictHostKeyChecking=no", "-o", "UserKnownHostsFile=/dev/null", "-o", "LogLevel=ERROR",
            "-o", "ControlPath=none", "-o", "KexAlgorithms=+diffie-hellman-group14-sha1",
            "-o", "HostKeyAlgorithms=+ssh-rsa", "-o", "PubkeyAuthentication=no", "-o", "NumberOfPasswordPrompts=1"]


def load_env(path: Path) -> dict[str, str]:
    env: dict[str, str] = {}
    if not path.exists():
        return env
    for line in path.read_text().splitlines():
        if not line.strip() or line.lstrip().startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        v = v.strip()
        if len(v) >= 2 and v[0] == v[-1] and v[0] in "'\"":
            v = v[1:-1]
        env[k.replace("export ", "").strip()] = v
    return env


def mgmt_ips() -> dict[str, str]:
    """Each node's management address from intent.yaml (the link marked mgmt: true). Empty when there is no intent
    file (the in-lab guest), where --address gives the addresses instead."""
    path = TOPO / "intent.yaml"
    if not path.exists():
        return {}
    import yaml  # only the workstation needs it
    intent = yaml.safe_load(path.read_text())
    out = {}
    for node in intent.get("nodes", []):
        for link in node.get("links", []):
            if link.get("mgmt") and link.get("ip"):
                out[node["name"]] = link["ip"]
    return out


def ssh_password_prefix() -> tuple[list[str], dict[str, str]]:
    """Command prefix and extra env that make ssh take its password from SSHPASS without a controlling terminal.
    Uses ``sshpw`` when it is installed (the workstation); otherwise a private SSH_ASKPASS helper that prints
    SSHPASS. The helper holds no secret, and its temp dir is removed at exit."""
    if shutil.which("sshpw"):
        return ["sshpw", "-e", "ssh"], {}
    global _ASKPASS_DIR
    if _ASKPASS_DIR is None:
        _ASKPASS_DIR = tempfile.mkdtemp(prefix="gate-keys-askpass-")
        os.chmod(_ASKPASS_DIR, 0o700)
        helper = os.path.join(_ASKPASS_DIR, "askpass.sh")
        with open(helper, "w") as fh:
            fh.write('#!/bin/sh\nprintf \'%s\' "$SSHPASS"\n')
        os.chmod(helper, 0o700)
        import atexit
        atexit.register(shutil.rmtree, _ASKPASS_DIR, ignore_errors=True)
    helper = os.path.join(_ASKPASS_DIR, "askpass.sh")
    return ["ssh"], {"SSH_ASKPASS": helper, "SSH_ASKPASS_REQUIRE": "force", "DISPLAY": ":0"}


_ASKPASS_DIR: str | None = None
# Backoff for the gate REST check and the FortiSOAR health check (seconds before each attempt).
VERIFY_DELAYS = (0, 3, 6, 12, 24, 30)
HEALTH_DELAYS = (3, 5, 10, 20, 30, 60)


def make_key(host: str, port: str, password: str, cli: list[str] | None = None) -> tuple[str | None, str]:
    """Run CLI over an interactive pty; answer password and y/n prompts. Returns (key, scrubbed transcript tail).
    With ``cli`` the given commands run instead of the key template (used for the rate-limit exemption)."""
    prefix, askenv = ssh_password_prefix()
    env = dict(os.environ, SSHPASS=password, **askenv)
    master, slave = pty.openpty()
    # A wide terminal: at 80 columns FortiOS redraws a long command line with a backspace and garbles the name.
    fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", 50, 250, 0, 0))
    proc = subprocess.Popen([*prefix, "-tt", *SSH_OPTS, "-p", port, f"admin@{host}"],
                            stdin=slave, stdout=slave, stderr=slave, env=env, close_fds=True)
    os.close(slave)
    log = ""

    def read(timeout=40):
        nonlocal log
        buf, end = "", time.time() + timeout
        while time.time() < end:
            if select.select([master], [], [], 0.3)[0]:
                try:
                    buf += os.read(master, 4096).decode(errors="replace")
                except OSError:
                    return buf, "closed"
                if re.search(r"\(y/n\)\s*$", buf):
                    return buf, "yn"
                if re.search(r"(?i)password:\s*$", buf):
                    return buf, "pw"
                if re.search(r"[#)] ?$", buf):
                    return buf, "prompt"
        return buf, "timeout"

    lines = CLI if cli is None else cli
    key = None
    try:
        out, state = read()
        log += out
        for line in lines:
            os.write(master, (line + "\n").encode())
            out, state = read()
            while state in ("yn", "pw"):
                log += out
                os.write(master, b"y\n" if state == "yn" else (password + "\n").encode())
                out, state = read()
            log += out
            # force-delete-temp only clears a stale temp entry and does not exist on every FortiOS build: not fatal
            if re.search(r"Command fail|parse error", out) and not line.startswith("diagnose"):
                break
            if state in ("closed", "timeout"):
                break
        m = re.search(r"New API key:\s*(\S+)", log)
        key = m.group(1) if m else None
        try:
            os.write(master, b"exit\n")
        except OSError:
            pass
    finally:
        proc.kill()
        os.close(master)
    tail = re.sub(r"New API key:\s*\S+", "New API key: <hidden>", log).replace(password, "<pw>")[-300:]
    return key, tail


def verify_gate_key(host: str, https_port: str, key: str) -> tuple[bool, str]:
    """Call the gate's REST API with the new key (bearer), with backoff, until it answers 200. Returns (ok, last
    status). The key is never in the returned text: only the HTTP status or the error class."""
    ctx = ssl._create_unverified_context()  # lab gates use self-signed certificates
    req = urllib.request.Request(f"https://{host}:{https_port}/api/v2/monitor/system/status",
                                 headers={"Authorization": f"Bearer {key}", "Accept": "application/json"})
    last = "no attempt"
    for delay in VERIFY_DELAYS:
        time.sleep(delay)
        try:
            with urllib.request.urlopen(req, timeout=15, context=ctx) as resp:
                if resp.status == 200:
                    return True, "HTTP 200"
                last = f"HTTP {resp.status}"
        except urllib.error.HTTPError as exc:
            last = f"HTTP {exc.code}"
        except (urllib.error.URLError, OSError) as exc:
            last = f"unreachable ({type(exc).__name__})"
    return False, last


def healthcheck_with_backoff(client, name: str):
    """fortigatev2 health check for ``name``, retried with backoff until Available. Returns (ok, last result)."""
    h = None
    for delay in HEALTH_DELAYS:
        time.sleep(delay)
        h = client.connectors.healthcheck("fortigatev2", config=name)
        if str(h.status) == "Available":
            return True, h
    return False, h


REBOOT_MARK_DIR = Path("/tmp/gate-keys-rebooted")  # /tmp: cleared when the controller itself reboots
REBOOT_WAIT_S = 900


def heal_stuck_gate(client, name: str, host: str, ssh_port: str, https_port: str, key: str, password: str, h):
    """A gate that answers 200 to the key itself while FortiSOAR still gets 401 after the whole backoff has a
    wedged auth state (seen after its per-source HTTP rate limiter tripped): nothing short of a reboot clears
    it. Reboot it once per controller boot, wait for it, re-check the key, re-run the health check."""
    if os.environ.get("NO_GATE_REBOOT") == "1":
        print(f"[{name}] stuck-gate reboot skipped (NO_GATE_REBOOT=1)")
        return False, h
    mark = REBOOT_MARK_DIR / name
    if mark.exists():
        print(f"[{name}] already rebooted once this boot; not rebooting again")
        return False, h
    still, status = verify_gate_key(host, https_port, key)
    if not still:
        print(f"[{name}] gate no longer accepts the key either ({status}): not a wedged gate, no reboot")
        return False, h
    print(f"[{name}] gate accepts the key ({status}) but FortiSOAR is refused: rebooting the wedged gate once")
    REBOOT_MARK_DIR.mkdir(parents=True, exist_ok=True)
    mark.write_text(datetime.now(timezone.utc).isoformat() + "\n")
    try:
        make_key(host, ssh_port, password, cli=["execute reboot"])
    except OSError:
        pass  # the gate drops the SSH session as it goes down
    time.sleep(60)
    deadline = time.time() + REBOOT_WAIT_S
    while time.time() < deadline:
        back, status = verify_gate_key(host, https_port, key)
        if back:
            print(f"[{name}] gate back after reboot, key accepted ({status})")
            ok, h = healthcheck_with_backoff(client, name)
            print(f"[{name}] after reboot: fortigatev2 {h.status}")
            return ok, h
        time.sleep(15)
    print(f"[{name}] gate did not come back with the key within {REBOOT_WAIT_S // 60} min ({status})")
    return False, h


def store(path: Path, name: str, value: str) -> None:
    env = load_env(path)
    env[name] = value
    head = [l for l in path.read_text().splitlines() if l.startswith("#")] if path.exists() else []
    path.write_text("\n".join(head + [f"{k}='{v}'" for k, v in sorted(env.items())]) + "\n")
    path.chmod(0o600)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--env", required=True, type=Path)
    ap.add_argument("--pod", help="default host for SSH and the REST check (the workstation's pod)")
    ap.add_argument("--gate", action="append", required=True, metavar="NAME=SSH_PORT[:ENV_PREFIX]")
    ap.add_argument("--host", action="append", default=[], metavar="NAME=HOST")
    ap.add_argument("--https", action="append", default=[], metavar="NAME=PORT")
    ap.add_argument("--address", action="append", default=[], metavar="NAME=ADDR")
    ap.add_argument("--default", default="Enterprise_Core")
    ap.add_argument("--env-out", type=Path)
    ap.add_argument("--soar-wait", type=int, default=0, metavar="SECONDS",
                    help="keep retrying the first FortiSOAR call for this long (the in-lab step runs at boot)")
    ap.add_argument("--verify-tls", action="store_true",
                    help="verify FortiSOAR's and the gates' TLS certificates (off by default: lab boxes are self-signed)")
    ap.add_argument("--connector-dir", type=Path, help="install fortigatev2 from this source folder if missing")
    ap.add_argument("--reboot-stuck", action="store_true",
                    help="reboot a gate ONCE when it accepts the new key itself but still refuses FortiSOAR after "
                         "the full health-check backoff (its auth state is wedged; only a reboot clears it). "
                         "NO_GATE_REBOOT=1 in the environment turns this off, e.g. during a live class")
    a = ap.parse_args()
    password = os.environ.get("FGT_PASSWORD")
    if not password:
        sys.exit("FGT_PASSWORD is not set")

    def pairs(items: list[str]) -> dict[str, str]:
        out = {}
        for item in items:
            k, _, v = item.partition("=")
            if not v:
                sys.exit(f"bad NAME=VALUE: {item!r}")
            out[k] = v
        return out

    hosts, https_ports, addresses = pairs(a.host), pairs(a.https), pairs(a.address)

    from pyfsr import FortiSOAR
    env = load_env(a.env)
    extra = {"port": int(env["FSR_PORT"])} if env.get("FSR_PORT") else {}  # else the port is in FSR_BASE_URL
    c = FortiSOAR(env["FSR_BASE_URL"], username=env["FSR_USERNAME"], password=env["FSR_PASSWORD"],
                  verify_ssl=a.verify_tls, suppress_insecure_warnings=not a.verify_tls, **extra)
    deadline = time.time() + a.soar_wait
    while True:
        try:
            installed = {d["name"] for d in
                         c.get("/api/integration/connectors/", params={"page_size": 500}).get("data", [])}
            break
        except Exception as exc:  # FortiSOAR still starting: retry until the wait runs out
            if time.time() >= deadline:
                sys.exit(f"FortiSOAR did not answer ({type(exc).__name__})")
            print(f"FortiSOAR not answering yet ({type(exc).__name__}); retrying")
            time.sleep(20)
    if "fortigatev2" not in installed:
        if not a.connector_dir:
            sys.exit("fortigatev2 is not installed on FortiSOAR: pass --connector-dir <connector-fortigatev2/fortigatev2>")
        c.connectors.install_from_dir(str(a.connector_dir), wait=True, timeout=600)
        print("installed fortigatev2")

    ips, failed = mgmt_ips(), 0
    for spec in a.gate:
        name, rest = spec.split("=", 1)
        port, _, prefix = rest.partition(":")
        prefix = prefix or "FGT_" + re.sub(r"[^A-Z0-9]", "_", name.upper())
        host = hosts.get(name, a.pod)
        address = addresses.get(name) or ips.get(name)
        if not host or not address:
            print(f"[{name}] no host/address (pass --pod or --host, and --address, or a mgmt link in intent.yaml)")
            failed += 1
            continue
        try:
            _, gtail = make_key(host, port, password, cli=GLOBAL_CLI)
        except OSError as e:  # the SSH session died under the pty: best-effort, never abort the key mint
            gtail = f"Command fail: ssh session closed ({e})"
        if re.search(r"Command fail|parse error", gtail):
            print(f"[{name}] could not exempt auth from the gate's HTTP rate limit ({gtail.strip()[-90:]!r})")
        key, tail = make_key(host, port, password)
        if not key:
            print(f"[{name}] FAILED: no key. Last output: {tail!r}"); failed += 1; continue
        # The key must work on the gate before FortiSOAR is pointed at it.
        ok_gate, status = verify_gate_key(host, https_ports.get(name, "443"), key)
        if not ok_gate:
            print(f"[{name}] FAILED: the new key was not accepted by the gate's REST API ({status}); FortiSOAR left as is")
            failed += 1
            continue
        print(f"[{name}] gate accepted the new key ({status})")
        cfg = {"address": address, "api_key": key, "port": 443, "verify_ssl": a.verify_tls, "vdom": "",
               "url_block_policy": "", "app_block_policy": ""}
        c.connectors.upsert_configuration("fortigatev2", cfg, name=name, default=(name == a.default))
        if a.env_out:
            store(a.env_out, f"{prefix}_API_KEY", key)
        # A stock fortigate-firewall configuration for the same gate would be left holding the rotated-out key:
        # keep it in step so no configuration on the box goes broken.
        for stock in c.connectors.list_configurations(connector="fortigate-firewall"):
            if stock.name == name:
                scfg = {k: v for k, v in (stock.config or {}).items() if k != "connector_info"}
                scfg.update({"address": address, "api_key": key})
                c.connectors.upsert_configuration("fortigate-firewall", scfg, name=name, default=bool(stock.default))
                print(f"[{name}] stock fortigate-firewall '{name}': key updated")
        ok, h = healthcheck_with_backoff(c, name)
        if not ok and a.reboot_stuck:
            ok, h = heal_stuck_gate(c, name, host, port, https_ports.get(name, "443"), key, password, h)
        failed += 0 if ok else 1
        print(f"[{name}] fortigatev2 '{name}': {h.status}" + ("" if ok else f" | {str(h.message)[:120]}"))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
