// The trigger-that-never-fires lab (advanced labs, section 5): the on-create playbook's break, made over pyfsr the way a
// student makes it in the designer. The On Create step's condition field is changed from Name to Description, so a
// Name-prefix test alert can never match. The agent writes the playbook from plain words, so the trigger step is found
// by what it does (an on-create step with a field-based filter), never by a step name.
import { execFileSync } from 'node:child_process';
import { env } from 'docubot';
import { pyfsrEnv, toolkit } from 'docubot/products/fortisoar';

export const TRIGGER_PLAYBOOK = 'Agent Lab Severity Trigger';
/** The name prefix the playbook's condition matches (and the test alerts carry). */
export const TRIGGER_PREFIX = 'Agent Lab severity';

/** A seed copy for a step run alone: the same shape the agent writes in step 13. */
const TRIGGER_YAML = `collection: Agent Lab
visible: true
playbooks:
  - name: ${TRIGGER_PLAYBOOK}
    steps:
      - name: On Alert Created
        type: start_on_create
        module: alerts
        when:
          logic: AND
          filters:
            - {field: name, op: like, value: "${TRIGGER_PREFIX}%"}
        next: Raise Severity
      - name: Raise Severity
        type: update_record
        module: alerts
        record: "{{ vars.input.records[0]['@id'] }}"
        fields:
          severity: High
          description: "Raised High by the Agent Lab severity playbook"
        next: Done
      - name: Done
        type: end
`;

const PY = String.raw`
import json, os, sys
from pyfsr import FortiSOAR
c = FortiSOAR.from_env_file(os.environ["FSR_ENV_FILE"])
cmd, name = sys.argv[1], sys.argv[2]
rows = [w for w in c.get("/api/3/workflows", params={"name": name, "$limit": 20, "$relationships": "true"})["hydra:member"] if w.get("name") == name]
if cmd == "remove":
    # Permanently: a recycled playbook comes back on the next publish of the same name (see heartbeat.ts).
    for w in rows:
        c.records("workflows").delete(w["uuid"], hard=True)
    left = [w for w in c.get("/api/3/workflows", params={"name": name, "$limit": 20})["hydra:member"] if w.get("name") == name]
    print(json.dumps({"removed": len(rows), "left": len(left)}))
    raise SystemExit(0)
if len(rows) != 1:
    raise SystemExit(f"{len(rows)} playbooks named {name!r}")
wf = rows[0]

def trigger_filters():
    out = []
    for s in wf.get("steps") or []:
        fb = (s.get("arguments") or {}).get("fieldbasedtrigger") or {}
        for f in fb.get("filters") or []:
            if isinstance(f, dict):
                out.append((s, f))
    return out

if cmd == "state":
    print(json.dumps({"active": wf.get("isActive"),
                      "filters": [{"field": f.get("field"), "operator": f.get("operator"), "value": f.get("value")} for _, f in trigger_filters()]}))
elif cmd == "break":
    # The designer's Condition row: the field dropdown switched from Name to Description (the step is saved with the change).
    found = [(s, f) for s, f in trigger_filters() if f.get("field") == "name"]
    for s, f in found:
        f["field"] = "description"
        c.put(s["@id"], {"arguments": s["arguments"]})
    print(json.dumps({"changed": len(found), "filters": [{"field": f.get("field"), "value": f.get("value")} for _, f in trigger_filters()]}))
else:
    raise SystemExit(f"unknown {cmd}")
`;

function py(...args: string[]): any {
  const out = execFileSync(env.value('DOCUBOT_PYTHON', 'python3'), ['-c', PY, ...args],
    { encoding: 'utf8', env: pyfsrEnv(), stdio: ['ignore', 'pipe', 'pipe'], timeout: 90_000 });
  return JSON.parse(out.trim().split('\n').pop() || '{}');
}

export interface TriggerState {
  active: boolean | null;
  filters: Array<{ field: string | null; operator: string | null; value: unknown }>;
}

/** Start of the lab: no trigger playbook on the box (the agent writes it from the prompt). */
export const removeTrigger = (): { removed: number; left: number } => py('remove', TRIGGER_PLAYBOOK);
/** The playbook's current on-create condition (raises if the playbook is not on the box). */
export const triggerState = (): TriggerState => py('state', TRIGGER_PLAYBOOK);
/** Break: the condition's field changed from Name to Description (a no-op when it already reads Description). */
export const breakTrigger = (): { changed: number; filters: unknown[] } => py('break', TRIGGER_PLAYBOOK);

/** Seed the playbook when the agent's copy is not on the box (a step run alone), keeping the agent's own copy otherwise. */
export function ensureTrigger(): void {
  let exists = true;
  try { triggerState(); } catch { exists = false; }
  if (!exists) toolkit('publish_playbook', { yaml_text: TRIGGER_YAML });
}

/** The test alerts' state: the names the lab's alerts carry and their severity as FortiSOAR shows it. */
export function triggerAlerts(): Array<{ uuid: string; name: string; severity: unknown }> {
  const out = toolkit('search_records', { module: 'alerts', term: TRIGGER_PREFIX, fields: ['uuid', 'name', 'severity'], summary: false });
  const found: Array<{ uuid: string; name: string; severity: unknown }> = [];
  const walk = (v: any) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') {
      if (typeof v.name === 'string' && v.name.startsWith(TRIGGER_PREFIX)) found.push({ uuid: String(v.uuid ?? ''), name: v.name, severity: v.severity });
      else Object.values(v).forEach(walk);
    }
  };
  walk(out);
  return found;
}
