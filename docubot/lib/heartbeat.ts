// The heartbeat lab's two breaks (advanced labs, section 4), made over pyfsr the way a student makes them in the
// designer: Active switched off, then the find step's filter value left as an unclosed `{{ ...`. The agent writes
// the playbook from plain words, so the find step is located by what it does (a find whose filter tests the alert
// status), never by a step name or a name prefix.
import { expectJson as J, type JsonValue } from 'docubot';
import { pyfsrJson, toolkit } from 'docubot/products/fortisoar';
import { claimBox, ownedDelete } from './owned';

export const HEARTBEAT_PLAYBOOK = 'Queue Heartbeat';
export const HEARTBEAT_SCHEDULE = 'Queue heartbeat';
/** The find step's status value (the filter is status = Open, so no name prefix is needed). */
export const HEARTBEAT_STATUS = 'Open';
/** The page's typo: the closing braces left off. */
export const TYPO = "{{ 'Open'";

const PY = String.raw`
import json, os, sys
from pyfsr import FortiSOAR
c = FortiSOAR.from_env_file(os.environ["FSR_ENV_FILE"])
cmd, name = sys.argv[1], sys.argv[2]
rows = [w for w in c.get("/api/3/workflows", params={"name": name, "$limit": 20, "$relationships": "true"})["hydra:member"] if w.get("name") == name]
if len(rows) != 1:
    raise SystemExit(f"{len(rows)} playbooks named {name!r}")
wf = rows[0]

def find_steps():
    out = []
    for s in wf.get("steps") or []:
        q = (s.get("arguments") or {}).get("query") or {}
        fl = [f for f in q.get("filters") or [] if isinstance(f, dict) and f.get("field") == "status"]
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
        raise SystemExit("no find step whose filter tests status")
    s, q, f = found[0]
    f["value"] = sys.argv[3]
    args = dict(s["arguments"]); args["query"] = q
    c.put(s["@id"], {"arguments": args})
    print(json.dumps({"step": s.get("name"), "value": f["value"]}))
else:
    raise SystemExit(f"unknown {cmd}")
`;

const py = (...args: string[]): JsonValue => pyfsrJson(PY, args);

export interface HeartbeatState {
  active: boolean | null;
  filter_values: JsonValue[];
  last_run: { id: number; status: string; created: string } | null;
}

/** Start of the lab: the heartbeat playbook this run claimed is deleted (an unclaimed copy throws, nothing is deleted). */
export const removeHeartbeat = (): void => ownedDelete('workflow', HEARTBEAT_PLAYBOOK);
export function heartbeatState(): HeartbeatState {
  const o = J.object(py('state', HEARTBEAT_PLAYBOOK), 'heartbeat state');
  const run = o.last_run === null || o.last_run === undefined ? null : J.object(o.last_run, 'heartbeat state.last_run');
  return {
    active: J.nullable(o, 'active', J.boolean, 'heartbeat state'),
    filter_values: J.array(o.filter_values, 'heartbeat state.filter_values'),
    last_run: run && { id: J.number(run, 'id', 'last_run'), status: J.string(run, 'status', 'last_run'), created: J.string(run, 'created', 'last_run') },
  };
}
/** Break 1: switch the playbook off (the designer's Active button, then Save Playbook). */
export const switchHeartbeatOff = (): { active: boolean } => ({ active: J.boolean(J.object(py('deactivate', HEARTBEAT_PLAYBOOK), 'deactivate'), 'active', 'deactivate') });
/** Break 2: the find step's filter value left as an unclosed expression. */
export function typoInHeartbeat(): { step: string; value: string } {
  const o = J.object(py('typo', HEARTBEAT_PLAYBOOK, TYPO), 'typo');
  return { step: J.string(o, 'step', 'typo'), value: J.string(o, 'value', 'typo') };
}
/** True while any filter still carries an unclosed `{{`. */
export const stillBroken = (s: HeartbeatState): boolean =>
  s.filter_values.some((v) => typeof v === 'string' && (v.match(/\{\{/g)?.length ?? 0) > (v.match(/\}\}/g)?.length ?? 0));

/** A seed copy for a step run alone: the same shape the agent writes in step 07. */
const HEARTBEAT_YAML = `collection: SOC Automation
visible: true
playbooks:
  - name: ${HEARTBEAT_PLAYBOOK}
    steps:
      - {name: Start, type: start, next: Find Open Alerts}
      - name: Find Open Alerts
        type: find_record
        module: alerts
        filters:
          - {field: status, operator: eq, value: "${HEARTBEAT_STATUS}"}
        limit: 50
        next: Done
      - {name: Done, type: end}
`;
export function ensureHeartbeat(): void {
  let have = false;
  try { have = Boolean(toolkit('diagnose_schedule', { name: HEARTBEAT_SCHEDULE }).enabled); } catch { /* none */ }
  // Keep the agent's own playbook when it is there (publishing the seed over it would drop its steps: publish refuses);
  // seed one only when there is none, and republish nothing else. What this seed creates is claimed right after.
  let exists = true;
  try { heartbeatState(); } catch { exists = false; }
  if (!exists) {
    toolkit('publish_playbook', { yaml_text: HEARTBEAT_YAML });
    claimBox('workflow', HEARTBEAT_PLAYBOOK);
  }
  if (!have) {
    toolkit('schedule_playbook', { playbook: HEARTBEAT_PLAYBOOK, name: HEARTBEAT_SCHEDULE, cron: '* * * * *' });
    claimBox('schedule', HEARTBEAT_SCHEDULE);
  }
}
