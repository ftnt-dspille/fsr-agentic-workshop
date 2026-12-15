#!/usr/bin/env python3
"""Ensure the branch-ADOM FortiAnalyzer configuration and its alert ingestion on the lab's FortiSOAR.

Runs from the GitHub extension phase (fabric-ext/site.yml) on the onboarding controller LXC, once per
gate -- so three times per boot. Idempotent: the second and third run are quick no-ops. It repairs the
gap a FortiSOAR reinstall leaves behind: the ``faz-branch`` connector configuration (adom ``branch``,
where the red-team attacks' events land) and the 5-minute ingestion schedule that turns those events
into FortiSOAR alerts. Never touches the other configurations on the FortiAnalyzer connector: the
root-adom ``faz`` configuration and its ingestion stay exactly as the base setup left them.

Address rule: the configuration points at the FortiAnalyzer's PRIVATE lab address, never a pod-level
forward or any other routable name -- lab addresses survive a pod rename, forwards do not. The
candidate list is therefore private IPs only: the existing configuration's address (kept only if it
proves itself), the address the base setup uses for this FortiAnalyzer, then the controller's FAZ_IP.
Every candidate is proven before it is kept: ``get_adoms`` run THROUGH the FortiSOAR (so from the
SOAR's own vantage) must list the branch ADOM. A login healthcheck alone is not proof -- on a fabric
where another appliance claims the same address, login succeeds against the wrong FortiAnalyzer while
every ingestion run fails with the real one's "invalid adom" error.

Inputs (everything comes from the environment the controller already exports, or the guest's soar.env
-- nothing is hard-coded, nothing packed):
  FAZ_USER, FAZ_PASSWORD    the FortiAnalyzer login for the branch configuration (from onboard.env)
  FAZ_IP                    the FortiAnalyzer's private address (from onboard.env; last candidate)
  FSR_*                     FortiSOAR login, read literally from /fabric/app/soar.env (never sourced)

Optional knobs (environment, with defaults):
  FAZ_BRANCH_CONFIG         configuration name to ensure (default: faz-branch)
  FAZ_BRANCH_ADOM           ADOM for it (default: branch -- deliberately NOT $ADOM_NAME: this play runs
                            once per gate and the Core gate's ADOM is datacenters)
  FAZ_BRANCH_CRON           ingestion schedule (default: */5 * * * *)
  FAZ_BRANCH_SCHEDULE_NAME  schedule name (default: FortiAnalyzer branch ingestion)
  FAZ_BRANCH_SOAR_WAIT      seconds to keep retrying the first FortiSOAR call (default: 600; FortiSOAR
                            may still be starting when the extension phase runs)
  FAZ_BRANCH_HEALTH_WAIT    seconds to wait for the configuration's health check (default: 300)
  FAZ_BRANCH_WATERMARK_HOURS  how far back to set the ingestion's last-pull watermark when it has to be
                            created (default: 3). The watermark variable is created by the ingestion's
                            own first run -- named after that run's playbook uuid -- so an attack fired
                            between FortiSOAR coming up and the first successful run would fall before
                            the watermark and never be ingested. This script creates the variable
                            backdated instead: always right after the ingestion is created, and on a
                            later boot only if the variable is missing (a present variable belongs to
                            the running schedule and is left alone).

The FortiAnalyzer connector itself is NOT installed here: a fresh FortiSOAR without it is a base-image
gap, which this script reports and fails on (the first-boot health check reports the same).

Log: /fabric/logs/ext-faz-branch.log (also stdout, which the extension phase records).
Re-run on the guest with: systemctl start fsh-onboard.service
"""
from __future__ import annotations

import ipaddress
import os
import re
import sys
import time
import warnings
from datetime import datetime, timedelta, timezone
from pathlib import Path

warnings.filterwarnings("ignore")

SOAR_ENV = Path("/fabric/app/soar.env")
LOG_FILE = Path("/fabric/logs/ext-faz-branch.log")
CONNECTOR = "fortinet-fortianalyzer"
WATERMARK_PREFIX = "FortiAnalyzerLastPullTime_"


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


def soar_client(env: dict[str, str], wait_s: int):
    from pyfsr import FortiSOAR

    base = env.get("FSR_BASE_URL") or ""
    if not base or not env.get("FSR_USERNAME") or not env.get("FSR_PASSWORD"):
        sys.exit(f"{SOAR_ENV} must define FSR_BASE_URL, FSR_USERNAME and FSR_PASSWORD")
    verify = env.get("FSR_VERIFY_SSL") or False
    if isinstance(verify, str) and verify.lower() == "true":
        verify = True
    extra = {"port": int(env["FSR_PORT"])} if env.get("FSR_PORT") else {}
    c = FortiSOAR(base, username=env["FSR_USERNAME"], password=env["FSR_PASSWORD"],
                  verify_ssl=verify, suppress_insecure_warnings=True, **extra)
    deadline = time.time() + wait_s
    while True:
        try:
            c.connectors.list_configured(refresh=True)
            return c
        except Exception as exc:  # FortiSOAR still starting: keep retrying until the wait runs out
            if time.time() >= deadline:
                sys.exit(f"FortiSOAR did not answer within {wait_s}s ({type(exc).__name__})")
            log(f"FortiSOAR not answering yet ({type(exc).__name__}); retrying")
            time.sleep(20)


def private_endpoint(value: str) -> tuple[str, int] | None:
    """Parse ``https://host:port`` / ``host:port`` into (host, port) -- private IPv4 hosts only.

    A pod-level forward is a DNS name; the rule for this configuration is a private lab address, so
    anything that is not a dotted RFC1918 literal is refused here rather than being tried and
    half-verified.
    """
    s = (value or "").strip()
    if not s:
        return None
    s = re.sub(r"^https?://", "", s, flags=re.IGNORECASE)
    s = s.split("/")[0]
    host, _, port = s.partition(":")
    try:
        addr = ipaddress.ip_address(host)
    except ValueError:
        return None
    if addr.version != 4 or not addr.is_private:
        return None
    try:
        return host, int(port) if port else 443
    except ValueError:
        return host, 443


def _get(obj, key, default=None):
    if isinstance(obj, dict):
        return obj.get(key, default)
    return getattr(obj, key, default)


def _int_or(value, default: int) -> int:
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


def adom_names(c, cfg_name: str) -> list[str] | None:
    """The ADOMs the configuration's FortiAnalyzer reports -- as seen FROM the FortiSOAR."""
    try:
        r = c.connectors.execute(CONNECTOR, "get_adoms", config=cfg_name)
    except Exception as exc:
        log(f"  get_adoms failed ({type(exc).__name__}: {str(exc)[:100]})")
        return None
    if not getattr(r, "ok", False):
        log(f"  get_adoms returned {getattr(r, 'status', '?')}")
        return None
    data = getattr(r, "data", None)
    try:
        entries = data["result"][0]["data"]
        return [e.get("name") for e in entries if isinstance(e, dict) and e.get("name")]
    except (KeyError, IndexError, TypeError):
        return None


def upsert_config(c, cfg_name: str, adom: str, user: str, password: str, host: str, port: int) -> None:
    c.connectors.upsert_configuration(
        CONNECTOR,
        {"server_url": f"https://{host}", "faz_type": "FortiAnalyzer", "username": user,
         "password": password, "port": port, "adom_name": adom, "verify_ssl": False},
        name=cfg_name, default=False,
    )


def resolve_endpoint(c, cfg_name: str, adom: str, user: str, password: str, faz_ip: str) -> tuple[str, int]:
    """Point ``cfg_name`` at a private FortiAnalyzer address whose ADOMs include ``adom``.

    Candidates, in order: the configuration's own address (kept only if private and proven), the
    address any other configuration of this connector uses (the base setup's -- the lab's real
    FortiAnalyzer address), then the controller's FAZ_IP. Each is verified through the FortiSOAR
    before it is kept; the configuration is left pointing at the winner.
    """
    candidates: list[tuple[str, int, str]] = []
    configs = c.connectors.list_configurations(connector=CONNECTOR)
    for existing in configs:
        if _get(existing, "name") == cfg_name:
            cfg = _get(existing, "config") or {}
            ep = private_endpoint(cfg.get("server_url") or "")
            if ep:
                candidates.append((ep[0], _int_or(cfg.get("port"), ep[1]), "existing configuration"))
    for existing in configs:
        if _get(existing, "name") != cfg_name:
            ep = private_endpoint((_get(existing, "config") or {}).get("server_url") or "")
            if ep:
                candidates.append((ep[0], ep[1], f"configuration '{_get(existing, 'name')}'"))
    ep = private_endpoint(faz_ip)
    if ep:
        candidates.append((ep[0], ep[1], "FAZ_IP"))

    tried: set[tuple[str, int]] = set()
    for host, port, source in candidates:
        if (host, port) in tried:
            continue
        tried.add((host, port))
        current = next((x for x in configs if _get(x, "name") == cfg_name), None)
        cur_cfg = (_get(current, "config") or {}) if current else {}
        same = private_endpoint(cur_cfg.get("server_url") or "") == (host, port) and cur_cfg.get("port") == port
        if not same:
            upsert_config(c, cfg_name, adom, user, password, host, port)
            log(f"trying {host}:{port} (from {source})")
        else:
            log(f"verifying {host}:{port} (from {source}; configuration already set)")
        names = adom_names(c, cfg_name)
        if names is None:
            continue
        if adom in names:
            log(f"verified: {host}:{port} serves adom '{adom}' (from the FortiSOAR's vantage)")
            return host, port
        log(f"  adom '{adom}' not on {host}:{port} (has: {', '.join(names[:6])}...) -- next candidate")
    sys.exit(f"FAILED: no private FortiAnalyzer address proved adom '{adom}' from the FortiSOAR "
             f"(tried: {', '.join(f'{h}:{p}' for h, p in sorted(tried)) or 'none'}). "
             "The health check reports the same gap.")


def ingest_playbook_uuid(st) -> str | None:
    """The uuid of the configuration's ingest playbook -- the name its watermark variable is built from.

    The cloned playbook names the variable after its own uuid at run time (``FortiAnalyzerLastPullTime_
    {{vars['audit_info']['cyops_playbook_iri'].split('/')[-1].replace('-', '_')}}``), so the uuid here
    is the variable's exact suffix -- not the configuration's config_id.
    """
    pbs = _get(st, "playbooks")
    if not pbs:
        return None
    for role in ("ingest", "fetch"):
        pb = pbs.get(role) if isinstance(pbs, dict) else _get(pbs, role)
        uuid = _get(pb, "uuid") if pb else None
        if uuid:
            return str(uuid)
    return None


def backdated_watermark(hours: float) -> str:
    """The connector's fetch expects ISO-Z with microseconds (``...T..:..:..%fZ``)."""
    now = datetime.now(timezone.utc).replace(tzinfo=None) - timedelta(hours=hours)
    return now.strftime("%Y-%m-%dT%H:%M:%S.%fZ")


def ensure_watermark(c, st, hours: float, force: bool) -> None:
    """Create the ingestion's watermark variable backdated -- see the module docstring for when.

    ``force`` (right after the ingestion was created) also overwrites: if a scheduled run fired in the
    seconds between wizard setup and this write, its variable holds a now-stamp that would skip the
    boot-time events; re-backdating costs at most a few re-pulled minutes.
    """
    uuid = ingest_playbook_uuid(st)
    if not uuid:
        log("watermark: could not resolve the ingest playbook uuid -- leaving the default")
        return
    name = WATERMARK_PREFIX + str(uuid).replace("-", "_")
    try:
        rows = c.wf_tools.dynamic_variables() or []
    except Exception as exc:
        log(f"watermark: could not list dynamic variables ({type(exc).__name__}) -- leaving the default")
        return
    existing = next((v for v in rows if _get(v, "name") == name), None)
    if existing is not None and not force:
        log(f"watermark: {name} exists ({str(_get(existing, 'value') or '')[:25]}) -- left as is")
        return
    value = backdated_watermark(hours)
    try:
        c.wf_tools.set_dynamic_variable(name, value)
    except Exception as exc:
        log(f"watermark: setting {name} failed ({type(exc).__name__}) -- leaving the default")
        return
    log(f"watermark: {name} {'reset' if existing is not None else 'created'} at {value} "
        f"({hours:g}h back)")


def ensure_alert_severity(c, st) -> None:
    """Make the branch ingest pull HIGH alerts as well as medium, read-compare-write.

    The ingestion playbook the wizard clones has a Configuration step whose ``open_query`` is ``severity='medium'``, the
    filter every ``faz-branch`` ingest run passes to FortiAnalyzer. A High event (the IPS port-scan alert the chapter 11
    lab fires) is then never ingested. The wizard takes no filter argument (pyfsr gap: fortisoar/scratch/pyfsr-gaps.md),
    so the Configuration step is patched after the wizard runs; a re-run of the wizard resets it and this step puts it
    back. Revert: set FAZ_BRANCH_OPEN_QUERY to "severity=medium" and re-run.
    """
    wanted = os.environ.get("FAZ_BRANCH_OPEN_QUERY", "severity=medium or severity=high")
    ingest = getattr(getattr(st, "playbooks", None), "ingest", None)
    pb_uuid = getattr(ingest, "uuid", None)
    if not pb_uuid:
        log("no ingest playbook found for the severity filter -- skipped")
        return
    wf = c.playbooks.get_definition(pb_uuid).to_dict()
    steps = [x for x in (wf.get("steps") or []) if x.get("name") == "Configuration"]
    if not steps:
        log("ingest playbook has no Configuration step -- severity filter not set")
        return
    if all((x.get("arguments") or {}).get("open_query") == wanted for x in steps):
        log(f"ingest severity filter already '{wanted}'")
        return
    previous = (steps[0].get("arguments") or {}).get("open_query")
    for x in steps:
        x["arguments"] = dict(x.get("arguments") or {}, open_query=wanted)
    # The read-modify-write goes through pyfsr's own upsert (keyed by the playbook uuid; the step uuids are kept).
    c.playbooks.upsert_playbooks([wf])
    after = c.playbooks.get_definition(pb_uuid).to_dict()
    ok = all((x.get("arguments") or {}).get("open_query") == wanted
             for x in (after.get("steps") or []) if x.get("name") == "Configuration")
    log(f"ingest severity filter {'set' if ok else 'NOT set'} to '{wanted}' (was '{previous}')")


def ensure_alert_state_kept(c) -> None:
    """Stop the FortiAnalyzer alert upsert from resetting an alert's state to New on every re-pull, read-compare-write.

    The ingest's ">> FortiAnalyzer > Related Assets for Event > Create" playbook creates the alert with ``__replace``, and its
    Create Record step writes ``state`` = New. Every five-minute pull that touches an open event rewrites the alert, so an
    alert the on-create extraction already moved to "Indicator Extracted" falls back to New, and the record shows the
    "Please wait while Indicators are being extracted" loader for ever (extraction runs on create only). This drops the
    ``state`` field from that step's resource. Content bug: fortisoar/bugs/ (fortianalyzer-ingest-state-reset).
    Revert: re-add ``state`` with the New picklist id a1bac09b-1441-45aa-ad1b-c88744e48e72.
    """
    target = ">> FortiAnalyzer > Related Assets for Event > Create"
    found = None
    for w in c.playbooks.list(limit=5000):
        if str(w.get("name") or "") == target:
            found = w
            break
    if not found:
        log("alert-create playbook not found -- state reset not patched")
        return
    wf = c.playbooks.get_definition(found.get("uuid")).to_dict()
    changed = False
    for step in wf.get("steps") or []:
        if step.get("name") != "Create Record":
            continue
        args = dict(step.get("arguments") or {})
        resource = dict(args.get("resource") or {})
        if "state" in resource:
            resource.pop("state")
            args["resource"] = resource
            step["arguments"] = args
            changed = True
    if not changed:
        log("alert-create playbook already keeps the alert state")
        return
    c.playbooks.upsert_playbooks([wf])
    log("alert-create playbook: state dropped from the Create Record step (an update keeps the state)")


def main() -> int:
    cfg_name = os.environ.get("FAZ_BRANCH_CONFIG", "faz-branch")
    adom = os.environ.get("FAZ_BRANCH_ADOM", "branch")
    cron = os.environ.get("FAZ_BRANCH_CRON", "*/5 * * * *")
    schedule_name = os.environ.get("FAZ_BRANCH_SCHEDULE_NAME", "FortiAnalyzer branch ingestion")
    soar_wait = int(os.environ.get("FAZ_BRANCH_SOAR_WAIT", "600"))
    health_wait = int(os.environ.get("FAZ_BRANCH_HEALTH_WAIT", "300"))
    watermark_hours = float(os.environ.get("FAZ_BRANCH_WATERMARK_HOURS", "3"))

    faz_user = os.environ.get("FAZ_USER") or ""
    faz_password = os.environ.get("FAZ_PASSWORD") or ""
    if not faz_user or not faz_password:
        sys.exit("FAZ_USER / FAZ_PASSWORD are not in the environment -- run through fsh-onboard.service")

    c = soar_client(load_env(SOAR_ENV), soar_wait)

    installed = {s.name for s in c.connectors.list_configured(refresh=True)}
    if CONNECTOR not in installed:
        log(f"FAILED: {CONNECTOR} is not installed on FortiSOAR -- base-image gap; install it on the appliance")
        return 1

    resolve_endpoint(c, cfg_name, adom, faz_user, faz_password, os.environ.get("FAZ_IP") or "")

    deadline = time.time() + health_wait
    while True:
        h = c.connectors.healthcheck(CONNECTOR, config=cfg_name)
        if str(h.status) == "Available":
            log(f"healthcheck '{cfg_name}': Available")
            break
        if time.time() >= deadline:
            log(f"FAILED: healthcheck '{cfg_name}' still {h.status} "
                f"({str(getattr(h, 'message', ''))[:120]}) after {health_wait}s")
            return 1
        time.sleep(15)

    st = c.connectors.ingestion_status(CONNECTOR, config=cfg_name, live_schedule=True)
    configured = bool(getattr(st, "collection_exists", False) and getattr(st, "metadata", None))
    scheduled = bool(getattr(st, "schedule_id", None))
    watermark_done = False
    if configured and scheduled:
        log(f"ingestion for '{cfg_name}' already configured and scheduled "
            f"({getattr(st, 'schedule_name', None) or 'n/a'}) -- nothing to do")
    else:
        if configured:
            log(f"ingestion for '{cfg_name}' exists but its schedule is not live -- re-running the wizard")
        else:
            log(f"setting up ingestion for '{cfg_name}' ({cron}, schedule '{schedule_name}')")
        c.connectors.data_ingest_wizard(
            CONNECTOR, config=cfg_name, cron=cron, schedule_name=schedule_name,
            enabled=True, timezone="UTC", require_health=True,
        )
        st = c.connectors.ingestion_status(CONNECTOR, config=cfg_name, live_schedule=True)
        log(f"ingestion {'re-' if configured else ''}configured: schedule "
            f"{'set' if getattr(st, 'schedule_id', None) else 'MISSING'}")
        ensure_watermark(c, st, watermark_hours, force=True)
        watermark_done = True

    if not watermark_done and bool(getattr(st, "collection_exists", False) and getattr(st, "metadata", None)):
        ensure_watermark(c, st, watermark_hours, force=False)

    st = c.connectors.ingestion_status(CONNECTOR, config=cfg_name, live_schedule=True)
    ensure_alert_severity(c, st)
    ensure_alert_state_kept(c)
    ok = bool(getattr(st, "schedule_id", None)) and bool(getattr(st, "schedule_enabled", True))
    log(f"{'OK' if ok else 'FAILED'}: ingestion schedule for '{cfg_name}' is "
        f"{'enabled' if ok else 'missing or disabled'} ({getattr(st, 'schedule_name', None) or 'n/a'})")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
