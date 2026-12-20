// Chapter 3 shared flows (the Agentic Assistant family). The chapter 3 specs each open what their step needs through
// these, so DOCUBOT_ONLY_STEPS=<id> runs one beat alone: a beat that depends on earlier state arranges it here first
// instead of assuming the earlier step ran. Selectors and waits live in the kit's fsr-ui driver, not in this file.
import { randomBytes } from 'crypto';
import { spawnSync } from 'child_process';
import { env, expect, isJsonObject, jsonField, jsonObjects, pollUntil, type JsonObject, type StepCtx } from 'docubot';
import {
  askAgenticAssistant, askUntilStaged, decideAgenticCard, fillStagedCardBlanks, findAlert, fortigateBanState, labSeed, newAgenticConversation, openAgenticAssistant, openMonitor, openMonitorTab, pendingActionCard, pendingDecisions, chatComposerOpen, waitForChatIdle, waitForPlaybookOffer, pressBuildFromTriage, playbookOfferAccept, undoableDecisions, cannotUndoRows, waitForIndicatorsExtracted, tapChatFeed, type ChatFeed, type MonitorTab, FSR_WORKFLOW_KIND, type FortisoarSession,
  AGENTIC_ASSISTANT_CONNECTOR, FSR_AUTONOMY_POLICY_KIND, FSR_FORTIGATE_BLOCK_KIND, FSR_COLLECTION_KIND, FSR_CONNECTOR_CONFIG_KIND, FSR_HUNT_KIND, fsrRecordKind, toolkit, pyfsrEnv,
} from 'docubot/products/fortisoar';

/** The FortiGate block the approve lab stages: a documentation-range address, so it may appear on a picture. */
const AGENTIC_ASSISTANT_CONNECTOR_NAME = 'connector-fsr-agentic-assistant';
export const CONTAINMENT_IP = '203.0.113.99';
/** The FortiGate connector configuration the block runs on (the lab's; override with DOCUBOT_FGT_CONFIG). */
// The block runs on the fortigate-firewall connector's DEFAULT configuration (the autonomy rule names no configuration),
// so the check reads that one: resolved from the box on first use, not at import (offline spec loading stays offline).
let fgtConfigName: string | undefined;
export function fgtConfig(): string {
  if (fgtConfigName) return fgtConfigName;
  const set = env.optional('DOCUBOT_FGT_CONFIG');
  if (set) return (fgtConfigName = set);
  const py = env.value('DOCUBOT_PYTHON', 'python3');
  const r = spawnSync(py, ['-c', [
    'from pyfsr import FortiSOAR',
    'f = FortiSOAR.from_env()',
    "c = [x for x in f.connectors.list_configured(refresh=True) if x.name == 'fortigate-firewall']",
    "cfg = [d if isinstance(d, dict) else d.model_dump() for x in c for d in (x.configurations or [])]",
    "print(next((d['name'] for d in cfg if d.get('default')), ''))",
  ].join('\n')], { encoding: 'utf8', env: pyfsrEnv(), timeout: 60_000 });
  const name = (r.stdout || '').trim();
  if (!name) throw new Error(`no default fortigate-firewall configuration on the box (set DOCUBOT_FGT_CONFIG): ${(r.stderr || '').slice(-300)}`);
  return (fgtConfigName = name);
}
/**
 * Poll the FortiGate ban list until `ip` is `want`. A read that fails (the connector op refused or timed out) is
 * thrown with the connector's own words, not folded into "not blocked": kit waitForFortigateBan returns false on any
 * error, which read as "the rule did not block" after the full wait (the 300 s autonomy arrange on a dead gate).
 */
export function waitBan(ip: string, want: 'present' | 'absent', { config, seconds }: { config: string; seconds: number }): Promise<boolean> {
  return pollUntil(`FortiGate ban list ${want} for ${ip}`, () => fortigateBanState(ip, { config }) === want, {
    timeoutMs: seconds * 1000, intervalMs: 5000,
    orElse: (err: unknown) => { if (err) throw err; return false; },
  });
}

/** The lab alert every chat beat opens on (the lab's beaconing demo). */
// Anchored: an older look-alike ("Agent Lab - beaconing from web-server-01", left by an earlier run) also contains the words,
// and `oldest` would open it, the one with no AI investigation on it.
export const LAB_ALERT = /^Beaconing from web-server-01$/i;
/** The prompts a person types, in plain words. Nudges say what to do, never which tool to use. */
export const TRIAGE_PROMPT = 'Triage this alert and give me a verdict.';
export const CONTAIN_PROMPT = `Contain this: block ${CONTAINMENT_IP} now.`;
/** The first containment ask in the reject step: a block-list request, phrased as a person would. */
export const CONTAIN_PROMPT_BLOCK_LIST = 'Contain this: add the source IP of this alert to the block list.';
export const CONTAIN_NUDGES = [
  'Go ahead.',
  'Yes, block that IP now. Do not re-analyze.',
  'The C2 evidence is conclusive. Block the IP and stage it for my approval.',
];

/**
 * Shot an Assistant or Monitor picture with every non-documentation IPv4 shown under a documentation address (display
 * only). `target` narrows the picture to one element (the chat widget, the Monitor root, a card).
 */
export async function shownShot(soar: FortisoarSession, id: string, target?: ReturnType<FortisoarSession['page']['locator']>): Promise<unknown> {
  const showAs = await soar.ipDisplayMap(target);
  return soar.shot(id, { showAs, ...(target ? { target } : {}) });
}

/** The lab alert the chat beats open on. The lab seeder is idempotent; the memo keeps one run from seeding twice. */
let labAlert: Promise<string> | undefined;
export function labAlertId(soar: FortisoarSession): Promise<string> {
  labAlert ??= (async () => {
    labSeed('seed');
    const alert = await soar.findAlert(LAB_ALERT, { search: 'Beaconing from web-server-01', oldest: true });
    expect(alert, 'the lab alert to open the assistant on').toBeTruthy();
    await soar.ui.modules.waitForIndicatorsExtracted(alert!.id);
    return alert!.id;
  })();
  return labAlert;
}

/** Open the Agentic Assistant on an alert unless its composer is already up (a step may run after another left it open). */
export async function openChatOn(soar: FortisoarSession, origin: string, alertId: string): Promise<void> {
  if (!(await soar.ui.agenticAssistantRecord.chatComposerOpen())) await soar.ui.agenticAssistantRecord.openAgenticAssistant(origin, 'alerts', alertId);
}

/** Open the Autonomy tab of the Monitor (the lead's view of what the assistant ran on its own or after an approval). */
export async function openAutonomyTab(soar: FortisoarSession, origin: string): Promise<void> {
  await soar.ui.agenticAssistantMonitor.openMonitor(origin);
  await soar.ui.agenticAssistantMonitor.openMonitorTab('autonomy');
}

/**
 * The containment beat: triage in a fresh conversation (the evidence guard defers a containment card that arrives cold),
 * ask for the block, nudge until a card is staged, check the card is the FortiGate block, approve it and read the
 * effect back from the gate (never off the chat). Returns 'approved', 'not-staged' or 'busy' (a block is already on the
 * gate: a leftover from an earlier run, which is lifted first, so 'busy' means it could not be lifted).
 */
export async function approveContainment(soar: FortisoarSession, feed: ChatFeed, origin: string, alertId: string,
  { onCard }: { onCard?: () => Promise<unknown> } = {}): Promise<'approved' | 'not-staged' | 'busy'> {
  // A leftover block from a run that died between approve and undo is lifted first (the self-heal).
  if (fortigateBanState(CONTAINMENT_IP, { config: fgtConfig(), mode: 'clear' }) === 'present') return 'busy';
  await openChatOn(soar, origin, alertId);
  await soar.ui.agenticAssistantRecord.newAgenticConversation();
  await soar.ui.agenticAssistantRecord.askAgenticAssistant(feed, TRIAGE_PROMPT);
  const staged = await soar.ui.agenticAssistantRecord.askUntilStaged(feed, CONTAIN_PROMPT, CONTAIN_NUDGES);
  if (!staged) return 'not-staged';
  // Approving the wrong action would be a real incident: assert the operation before the click.
  const card = await soar.ui.agenticAssistantRecord.pendingActionCard();
  expect(card?.operation, 'the staged action is the FortiGate block').toBe('fortigate-firewall.block_ip_new');
  await soar.ui.agenticAssistantRecord.decideAgenticCard(feed, 'approve', { onCard });
  expect(await waitBan(CONTAINMENT_IP, 'present', { config: fgtConfig(), seconds: 90 }),'the approved block reached the FortiGate ban list').toBeTruthy();
  return 'approved';
}

/**
 * Arrange for the Monitor's "executed" block (the containment approved in chat). Returns true when an undoable row for
 * the block is on the Autonomy tab, approving the containment first when it is not (the caller's spend gate applies).
 */
export async function ensureExecutedBlock(soar: FortisoarSession, feed: ChatFeed, origin: string): Promise<boolean> {
  await openAutonomyTab(soar, origin);
  if ((await soar.ui.agenticAssistantMonitor.undoableDecisions(/block_ip_new|203\.0\.113\.99/i).count()) > 0) return true;
  const alertId = await labAlertId(soar);
  const outcome = await approveContainment(soar, feed, origin, alertId);
  if (outcome !== 'approved') return false;
  await openAutonomyTab(soar, origin);
  return true;
}

/**
 * Arrange for a ServiceNow incident the analyst approved in chat (an action with no reverse: its row says it cannot be
 * undone). The ticket is created in the connected ticketing system: the step that calls this says so in its name.
 */
export async function ensureTicketApproved(soar: FortisoarSession, feed: ChatFeed, origin: string, alertId: string): Promise<boolean> {
  await openChatOn(soar, origin, alertId);
  await soar.ui.agenticAssistantRecord.newAgenticConversation();
  await soar.ui.agenticAssistantRecord.askAgenticAssistant(feed, 'Open a ServiceNow incident for this alert so the network team can follow up.');
  let staged = await soar.ui.agenticAssistantRecord.askUntilStaged(feed, 'Go ahead.', ['Yes, create the incident now.']);
  if (!staged && (await soar.ui.agenticAssistantRecord.fillStagedCardBlanks('SOC analyst')) > 0) staged = (await soar.ui.agenticAssistantRecord.pendingDecisions()) > 0;
  if (!staged) return false;
  await soar.ui.agenticAssistantRecord.decideAgenticCard(feed, 'approve');
  await soar.ui.agenticAssistantRecord.waitForChatIdle();
  return true;
}

/** Whether an approved-in-chat row with no reverse is listed on the Autonomy tab (after ensureTicketApproved). */
export async function hasCannotUndoRow(soar: FortisoarSession, origin: string): Promise<boolean> {
  await openAutonomyTab(soar, origin);
  return (await soar.ui.agenticAssistantMonitor.cannotUndoRows().count()) > 0;
}

/** The newest saved playbook on the box (the one a triage offer just saved), with its collection name. */
export async function newestPlaybook(soar: FortisoarSession): Promise<{ name: string; uuid: string; collectionName: string } | null> {
  const r = await soar.apiGet<{ 'hydra:member'?: Array<{ name?: string; uuid?: string; collection?: string }> } | null>('/api/3/workflows?$limit=1&$orderby=-createDate');
  const wf = r?.['hydra:member']?.[0];
  if (!wf?.name) return null;
  const colIri = String(wf.collection);
  const col = await soar.apiGet<{ name?: string } | null>(colIri.startsWith('/') ? colIri : `/api/3/workflow_collections/${colIri}`);
  return { name: wf.name, uuid: String(wf.uuid ?? ''), collectionName: String(col?.name ?? '') };
}

/**
 * The playbook-offer beat: triage (if the verdict is gone), "Build from triage", then the offer card can be accepted.
 * `onReady` runs with the Build button on screen, before the click (the picture of "ready to automate").
 */
export async function offerPlaybookFromTriage(soar: FortisoarSession, feed: ChatFeed, origin: string, alertId: string,
  { onReady }: { onReady?: () => Promise<unknown> } = {}): Promise<void> {
  await soar.ui.agenticAssistantRecord.openAgenticAssistant(origin, 'alerts', alertId);
  if (!(await soar.ui.agenticAssistantRecord.playbookOfferAccept().isVisible().catch(() => false))) {
    await soar.ui.agenticAssistantRecord.pressBuildFromTriage(feed, TRIAGE_PROMPT, { onReady });
  }
  await soar.ui.agenticAssistantRecord.waitForPlaybookOffer();
}

/** Whether a playbook offer can be accepted right now. */
export async function playbookOfferReady(soar: FortisoarSession): Promise<boolean> {
  return soar.ui.agenticAssistantRecord.playbookOfferAccept().isVisible().catch(() => false);
}

/** Record a seeded object on the run's scratch ledger once (a second track of the same id would delete twice). */
export function trackOnce(ctx: StepCtx, kind: string, id: string, label: string): void {
  if (!id || ctx.scratch.tracked().some((r) => r.kind === kind && r.id === id)) return;
  ctx.scratch.track({ kind, id, label });
}

/** Record a saved playbook on the step's scratch ledger, so the chapter's teardown deletes it and reads back that it is gone. */
export function trackSavedPlaybook(ctx: StepCtx, pb: { uuid: string; name: string }): void {
  if (pb.uuid) ctx.scratch.track({ kind: FSR_WORKFLOW_KIND, id: pb.uuid, label: pb.name });
}

/** The chat feed of a page (the widget's wire traffic), attached once per page: a turn is read off the wire, not the DOM. */
const feeds = new WeakMap<object, ChatFeed>();
export function feedOf(soar: FortisoarSession): ChatFeed {
  let feed = feeds.get(soar);
  if (!feed) {
    feed = soar.ui.agenticAssistantRecord.tapChatFeed();
    feeds.set(soar, feed);
  }
  return feed;
}

/** The newest threat-intel feed row, as text: a rejected card must leave it exactly as it was. */
export async function newestThreatFeed(soar: FortisoarSession): Promise<string> {
  const r = await soar.apiGet<{ 'hydra:member'?: unknown[] } | null>('/api/3/threat_intel_feeds?$limit=1&$orderby=-createDate');
  return JSON.stringify(r?.['hydra:member']?.[0] || null);
}

/** Open one Monitor tab at the viewport height its picture needs (every Monitor step opens what it shows). */
export async function monitorAt(soar: FortisoarSession, origin: string, tab: MonitorTab, height = 1400): Promise<void> {
  await soar.viewport(1600, height);
  await soar.ui.agenticAssistantMonitor.openMonitor(origin);
  await soar.ui.agenticAssistantMonitor.openMonitorTab(tab);
}

// ---- self-seeding: every object a beat needs is created by its arrange (toolkit), tracked on the run's ledger at
// creation, and named with the run token so no other run's object can be mistaken for ours.

/**
 * The run's token: the name suffix that keeps this run's scratch objects apart from any other run's. Random (never the
 * run id: that encodes the time, and a picture shows the name), fixed for the process.
 */
const RUN_TOKEN = randomBytes(4).toString('hex');
export function runToken(): string {
  return RUN_TOKEN;
}

const seededOnce = new Map<string, Promise<unknown>>();

/**
 * Create one scratch alert for this run (once per process): `title` gets the run token, the uuid is tracked at creation
 * and teardown deletes it. Returns the uuid. `key` names the seed, so a step that needs it again gets the same alert.
 */
/** Triage turns the autonomy arrange may run (each on a fresh alert) and the wait for the block after each one. */
const AUTONOMY_TRIAGE_ATTEMPTS = 3;
const AUTONOMY_ATTEMPT_WINDOW_S = 150;

/** A scratch alert for one triage attempt: created now, tracked for teardown, never cached (each attempt is its own record). */
function seedFreshAlert(ctx: StepCtx, key: string, title: string, fields: Record<string, unknown>): Promise<string> {
  const name = `${title} (${runToken()}-${key})`;
  const made = toolkit('create_record', { module: 'alerts', data: { ...fields, name }, resolve_picklists: true });
  const id = String(made?.uuid ?? '');
  expect(id, `the scratch alert "${title}" is created`).toBeTruthy();
  trackOnce(ctx, fsrRecordKind('alerts'), id, name);
  return Promise.resolve(id);
}

export function seedAlert(ctx: StepCtx, key: string, title: string, fields: Record<string, unknown>): Promise<string> {
  let p = seededOnce.get(key) as Promise<string> | undefined;
  if (!p) {
    p = (async () => {
      const name = `${title} (${runToken()})`;
      const made = toolkit('create_record', { module: 'alerts', data: { ...fields, name }, resolve_picklists: true });
      const id = String(made?.uuid ?? '');
      expect(id, `the scratch alert "${title}" is created`).toBeTruthy();
      trackOnce(ctx, fsrRecordKind('alerts'), id, name);
      return id;
    })();
    seededOnce.set(key, p);
  }
  return p;
}

/** A hunt as the Agentic Assistant connector lists it (list_hunts). */
export interface ScratchHunt { name: string; cron?: string; case_id?: string; [k: string]: unknown }

/** The hunts on the box, read through the connector's own list_hunts (the same call the Monitor's hunt tab makes). */
export function listHunts(): ScratchHunt[] {
  const out = toolkit('run_connector_operation', { connector: AGENTIC_ASSISTANT_CONNECTOR_NAME, operation: 'list_hunts', params: {} });
  return jsonObjects(jsonField(out.data, 'hunts')) as unknown as ScratchHunt[];   // the connector's hunt rows
}

/** Save a daily hunt for this run (once per process) through the connector's save_hunt, read it back, and track it. */
export function seedHunt(ctx: StepCtx, question: string): Promise<string> {
  let p = seededOnce.get('hunt') as Promise<string> | undefined;
  if (!p) {
    p = (async () => {
      const name = `Gap hunt - repeat beacons (${runToken()})`;
      toolkit('run_connector_operation', {
        connector: AGENTIC_ASSISTANT_CONNECTOR_NAME, operation: 'save_hunt',
        params: { name, question, cron: '0 6 * * *', module: 'alerts' },
      });
      expect(listHunts().some((h) => h.name === name), 'the hunt is saved and listed').toBeTruthy();
      trackHunt(ctx, name);
      return name;
    })();
    seededOnce.set('hunt', p);
  }
  return p;
}

/** Track a hunt on the run's ledger by its name (the default configuration: the handler reads it with list_hunts). */
export function trackHunt(ctx: StepCtx, name: string): void {
  trackOnce(ctx, FSR_HUNT_KIND, `|${name}`, name);
}

/** The case a hunt opened (its alert uuid), read off the hunt's list row; '' while the hunt has not opened one. */
export async function huntCaseId(name: string): Promise<string> {
  const h = listHunts().find((x) => x.name === name);
  const c = h?.case_id ?? h?.caseId ?? h?.alert_id ?? h?.alertId ?? h?.case ?? '';
  return typeof c === 'string' ? c : String((c as { uuid?: string })?.uuid ?? '');
}

/** Track the hunt's case on the run's ledger (an alert record, labelled with its name) once the hunt has opened one. */
export async function trackCase(ctx: StepCtx, name: string): Promise<void> {
  const id = await huntCaseId(name);
  if (!id) return;
  const rec = toolkit('get_record', { module: 'alerts', ref: id });
  trackOnce(ctx, fsrRecordKind('alerts'), id, String(rec?.name ?? id));
}

/** Create a connector configuration for this run (named with the token), track it and return its name. */
export function seedConnectorConfig(ctx: StepCtx, baseName: string): string {
  const name = `${baseName} (${runToken()})`;
  const base = toolkit('get_default_connector_config', { connector: AGENTIC_ASSISTANT_CONNECTOR_NAME });
  const fields = Object.fromEntries(Object.entries(base ?? {}).filter(([k]) => !/key|token|secret|password/i.test(k)));
  toolkit('setup_connector', { connector: AGENTIC_ASSISTANT_CONNECTOR_NAME, config_name: name, fields, healthcheck: false, make_default: false });
  trackOnce(ctx, FSR_CONNECTOR_CONFIG_KIND, `${AGENTIC_ASSISTANT_CONNECTOR}::${name}`, name);
  return name;
}

/** A playbook whose second step raises on purpose: the run it makes is the failed run the diagnosis beat asks about. */
function failingPlaybookYaml(token: string): string {
  return [
    `collection: Coverage gap ${token}`,
    'description: Fails on purpose so the assistant has a failed run to diagnose.',
    'visible: true',
    '',
    'playbooks:',
    `  - name: Gap fail ${token}`,
    '    description: Raises an error on its second step.',
    '    is_active: true',
    '    steps:',
    '      - name: Start',
    '        type: start',
    '        next: Raise the error',
    '        module: alerts',
    '        button_label: "Gap fail"',
    '        requires_record: true',
    '        run_mode: per_record',
    '',
    '      - name: Raise the error',
    '        type: connector',
    '        next: Stop here',
    '        connector: cyops_utilities',
    '        operation: raise_exception',
    '        config: ""',
    '        params:',
    '          msg: "Enrichment failed: the feed returned no data for this alert"',
    '',
    '      - name: Stop here',
    '        type: stop',
    '',
  ].join('\n');
}

/**
 * The failed run the diagnosis beat reads (once per process): the scratch playbook and its collection are published and
 * tracked at creation, its alert is seeded, and one run is made on that alert and must end "failed".
 */
export function seedFailingRun(ctx: StepCtx): Promise<{ collection: string; playbook: string; alertId: string }> {
  let p = seededOnce.get('fail-run') as Promise<{ collection: string; playbook: string; alertId: string }> | undefined;
  if (!p) {
    p = (async () => {
      const token = runToken();
      const collection = `Coverage gap ${token}`;
      const playbook = `Gap fail ${token}`;
      const pub = toolkit('publish_playbook', { yaml_text: failingPlaybookYaml(token) });
      expect(pub?.published, 'the failing scratch playbook is published').toBeTruthy();
      trackOnce(ctx, FSR_WORKFLOW_KIND, String(pub?.on_box?.[0]?.uuid ?? ''), playbook);
      trackOnce(ctx, FSR_COLLECTION_KIND, String(pub?.result?.collection_uuid ?? ''), collection);
      const alertId = await seedAlert(ctx, 'gap-fail', 'Gap failed run: enrichment source', {
        type: 'Malware', severity: 'Medium', source: 'EDR',
        description: 'A host reached a feed-flagged address. Enrichment for this alert is the step that failed on the last run.',
        sourceIp: '203.0.113.70',
      });
      const run = toolkit('run_playbook', { playbook, record: alertId, module: 'alerts', wait: true, timeout: 180 });
      expect(run?.status, 'the scratch run ends failed').toBe('failed');
      return { collection, playbook, alertId };
    })();
    seededOnce.set('fail-run', p);
  }
  return p;
}

// ---- autonomy: an action an autonomy rule enforces by itself (the Monitor's Autonomy tab) ----------------------------
// The arrange is the connector's own operations: set_autonomy_policy (an enforce-mode rule for an external address),
// a seeded alert, and auto_triage (the unattended triage that the on-create playbook runs). The rule acts with no
// person in the loop, so the block lands on the FortiGate and the Monitor lists it with its Undo. Teardown writes the
// prior policy back and lifts the block (both through the scratch ledger, read back).
// A real, intel-flagged public address (VirusTotal and FortiGuard both rate it malicious), so the triage reaches a true
// positive on its own evidence and the enforce rule blocks it. The lab FortiGate lifts it at teardown.
export const AUTONOMY_IP = '45.155.205.233';
export const AUTONOMY_RULE_ID = 'docubot-block-external-ip';
const AUTONOMY_CONNECTOR = 'connector-fsr-agentic-assistant';
const AUTONOMY_ALERT = 'Autonomy lab - beaconing to an external address';

/** The autonomy policy as the connector reads it (get_autonomy_policy). */
export function readAutonomyPolicy(): { rules?: Array<{ id?: string }>; [k: string]: unknown } | null {
  const out = toolkit('run_connector_operation', { connector: AUTONOMY_CONNECTOR, operation: 'get_autonomy_policy', params: {} });
  const data = out.data;
  expect(jsonField(data, 'ok'), `the connector reads its autonomy policy: ${JSON.stringify(jsonField(data, 'error') ?? data).slice(0, 300)}`).toBe(true);
  return (jsonField(data, 'policy') ?? null) as { rules?: Array<{ id?: string }> } | null;   // null: no policy saved on this box yet
}

/** What teardown writes back when the box had no policy: one that is off and has no rules. */
const NO_POLICY = { version: 1, enabled: false, mode: 'shadow', rules: [] };

/**
 * The auto_triage result as one line: the verdict's disposition, confidence and summary, the connector's reasons
 * (why: no_verdict, needs_review, awaiting_approval, ...) and the stop reason. Read from the op's own result fields
 * (ops_autonomy.auto_triage returns verdict and why), never inferred from the block.
 */
export function describeTriage(triData: unknown): string {
  const d: JsonObject = isJsonObject(triData) ? triData : {};
  if (d.skipped) return `skipped (${String(d.skipped)})`;
  const v = jsonField(d, 'verdict') ?? null;
  const disposition = jsonField(v, 'disposition') ?? 'none';
  const conf = jsonField(v, 'confidence');
  const confidence = typeof conf === 'number' ? conf.toFixed(2) : 'n/a';
  const reasons = jsonField(d, 'why');
  const why = Array.isArray(reasons) && reasons.length ? reasons.join(',') : 'none';
  const sum = jsonField(v, 'summary');
  const summary = sum ? String(sum).slice(0, 160) : '';
  return `disposition=${disposition} confidence=${confidence} reason=${why} stop=${jsonField(d, 'stop_reason') ?? 'n/a'}${summary ? ` summary="${summary}"` : ''}`;
}

/** The one enforce-mode rule the run needs: a true-positive verdict on an external address blocks it on the FortiGate. */
export function enforcedBlockPolicy(): Record<string, unknown> {
  return {
    version: 1,
    enabled: true,
    mode: 'enforce',
    rules: [{
      id: AUTONOMY_RULE_ID,
      action: { connector: 'fortigate-firewall', op: 'block_ip_new' },
      when: {
        verdict: { disposition: ['true_positive'], min_confidence: 0.0 },
        target: { kind: 'ip', external_only: true },
      },
      undo: { connector: 'fortigate-firewall', op: 'unblock_ip' },
    }],
  };
}

/**
 * Arrange an action that an autonomy rule enforces on its own. Once per run: the prior policy is tracked first (teardown
 * restores it), the enforce-mode rule is saved, an alert for the address is seeded and triaged unattended, and the block
 * is awaited on the FortiGate ban list. Spends FortiAI tokens (the triage writes the verdict the rule reads).
 * Returns the seeded alert's id.
 */
export function arrangeEnforcedBlock(ctx: StepCtx): Promise<string> {
  let p = seededOnce.get('autonomy-block') as Promise<string> | undefined;
  if (!p) {
    p = (async () => {
      // Preflight: the FortiGate ban list must be readable through the default configuration before any policy is
      // saved. A gate the box cannot reach (connector op refused or timed out) fails here with the connector's message,
      // instead of after a 300 s wait that reads as "the rule did not block the address".
      fortigateBanState(AUTONOMY_IP, { config: fgtConfig() });
      const prior = readAutonomyPolicy();
      ctx.scratch.track({ kind: FSR_AUTONOMY_POLICY_KIND, id: JSON.stringify(prior ?? NO_POLICY), label: AUTONOMY_RULE_ID });
      // The connector refuses a policy edit until its reviewer_roles are set, and then takes it only from a reviewer;
      // the refusal rides inside the result, so read it and fail with the connector's own words. The lab's autonomy-policy
      // verb sets reviewer_roles (idempotent); the arrange runs it here so the step does not depend on an earlier prepare.
      labSeed('autonomy-policy');
      const set = toolkit('run_connector_operation', { connector: AUTONOMY_CONNECTOR, operation: 'set_autonomy_policy', params: { policy: enforcedBlockPolicy() } });
      const setData = set.data;
      expect(jsonField(setData, 'ok'), `set_autonomy_policy refused: ${JSON.stringify(jsonField(setData, 'error') ?? setData).slice(0, 400)}`).toBe(true);
      expect((readAutonomyPolicy()?.rules ?? []).some((r) => r.id === AUTONOMY_RULE_ID), 'the enforce-mode rule is saved').toBeTruthy();
      // A triage turn can end without a delivered verdict: the connector's coverage gate refuses a verdict while a lead the
      // turn revealed is unsearched (`open_lead_unsearched`), the model may then stage the block anyway, and the enforce rule
      // rightly reads "no verdict was delivered before the action". That is the model's turn, not the rule, so the arrange
      // re-runs the triage on a fresh seeded alert (each one tracked for teardown) and waits per attempt, instead of 300 s
      // on one turn that can never block.
      let alertId = '';
      let triage = 'n/a';
      for (let attempt = 1; attempt <= AUTONOMY_TRIAGE_ATTEMPTS; attempt++) {
        alertId = await seedFreshAlert(ctx, `autonomy-alert-${attempt}`, AUTONOMY_ALERT, {
          type: 'Malware', severity: 'High', source: 'Firewall', sourceIp: AUTONOMY_IP,
          description: `Hourly HTTPS beacons from web-server-01 to ${AUTONOMY_IP} since 02:00 UTC. Regular interval, low data volume.`,
        });
        // auto_triage takes the record's IRI (/api/3/alerts/<uuid>); a bare uuid is refused inside the result (bad_iri),
        // which left the step waiting 300 s for a block that could never come. Read the result and fail with its words.
        const iri = alertId.startsWith('/api/') ? alertId : `/api/3/alerts/${alertId}`;
        const tri = toolkit('run_connector_operation', { connector: AUTONOMY_CONNECTOR, operation: 'auto_triage', params: { record: iri } });
        const triData = tri.data;
        expect(jsonField(triData, 'ok') !== false, `auto_triage refused: ${JSON.stringify(jsonField(triData, 'error') ?? triData).slice(0, 400)}`).toBe(true);
        // The verdict the enforce rule reads (disposition must be true_positive): logged to the run and carried into the
        // failure message, so a block that never comes says what the triage decided.
        triage = describeTriage(triData);
        console.log(`[autonomy] attempt ${attempt} auto_triage verdict: ${triage}`);
        trackOnce(ctx, FSR_FORTIGATE_BLOCK_KIND, `${fgtConfig()}|${AUTONOMY_IP}`, AUTONOMY_IP);
        if (await waitBan(AUTONOMY_IP, 'present', { config: fgtConfig(), seconds: AUTONOMY_ATTEMPT_WINDOW_S })) return alertId;
      }
      expect(false, `the enforced rule blocked the address on the FortiGate in ${AUTONOMY_TRIAGE_ATTEMPTS} triage turns (last auto_triage: ${triage})`).toBe(true);
      return alertId;
    })();
    seededOnce.set('autonomy-block', p);
  }
  return p;
}
