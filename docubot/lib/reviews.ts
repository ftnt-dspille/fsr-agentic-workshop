// The picklist-value-that-was-renamed lab (advanced labs, section 7): a small custom module with a status picklist, a
// playbook that sets the status to Triaged, and the break a student makes in Settings > Picklists (the value is renamed).
// The playbook still runs and still names the old value, so its writes stop matching the picklist.
import { execFileSync } from 'node:child_process';
import { env } from 'docubot';
import { pyfsrEnv, toolkit } from 'docubot/products/fortisoar';
import type { Allowed } from './approve';
import { claimBox, ownedDelete } from './owned';

export const REVIEW_MODULE = 'review_queue';
export const REVIEW_PLAYBOOK = 'Review Triage';
export const REVIEW_PREFIX = 'Review item';
/** The status value the playbook writes, and the name the break gives it. */
export const TRIAGED = 'Triaged';
export const RENAMED = 'Triage Complete';

/** A seed copy for a step run alone: the same shape the agent writes in step 15. */
const REVIEW_YAML = `collection: SOC Automation
visible: true
playbooks:
  - name: ${REVIEW_PLAYBOOK}
    steps:
      - name: On Review Created
        type: start_on_create
        module: ${REVIEW_MODULE}
        when:
          logic: AND
          filters:
            - {field: title, op: like, value: "${REVIEW_PREFIX}%"}
        next: Set Triaged
      - name: Set Triaged
        type: update_record
        module: ${REVIEW_MODULE}
        record: "{{ vars.input.records[0]['@id'] }}"
        fields:
          status: ${TRIAGED}
        next: Done
      - name: Done
        type: end
`;

const PY = String.raw`
import json, os, sys, warnings
warnings.filterwarnings("ignore")
from pyfsr import FortiSOAR
c = FortiSOAR.from_env_file(os.environ["FSR_ENV_FILE"])
cmd, name = sys.argv[1], sys.argv[2]
rows = [w for w in c.get("/api/3/workflows", params={"name": name, "$limit": 20})["hydra:member"] if w.get("name") == name]
if cmd == "clear-lists":
    # The lab's own status picklists (the name the lab gave the module field, and the name the module build may generate).
    # Deleting the module leaves its picklist lists behind; a build would otherwise reuse one with values from the last run.
    # TODO(ledger): picklist lists have no ledger kind, so this is still by name. Matched only on the two names this lab's
    # module can generate; move it to the ledger (kind 'picklist') before relying on it on a shared box.
    removed = []
    for p in c.get("/api/3/picklist_names", params={"$limit": 500}).get("hydra:member") or []:
        if p.get("name") in ("review_queue status", "ReviewQueueStatus"):
            c.delete(p["@id"])
            removed.append(p.get("name"))
    print(json.dumps({"removed": removed}))
    raise SystemExit(0)
if cmd == "playbook":
    print(json.dumps({"present": len(rows)}))
    raise SystemExit(0)
if cmd == "replace":
    # The admin's picklist edit: the old value's item is deleted and the new value added as a new item on the same list
    # (the designer's Delete and Add). A record or playbook that stored the old item's IRI now points at nothing.
    frm, to = sys.argv[3], sys.argv[4]
    lists = [p for p in c.get("/api/3/picklist_names", params={"$limit": 500}).get("hydra:member") or [] if p.get("name") == name]
    if len(lists) != 1:
        raise SystemExit(f"{len(lists)} picklists named {name!r}")
    L = lists[0]
    gone = [i for i in L.get("picklists") or [] if i.get("itemValue") == frm]
    for i in gone:
        c.delete(i["@id"])
    c.post("/api/3/picklists", {"itemValue": to, "listName": L["@id"], "orderIndex": len(L.get("picklists") or [])})
    print(json.dumps({"deleted": len(gone), "added": to, "list": name}))
elif cmd == "restore":
    # Back to the lab's start: the replaced value removed, the original value present again as a new item.
    frm, to = sys.argv[3], sys.argv[4]
    lists = [p for p in c.get("/api/3/picklist_names", params={"$limit": 500}).get("hydra:member") or [] if p.get("name") == name]
    if len(lists) != 1:
        raise SystemExit(f"{len(lists)} picklists named {name!r}")
    L = lists[0]
    for i in [i for i in L.get("picklists") or [] if i.get("itemValue") == to]:
        c.delete(i["@id"])
    if not [i for i in L.get("picklists") or [] if i.get("itemValue") == frm]:
        c.post("/api/3/picklists", {"itemValue": frm, "listName": L["@id"], "orderIndex": len(L.get("picklists") or [])})
    print(json.dumps({"list": name, "restored": frm}))
else:
    raise SystemExit(f"unknown {cmd}")
`;

function py(...args: string[]): any {
  const out = execFileSync(env.value('DOCUBOT_PYTHON', 'python3'), ['-c', PY, ...args],
    { encoding: 'utf8', env: pyfsrEnv(), stdio: ['ignore', 'pipe', 'pipe'], timeout: 90_000 });
  return JSON.parse(out.trim().split('\n').pop() || '{}');
}

/** Start of the lab: the review playbook this run claimed is deleted (an unclaimed copy throws, nothing is deleted). */
export const removeReviewPlaybook = (): void => ownedDelete('workflow', REVIEW_PLAYBOOK);
/** Start of the lab: the review module this run claimed is deleted with its records (an unclaimed module throws).
 * TODO(ledger): the old call also passed drop_orphan_tables and publish; ownedDelete does not, so the tables of a
 * deleted module may survive. Check that a rebuild of the same module works on a box before relying on it. */
export const removeReviewModule = (): void => ownedDelete('module', REVIEW_MODULE);
export const reviewPlaybookPresent = (): boolean => py('playbook', REVIEW_PLAYBOOK).present > 0;

/** Delete the lab's status picklist lists before a build, so the build starts from no values from an earlier run. */
export function clearReviewPicklists(): string[] {
  return py('clear-lists', REVIEW_MODULE).removed;
}

/** Whether the review module is on the box (a fresh box has none; its records cannot be queried before it exists). */
export function reviewModuleExists(): boolean {
  try {
    return toolkit('describe_module', { module: REVIEW_MODULE }).module != null;
  } catch {
    return false;   // the toolkit reports an unknown module as an error
  }
}

/** The picklist behind the module's status field, as the module describes it (its name and current values). */
export function statusPicklist(): { picklist_name: string; picklist_values: string[] } {
  const d = toolkit('describe_module', { module: REVIEW_MODULE });
  const f = (d.fields ?? []).find((x: any) => x.name === 'status');
  if (!f?.picklist_name) throw new Error(`the ${REVIEW_MODULE} status field has no picklist`);
  return { picklist_name: String(f.picklist_name), picklist_values: (f.picklist_values ?? []) as string[] };
}

/** The break: the admin deletes the Triaged value and adds Triage Complete (Settings > Picklists). */
export function replaceStatus(from: string, to: string): { deleted: number } {
  const { picklist_name } = statusPicklist();
  return py('replace', picklist_name, from, to);
}

/** Back to the start: the replaced value removed, the original value present again. */
export function restoreStatus(from: string, to: string): void {
  const { picklist_name } = statusPicklist();
  py('restore', picklist_name, from, to);
}

/** Publish the playbook as the build left it (it names the Triaged value, which the box resolves to the current item). */
export function publishReviewPlaybook(): void {
  toolkit('publish_playbook', { yaml_text: REVIEW_YAML });
  claimBox('workflow', REVIEW_PLAYBOOK);
}

/** The module's records named with the lab prefix: title and status, as the box reads them. */
export function reviewRecords(): Array<{ title: string; status: unknown }> {
  const out = toolkit('search_records', { module: REVIEW_MODULE, term: REVIEW_PREFIX, fields: ['title', 'status'], summary: false });
  const found: Array<{ title: string; status: unknown }> = [];
  const walk = (v: any) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') {
      if (typeof v.title === 'string' && v.title.startsWith(REVIEW_PREFIX)) found.push({ title: v.title, status: v.status });
      else Object.values(v).forEach(walk);
    }
  };
  walk(out);
  return found;
}

// Section 7: a run of the review playbook, or a probe of the same module's trigger before it publishes (any YAML that names the module).
export const onReviewYaml: NonNullable<Allowed['check']> = (a) => (String(a.yaml_text ?? '').includes(REVIEW_MODULE) ? undefined : 'the YAML does not use the review module');
// Section 7's writes must be about the review module (provision, record, playbook): nothing else on the box is touched.
export const aboutReviews: NonNullable<Allowed['check']> = (a) => (/review/i.test(JSON.stringify(a)) ? undefined : 'the call is not about the review module');
