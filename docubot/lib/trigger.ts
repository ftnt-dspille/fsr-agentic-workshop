// The trigger-that-never-fires lab (advanced labs, section 5): the on-create playbook's break, made over pyfsr the way a
// student makes it in the designer. The On Create step's condition field is changed from Name to Description, so a
// Name-prefix test alert can never match. The agent writes the playbook from plain words, so the trigger step is found
// by what it does (an on-create step with a field-based filter), never by a step name.
import { expectJson as J, findJsonObjects, JsonShapeError, type JsonObject, type JsonValue } from 'docubot';
import { pyfsrJson, toolkit } from 'docubot/products/fortisoar';
import { claimBox, ownedDelete } from './owned';

export const TRIGGER_PLAYBOOK = 'Severity Escalation';
/** The name prefix the playbook's condition matches (and the test alerts carry). One family on the box: no other lab uses it. */
export const TRIGGER_PREFIX = 'Lateral movement';
/** The test alerts the steps create: the first one starts the playbook, the second (after the break) must not. */
export const TRIGGER_TEST = 'Lateral movement from hr-laptop-09';
export const TRIGGER_TEST_2 = 'Lateral movement from hr-laptop-10';

/** A seed copy for a step run alone: the same shape the agent writes in step 13. */
const TRIGGER_YAML = `collection: SOC Automation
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
          description: "Raised High by the severity escalation playbook"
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

const py = (...args: string[]): JsonValue => pyfsrJson(PY, args);

export interface TriggerState {
  active: boolean | null;
  filters: Array<{ field: string | null; operator: string | null; value: JsonValue }>;
}

/** Start of the lab: the trigger playbook this run claimed is deleted (an unclaimed copy throws, nothing is deleted). */
export const removeTrigger = (): void => ownedDelete('workflow', TRIGGER_PLAYBOOK);
/** The playbook's current on-create condition (raises if the playbook is not on the box). */
export function triggerState(): TriggerState {
  const o = J.object(py('state', TRIGGER_PLAYBOOK), 'trigger state');
  return {
    active: J.nullable(o, 'active', J.boolean, 'trigger state'),
    filters: J.array(o.filters, 'trigger state.filters').map((f, i) => {
      const w = J.object(f, `trigger state.filters[${i}]`);
      return { field: J.nullable(w, 'field', J.string, 'filter'), operator: J.nullable(w, 'operator', J.string, 'filter'), value: w.value ?? null };
    }),
  };
}
/** Break: the condition's field changed from Name to Description (a no-op when it already reads Description). */
export function breakTrigger(): { changed: number; filters: JsonValue[] } {
  const o = J.object(py('break', TRIGGER_PLAYBOOK), 'break trigger');
  return { changed: J.number(o, 'changed', 'break trigger'), filters: J.array(o.filters, 'break trigger.filters') };
}

/** Seed the playbook when the agent's copy is not on the box (a step run alone), keeping the agent's own copy otherwise. */
export function ensureTrigger(): void {
  let exists = true;
  // Absent raises in the script; a reply of the wrong shape is a real discrepancy, never read as "absent".
  try { triggerState(); } catch (e) { if (e instanceof JsonShapeError) throw e; exists = false; }
  if (!exists) {
    toolkit('publish_playbook', { yaml_text: TRIGGER_YAML });
    claimBox('workflow', TRIGGER_PLAYBOOK);
  }
}

/** The test alerts' state: the names the lab's alerts carry and their severity as FortiSOAR shows it. */
export function triggerAlerts(): Array<{ uuid: string; name: string; severity: unknown }> {
  const out = toolkit('search_records', { module: 'alerts', term: TRIGGER_PREFIX, fields: ['uuid', 'name', 'severity'], summary: false });
  return findJsonObjects(out, (o) => typeof o.name === 'string' && o.name.startsWith(TRIGGER_PREFIX))
    .map((o: JsonObject) => ({ uuid: String(o.uuid ?? ''), name: String(o.name), severity: o.severity }));
}
