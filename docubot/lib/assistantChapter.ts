// Chapter 3 shared flows (the Agentic Assistant family). The chapter 3 specs each open what their step needs through
// these, so DOCUBOT_ONLY_STEPS=<id> runs one beat alone: a beat that depends on earlier state arranges it here first
// instead of assuming the earlier step ran. Selectors and waits live in the kit's fsr-ui driver, not in this file.
import { env, expect, type StepCtx } from 'docubot';
import {
  askAgenticAssistant, askUntilStaged, decideAgenticCard, fillStagedCardBlanks, findAlert, fortigateBanState, waitForFortigateBan, labSeed, newAgenticConversation, openAgenticAssistant, openMonitor, openMonitorTab, pendingActionCard, pendingDecisions, chatComposerOpen, waitForChatIdle, waitForPlaybookOffer, pressBuildFromTriage, playbookOfferAccept, undoableDecisions, cannotUndoRows, waitForIndicatorsExtracted, tapChatFeed, type ChatFeed, type MonitorTab, FSR_WORKFLOW_KIND, type FortisoarSession,
} from 'docubot/products/fortisoar';

/** The FortiGate block the approve lab stages: a documentation-range address, so it may appear on a picture. */
export const CONTAINMENT_IP = '203.0.113.99';
/** The FortiGate connector configuration the block runs on (the lab's; override with DOCUBOT_FGT_CONFIG). */
export const FGT_CONFIG = env.value('DOCUBOT_FGT_CONFIG', 'Enterprise_Core');
/** The lab alert every chat beat opens on (the lab's beaconing demo). */
export const LAB_ALERT = /Agent Lab - beaconing from web-server-01/i;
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
    const alert = await soar.findAlert(LAB_ALERT, { search: 'Agent Lab - beaconing', oldest: true });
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
  if (fortigateBanState(CONTAINMENT_IP, { config: FGT_CONFIG, mode: 'clear' }) === 'present') return 'busy';
  await openChatOn(soar, origin, alertId);
  await soar.ui.agenticAssistantRecord.newAgenticConversation();
  await soar.ui.agenticAssistantRecord.askAgenticAssistant(feed, TRIAGE_PROMPT);
  const staged = await soar.ui.agenticAssistantRecord.askUntilStaged(feed, CONTAIN_PROMPT, CONTAIN_NUDGES);
  if (!staged) return 'not-staged';
  // Approving the wrong action would be a real incident: assert the operation before the click.
  const card = await soar.ui.agenticAssistantRecord.pendingActionCard();
  expect(card?.operation, 'the staged action is the FortiGate block').toBe('fortigate-firewall.block_ip_new');
  await soar.ui.agenticAssistantRecord.decideAgenticCard(feed, 'approve', { onCard });
  expect(await waitForFortigateBan(CONTAINMENT_IP, 'present', { config: FGT_CONFIG }), 'the approved block reached the FortiGate ban list').toBeTruthy();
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
