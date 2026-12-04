// The heartbeat lab's two breaks (advanced labs, section 4), made over pyfsr the way a student makes them in the
// designer: Active switched off, then the find step's filter value left as an unclosed `{{ ...`. The agent writes
// the playbook from plain words, so the find step is located by what it does (a find whose filter mentions
// "Agent Lab"), never by a step name.
import { execFileSync } from 'node:child_process';
import { env } from 'docubot';
import { pyfsrEnv, toolkit } from 'docubot/products/fortisoar';

export const HEARTBEAT_PLAYBOOK = 'Agent Lab Heartbeat';
export const HEARTBEAT_SCHEDULE = 'Agent Lab heartbeat';
/** The page's typo: the closing braces left off. */
export const TYPO = "{{ 'Agent Lab%'";

const PY = String.raw`
import json, os, sys
from pyfsr import FortiSOAR
c = FortiSOAR.from_env_file(os.environ["FSR_ENV_FILE"])
cmd, name = sys.argv[1], sys.argv[2]
rows = [w for w in c.get("/api/3/workflows", params={"name": name, "$limit": 20, "$relationships": "true"})["hydra:member"] if w.get("name") == name]
if cmd == "remove":
    # Permanently: a recycled playbook comes back on the next publish of the same name (publish_playbook restores
    # soft-deleted rows whose uuid it reuses, and the agent's playbook gets the same name-derived uuid).
    for w in rows:
        c.records("workflows").delete(w["uuid"], hard=True)
    left = [w for w in c.get("/api/3/workflows", params={"name": name, "$limit": 20})["hydra:member"] if w.get("name") == name]
    print(json.dumps({"removed": len(rows), "left": len(left)}))
    raise SystemExit(0)
if len(rows) != 1:
    raise SystemExit(f"{len(rows)} playbooks named {name!r}")
wf = rows[0]

def find_steps():
    out = []
    for s in wf.get("steps") or []:
        q = (s.get("arguments") or {}).get("query") or {}
        fl = [f for f in q.get("filters") or [] if isinstance(f, dict) and "Agent Lab" in str(f.get("value"))]
        if fl:
            out.append((s, q, fl[0]))
    return out

if cmd == "state":
    runs = c.get("/api/wf/api/workflows/", params={"search": name, "ordering": "-id", "limit": 1}).get("hydra:member") or []
    runs = [r for r in runs if r.get("name") == name]
    vals = [f.get("value") for _, _, f in find_steps()]
    print(json.dumps({"active": wf.get("isActive"), "filter_values": vals,
                      "last_run": {"id": int(str(runs[0].get("@id") or "0").rstrip("/").rsplit("/", 1)[-1] or 0),
                                   "status": runs[0].get("status"), "created": runs[0].get("created")} if runs else None}))
elif cmd == "deactivate":
    c.put(wf["@id"], {"isActive": False})
    print(json.dumps({"active": c.get(wf["@id"]).get("isActive")}))
elif cmd == "typo":
    found = find_steps()
    if not found:
        raise SystemExit("no find step whose filter mentions Agent Lab")
    s, q, f = found[0]
    f["value"] = sys.argv[3]
    args = dict(s["arguments"]); args["query"] = q
    c.put(s["@id"], {"arguments": args})
    print(json.dumps({"step": s.get("name"), "value": f["value"]}))
else:
    raise SystemExit(f"unknown {cmd}")
`;

function py(...args: string[]): any {
  const out = execFileSync(env.value('DOCUBOT_PYTHON', 'python3'), ['-c', PY, ...args],
    { encoding: 'utf8', env: pyfsrEnv(), stdio: ['ignore', 'pipe', 'pipe'], timeout: 90_000 });
  return JSON.parse(out.trim().split('\n').pop() || '{}');
}

export interface HeartbeatState {
  active: boolean | null;
  filter_values: unknown[];
  last_run: { id: number; status: string; created: string } | null;
}

/** Start of the lab: no heartbeat playbook, as on a student's box (the agent writes it from the prompt). */
export const removeHeartbeat = (): { removed: number; left: number } => py('remove', HEARTBEAT_PLAYBOOK);
export const heartbeatState = (): HeartbeatState => py('state', HEARTBEAT_PLAYBOOK);
/** Break 1: switch the playbook off (the designer's Active button, then Save Playbook). */
export const switchHeartbeatOff = (): { active: boolean } => py('deactivate', HEARTBEAT_PLAYBOOK);
/** Break 2: the find step's filter value left as an unclosed expression. */
export const typoInHeartbeat = (): { step: string; value: string } => py('typo', HEARTBEAT_PLAYBOOK, TYPO);
/** True while any filter still carries an unclosed `{{`. */
export const stillBroken = (s: HeartbeatState): boolean =>
  s.filter_values.some((v) => typeof v === 'string' && (v.match(/\{\{/g)?.length ?? 0) > (v.match(/\}\}/g)?.length ?? 0));

/** A seed copy for a step run alone: the same shape the agent writes in step 07. */
const HEARTBEAT_YAML = `collection: Agent Lab
visible: true
playbooks:
  - name: ${HEARTBEAT_PLAYBOOK}
    steps:
      - {name: Start, type: start, next: Find Open Lab Alerts}
      - name: Find Open Lab Alerts
        type: find_record
        module: alerts
        filters:
          - {field: name, operator: like, value: "Agent Lab%"}
        limit: 50
        next: Done
      - {name: Done, type: end}
`;
export function ensureHeartbeat(): void {
  let have = false;
  try { have = Boolean(toolkit('diagnose_schedule', { name: HEARTBEAT_SCHEDULE }).enabled); } catch { /* none */ }
  // Keep the agent's own playbook when it is there (publishing the seed over it would drop its steps: publish refuses);
  // seed one only when there is none, and republish nothing else.
  let exists = true;
  try { heartbeatState(); } catch { exists = false; }
  if (!exists) toolkit('publish_playbook', { yaml_text: HEARTBEAT_YAML });
  if (!have) toolkit('schedule_playbook', { playbook: HEARTBEAT_PLAYBOOK, name: HEARTBEAT_SCHEDULE, cron: '* * * * *' });
}
