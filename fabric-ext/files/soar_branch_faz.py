#!/usr/bin/env python3
"""Ensure the branch-ADOM FortiAnalyzer configuration and its alert ingestion on the lab's FortiSOAR.

Runs from the GitHub extension phase (fabric-ext/site.yml) on the onboarding controller LXC, once per
gate -- so three times per boot. Idempotent: the second and third run are quick no-ops. It repairs the
gap a FortiSOAR reinstall leaves behind: the ``faz-branch`` connector configuration (adom ``branch``,
where the red-team attacks' events land) and the 5-minute ingestion schedule that turns those events
into FortiSOAR alerts. Never touches the other configurations on the FortiAnalyzer connector: the
root-adom ``faz`` configuration and its ingestion stay exactly as the base setup left them.

Inputs (everything comes from the environment the controller already exports, or the guest's soar.env
-- nothing is hard-coded, nothing packed):
  FAZ_USER, FAZ_PASSWORD    the FortiAnalyzer login for the branch configuration (from onboard.env)
  FAZ_IP                    fallback FortiAnalyzer address when no existing configuration supplies one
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
  FAZ_BRANCH_WATERMARK_HOURS  how far back to move the ingestion's last-pull watermark when the
                            ingestion is CREATED (default: 3). The watermark defaults to the moment the
                            schedule is created, so events logged before that are never ingested -- an
                            attack fired while FortiSOAR was still coming up would be lost. Only applied
                            on creation: the running schedule advances the watermark afterwards, and
                            resetting it on every boot would re-ingest old events.

The FortiAnalyzer connector itself is NOT installed here: a fresh FortiSOAR without it is a base-image
gap, which this script reports and fails on (the first-boot health check reports the same).

Log: /fabric/logs/ext-faz-branch.log (also stdout, which the extension phase records).
Re-run on the guest with: systemctl start fsh-onboard.service
"""
from __future__ import annotations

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


def backdated_like(sample: str, hours: float) -> str | None:
    """A timestamp `hours` back, shaped like `sample` -- the variable's own default shows the format
    the connector's playbook expects; anything unrecognized is left alone rather than guessed."""
    s = (sample or "").strip()
    if not s:
        return None
    now = datetime.now(timezone.utc).replace(tzinfo=None) - timedelta(hours=hours)
    if re.fullmatch(r"\d{13}", s):
        return str(int(now.timestamp() * 1000))
    if re.fullmatch(r"\d{10}", s):
        return str(int(now.timestamp()))
    sep = "T" if "T" in s else " "
    if re.fullmatch(rf"\d{{4}}-\d{{2}}-\d{{2}}{re.escape(sep)}\d{{2}}:\d{{2}}:\d{{2}}", s):
        return now.strftime(f"%Y-%m-%d{sep}%H:%M:%S")
    if re.fullmatch(rf"\d{{4}}-\d{{2}}-\d{{2}}{re.escape(sep)}\d{{2}}:\d{{2}}", s):
        return now.strftime(f"%Y-%m-%d{sep}%H:%M")
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", s):
        return now.strftime("%Y-%m-%d")
    return None


def set_watermark_back(c, config_id: str, hours: float) -> None:
    """Move the new ingestion's last-pull watermark back (creation only -- see the docstring).

    The wizard names the per-configuration watermark variable after the configuration's config_id
    (dashes as underscores). No pyfsr surface exists for the write itself, so this uses the client's
    own transport (c.put) -- still the logged-in client, never a hand-rolled request.
    """
    name = WATERMARK_PREFIX + str(config_id).replace("-", "_")
    try:
        rows = c.wf_tools.dynamic_variables() or []
    except Exception as exc:
        log(f"watermark: could not list dynamic variables ({type(exc).__name__}) -- leaving the default")
        return
    var = next((v for v in rows if getattr(v, "name", "") == name), None)
    if var is None:
        others = sorted(getattr(v, "name", "") for v in rows if getattr(v, "name", "").startswith(WATERMARK_PREFIX))
        log(f"watermark: no variable named {name} (found: {', '.join(others) or 'none'}) -- leaving the default")
        return
    default = str(getattr(var, "default_value", "") or getattr(var, "value", "") or "")
    new = backdated_like(default, hours)
    if new is None:
        log(f"watermark: unrecognized format {default!r} in {name} -- leaving the default")
        return
    try:
        c.put(f"/api/wf/api/dynamic-variable/{var.id}/", {"value": new})
    except Exception as exc:
        log(f"watermark: PUT failed ({type(exc).__name__}) -- leaving the default")
        return
    log(f"watermark: {name} set to {new} (default was {default or 'unset'})")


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

    # Address: whatever an existing configuration on this connector already uses (the base setup points
    # it at the fabric's FortiAnalyzer); fall back to the controller's FAZ_IP.
    server_url = ""
    for existing in c.connectors.list_configurations(connector=CONNECTOR):
        server_url = (existing.config or {}).get("server_url") or ""
        if server_url:
            break
    if not server_url and os.environ.get("FAZ_IP"):
        server_url = f"https://{os.environ['FAZ_IP']}"
    if not server_url:
        log("FAILED: no FortiAnalyzer address (no existing configuration and FAZ_IP not set)")
        return 1

    if cfg_name not in {x.name for x in c.connectors.list_configurations(connector=CONNECTOR)}:
        c.connectors.upsert_configuration(
            CONNECTOR,
            {"server_url": server_url, "faz_type": "FortiAnalyzer", "username": faz_user,
             "password": faz_password, "port": 443, "adom_name": adom, "verify_ssl": False},
            name=cfg_name, default=False,
        )
        log(f"created {CONNECTOR} configuration '{cfg_name}' (adom {adom}, {server_url})")
    else:
        log(f"{CONNECTOR} configuration '{cfg_name}' already exists -- left as is")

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
    if configured and scheduled:
        log(f"ingestion for '{cfg_name}' already configured and scheduled "
            f"({getattr(st, 'schedule_name', None) or 'n/a'}) -- nothing to do")
    else:
        if configured:
            log(f"ingestion for '{cfg_name}' exists but its schedule is not live -- re-running the wizard")
        else:
            log(f"setting up ingestion for '{cfg_name}' ({cron}, schedule '{schedule_name}')")
        res = c.connectors.data_ingest_wizard(
            CONNECTOR, config=cfg_name, cron=cron, schedule_name=schedule_name,
            enabled=True, timezone="UTC", require_health=True,
        )
        log(f"ingestion {'re-' if configured else ''}configured: collection "
            f"{getattr(res, 'collection_name', None)}, schedule "
            f"{'set' if getattr(res, 'schedule_id', None) else 'MISSING'}")
        if not configured:
            cfg = next((x for x in c.connectors.list_configurations(connector=CONNECTOR)
                        if x.name == cfg_name), None)
            cid = getattr(cfg, "config_id", None)
            if cid:
                set_watermark_back(c, cid, watermark_hours)
            else:
                log("watermark: could not read the configuration's config_id -- leaving the default")

    st = c.connectors.ingestion_status(CONNECTOR, config=cfg_name, live_schedule=True)
    ok = bool(getattr(st, "schedule_id", None)) and bool(getattr(st, "schedule_enabled", True))
    log(f"{'OK' if ok else 'FAILED'}: ingestion schedule for '{cfg_name}' is "
        f"{'enabled' if ok else 'missing or disabled'} ({getattr(st, 'schedule_name', None) or 'n/a'})")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
