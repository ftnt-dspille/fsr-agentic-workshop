// The connector-that-starts-failing lab (advanced labs, section 6): the Dad Joke connector's configuration gets a
// server address that does not resolve, the way a student changes it on the Connectors page and saves. The playbook
// and the connector stay as built; only the configuration changes, so the fix must come from the configuration.
import { execFileSync } from 'node:child_process';
import { env } from 'docubot';
import { pyfsrEnv, toolkit } from 'docubot/products/fortisoar';
import type { Allowed } from './approve';
import { claimBox, ownedDelete } from './owned';

export const JOKE_PLAYBOOK = 'Dad Joke on Alerts';
export const JOKE_CONNECTOR = 'dad-joke';
export const JOKE_PREFIX = 'Phishing report';
/** The test alerts the steps create: the first starts the playbook, the second (after the break) must not get a joke. */
export const JOKE_TEST = 'Phishing report from sales-02';
export const JOKE_TEST_2 = 'Phishing report from sales-03';
/** The server the connector ships with (the configuration's value before the break). */
export const JOKE_SERVER = 'https://icanhazdadjoke.com';
/** The break: a host name that does not resolve (the .invalid TLD is reserved for this). */
export const JOKE_BROKEN_SERVER = 'https://dad-joke.example.invalid';

/** A seed copy for a step run alone: the same shape the agent writes in step 14. */
const JOKE_YAML = `collection: SOC Automation
visible: true
playbooks:
  - name: ${JOKE_PLAYBOOK}
    steps:
      - name: On Alert Created
        type: start_on_create
        module: alerts
        when:
          logic: AND
          filters:
            - {field: name, op: like, value: "${JOKE_PREFIX}%"}
        next: Get Joke
      - name: Get Joke
        type: connector
        connector: ${JOKE_CONNECTOR}
        operation: get_joke
        next: Add Joke
      - name: Add Joke
        type: update_record
        module: alerts
        record: "{{ vars.input.records[0]['@id'] }}"
        fields:
          description: "{{ vars.steps['Get_Joke'].data.joke }}"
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
if cmd == "remove":
    for w in rows:
        c.records("workflows").delete(w["uuid"], hard=True)
    left = [w for w in c.get("/api/3/workflows", params={"name": name, "$limit": 20})["hydra:member"] if w.get("name") == name]
    print(json.dumps({"removed": len(rows), "left": len(left)}))
    raise SystemExit(0)
if cmd == "playbook":
    print(json.dumps({"present": len(rows)}))
    raise SystemExit(0)
# config / set-server: the default configuration of the connector, read and saved with its name and flags kept.
cfg = [x for x in c.connectors.configurations(name) if x.default] or c.connectors.configurations(name)
if len(cfg) != 1:
    raise SystemExit(f"{len(cfg)} configurations for {name!r}")
cid = cfg[0].config_id
cur = c.get(f"/api/integration/configuration/{cid}/")
if cmd == "config":
    print(json.dumps({"config_id": cid, "name": cur.get("name"), "server": (cur.get("config") or {}).get("server")}))
elif cmd == "set-server":
    server = sys.argv[3]
    body = dict(cur.get("config") or {})
    body["server"] = server
    c.connectors.update_configuration(name, cid, body, name=cur.get("name") or "Default", default=True)
    print(json.dumps({"config_id": cid, "server": server}))
else:
    raise SystemExit(f"unknown {cmd}")
`;

function py(...args: string[]): any {
  const out = execFileSync(env.value('DOCUBOT_PYTHON', 'python3'), ['-c', PY, ...args],
    { encoding: 'utf8', env: pyfsrEnv(), stdio: ['ignore', 'pipe', 'pipe'], timeout: 90_000 });
  return JSON.parse(out.trim().split('\n').pop() || '{}');
}

export interface JokeConfig { config_id: string; name: string; server: string | null }

/** The agent's own probe playbook (a test run of the connector before it publishes) goes too. */
export const JOKE_PROBE = 'Dad Joke Probe';
/** Start of the lab: the joke playbook and probe this run claimed are deleted (an unclaimed copy throws, nothing is deleted). */
export const removeJoke = (): void => { ownedDelete('workflow', JOKE_PROBE); ownedDelete('workflow', JOKE_PLAYBOOK); };
export const jokeConfig = (): JokeConfig => py('config', JOKE_CONNECTOR);
/** The break, or the restore: the configuration's server, saved the way the Connectors page saves it. */
export const setJokeServer = (server: string): { config_id: string; server: string } => py('set-server', JOKE_CONNECTOR, server);
export const jokePlaybookPresent = (): boolean => py('playbook', JOKE_PLAYBOOK).present > 0;

/** Seed the playbook when the agent's copy is not on the box (a step run alone), keeping the agent's own copy otherwise. */
export function ensureJoke(): void {
  if (!jokePlaybookPresent()) {
    toolkit('publish_playbook', { yaml_text: JOKE_YAML });
    claimBox('workflow', JOKE_PLAYBOOK);
  }
}

// The newest run of a playbook, as the box lists it (its pk orders the runs; status is FortiSOAR's word for the outcome).
export const newestRun = (playbook: string): { pk: string; status: string } | null => {
  const runs = toolkit('list_playbook_runs', { playbook, limit: 3 })?.runs ?? [];
  return runs[0] ? { pk: String(runs[0].pk), status: String(runs[0].status) } : null;
};

// A read-only operation on the Dad Joke connector (get_joke): the agent's probe before it publishes.
export const onReadOnlyJoke: NonNullable<Allowed['check']> = (a) => (String(a.connector ?? '') === JOKE_CONNECTOR && /^get_/.test(String(a.operation ?? '')) ? undefined : 'only a read-only get_ operation on the Dad Joke connector is allowed here');
export const onJokeYaml: NonNullable<Allowed['check']> = (a) => (String(a.yaml_text ?? '').includes(JOKE_CONNECTOR) ? undefined : 'the YAML does not use the Dad Joke connector');
