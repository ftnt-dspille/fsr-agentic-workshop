#!/usr/bin/env python3
"""LIVE TOOL. Prepares a FortiSOAR box for the workshop so a rerun is one command.

Three jobs, each a subcommand:

    check    report whether the box is ready: demo alerts present, and whether
             the API key's role can manage modules, connectors and playbooks.
    seed     create the demo alerts the labs investigate (idempotent: skips any
             that already exist by name). Uses the API key.
    grant    give the key's role the module-schema / connector / playbook rights
             the labs need. Privileged: needs admin credentials, not the key.

Pair with ``reset_lab.py`` (the destructive teardown). A full rerun is::

    python3 tools/reset_lab.py            # remove last run's objects
    python3 tools/lab_setup.py seed       # re-create the demo alerts

Connection comes from, in order of precedence: ``--instance NAME`` (a pyfsr
instance in ``~/.pyfsr/instances.toml``), then ``FSR_ENV_FILE`` (a KEY=VALUE
file), then the process environment:

    FSR_BASE_URL      https://fortisoar.example.com
    FSR_API_KEY       <api-key>                 (seed, check)
    FSR_USERNAME      <admin-login>             (grant; or for check/seed)
    FSR_PASSWORD      <admin-password>
    FSR_VERIFY_SSL    1 (default) or 0 for a self-signed appliance certificate

``check`` (and ``prepare``) warn when FSR_VERIFY_SSL is on against a box whose
certificate is self-signed -- the lab pods all present one, and that combination
fails every login with an SSL verification error.

Requires the pyfsr package.
"""

from __future__ import annotations

import argparse
import shlex
import time
import json
import os
import sys
import traceback
from pathlib import Path
from typing import Any

import owned_ledger  # tools/owned_ledger.py: what a run created (cleanup deletes only those)

# ---------------------------------------------------------------------------
# What the labs need. Change these in one place.

# Demo alerts carry plain, job-like names (no tag prefix). Cleanup never finds them by name: a seed claims each alert it
# creates in the ownership ledger (owned_ledger.py), and the reset and owned-delete verbs delete only claimed ids.
# BOX keys the ledger per box (FSR_BASE_URL); main() sets it.
BOX = owned_ledger.box_key(os.environ.get("FSR_BASE_URL"))

# Repeatable lab artifacts. These are the same files students download and import
# (the "working version"); the seeders below install them so a rerun is one
# command. Paths are relative to the workshop repo root (this file's parent's
# parent).
REPO_ROOT = Path(__file__).resolve().parent.parent
EXAMPLES = REPO_ROOT / "static" / "examples"
ORG_CONTEXT_DIR = EXAMPLES / "org-context"   # *.json org-context records (TOOL_LIST, ...)
AGENT_BUNDLE = EXAMPLES / "workshop_hello_agent"  # chapter 4 custom agent bundle
AGENT_NAME = "workshop_hello_agent"
MCP_DIR = EXAMPLES / "mcp-servers"           # *.json external MCP server registrations (ch5)
PLAYBOOK_DIR = EXAMPLES / "playbooks"        # *.yaml fsr_playbooks definitions (ch8)
MODULE_DIR = EXAMPLES / "modules"            # *.json custom module definitions (ch7)
RECORDS_DIR = EXAMPLES / "records"           # *.json record seeds per module (ch7)

# The demo alerts chapter 6 onward investigate. Picklist fields (type, status,
# severity, source) are given by name; pyfsr resolves them to IRIs on create.
DEMO_ALERTS: list[dict[str, Any]] = [
    {
        "name": "Suspicious PowerShell download cradle on FIN-WRKSTN-07",
        "type": "Phishing",
        "severity": "High",
        "source": "EDR",
        "description": "Encoded PowerShell spawned by a macro-enabled document "
                       "reached out to a newly registered domain and staged a "
                       "second-stage binary. Endpoint isolated pending triage.",
        "sourceIp": "203.0.113.24",
    },
    {
        "name": "Impossible-travel sign-in for j.okafor",
        "type": "Concurrent Login",
        "severity": "High",
        "source": "Identity Provider",
        "description": "Two successful sign-ins 40 minutes apart from cities "
                       "4,000 km apart. MFA satisfied on both. Session tokens "
                       "not yet revoked.",
        "sourceIp": "203.0.113.58",
    },
    {
        # The AI-investigation subject for chapters 3 and 10. The name and the C2
        # address match what those chapters search for and assert on; keep them in
        # step if you rename it.
        "name": "Beaconing from web-server-01",
        "type": "Malware",
        "severity": "High",
        "source": "Firewall",
        "description": "Hourly HTTPS beacons from web-server-01 to 203.0.113.99 "
                       "since 02:00 UTC. Regular interval, low data volume, "
                       "destination in a feed-flagged command-and-control range.",
        "sourceIp": "203.0.113.99",
    },
    {
        "name": "Outbound beacon to known C2 range from 10-net host",
        "type": "Malware",
        "severity": "Medium",
        "source": "Firewall",
        "description": "Regular 60-second outbound connections to an address in "
                       "a feed-flagged command-and-control range. Low data "
                       "volume, consistent interval.",
        "sourceIp": "203.0.113.102",
    },
    {
        "name": "Mass file rename burst on the finance share",
        "type": "Malware",
        "severity": "Critical",
        "source": "File Server",
        "description": "Several thousand files on a single share renamed with a "
                       "uniform extension inside two minutes, by one account. "
                       "Possible ransomware staging.",
        "sourceIp": "203.0.113.17",
    },
    {
        "name": "Credential-stuffing spray against the VPN portal",
        "type": "Brute Force Attempts",
        "severity": "Low",
        "source": "VPN",
        "description": "High rate of failed logins across many usernames from a "
                       "small set of addresses, no successes yet. Rate limiting "
                       "engaged.",
        "sourceIp": "203.0.113.200",
    },
]

# Chapter 3 (investigations): three alerts the SOP and benign-verdict exercises
# use. Kept out of DEMO_ALERTS so the chapters 6-10 demo set does not change.
# `sourcedata` is the alert's raw source JSON. An investigation picks its SOP
# from it (the alert type inside the JSON): no source data gets the DEFAULT SOP.
INVESTIGATION_ALERTS: list[dict[str, Any]] = [
    {
        # Benign on purpose: a scheduled backup. Expect Inconclusive more often
        # than Benign, because no approved-activity record covers the backup.
        "name": "nightly backup push to backup-01",
        "type": "Data Exfiltration",
        "severity": "Low",
        "source": "Firewall",
        "description": "Scheduled outbound transfer from file-srv-02 to backup-01 at "
                       "01:30 UTC. Large volume, same destination as the last 30 nights.",
        "sourceIp": "203.0.113.80",
        "sourcedata": json.dumps({
            "alert_type": "Data Exfiltration",
            "source_ip": "203.0.113.80",
            "destination_ip": "203.0.113.81",
            "destination_domain": "backup-01.corp.example",
            "bytes_transferred": 48318382080,
            "protocol": "HTTPS",
            "schedule": "daily 01:30 UTC",
            "change_ticket": "CHG-2041",
        }),
    },
    {
        # Same type as the next alert, with source JSON: gets the MALWARE SOP.
        # Its own source label on purpose: fsr-ai caches source-data fields PER SOURCE
        # (classify.py fingerprint + format registry, persisted). Sharing "Firewall" with
        # the backup alert lets the backup's cached fields trim process_name and
        # destination_ip out of this alert before the model sees them.
        "name": "C2 callback from dev-laptop-12",
        "type": "Malware",
        "severity": "High",
        "source": "EDR",
        "description": "Repeated outbound HTTPS connections to an address in a "
                       "feed-flagged range, from a developer laptop.",
        "sourceIp": "203.0.113.120",
        "sourcedata": json.dumps({
            "alert_type": "Malware",
            "source_ip": "203.0.113.120",
            "destination_ip": "203.0.113.121",
            "process_name": "updater.exe",
            "interval_seconds": 60,
            "bytes_per_session": 512,
        }),
    },
    {
        # Same type as the one before, with NO source data: gets the DEFAULT SOP.
        "name": "C2 callback from dev-laptop-13",
        "type": "Malware",
        "severity": "High",
        "source": "EDR",
        "description": "Repeated outbound HTTPS connections to an address in a "
                       "feed-flagged range, from a developer laptop. No raw event attached.",
        "sourceIp": "203.0.113.122",
    },
]

# Roles whose combined rights cover the whole workshop (module schema changes,
# connector install, playbook publish). Named, not UUID'd, so this stays
# box-independent. "grant" unions these onto the key's role.
WORKSHOP_RIGHT_ROLES = (
    "Application Administrator",
    "Security Administrator",
    "Playbook Administrator",
)


# ---------------------------------------------------------------------------
# Connection

def read_env_file(path: str | None) -> dict[str, str]:
    if not path:
        return {}
    out: dict[str, str] = {}
    for raw in Path(path).read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        out[key.strip()] = value.strip().strip("\"'")
    return out


def read_instance(name: str) -> dict[str, str]:
    """Resolve FSR_* settings from a pyfsr instance in ~/.pyfsr/instances.toml."""
    try:
        import tomllib
    except ModuleNotFoundError:  # py<3.11
        import tomli as tomllib  # type: ignore
    path = Path(os.environ.get("PYFSR_INSTANCES") or Path.home() / ".pyfsr" / "instances.toml").expanduser()
    if not path.exists():
        sys.exit(f"lab_setup: {path} not found; --instance needs a pyfsr instances file")
    data = tomllib.loads(path.read_text(encoding="utf-8"))
    inst = (data.get("instances") or data).get(name)
    if not inst:
        have = ", ".join((data.get("instances") or data).keys())
        sys.exit(f"lab_setup: instance '{name}' not in {path} (have: {have})")
    if inst.get("env_file") and not inst.get("base_url"):
        # Instances may keep everything in a gitignored env file instead.
        env: dict[str, str] = {}
        # A relative env_file sits beside the registry (`pyfsr instances add` writes it there).
        env_path = Path(inst["env_file"]).expanduser()
        if not env_path.is_absolute():
            env_path = path.parent / env_path
        for raw in env_path.read_text(encoding="utf-8").splitlines():
            line = raw.strip()
            if line and not line.startswith("#") and "=" in line:
                k, _, v = line.partition("=")
                env[k.strip()] = v.strip().strip("\"'")
        base = env.get("FSR_BASE_URL", "").rstrip("/")
        port = env.pop("FSR_PORT", "")
        if base and port and base.count(":") < 2:  # scheme://host without a port
            env["FSR_BASE_URL"] = f"{base}:{port}"
        return env
    auth = inst.get("auth", {})
    out = {"FSR_BASE_URL": inst.get("base_url", "")}
    if auth.get("type") == "api_key" and auth.get("key"):
        out["FSR_API_KEY"] = auth["key"]
    if auth.get("username"):
        out["FSR_USERNAME"] = auth["username"]
    if auth.get("password"):
        out["FSR_PASSWORD"] = auth["password"]
    verify = inst.get("verify_ssl", inst.get("appliance", {}).get("verify_ssl"))
    out["FSR_VERIFY_SSL"] = "0" if verify is False else "1"
    return out


def setting(name: str, env: dict[str, str], default: str | None = None) -> str | None:
    return env.get(name) or os.environ.get(name) or default


def verify_flag(env: dict[str, str]) -> bool:
    """True when TLS verification is wanted for this connection (FSR_VERIFY_SSL, default on)."""
    return (setting("FSR_VERIFY_SSL", env, "1") or "1").lower() not in ("0", "false", "no")


def resolve_env(args) -> dict[str, str]:
    if getattr(args, "instance", None):
        return read_instance(args.instance)
    return read_env_file(os.environ.get("FSR_ENV_FILE"))


def build_client(env: dict[str, str], *, require_admin: bool = False):
    from pyfsr import FortiSOAR

    base = setting("FSR_BASE_URL", env)
    if not base:
        sys.exit("lab_setup: FSR_BASE_URL is required")
    verify = verify_flag(env)
    if not verify or (setting("FSR_SUPPRESS_INSECURE_WARNINGS", env) or "").lower() in ("1", "true", "yes"):
        try:
            import urllib3
            urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)
        except Exception:
            pass
    user = setting("FSR_USERNAME", env)
    password = setting("FSR_PASSWORD", env)
    if require_admin:
        if not (user and password):
            sys.exit("lab_setup: grant needs FSR_USERNAME and FSR_PASSWORD (admin)")
        return FortiSOAR(base, username=user, password=password, verify_ssl=verify)
    # Prefer a user (JWT) login: it is required for install labs (Content Hub /
    # solution-pack / connector installs are not supported with an API key).
    # Fall back to an API key only when no user creds are set.
    if user and password:
        return FortiSOAR(base, username=user, password=password, verify_ssl=verify)
    api_key = setting("FSR_API_KEY", env)
    if api_key:
        return FortiSOAR(base, api_key=api_key, verify_ssl=verify)
    sys.exit("lab_setup: set FSR_USERNAME and FSR_PASSWORD (preferred), or FSR_API_KEY")


# ---------------------------------------------------------------------------
# the check command's FSR_VERIFY_SSL warning

def _der_tlv(buf: bytes, off: int) -> tuple[int, int, int]:
    """One DER TLV at buf[off]: (tag, content start, content end). Definite lengths only."""
    tag = buf[off]
    i = off + 1
    first = buf[i]
    i += 1
    if first & 0x80:
        n = first & 0x7F
        length = int.from_bytes(buf[i:i + n], "big")
        i += n
    else:
        length = first
    return tag, i, i + length


def _x509_issuer_eq_subject(der: bytes) -> bool | None:
    """The self-signed test on a DER X.509 certificate: its issuer DN equals its subject DN.

    Walks only the outer frames (Certificate -> tbsCertificate -> the first five named fields);
    None when the bytes do not parse, so a caller never warns off a guess.
    """
    try:
        _, s, _ = _der_tlv(der, 0)            # Certificate SEQUENCE
        _, s, e = _der_tlv(der, s)            # tbsCertificate SEQUENCE
        field = 0                             # 1 serial, 2 signature, 3 issuer, 4 validity, 5 subject
        issuer = subject = None
        pos = s
        while pos < e and field < 5:
            tag, cs, ce = _der_tlv(der, pos)
            if tag == 0xA0:                   # [0] EXPLICIT version (absent on a v1 certificate)
                pos = ce
                continue
            field += 1
            if field == 3:
                issuer = der[pos:ce]
            elif field == 5:
                subject = der[pos:ce]
            pos = ce
        if issuer is None or subject is None:
            return None
        return issuer == subject
    except (IndexError, ValueError):
        return None


def cert_is_self_signed(base_url: str, timeout: float = 5.0) -> bool | None:
    """Peek at the box's leaf certificate without verifying it: True = self-signed.

    Only a TLS handshake runs -- no credentials are sent, and verification stays off for
    this one peek, which is the point: with verification on the handshake would die before
    saying anything. False = a CA issued it. None = unreachable or unreadable; the caller
    stays quiet, the connection error elsewhere tells that story.
    """
    import socket
    import ssl
    from urllib.parse import urlparse

    u = urlparse(base_url or "")
    if u.scheme != "https" or not u.hostname:
        return None
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    try:
        with socket.create_connection((u.hostname, u.port or 443), timeout=timeout) as sock:
            with ctx.wrap_socket(sock, server_hostname=u.hostname) as tls:
                der = tls.getpeercert(binary_form=True)
    except OSError:
        return None
    if not der:
        return None
    return _x509_issuer_eq_subject(der)


def warn_verify_ssl(env: dict[str, str]) -> None:
    """The check command's doctor note: verification on against a self-signed box cannot log in.

    The lab pods all present a self-signed Fabric Studio CA, so a stale FSR_VERIFY_SSL=true in
    .env.lab fails every login -- and it fails inside the client's eager authentication, before
    check prints anything. Runs before the client is built for exactly that reason. A probe
    that cannot run (or fails unexpectedly) stays silent: this is a note, never a new failure.
    """
    if not verify_flag(env):
        return
    try:
        self_signed = cert_is_self_signed(setting("FSR_BASE_URL", env) or "")
    except Exception:  # noqa: BLE001 - the warning must never become the failure
        return
    if self_signed:
        print("WARNING: FSR_VERIFY_SSL is on and the box presents a self-signed certificate, so the login "
              "will fail with an SSL verification error. Regenerate the env file with "
              "tools/make_lab_env.py (a pod run forces FSR_VERIFY_SSL=false), or set FSR_VERIFY_SSL=false.",
              file=sys.stderr)


# ---------------------------------------------------------------------------
# seed

def matching(recs, field: str, op: str, value: str):
    """Records whose ``field`` matches on the server (``op`` is ``=`` or ``~`` for contains).

    A production tenant (FortiSOC) holds tens of thousands of alerts, and paging all of them stalls a command for
    minutes. Callers keep their own Python test as the backstop for a filter the box ignores. A value with a quote
    cannot go into the predicate, so it falls back to the full scan.
    """
    if "'" in value:
        return recs.iterate(raw=True)
    return recs.iterate(recs.where_body(f"{field} {op} '{value}'"), raw=True)


def alerts_named(client, name: str) -> list[dict]:
    """Alerts whose name is exactly ``name``. Exact match only: a name is never a delete key."""
    return [r for r in matching(client.records("alerts"), "name", "=", name) if r.get("name") == name]


def existing_alert_names(client, names: list[str]) -> set[str]:
    return {n for n in names if alerts_named(client, n)}


def cmd_seed(client, specs: list[dict[str, Any]] | None = None) -> int:
    specs = DEMO_ALERTS if specs is None else specs
    have = existing_alert_names(client, [s["name"] for s in specs])
    created = skipped = failed = 0
    for spec in specs:
        name = spec["name"]
        if name in have:
            print(f"skip (exists): {name}")
            skipped += 1
            continue
        try:
            client.alerts.create(resolve_picklists=True, **spec)
            print(f"created: {name}")
            created += 1
        except Exception as exc:  # keep going; report at the end
            print(f"FAILED: {name}: {exc}")
            failed += 1
            continue
        for r in alerts_named(client, name):  # the name was free before this create, so these are this seed's
            owned_ledger.claim(BOX, "alert", str(r.get("uuid")), name)
    print(f"\nseed: {created} created, {skipped} already present, {failed} failed")
    return 1 if failed else 0


# ---------------------------------------------------------------------------
# org-context (TOOL_LIST and any other records the labs need)

def existing_org_context(client) -> dict[tuple[str, str], dict]:
    """Map (category, subCategory) -> record for every org-context record."""
    out: dict[tuple[str, str], dict] = {}
    res = client.get("/api/3/organizational_contexts", params={"$limit": 500})
    members = res.get("hydra:member", res) if isinstance(res, dict) else res
    for rec in members or []:
        out[(rec.get("category"), rec.get("subCategory"))] = rec
    return out


def org_context_artifacts() -> list[dict]:
    """Load every org-context record definition shipped under static/examples."""
    if not ORG_CONTEXT_DIR.is_dir():
        return []
    specs = []
    for path in sorted(ORG_CONTEXT_DIR.glob("*.json")):
        specs.append(json.loads(path.read_text(encoding="utf-8")))
    return specs


# The learner's row from chapter 4 page 02 (fsa04-02): the tenth line of TOOL_LIST,
# naming the hello agent so the investigation planner asks it a question.
HELLO_TOOL_ROW = "| Workshop host lookup | Workshop Hello Agent | host | Yes |"


def cmd_tool_list_row(client) -> int:
    """Append the hello agent's row to TOOL_LIST, keeping every other row (idempotent).

    Without it no investigation question targets the custom agent, so the
    fsa04-03 route check cannot pass.
    """
    rec = existing_org_context(client).get(("INFRA_INFO", "TOOL_LIST"))
    if rec is None:
        print("tool-list-row: no TOOL_LIST record; run org-context first")
        return 1
    content = (rec.get("content") or "").rstrip()
    if HELLO_TOOL_ROW in content:
        print("skip (exists): TOOL_LIST hello row")
        return 0
    client.put(rec["@id"], data={"content": f"{content}\n{HELLO_TOOL_ROW}\n"})
    print("added: TOOL_LIST hello row")
    return 0


def cmd_tool_list_row_remove(client) -> int:
    """Remove the hello agent's row from TOOL_LIST, keeping every other row (idempotent).

    The teardown of a step that added the row itself (fsa04-02-tool-list-row-saved on an ONLY run).
    """
    rec = existing_org_context(client).get(("INFRA_INFO", "TOOL_LIST"))
    if rec is None:
        print("tool-list-row-remove: no TOOL_LIST record; nothing to remove")
        return 0
    content = rec.get("content") or ""
    if HELLO_TOOL_ROW not in content:
        print("skip (absent): TOOL_LIST hello row")
        return 0
    kept = "\n".join(line for line in content.split("\n") if line.strip() != HELLO_TOOL_ROW)
    client.put(rec["@id"], data={"content": kept.rstrip() + "\n"})
    print("removed: TOOL_LIST hello row")
    return 0


def cmd_org_context(client) -> int:
    """Create the shipped org-context records (idempotent by category+subCategory).

    Create-only: an existing record is left untouched, so a hand-edited TOOL_LIST
    is never clobbered. Delete it first if you want the shipped version back.
    """
    specs = org_context_artifacts()
    if not specs:
        print(f"org-context: no artifacts in {ORG_CONTEXT_DIR}")
        return 0
    have = existing_org_context(client)
    created = skipped = failed = 0
    for spec in specs:
        key = (spec.get("category"), spec.get("subCategory"))
        label = f"{key[0]}/{key[1]}"
        if key in have:
            print(f"skip (exists): {label}")
            skipped += 1
            continue
        try:
            client.post("/api/3/organizational_contexts", data=spec)
            print(f"created: {label}")
            created += 1
        except Exception as exc:
            print(f"FAILED: {label}: {exc}")
            failed += 1
    print(f"\norg-context: {created} created, {skipped} already present, {failed} failed")
    return 1 if failed else 0


# ---------------------------------------------------------------------------
# approved-backup (chapter 3 benign re-run)

BACKUP_KEY = ("ORGANIZATION_CONTEXT", "APPROVED_BACKUP_SYSTEM")
BACKUP_PLACEHOLDER = "\n\n".join(f"{f}: No Information Available" for f in (
    "Backup System Name", "Backup Server(s)", "Backup Destination(s)", "Backup Schedule",
    "Authorized Service Account(s)", "Additional Notes"))
# Matches the chapter 3 "nightly backup push to backup-01" alert field for field.
BACKUP_APPROVED = "\n\n".join((
    "Backup System Name: Nightly backup",
    "Backup Server(s): file-srv-02 (203.0.113.80)",
    "Backup Destination(s): backup-01.corp.example (203.0.113.81), HTTPS",
    "Backup Schedule: daily 01:30 UTC, about 45 GB per run",
    "Authorized Service Account(s): svc-backup",
    "Additional Notes: Approved under change ticket CHG-2041.",
))


def cmd_approved_backup(client, clear: bool = False) -> int:
    """Fill the shipped APPROVED_BACKUP_SYSTEM record, or put the placeholder back."""
    rec = existing_org_context(client).get(BACKUP_KEY)
    if rec is None:
        print("approved-backup: no APPROVED_BACKUP_SYSTEM record on this box")
        return 1
    want = BACKUP_PLACEHOLDER if clear else BACKUP_APPROVED
    if (rec.get("content") or "").strip() == want:
        print("skip (already set): APPROVED_BACKUP_SYSTEM")
        return 0
    client.put(rec["@id"], data={"content": want})
    print(f"{'cleared' if clear else 'filled'}: APPROVED_BACKUP_SYSTEM")
    return 0


# ---------------------------------------------------------------------------
# start-investigations (speed: chapter 3's runs in parallel, not one by one)

# The chapter 3 subjects. The box runs up to three investigations at once, so
# starting them together before the specs walk the pages cuts the chapter's wait
# to roughly the slowest single run.
CH3_SUBJECTS = ["Beaconing from web-server-01"] + [s["name"] for s in INVESTIGATION_ALERTS]
BENIGN_SUBJECT = INVESTIGATION_ALERTS[0]["name"]


def oldest_alert(client, full_name: str) -> dict | None:
    """The seeded copy of an alert (reruns leave newer same-named copies)."""
    rows = [r for r in matching(client.records("alerts"), "name", "=", full_name) if r.get("name") == full_name]
    return min(rows, key=lambda r: r.get("createDate") or 0) if rows else None


def cmd_start_investigations(client) -> int:
    """Start an AI investigation on every chapter 3 alert that has none (no waiting)."""
    started = 0
    for name in CH3_SUBJECTS:
        full = name
        alert = oldest_alert(client, full)
        if alert is None:
            print(f"missing: {full} (run prepare first)")
            continue
        if alert.get("triagetaskid"):
            status = client.ai.get_alert_investigation_status(alert)
            state = getattr(status, "status", None) if status else None
            if state != "failed":
                print(f"skip ({state or 'has a run'}): {full}")
                continue
        if name == BENIGN_SUBJECT:
            # Its first run is the "before" shot: the approved-backup record must be empty.
            cmd_approved_backup(client, clear=True)
        handle = client.ai.start_alert_investigation(alert)
        print(f"started: {full} task={handle.task_id}")
        started += 1
    print(f"start-investigations: {started} started")
    return 0


# ---------------------------------------------------------------------------
# install-agent (chapter 4 custom AI agent bundle)

def agent_installed(client, name: str) -> bool:
    try:
        return any(a.name == name for a in client.ai.list_agents())
    except Exception:
        return False


def zip_bundle(bundle_dir: Path) -> Path:
    """Zip a bundle folder so the archive's top folder == the folder name."""
    import tempfile, zipfile
    out = Path(tempfile.mkdtemp(prefix="labseed-")) / f"{bundle_dir.name}.zip"
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as zf:
        for p in bundle_dir.rglob("*"):
            if p.is_file():
                zf.write(p, p.relative_to(bundle_dir.parent))
    return out


def cmd_install_agent(client) -> int:
    """Import the chapter-4 hello agent via POST /ai/agent/import (idempotent).

    Uses ?replace=true so a rerun refreshes the bundle. The bundle is the same
    folder students download and zip, so the seed path and the student path never
    drift.
    """
    if not AGENT_BUNDLE.is_dir():
        print(f"install-agent: bundle not found at {AGENT_BUNDLE}")
        return 1
    if agent_installed(client, AGENT_NAME):
        print(f"skip (installed): {AGENT_NAME}")
        return 0
    try:
        # pyfsr posts the multipart upload straight to fsr-ai (the /api/ai gateway
        # drops multipart bodies), then activates the agent.
        rec = client.ai.install_agent(str(AGENT_BUNDLE), replace=True, activate=True)
        print(f"install-agent: {AGENT_NAME} installed (active={getattr(rec, 'active', '?')})")
        return 0
    except Exception as exc:
        print(f"install-agent FAILED: {exc}")
        return 1


# ---------------------------------------------------------------------------
# mcp-server (ch5: register external MCP servers), records (ch7 record seeds)

def cmd_mcp_server(client) -> int:
    """Register the shipped external MCP servers (idempotent by name).

    Reads static/examples/mcp-servers/*.json and POSTs /api/3/mcp_configurations
    via pyfsr. `authentication` must be a JSON STRING (an object is stored as the
    text "Array" and breaks the status route for every server), so serialize it
    if the artifact left it as an object. Create-only. Does not grant the server
    to an agent; that stays a ch5 UI step.
    """
    if not MCP_DIR.is_dir():
        print(f"mcp-server: no artifacts in {MCP_DIR}")
        return 0
    res = client.get("/api/3/mcp_configurations", params={"$limit": 200})
    members = res.get("hydra:member", res) if isinstance(res, dict) else res
    have = {r.get("name") for r in (members or [])}
    created = skipped = failed = 0
    for path in sorted(MCP_DIR.glob("*.json")):
        spec = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(spec.get("authentication"), str):
            spec["authentication"] = json.dumps(spec.get("authentication") or {"type": "none"})
        if spec.get("name") in have:
            print(f"skip (exists): {spec['name']}")
            skipped += 1
            continue
        try:
            client.post("/api/3/mcp_configurations", data=spec)
            print(f"created: {spec['name']}")
            created += 1
        except Exception as exc:
            print(f"FAILED: {spec.get('name')}: {exc}")
            failed += 1
    print(f"\nmcp-server: {created} created, {skipped} already present, {failed} failed")
    return 1 if failed else 0


def cmd_lab_records(client) -> int:
    """Seed records from static/examples/records/*.json (idempotent by key field).

    Each artifact gives {module, key, records}. Uses pyfsr's generic record
    create with picklist resolution. Create-only: an existing key is skipped.
    Requires the record's module to exist (seed it first).
    """
    if not RECORDS_DIR.is_dir():
        print(f"records: no artifacts in {RECORDS_DIR}")
        return 0
    created = skipped = failed = 0
    for path in sorted(RECORDS_DIR.glob("*.json")):
        spec = json.loads(path.read_text(encoding="utf-8"))
        mod, key = spec["module"], spec["key"]
        try:
            res = client.get(f"/api/3/{mod}", params={"$limit": 500})
            members = res.get("hydra:member", res) if isinstance(res, dict) else res
            have = {r.get(key) for r in (members or [])}
        except Exception as exc:
            print(f"FAILED: list {mod}: {exc} (does the module exist? seed lab-module first)")
            failed += 1
            continue
        for rec in spec["records"]:
            if rec.get(key) in have:
                print(f"skip (exists): {mod}/{rec[key]}")
                skipped += 1
                continue
            try:
                client.records(mod).create(resolve_picklists=True, **rec)
                print(f"created: {mod}/{rec[key]}")
                created += 1
            except Exception as exc:
                print(f"FAILED: {mod}/{rec.get(key)}: {exc}")
                failed += 1
    print(f"\nrecords: {created} created, {skipped} already present, {failed} failed")
    return 1 if failed else 0


# ---------------------------------------------------------------------------
# reset-alerts (ch7: bulk triage starts from exactly the seeded demo set, Open)

def cmd_reset_alerts(client) -> int:
    """Return the demo alerts to the seeded set: exactly one copy of each, Open, with its seeded description.

    The demo alerts are workshop fixtures, owned by NAME, not by the ledger's record ids: a copy made by another run, a
    student's agent (the chapter 1 prompt) or an older seed is the same fixture. For each demo name the oldest copy is
    kept and every other copy is hard-deleted, because a second copy is what an agent finds first while the chapter
    checks the one this reset reopened. Only names in DEMO_ALERTS are touched; any other alert is left alone.
    """
    failed = 0
    removed = 0
    alerts = client.records("alerts")
    missing = [d["name"] for d in DEMO_ALERTS if not alerts_named(client, d["name"])]
    if missing and cmd_seed(client):
        failed += 1
    for spec in DEMO_ALERTS:
        name = spec["name"]
        copies = sorted(alerts_named(client, name), key=lambda r: r.get("createDate") or 0)
        if not copies:
            print(f"FAILED: demo alert {name!r} is missing after the seed")
            failed += 1
            continue
        keep, extra = copies[0], copies[1:]
        for r in extra:
            try:
                alerts.delete(r["uuid"], hard=True)
                owned_ledger.forget(BOX, "alert", str(r["uuid"]))
                removed += 1
                print(f"deleted duplicate: {name}")
            except Exception as exc:
                print(f"FAILED delete duplicate: {name}: {exc}")
                failed += 1
        try:
            # Restore the seeded description too: a playbook may have edited it.
            alerts.update(keep["uuid"], {"status": "Open", "description": spec["description"]})
            owned_ledger.claim(BOX, "alert", str(keep["uuid"]), name)
        except Exception as exc:
            print(f"FAILED reopen: {name}: {exc}")
            failed += 1
    print(f"reset-alerts: {removed} duplicates removed, {len(DEMO_ALERTS)} demo alerts Open, {failed} failed")
    return 1 if failed else 0

def _live(client, kind: str, name: str, prefix: bool) -> list[dict]:
    """The objects of `kind` on the box whose name is `name` (or starts with it): id, name and created time if known."""
    if kind in ("alert", "workflow"):
        recs = client.records("alerts" if kind == "alert" else "workflows")
        rows = [{"id": str(r.get("uuid")), "name": r.get("name") or "", "created": r.get("createDate"),
                 "sourceIp": r.get("sourceIp")}
                for r in matching(recs, "name", "~" if prefix else "=", name)]
    elif kind == "collection":
        rows = [{"id": str(c.get("uuid")), "name": c.get("name") or "", "created": c.get("createDate")}
                for c in client.workflow_collections.list()]
    elif kind == "schedule":
        rows = [{"id": t.get("name") or "", "name": t.get("name") or "", "created": t.get("createDate")}
                for t in client.schedules.list()]
    elif kind == "module":
        rows = [{"id": m.get("plural") or "", "name": m.get("plural") or "", "created": None} for m in client.modules.list()]
    elif kind == "user":   # name = the login email; an exact email is the only key a claim or a teardown uses
        rows = [{"id": str(p.get("uuid")), "name": (p.get("email") or "").strip(), "created": None}
                for p in client.records("people").iterate(raw=True)]
    elif kind == "connector":   # id "name@version": each installed version is its own object
        rows = [{"id": f"{c.name}@{c.version}", "name": c.name, "created": None}
                for c in client.connectors.list_configured(refresh=True)]
    elif kind == "picklist":
        rows = [{"id": p["@id"], "name": p.get("name") or "", "created": None}
                for p in client.get("/api/3/picklist_names", params={"$limit": 500}).get("hydra:member") or []]
    elif kind == "picklist_value":   # name "<list>/<value>", so a value is named unambiguously
        rows = [{"id": item["@id"], "name": f"{p.get('name')}/{item.get('itemValue')}", "created": None}
                for p in client.get("/api/3/picklist_names", params={"$limit": 500}).get("hydra:member") or []
                for item in p.get("picklists") or []]
    elif kind == "dashboard":   # pyfsr's dashboards API, as the toolkit's list_dashboards reads it; name = the display name
        rows = [{"id": str(d.uuid), "name": d.displayName or "", "created": None}
                for d in client.dashboards.list({"$limit": 500})]
    elif kind == "record":
        raise SystemExit("records are claimed per module: use claim-record and owned-delete-records")
    else:
        raise SystemExit(f"unknown kind {kind!r}")
    return [r for r in rows if r["name"] and (r["name"].startswith(name) if prefix else r["name"] == name)]


def delete_module(client, module: str) -> None:
    """Delete a module: drop its orphaned tables, publish, and remove its nav entry. Dropping the tables needs an SSH appliance
    profile (pyfsr: an [instances.<alias>.appliance] entry). An instance without one gets the non-dropping delete instead: the
    module is removed and its orphaned tables are kept, which is said out loud, never silently."""
    try:
        client.modules_admin.delete_module(module, drop_orphan_tables=True, publish=True, remove_from_nav=True)
    except Exception as exc:
        if "appliance" not in str(exc).lower():
            raise
        print(f"note: {module}: no appliance SSH profile on this instance, so the orphaned tables are kept (non-dropping delete)")
        try:
            client.modules_admin.delete_module(module, drop_orphan_tables=False, publish=True, remove_from_nav=True)
        except Exception as again:
            # The dropping call can delete and publish before it fails on the missing SSH profile: the module is then gone,
            # which is the result asked for. Any other failure is real.
            if "not found" not in str(again).lower():
                raise
            print(f"note: {module}: already removed by the first delete call")


def _delete_one(client, kind: str, obj_id: str) -> None:
    if kind == "alert":
        client.records("alerts").delete(obj_id, hard=True)
    elif kind == "workflow":
        client.records("workflows").delete(obj_id, hard=True)
    elif kind == "collection":
        client.workflow_collections.delete(obj_id, hard=True)
    elif kind == "schedule":
        client.schedules.delete(obj_id)
    elif kind == "module":
        recs = client.records(obj_id)
        uuids = [r.get("uuid") for r in recs.iterate(raw=True) if r.get("uuid")]
        if uuids:
            recs.delete_many(uuids, hard=True)
        # The flags the old toolkit delete passed: drop the module's orphaned tables and publish the removal.
        delete_module(client, obj_id)
    elif kind == "user":   # a person is deactivated, not removed (the old reset did the same)
        client.users.deactivate(obj_id)
    elif kind == "connector":
        name, version = obj_id.rsplit("@", 1)
        client.connectors.uninstall(name, version=version)
        for _ in range(90):   # the uninstall answers before the box stops listing it
            if not any(c.name == name and c.version == version for c in client.connectors.list_configured(refresh=True)):
                return
            time.sleep(2)
        raise RuntimeError(f"{name} {version} still listed 180s after the uninstall")
    elif kind in ("picklist", "picklist_value"):
        client.delete(obj_id)


def _since(since: str | None) -> datetime | None:
    if not since:
        return None
    start = owned_ledger.created_at(since)
    if start is None:
        raise SystemExit(f"--since must be an ISO-8601 time (got {since!r})")
    return start


def _candidates(client, kind: str, name: str, prefix: bool, since: str | None) -> list[dict]:
    """The live objects a run may have made: named `name` (or prefixed), and created at or after `since` when given.

    An object the box dates before `since` is not this run's. One with no readable creation time is not claimed either:
    with a window in force, a time that cannot be read is no evidence.
    """
    start = _since(since)
    rows = _live(client, kind, name, prefix)
    if start is None:
        return rows
    kept = []
    for row in rows:
        made = owned_ledger.created_at(row.get("created"))
        if made is None:
            print(f"skipped {kind}: {row['name']!r} has no readable creation time, so it cannot be shown to be from this run")
        elif made >= start:
            kept.append(row)
    return kept


def cmd_claim(client, kind: str, name: str, prefix: bool, since: str | None) -> int:
    """Claim the objects of `kind` named `name` (or prefixed by it) that this step made. Run right after the step's create.

    A step first clears its leftovers with owned-delete, which refuses unclaimed matches, so every match here is this
    step's. With --since, an object created before the step's start is skipped.
    """
    claimed = 0
    for row in _candidates(client, kind, name, prefix, since):
        if owned_ledger.claim(BOX, kind, row["id"], row["name"]):
            claimed += 1
            print(f"claimed {kind}: {row['name']} ({row['id']})")
    print(f"claim {kind} {name!r}: {claimed} new")
    return 0


def _seed_spec(name: str) -> dict[str, Any] | None:
    return next((s for s in DEMO_ALERTS + INVESTIGATION_ALERTS if s["name"] == name), None)


def provenance(kind: str, row: dict) -> str | None:
    """Why an unclaimed object on the box is this repo's own, or None. Only two proofs exist, both from committed files:

    - connector: the chapter installs it from docubot/09-connectors/fixtures/<name>, and the box holds that same
      name and version (a pre-ledger run installed it).
    - alert: the name is one the seed creates and the box copy carries the seed's sourceIp (the RFC 5737 address the
      seed gives it; a hand-made alert with the same name does not).
    """
    if kind == "connector":
        name, _, version = str(row["id"]).rpartition("@")
        info = REPO_ROOT / "docubot" / "09-connectors" / "fixtures" / name / "info.json"
        try:
            shipped = json.loads(info.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return None
        if shipped.get("name") == name and str(shipped.get("version")) == version:
            return f"the committed fixture docubot/09-connectors/fixtures/{name} is version {version}"
        return None
    if kind == "alert":
        spec = _seed_spec(row["name"])
        if spec and row.get("sourceIp") and row.get("sourceIp") == spec.get("sourceIp"):
            return f"the seed creates this alert with sourceIp {spec['sourceIp']}"
    return None


def adopt_command(kind: str, name: str, prefix: bool) -> str:
    """The one command an operator runs to record a same-named object a run made (after a person confirms it)."""
    flags = " --prefix" if prefix else ""
    return f"python3 tools/lab_setup.py adopt {kind} {shlex.quote(name)}{flags} --confirm"


def cmd_adopt(client, kind: str, name: str, prefix: bool, since: str | None, confirm: bool) -> int:
    """Record the unclaimed objects named `name` (or prefixed) as made by a run. A person runs this once they know a
    run made them. Without --confirm it lists them and records nothing."""
    claimed = {r["id"] for r in owned_ledger.owned(BOX, kind)}
    rows = [r for r in _candidates(client, kind, name, prefix, since) if r["id"] not in claimed]
    if not rows:
        print(f"adopt {kind} {name!r}: nothing unclaimed matches")
        return 0
    for r in rows:
        print(f"{'adopting' if confirm else 'would adopt'} {kind}: {r['name']} ({r['id']})")
    if not confirm:
        print("adopt: nothing recorded. Re-run with --confirm once a person has checked these came from a workshop run.")
        return 0
    for r in rows:
        owned_ledger.claim(BOX, kind, r["id"], r["name"])
    print(f"adopt {kind} {name!r}: {len(rows)} recorded as run-made")
    return 0


def cmd_owned_delete(client, kind: str, name: str, prefix: bool) -> int:
    """Delete the claimed objects of `kind` named `name` (or prefixed by it). Refuses, deleting nothing, when an unclaimed
    object matches that no proof covers: that one is someone else's and the step stops so a person can decide.

    A same-named object with provenance (see provenance) is recorded as claimed first: the chapter's own committed
    artifact made it. Everything else needs `adopt --confirm` from a person."""
    claimed = {r["id"] for r in owned_ledger.owned(BOX, kind)}
    live = _live(client, kind, name, prefix)
    foreign = [r for r in live if r["id"] not in claimed]
    unproven = []
    for r in foreign:
        why = provenance(kind, r)
        if why:
            owned_ledger.claim(BOX, kind, r["id"], r["name"])
            claimed.add(r["id"])
            print(f"claimed by provenance: {kind} {r['name']!r}: {why}")
        else:
            unproven.append(r)
    if unproven:
        for r in unproven:
            print(f"REFUSED: {kind} {r['name']!r} is on the box and no run claimed it. Nothing was deleted. "
                  f"If a workshop run made it, record it once with: {adopt_command(kind, r['name'], prefix)}")
        return 1
    failed = 0
    for r in live:
        try:
            _delete_one(client, kind, r["id"])
            owned_ledger.forget(BOX, kind, r["id"])
            print(f"deleted {kind}: {r['name']}")
        except Exception as exc:
            print(f"FAILED delete {kind} {r['name']}: {exc}")
            failed += 1
    gone = {r["id"] for r in live}
    for row in owned_ledger.owned(BOX, kind):   # claimed, matched by name, already gone from the box
        if owned_ledger.matches(row["name"], name, prefix) and row["id"] not in gone:
            owned_ledger.forget(BOX, kind, row["id"])
    # The read-back is the proof: what the box lists now, never what the delete calls implied. A read that fails is a failure.
    try:
        left = _live(client, kind, name, prefix)
    except Exception as exc:
        print(f"owned-delete {kind} {name!r}: could not read the box back ({exc}); the result is unknown")
        return 1
    if left:
        print(f"owned-delete {kind} {name!r}: still present on the box: {[r['name'] for r in left]}, {failed} delete call(s) failed")
        return 1
    if failed:
        print(f"owned-delete {kind} {name!r}: read back: none present, but {failed} delete call(s) failed (see above)")
        return 1
    print(f"owned-delete {kind} {name!r}: {len(live)} removed; read back: none present")
    return 0


def cmd_owned_records(client, module: str, field: str, value: str) -> int:
    """Delete the records of a module a run claimed, where field equals value. An unclaimed module is refused."""
    if not any(r["id"] == module for r in owned_ledger.owned(BOX, "module")):
        print(f"REFUSED: module {module!r} was not created by a run (not in the ledger); its records are not touched.")
        return 1
    recs = client.records(module)
    hits = [r for r in matching(recs, field, "=", value) if r.get(field) == value]
    for r in hits:
        recs.delete(r["uuid"], hard=True)
    print(f"owned-records: {len(hits)} {module} with {field}={value} removed")
    return 0


def _record_rows(client, module: str, field: str, value: str, prefix: bool) -> list[dict]:
    """The records of `module` whose `field` equals `value` (or starts with it): id and the field's value."""
    recs = client.records(module)
    op = "~" if prefix else "="
    hits = [r for r in matching(recs, field, op, value)]
    rows = [{"id": str(r.get("uuid")), "name": str(r.get(field) or "")} for r in hits]
    return [r for r in rows if (r["name"].startswith(value) if prefix else r["name"] == value)]


def cmd_claim_record(client, module: str, field: str, value: str, prefix: bool) -> int:
    """Claim the records of `module` that match (run right after the step created them)."""
    new = 0
    for row in _record_rows(client, module, field, value, prefix):
        if owned_ledger.claim(BOX, "record", row["id"], row["name"], module=module):
            new += 1
            print(f"claimed record: {module} {row['name']} ({row['id']})")
    print(f"claim-record {module} {field}: {new} new")
    return 0


def cmd_owned_delete_records(client, module: str, field: str, value: str, prefix: bool) -> int:
    """Delete the claimed records of `module` that match. An unclaimed match is refused and nothing is deleted."""
    claimed = {r["id"] for r in owned_ledger.owned(BOX, "record") if r.get("module") == module}
    live = _record_rows(client, module, field, value, prefix)
    foreign = [r for r in live if r["id"] not in claimed]
    if foreign:
        for r in foreign:
            print(f"REFUSED: {module} record {r['name']!r} is on the box and no run claimed it. Nothing was deleted; remove it by hand.")
        return 1
    recs = client.records(module)
    failed = 0
    for r in live:
        try:
            recs.delete(r["id"], hard=True)
            owned_ledger.forget(BOX, "record", r["id"])
            print(f"deleted record: {module} {r['name']}")
        except Exception as exc:
            print(f"FAILED delete {module} {r['name']}: {exc}")
            failed += 1
    left = _record_rows(client, module, field, value, prefix)
    if left or failed:
        print(f"owned-delete-records {module}: still present: {[r['name'] for r in left]}, {failed} failed")
        return 1
    print(f"owned-delete-records {module}: {len(live)} removed")
    return 0


# ---------------------------------------------------------------------------
# check

# code-snippet (ch8: a Python code step fails at run time without a configuration)

CODE_SNIPPET_CONFIG = "Default Code Snippet"


def cmd_code_snippet(client) -> int:
    """Give code-snippet a default configuration (only json importable), idempotently.

    Python code steps run through the code-snippet connector. With no
    configuration on the box every such step fails at run time with
    INTEGRATION-12, after the playbook compiled and published cleanly; with
    Custom Code Execution off they fail with "Custom Code Execution is disabled".
    """
    try:
        client.system_settings.set_custom_code_execution(True)
    except Exception as exc:  # noqa: BLE001 - report and fail the step
        print(f"code-snippet FAILED: could not enable Custom Code Execution: {exc}")
        return 1
    print("code-snippet: Custom Code Execution is on")
    try:
        client.connectors.ensure_configured(
            "code-snippet", {"allow_imports": False, "restrict_imports": "json"}, config_name=CODE_SNIPPET_CONFIG, default=True)
    except Exception as exc:  # noqa: BLE001 - report and fail the step
        print(f"code-snippet FAILED: {exc}")
        return 1
    print(f"code-snippet: configuration {CODE_SNIPPET_CONFIG!r} is the default")
    return 0


# The chapter 3 approve lab's shadow autonomy policy: it makes the Monitor's
# autonomy tab list the containment action the analyst approves (with its
# one-click Undo) instead of staying empty. Shadow mode never acts on its own;
# it only records what it WOULD have done next to the human's decision.
AUTONOMY_POLICY = {
    "version": 1,
    "enabled": True,
    "mode": "shadow",
    "rules": [
        {
            "id": "contain-block-ip",
            "action": {"connector": "fortigate-firewall", "op": "block_ip_new"},
            "when": {
                "verdict": {"disposition": ["true_positive"], "min_confidence": 0.0},
                "target": {"kind": "ip", "external_only": True},
            },
        }
    ],
}

AGENTIC_CONNECTORS = ("connector-fsr-agentic-assistant", "fsr-agentic-assistant")


def cmd_autonomy_policy(client) -> int:
    """Seed the ch03 lab's autonomy policy, idempotently.

    The Monitor's autonomy tab only lists action cards that an autonomy policy
    evaluated, so without a policy the one-click Undo never appears. This sets
    the connector's ``reviewer_roles`` if empty (policy edits are reviewer-gated)
    and writes the shadow containment rule through the connector's own
    ``set_autonomy_policy`` (which validates against the framework's parser).
    """
    conn = None
    for name in AGENTIC_CONNECTORS:
        try:
            cfgs = client.connectors.list_configurations(connector=name)
        except Exception:  # noqa: BLE001 - not installed reads the same as absent
            continue
        if cfgs:
            conn = name
            break
    if not conn:
        print("autonomy-policy: agentic assistant connector not found (see the assistant lines above)")
        return 1
    # The configuration the chapter's calls run on: the connector's default (run_connector_operation without a config name).
    # The first listed one is not it: a rerun that set reviewer_roles on the first would leave the default refusing the policy.
    rec = next((c for c in cfgs if getattr(c, "default", False)), cfgs[0]).model_dump()
    cfg = dict(rec.get("config") or {})
    if not (cfg.get("reviewer_roles") or "").strip():
        cfg["reviewer_roles"] = "Full App Permissions"
        # pyfsr's update sends default=False unless told otherwise: updating the default configuration without this flag
        # demoted it, and the box was left with no default (ch01 and ch03 failed on it). Keep what it was.
        client.connectors.update_configuration(conn, rec["id"], cfg, name=rec.get("name"), default=bool(rec.get("default")))
        print("autonomy-policy: reviewer_roles set to 'Full App Permissions'")
    g = client.connectors.execute(conn, "get_autonomy_policy",
                                  config=rec.get("name"), params={})
    current = (g.data or {}).get("policy") if getattr(g, "ok", False) else None
    if current == AUTONOMY_POLICY:
        print("autonomy-policy: shadow containment rule already present")
        return 0
    s = client.connectors.execute(conn, "set_autonomy_policy",
                                  config=rec.get("name"), params={"policy": AUTONOMY_POLICY})
    if not getattr(s, "ok", False):
        print(f"autonomy-policy FAILED: {json.dumps(getattr(s, 'data', s), default=str)[:200]}")
        return 1
    print("autonomy-policy: shadow containment rule written (rule contain-block-ip)")
    return 0


ASSISTANT_PACK = REPO_ROOT / "static" / "downloads" / "agentic-assistant-pack-1.2.2.zip"
ASSISTANT_WIDGETS = ("agenticAssistant", "agenticAssistantMonitor")

PYPI_HELP = """assistant: its Python packages did not install. The box is probably blocked from PyPI.
  On the box, as csadmin, run these three lines, then run this setup again:
    sudo chattr -i /opt/cyops/configs/integrations/packages/integrations_env/pip.conf
    sudo sed -i -e '$a extra-index-url = https://pypi.org/simple/' -e '$a trusted-host = pypi.org' /opt/cyops/configs/integrations/packages/integrations_env/pip.conf
    sudo chattr +i /opt/cyops/configs/integrations/packages/integrations_env/pip.conf"""


def cmd_assistant(client) -> int:
    """Install, publish and configure the Agentic Assistant solution pack (idempotent).

    Does what the Install the Agentic Assistant page does by hand: the Import Wizard, widget publishing and a
    default FortiAI configuration. An existing install or configuration is left as it is.
    """
    conn = AGENTIC_CONNECTORS[0]
    try:
        if not client.connectors.list_configured(name=conn, refresh=True):
            print("assistant: installing (this takes a few minutes)")
            client.system_settings.set_development_mode(connectors=True, widgets=True)
            client.import_config.import_file(str(ASSISTANT_PACK))
        for name in ASSISTANT_WIDGETS:
            widget = client.widgets.get(name)
            if widget is None:
                print(f"assistant FAILED: widget {name} is not on the box")
                return 1
            if not widget.published:
                client.widgets.publish(widget.uuid)
        found = client.connectors.list_configured(name=conn, refresh=True)
        if not found:
            print("assistant FAILED: the connector is not on the box after the import")
            return 1
        version = found[0].version
        if not client.connectors.dependencies_status(conn, version=version).dependencies_installed:
            client.connectors.install_dependencies(conn, version=version)
            if not client.connectors.dependencies_status(conn, version=version).dependencies_installed:
                print(PYPI_HELP)
                return 1
        if not client.connectors.list_configurations(connector=conn):
            client.connectors.create_configuration(
                conn, {"llm_provider": "fortiai-proxy"}, name="FortiAI", version=version, default=True)
    except Exception as exc:  # noqa: BLE001 - report it and carry on with the rest of the setup
        print(f"assistant FAILED: {type(exc).__name__}: {exc}")
        print("  -> install it by hand (the Install the Agentic Assistant page), then run this setup again")
        return 1
    print("assistant: installed")
    return 0


def cmd_prepare(client, assistant: bool = True) -> int:
    """Everything the labs need on a student's box: code-snippet, the Agentic Assistant, the autonomy policy, the alerts, then check.

    ``assistant`` is off for FortiSOC (API key sign-in), which does not run the assistant.
    """
    rc = cmd_code_snippet(client)
    if assistant:
        rc |= cmd_assistant(client)
        rc |= cmd_autonomy_policy(client)
    rc |= cmd_seed(client, DEMO_ALERTS + INVESTIGATION_ALERTS)
    print()
    cmd_check(client)
    return rc


def cmd_check(client) -> int:
    print("connection: ok" if client else "connection: FAILED")
    have = existing_alert_names(client, [spec["name"] for spec in DEMO_ALERTS])
    present = sum(1 for spec in DEMO_ALERTS if spec["name"] in have)
    print(f"demo alerts: {present}/{len(DEMO_ALERTS)} present")
    for spec in DEMO_ALERTS:
        print(f"  [{'x' if spec['name'] in have else ' '}] {spec['name']}")
    inv_have = existing_alert_names(client, [spec["name"] for spec in INVESTIGATION_ALERTS])
    inv_present = sum(1 for spec in INVESTIGATION_ALERTS if spec["name"] in inv_have)
    print(f"chapter 3 alerts: {inv_present}/{len(INVESTIGATION_ALERTS)} present")
    for spec in INVESTIGATION_ALERTS:
        print(f"  [{'x' if spec['name'] in inv_have else ' '}] {spec['name']}")
    if present < len(DEMO_ALERTS) or inv_present < len(INVESTIGATION_ALERTS):
        print("  -> the missing alerts: run prepare again and read any FAILED line above")
    try:
        has = bool(client.connectors.configurations("code-snippet"))
    except Exception:  # noqa: BLE001 - not installed reads the same as unconfigured
        has = False
    try:
        code_on = client.system_settings.get_development_mode().get("connectors", False)
    except Exception:  # noqa: BLE001 - unreadable reads the same as off
        code_on = False
    print(f"custom code execution: {'on' if code_on else 'OFF'}")
    print(f"code-snippet configuration: {'present' if has else 'MISSING'}")
    if not has or not code_on:
        print("  -> run: python3 tools/lab_setup.py code-snippet")
    # Permission probe: can this principal see the module-schema module?
    try:
        mods = {m.get("plural") or m.get("name") for m in client.modules.list()}
        schema_visible = "staging_model_metadatas" in mods or any(
            "model_metadata" in (m or "") for m in mods)
        print(f"module-schema access: {'likely' if schema_visible else 'unknown (probe at seed time)'}")
    except Exception as exc:
        print(f"module list failed: {exc}")
    return 0


# ---------------------------------------------------------------------------
# grant

def cmd_grant(admin_client, env: dict[str, str]) -> int:
    """Union the workshop-rights roles' permissions onto the key's role.

    Needs the key's role name; the simplest portable input is the role the key
    was created with. We read it from FSR_KEY_ROLE (set it to the role you named
    the key with, e.g. 'Full App Permissions').
    """
    target = setting("FSR_KEY_ROLE", env, "Full App Permissions")
    roles = admin_client.roles
    try:
        target_uuid = roles.role_uuid_by_name(target)
    except Exception as exc:
        sys.exit(f"lab_setup: cannot resolve role '{target}': {exc}")
    print(f"target role: {target} ({target_uuid})")
    granted = 0
    for src in WORKSHOP_RIGHT_ROLES:
        try:
            perms = roles.module_permissions(roles.role_uuid_by_name(src))
            roles.grant_module_permissions(target_uuid, perms)
            print(f"  unioned rights from: {src}")
            granted += 1
        except Exception as exc:
            print(f"  FAILED from {src}: {exc}")
    try:
        roles.invalidate_module_cache()
    except Exception:
        pass
    print(f"grant: unioned {granted}/{len(WORKSHOP_RIGHT_ROLES)} role(s) onto {target}")
    print("note: role changes take effect on the key's next request.")
    return 0


# ---------------------------------------------------------------------------

def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Prepare a FortiSOAR box for the workshop (seed, check, grant).")
    ap.add_argument("--instance", help="pyfsr instance name in ~/.pyfsr/instances.toml")
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("check", help="report readiness, change nothing")
    sub.add_parser("prepare", help="student settings: code-snippet, custom code execution, autonomy policy, lab alerts, then check (idempotent)")
    sub.add_parser("seed", help="create the demo alerts (idempotent)")
    sub.add_parser("org-context", help="create the shipped org-context records, e.g. TOOL_LIST (idempotent)")
    sub.add_parser("tool-list-row", help="add the hello agent's row to TOOL_LIST, keeping the defaults (idempotent)")
    sub.add_parser("tool-list-row-remove", help="remove the hello agent's row from TOOL_LIST, keeping the others (idempotent)")
    sub.add_parser("install-agent", help="import the chapter-4 hello agent bundle (idempotent)")
    sub.add_parser("mcp-server", help="register the shipped external MCP servers (idempotent)")
    sub.add_parser("records", help="seed records from static/examples/records (idempotent)")
    sub.add_parser("code-snippet", help="turn on Custom Code Execution and give code-snippet a default configuration (idempotent)")
    sub.add_parser("autonomy-policy", help="seed the ch03 shadow autonomy policy so the Monitor's autonomy tab lists approved actions (idempotent)")
    sub.add_parser("grant", help="union workshop rights onto the key's role (needs admin creds)")
    sub.add_parser("reset-alerts", help="return the demo alerts to the seeded set, one copy of each, all Open (extra copies of a demo name are deleted)")
    cl = sub.add_parser("claim", help="claim the objects a step created (ledger); --prefix for a name prefix, --since for createDate >= ISO time")
    cl.add_argument("kind", choices=[k for k in owned_ledger.KINDS if k != "record"]); cl.add_argument("name")
    cl.add_argument("--prefix", action="store_true"); cl.add_argument("--since")
    cr = sub.add_parser("claim-record", help="claim the records of MODULE whose FIELD equals VALUE (or starts with it, --prefix) (ledger)")
    cr.add_argument("module"); cr.add_argument("field"); cr.add_argument("value"); cr.add_argument("--prefix", action="store_true")
    odr = sub.add_parser("owned-delete-records", help="delete the claimed records of MODULE matching FIELD/VALUE; refuses unclaimed matches")
    odr.add_argument("module"); odr.add_argument("field"); odr.add_argument("value"); odr.add_argument("--prefix", action="store_true")
    od = sub.add_parser("owned-delete", help="delete the claimed objects of a kind named (or prefixed) NAME; refuses unclaimed matches")
    # owned-delete never takes a dashboard: pyfsr has no dashboard delete, and the chapter 10 run removes its own by uuid.
    od.add_argument("kind", choices=[k for k in owned_ledger.KINDS if k not in ("record", "dashboard")]); od.add_argument("name")
    od.add_argument("--prefix", action="store_true")
    ad = sub.add_parser("adopt", help="record unclaimed objects named (or prefixed) NAME as made by a run; lists them unless --confirm (a person must confirm)")
    ad.add_argument("kind", choices=[k for k in owned_ledger.KINDS if k != "record"]); ad.add_argument("name")
    ad.add_argument("--prefix", action="store_true"); ad.add_argument("--since")
    ad.add_argument("--confirm", action="store_true", help="record them; without it nothing is written")
    orc = sub.add_parser("owned-records", help="delete records of a module a run claimed (exact field value)")
    orc.add_argument("module"); orc.add_argument("field"); orc.add_argument("value")
    ab = sub.add_parser("approved-backup", help="fill the APPROVED_BACKUP_SYSTEM org-context record for the chapter 3 re-run (idempotent)")
    ab.add_argument("--clear", action="store_true", help="put the shipped placeholder back")
    sub.add_parser("start-investigations", help="start AI investigations on the chapter 3 alerts that have none, without waiting (spends AI tokens)")
    sub.add_parser("investigation-alerts", help="create the chapter 3 alerts: benign backup, source-data and no-source-data pair (idempotent)")
    args = ap.parse_args(argv)

    env = resolve_env(args)
    global BOX
    BOX = owned_ledger.box_key(env.get("FSR_BASE_URL") or os.environ.get("FSR_BASE_URL"))
    try:
        return _run(args, env)
    except SystemExit:
        raise
    except Exception as exc:  # the reason goes to stdout, where the calling step reads it; the traceback to stderr
        print(f"lab_setup {args.cmd} failed: {type(exc).__name__}: {exc}")
        traceback.print_exc(file=sys.stderr)
        return 1


def _run(args, env: dict[str, str]) -> int:
    if args.cmd in ("check", "prepare"):
        # Before the client build: the stale-true failure happens inside the eager login, and
        # the warning must be on screen next to it, not buried under the traceback.
        warn_verify_ssl(env)
    if args.cmd == "grant":
        client = build_client(env, require_admin=True)
        return cmd_grant(client, env)
    client = build_client(env)
    if args.cmd == "prepare":
        return cmd_prepare(client, assistant=bool(setting("FSR_USERNAME", env)))
    if args.cmd == "seed":
        return cmd_seed(client)
    if args.cmd == "org-context":
        return cmd_org_context(client)
    if args.cmd == "tool-list-row":
        return cmd_tool_list_row(client)
    if args.cmd == "tool-list-row-remove":
        return cmd_tool_list_row_remove(client)
    if args.cmd == "install-agent":
        return cmd_install_agent(client)
    if args.cmd == "mcp-server":
        return cmd_mcp_server(client)
    if args.cmd == "records":
        return cmd_lab_records(client)
    if args.cmd == "claim-record":
        return cmd_claim_record(client, args.module, args.field, args.value, args.prefix)
    if args.cmd == "owned-delete-records":
        return cmd_owned_delete_records(client, args.module, args.field, args.value, args.prefix)
    if args.cmd == "claim":
        return cmd_claim(client, args.kind, args.name, args.prefix, args.since)
    if args.cmd == "owned-delete":
        return cmd_owned_delete(client, args.kind, args.name, args.prefix)
    if args.cmd == "adopt":
        return cmd_adopt(client, args.kind, args.name, args.prefix, args.since, args.confirm)
    if args.cmd == "owned-records":
        return cmd_owned_records(client, args.module, args.field, args.value)
    if args.cmd == "reset-alerts":
        return cmd_reset_alerts(client)
    if args.cmd == "approved-backup":
        return cmd_approved_backup(client, args.clear)
    if args.cmd == "start-investigations":
        return cmd_start_investigations(client)
    if args.cmd == "investigation-alerts":
        return cmd_seed(client, INVESTIGATION_ALERTS)
    if args.cmd == "code-snippet":
        return cmd_code_snippet(client)
    if args.cmd == "autonomy-policy":
        return cmd_autonomy_policy(client)
    return cmd_check(client)


if __name__ == "__main__":
    sys.exit(main())
