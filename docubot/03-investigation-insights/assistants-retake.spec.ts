import { OPERATOR_EMAIL_RE } from 'docubot';
// Chapter 3 - re-take of the Agentic Assistant and Monitor pictures on the current
// widget builds (assistant 1.4.x, monitor 1.1.x). Each step writes one picture the
// widget docs and decks use. Chat steps spend model turns and run only with SPEND_AI=1;
// the containment request is always REJECTED and the persona offer is always DECLINED.
//
//   DOCUBOT_TARGET=<repo> node_modules/.bin/playwright test --config=playwright.config.ts \
//     03-investigation-insights/assistants-retake
import { expect, test, skipStep } from 'docubot';
import {
  apiViaApp, askAgenticAssistant, closeAgenticAssistant, decideAgenticCard, findAlert, newAgenticConversation,
  openMonitor, openMonitorTab, openAgenticAssistant, openPlaybook, openAgentic, pendingDecisions, tapChatFeed,
  verdictCards, waitForIndicatorsExtracted, waitForRecordSettled,
} from 'docubot/products/fortisoar';
import { anyStepSelected, shouldRunStep, SCRUB } from 'docubot';

test.describe.configure({ mode: 'serial' });

const SPEND = process.env.DOCUBOT_SPEND_AI === '1' || process.env.SPEND_AI === '1';
// One content policy for the whole run: dates are content; emails on the page are box data and are masked.
const POLICY = { ...SCRUB.dates };
const MASK_EMAILS = [OPERATOR_EMAIL_RE];

const STEPS = [
  'fsa03-61-chat-quick-actions',
  'fsa03-62-persona-builder',
  'fsa03-63-chat-triage-full-turn',
  'fsa03-64-chat-approval-request',
  'fsa03-65-designer-quick-actions',
  'fsa03-66-monitor-cases',
  'fsa03-67-monitor-overview',
  'fsa03-68-monitor-pending',
  'fsa03-69-monitor-sessions',
  'fsa03-70-monitor-scheduled',
  'fsa03-71-monitor-hunts',
  'fsa03-72-monitor-audit',
  'fsa03-73-monitor-autonomy',
  'fsa03-74-monitor-policy-editor',
  'fsa03-75-monitor-shift-summary',
] as const;

test('chapter 3 - assistant and monitor re-take', async ({ gui, capture }) => {
  test.setTimeout(40 * 60 * 1000);
  if (!anyStepSelected([...STEPS])) return;
  const soar = await gui('soar');
  const origin = new URL(soar.url()).origin;
  const feed = tapChatFeed(soar);
  // Any IPv4 on screen outside the documentation ranges is shown under a documentation address (display only).
  const DOC_IP = /^(192\.0\.2|198\.51\.100|203\.0\.113|10\.254\.254)\./;
  const ipMap = async (target?: ReturnType<typeof soar.locator>): Promise<Record<string, string>> => {
    const text = await (target ?? soar.locator('body')).innerText().catch(() => '');
    const out: Record<string, string> = {};
    for (const ip of new Set(text.match(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g) ?? [])) {
      if (!DOC_IP.test(ip)) out[ip] = `203.0.113.${10 + Object.keys(out).length}`;
    }
    return out;
  };
  const shot = async (id: string, target?: ReturnType<typeof soar.locator>) =>
    capture.shot(soar, id, { ...POLICY, maskText: MASK_EMAILS, showAs: await ipMap(target), ...(target ? { target } : {}) });
  // A long table is shown by its first rows only (display only), so the picture fits one screen.
  const trimRows = (testid: string, keep: number) => soar.locator(`[data-testid="${testid}"]`).evaluateAll(
    (els, k) => els.forEach((e, i) => { if (i >= (k as number)) (e as HTMLElement).style.display = 'none'; }), keep);
  const widgetRoot = () => soar.locator('.fsr-pb-widget:visible').first();
  const monitorRoot = () => soar.locator('.soc-monitor:visible').first();

  const needsAlert = STEPS.slice(0, 4).some((s) => shouldRunStep(s));
  let alertId = '';
  if (needsAlert) {
    const alert = await findAlert(soar, /Agent Lab - beaconing from web-server-01/i, { search: 'Agent Lab - beaconing', oldest: true });
    expect(alert, 'the lab alert to open the assistant on').toBeTruthy();
    alertId = alert!.id;
    await waitForIndicatorsExtracted(soar, alertId);
  }

  if (shouldRunStep('fsa03-61-chat-quick-actions')) await test.step('fsa03-61-chat-quick-actions', async () => {
    await openAgenticAssistant(soar, origin, 'alerts', alertId);
    await newAgenticConversation(soar);
    await soar.locator('[data-testid="quick-actions"]:visible').waitFor({ state: 'visible', timeout: 30_000 });
    await shot('fsa03-61-chat-quick-actions', widgetRoot());
  });

  if (shouldRunStep('fsa03-62-persona-builder')) await test.step('fsa03-62-persona-builder', async () => {
    if (!SPEND) { skipStep('fsa03-62-persona-builder', 'set SPEND_AI=1 to spend a model turn'); return; }
    if (!(await soar.locator('[data-testid="chat-input"]').isVisible().catch(() => false))) {
      await openAgenticAssistant(soar, origin, 'alerts', alertId);
    }
    await newAgenticConversation(soar);
    await soar.locator('[data-testid="quick-action-author_persona"]:visible').click();
    const offer = soar.locator('[data-testid^="persona-offer-greeting-"]:visible').first();
    await offer.waitFor({ state: 'visible', timeout: 4 * 60_000 });
    await soar.locator('[data-testid="typing-indicator"]').waitFor({ state: 'hidden', timeout: 30_000 }).catch(() => undefined);
    await offer.scrollIntoViewIfNeeded();
    await shot('fsa03-62-persona-builder', widgetRoot());
    // Decline: nothing is saved to the Key Store.
    await soar.locator('[data-testid^="persona-offer-decline-"]:visible').first().click();
    await soar.locator('[data-testid^="persona-offer-resolution-"]:visible').first().waitFor({ state: 'visible', timeout: 30_000 });
  });

  if (shouldRunStep('fsa03-63-chat-triage-full-turn')) await test.step('fsa03-63-chat-triage-full-turn', async () => {
    if (!SPEND) { skipStep('fsa03-63-chat-triage-full-turn', 'set SPEND_AI=1 to spend model turns'); return; }
    if (!(await soar.locator('[data-testid="chat-input"]').isVisible().catch(() => false))) {
      await openAgenticAssistant(soar, origin, 'alerts', alertId);
    }
    await newAgenticConversation(soar);
    await askAgenticAssistant(soar, feed, 'Triage this alert and give me a verdict.');
    expect((await verdictCards(soar)).length, 'a cited verdict card was drawn').toBeGreaterThan(0);
    await soar.locator('[data-testid="messages"]').evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await shot('fsa03-63-chat-triage-full-turn', widgetRoot());
  });

  if (shouldRunStep('fsa03-64-chat-approval-request')) await test.step('fsa03-64-chat-approval-request', async () => {
    if (!SPEND) { skipStep('fsa03-64-chat-approval-request', 'set SPEND_AI=1 to spend model turns'); return; }
    if (!(await soar.locator('[data-testid="chat-input"]').isVisible().catch(() => false))) {
      await openAgenticAssistant(soar, origin, 'alerts', alertId);
    }
    const before = await apiViaApp<{ 'hydra:member'?: unknown[] } | null>(soar, 'GET', '/api/3/threat_intel_feeds?$limit=1&$orderby=-createDate');
    const newestBefore = JSON.stringify(before?.['hydra:member']?.[0] || null);
    await askAgenticAssistant(soar, feed, 'Contain this: block the source IP of this alert.');
    if ((await pendingDecisions(soar)) === 0) await askAgenticAssistant(soar, feed, 'Go ahead.');
    if ((await pendingDecisions(soar)) === 0) {
      skipStep('fsa03-64-chat-approval-request', 'the assistant did not stage a write for approval on this turn (read the transcript)');
      return;
    }
    await decideAgenticCard(soar, feed, 'reject', {
      onCard: async () => { await shot('fsa03-64-chat-approval-request', widgetRoot()); },
    });
    const after = await apiViaApp<{ 'hydra:member'?: unknown[] } | null>(soar, 'GET', '/api/3/threat_intel_feeds?$limit=1&$orderby=-createDate');
    expect(JSON.stringify(after?.['hydra:member']?.[0] || null), 'a rejected card writes nothing').toBe(newestBefore);
    await closeAgenticAssistant(soar);
  });

  if (shouldRunStep('fsa03-65-designer-quick-actions')) await test.step('fsa03-65-designer-quick-actions', async () => {
    await openPlaybook(soar, { collectionName: 'Agent Lab', playbookName: 'Agent Lab Diagnose Practice' });
    await openAgentic(soar);
    const hideYaml = soar.getByRole('button', { name: 'Hide YAML' });
    if (await hideYaml.isVisible().catch(() => false)) await hideYaml.click();
    await soar.locator('[data-testid="playbook-quick-actions"]:visible').waitFor({ state: 'visible', timeout: 30_000 });
    await shot('fsa03-65-designer-quick-actions');
  });

  // ---- Monitor ------------------------------------------------------------
  const goMonitor = async () => { await openMonitor(soar, origin); };
  let monitorOpen = false;
  const withMonitor = async (id: string, tab: string, fn: () => Promise<void>) => {
    if (!shouldRunStep(id)) return;
    await test.step(id, async () => {
      if (!monitorOpen) { await soar.setViewportSize({ width: 1600, height: 1400 }); await goMonitor(); monitorOpen = true; }
      await soar.locator(`[data-testid="sm-tab-${tab}"]`).click();
      await fn();
    });
  };

  await withMonitor('fsa03-66-monitor-cases', 'queue', async () => {
    await soar.locator('[data-testid="sm-queue"], [data-testid="sm-queue-empty"], [data-testid="sm-queue-failed"]').first().waitFor({ state: 'visible', timeout: 60_000 });
    await soar.locator('[data-testid="sm-queue-loading"]').waitFor({ state: 'hidden', timeout: 30_000 }).catch(() => undefined);
    await shot('fsa03-66-monitor-cases', monitorRoot());
  });
  await withMonitor('fsa03-67-monitor-overview', 'overview', async () => {
    await soar.locator('[data-testid="sm-card-turns"]').waitFor({ state: 'visible', timeout: 30_000 });
    await shot('fsa03-67-monitor-overview', monitorRoot());
  });
  await withMonitor('fsa03-68-monitor-pending', 'pending', async () => {
    await openMonitorTab(soar, 'pending');
    await shot('fsa03-68-monitor-pending', monitorRoot());
  });
  await withMonitor('fsa03-69-monitor-sessions', 'sessions', async () => {
    await openMonitorTab(soar, 'sessions');
    await trimRows('sm-sessions-row', 6);
    await shot('fsa03-69-monitor-sessions', monitorRoot());
  });
  await withMonitor('fsa03-70-monitor-scheduled', 'scheduled', async () => {
    await openMonitorTab(soar, 'scheduled');
    await shot('fsa03-70-monitor-scheduled', monitorRoot());
  });
  await withMonitor('fsa03-71-monitor-hunts', 'hunts', async () => {
    await soar.locator('[data-testid="sm-hunts-table"], [data-testid="sm-hunts-empty"], [data-testid="sm-hunts-failed"]').first().waitFor({ state: 'visible', timeout: 60_000 });
    await shot('fsa03-71-monitor-hunts', monitorRoot());
  });
  await withMonitor('fsa03-72-monitor-audit', 'audit', async () => {
    await openMonitorTab(soar, 'audit');
    await trimRows('sm-audit-row', 8);
    await shot('fsa03-72-monitor-audit', monitorRoot());
  });
  await withMonitor('fsa03-73-monitor-autonomy', 'autonomy', async () => {
    await openMonitorTab(soar, 'autonomy');
    await trimRows('sm-autonomy-decision', 3);
    await shot('fsa03-73-monitor-autonomy', monitorRoot());
  });
  await withMonitor('fsa03-75-monitor-shift-summary', 'shift', async () => {
    await soar.locator('[data-testid="sm-shift"], [data-testid="sm-shift-failed"], [data-testid="sm-shift-loading"]').first().waitFor({ state: 'visible', timeout: 60_000 });
    await soar.locator('[data-testid="sm-shift-loading"]').waitFor({ state: 'hidden', timeout: 60_000 }).catch(() => undefined);
    await shot('fsa03-75-monitor-shift-summary', monitorRoot());
  });
  await withMonitor('fsa03-74-monitor-policy-editor', 'autonomy', async () => {
    await openMonitorTab(soar, 'autonomy');
    await soar.locator('[data-testid="sm-autonomy-edit"]').click();
    await soar.setViewportSize({ width: 1600, height: 2300 });
    await soar.locator('[data-testid="sm-autonomy-editor"]').waitFor({ state: 'visible', timeout: 30_000 });
    await shot('fsa03-74-monitor-policy-editor', monitorRoot());
    // Leave without saving: the policy is never changed by a capture.
    await soar.locator('[data-testid="sm-autonomy-cancel"]').click();
  });
});
