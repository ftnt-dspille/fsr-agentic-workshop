// The wide-fabric labs' box-side seeds and teardown (chapter 11, pages 05 to 08), over pyfsr the way heartbeat.ts is:
// a hard delete of the one object a page's run created, then a read-back that proves it is gone. Each lab names its own
// prefix so a teardown never touches the shared scan alert or another student's objects.
import { execFileSync } from 'node:child_process';
import { env } from 'docubot';
import { pyfsrEnv, toolkit } from 'docubot/products/fortisoar';

/** The FortiAnalyzer enrichment lab (page 05): playbook and the alerts the run created. */
export const FAZ_PLAYBOOK = 'Agent Lab FAZ Enrichment';
export const FAZ_ALERT_PREFIX = 'Agent Lab FAZ';

const PY = String.raw`
import json, os, sys
from pyfsr import FortiSOAR
c = FortiSOAR.from_env_file(os.environ["FSR_ENV_FILE"])
cmd, kind, name = sys.argv[1], sys.argv[2], sys.argv[3]
def named(path, key="name"):
    out = []
    for r in (c.get(path, params={key: name, "$limit": 50}).get("hydra:member") or []):
        if str(r.get(key) or "").startswith(name):
            out.append(r)
    return out
if kind == "workflows":
    rows = [w for w in named("/api/3/workflows") if w.get("name") == name]
    if cmd == "remove":
        for w in rows:
            c.records("workflows").delete(w["uuid"], hard=True)
    left = [w for w in c.get("/api/3/workflows", params={"name": name, "$limit": 20}).get("hydra:member") or [] if w.get("name") == name]
    print(json.dumps({"found": len(rows), "left": len(left)}))
elif kind == "schedules":
    rows = [s for s in named("/api/3/schedules") if s.get("name") == name]
    if cmd == "remove":
        for s in rows:
            c.delete(s["@id"]) if hasattr(c, "delete") else c.records("schedules").delete(s["uuid"], hard=True)
    left = [s for s in c.get("/api/3/schedules", params={"name": name, "$limit": 20}).get("hydra:member") or [] if s.get("name") == name]
    print(json.dumps({"found": len(rows), "left": len(left)}))
else:
    raise SystemExit("unknown kind " + kind)
`;

/** Remove a named playbook (hard) or schedule and read back that none is left. */
export function removeNamed(kind: 'workflows' | 'schedules', name: string): { found: number; left: number } {
  const py = env.value('DOCUBOT_PYTHON', 'python3');
  const out = execFileSync(py, ['-c', PY, 'remove', kind, name], { encoding: 'utf8', env: pyfsrEnv(), stdio: ['ignore', 'pipe', 'pipe'], timeout: 90_000 });
  return JSON.parse(out.trim().split('\n').pop() || '{}');
}

/** The playbook's and schedules' state, read back (no change). */
export function namedLeft(kind: 'workflows' | 'schedules', name: string): number {
  const py = env.value('DOCUBOT_PYTHON', 'python3');
  const out = execFileSync(py, ['-c', PY, 'state', kind, name], { encoding: 'utf8', env: pyfsrEnv(), stdio: ['ignore', 'pipe', 'pipe'], timeout: 90_000 });
  return JSON.parse(out.trim().split('\n').pop() || '{}').left ?? -1;
}

/** Alerts whose name starts with a lab's prefix (the page's test alerts), read through the toolkit. */
export function alertsWithPrefix(prefix: string): Array<{ uuid: string; name: string }> {
  const out = toolkit('search_records', { module: 'alerts', term: prefix, fields: ['uuid', 'name'], summary: false });
  const found: Array<{ uuid: string; name: string }> = [];
  const walk = (v: any) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') {
      if (typeof v.name === 'string' && v.name.startsWith(prefix)) found.push({ uuid: String(v.uuid ?? ''), name: v.name });
      else Object.values(v).forEach(walk);
    }
  };
  walk(out);
  return found;
}

// ── Boxed approval turns ──
// approvedTurnOnce takes its picture with the workshop's default (redaction off: only lab-range addresses are boxed), so a turn
// that shows 192.0.2/24-free addresses such as a scan source or a resolver would be published with them visible. This is the
// same turn (approve.ts's startClaude -> approvedTurn), with the picture taken `redact: true` before the session is killed, so
// every address outside the allowed documentation and topology ranges is boxed.
import type { Page } from '@playwright/test';
import { escapeRe } from 'docubot/products/fortisoar';
import { approvedTurn, startClaude, type Allowed } from './approve';

const TURN_DONE_ROW = /for (?:\d+h )?(?:\d+m )?\d+s.*\bdone\b/i;

export async function approvedTurnBoxed(
  page: Page,
  prompt: string,
  allowed: Allowed[],
  o: { nudge?: string; timeoutMs?: number; tolerateDeny?: RegExp; bash?: any; rows?: number } = {},
) {
  const run = await startClaude(page, o as any);
  try {
    // A fresh agent often lists its folder first; that declined shell read is harmless and the turn goes on without it.
    await approvedTurn(run, prompt, allowed, { nudge: o.nudge, timeoutMs: o.timeoutMs, tolerateDeny: o.tolerateDeny ?? /\b(?:Bash|Write|Edit|MultiEdit)\b/ });
    const first = escapeRe(prompt.split('\n')[0].trim().slice(0, 24));
    const held = await (run.real as any).snap({ startAt: new RegExp(`^\\s*[>❯]\\s+${first}`), lastMatch: true, endAt: TURN_DONE_ROW, redact: true });
    return { run, held, plain: run.real.term.plainScreen() };
  } finally {
    run.session.kill();
  }
}
