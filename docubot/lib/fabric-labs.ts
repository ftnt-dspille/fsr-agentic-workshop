// The wide-fabric labs' box-side reads and teardown helpers (chapter 12, pages 05 to 08). Deletes go through the ownership
// ledger (owned.ts): an object is removed only if a run claimed its id, so a same-named object nobody claimed makes the step
// throw and nothing is deleted. The reads (namedLeft, alertsWithPrefix) prove what is left after a teardown.
import { execFileSync } from 'node:child_process';
import { env } from 'docubot';
import { pyfsrEnv, toolkit } from 'docubot/products/fortisoar';
import { ownedDelete } from './owned';

/** The FortiAnalyzer enrichment lab (page 05): its playbook and the test alerts a run created. */
export const FAZ_PLAYBOOK = 'Agent Lab FAZ Enrichment';   // the name page 05 gives the student
export const FAZ_ALERT_PREFIX = 'Agent Lab FAZ';   // page 05's test alert and its prefix
/** The approval-gated containment lab (page 06): its test alerts. */
export const LAB_B_ALERT = 'Containment check';
/** The scheduled sweep lab (page 07): its playbook, its schedule (the same name) and the alerts the sweep raises. */
export const SWEEP_PLAYBOOK = 'FortiAnalyzer Sweep';
export const SWEEP_SCHEDULE = 'FortiAnalyzer Sweep';
export const SWEEP_ALERT_PREFIX = 'Sweep hit';
/** The playbook collection the lab playbooks are built in. Shared with other chapters, so the labs never claim or delete it. */
export const SOC_COLLECTION = 'SOC Automation';

/** Alerts created up to this long before a step starts still count as the step's own (the box clock can run behind this machine). */
const CLAIM_MARGIN_MS = 2 * 60_000;
/** The `since` for claimBox on alerts: the step's start, less the clock-skew margin. */
export const claimSince = (): Date => new Date(Date.now() - CLAIM_MARGIN_MS);

/** Delete the playbook or schedule this run claimed under `name`. An unclaimed one with that name makes this throw, and nothing is deleted. */
export function removeNamed(kind: 'workflows' | 'schedules', name: string): void {
  ownedDelete(kind === 'workflows' ? 'workflow' : 'schedule', name);
}

/** Clear the sweep's schedule, playbook and alerts before a step, so each run starts from the same state. Claimed objects only. */
export function clearSweep(): void {
  ownedDelete('schedule', SWEEP_SCHEDULE);
  ownedDelete('workflow', SWEEP_PLAYBOOK);
  ownedDelete('alert', SWEEP_ALERT_PREFIX, { prefix: true });
}

// Read-back only: how many playbooks or schedules carry this exact name on the box (no change).
const PY = String.raw`
import json, os, sys
from pyfsr import FortiSOAR
c = FortiSOAR.from_env_file(os.environ["FSR_ENV_FILE"])
kind, name = sys.argv[1], sys.argv[2]
if kind == "schedules":
    rows = [s for s in c.schedules.list() if (s.get("name") if hasattr(s, "get") else getattr(s, "name", None)) == name]
else:
    path = "/api/3/workflows"
    rows = [r for r in (c.get(path, params={"name": name, "$limit": 20}).get("hydra:member") or []) if r.get("name") == name]
print(json.dumps({"left": len(rows)}))
`;

/** The playbook's or schedules' state, read back (no change). */
export function namedLeft(kind: 'workflows' | 'schedules', name: string): number {
  const py = env.value('DOCUBOT_PYTHON', 'python3');
  const out = execFileSync(py, ['-c', PY, kind, name], { encoding: 'utf8', env: pyfsrEnv(), stdio: ['ignore', 'pipe', 'pipe'], timeout: 90_000 });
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
