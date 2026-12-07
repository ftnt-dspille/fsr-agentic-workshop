// Chapter 3 - picture gaps for the Agentic Assistant: a scheduled hunt that has run, a failed-run diagnosis, and the
// connector configuration with every secret and address masked. Each step opens what it needs (DOCUBOT_ONLY_STEPS runs
// any one alone); the hunt is created by the first hunt step that finds it missing and deleted by the last one.
//
// Env (the caller names the scratch objects): GAP_TOKEN (the hunt's name suffix), GAP_CASE_ID (the case the hunt opened,
// read from the hunt row), GAP_FAIL_PLAYBOOK / GAP_FAIL_COLLECTION (a failing scratch playbook), GAP_CONNECTOR_LABEL and
// GAP_CONFIG_NAME (the connector and configuration to show; defaults are the lab's).
//
//   DOCUBOT_TARGET=<repo> DOCUBOT_SPEND_AI=1 GAP_TOKEN=<token> make chapter CHAPTER=03-investigation-insights
import { chapter, env, expect, fortisoarPolicy, pollUntil, skipStep, type StepCtx } from 'docubot';
import {
  askAgenticAssistant, createHunt, deleteHunt, fortisoar, huntRow, maskConfigSecrets, monitorRoot, newAgenticConversation, openAgentic, openConnector, openConnectorTab, openPlaybook, openRecord, readHunt, revealConfigField, runHuntNow, scrollAgenticTranscript, selectConfig, waitForRecordSettled, type FortisoarSession,
} from 'docubot/products/fortisoar';
import { feedOf, monitorAt, shownShot } from '../lib/assistantChapter';

const TOKEN = env.value('GAP_TOKEN', '');
const HUNT_NAME = `Gap hunt - repeat beacons (${TOKEN})`;
const HUNT_SCHEDULE = 'Every day at 06:00';
const HUNT_QUESTION = 'Is any internal server beaconing on a fixed interval to 203.0.113.99? Check the open alerts and the logs for repeat connections.';
const CONNECTOR = env.value('GAP_CONNECTOR_LABEL', 'FSR Agentic Assistant');
const CONFIG = env.value('GAP_CONFIG_NAME', 'fsrpb-live');
const origin = (s: FortisoarSession): string => s.base();

/** The scratch hunt exists on the Monitor's Scheduled hunts tab (created when it is missing). */
async function ensureHunt(soar: FortisoarSession): Promise<void> {
  await monitorAt(soar, origin(soar), 'hunts');
  if (await soar.ui.agenticAssistantMonitor.huntRow(HUNT_NAME).isVisible().catch(() => false)) return;
  await soar.ui.agenticAssistantMonitor.createHunt({ name: HUNT_NAME, schedule: HUNT_SCHEDULE, question: HUNT_QUESTION });
}

/** Open the connector's Configurations tab on the named configuration (a picture of its fields, not a save). */
async function openConfig(soar: FortisoarSession): Promise<void> {
  await soar.ui.contentHub.openConnector(CONNECTOR);
  await soar.ui.contentHub.openConnectorTab('Configurations');
  expect(await soar.ui.contentHub.selectConfig(CONFIG), `the configuration ${CONFIG} is listed`).toBeTruthy();
}

export default chapter('03-assistants-gaps', {
  devices: ['soar'],
  policy: fortisoarPolicy,
  steps: {
    // ---- C: a scheduled hunt that has run --------------------------------------------------------------------------
    'fsj03-41-gap-c-hunt-created': async (ctx: StepCtx) => {
      if (!TOKEN) return skipStep('fsj03-41-gap-c-hunt-created', 'set GAP_TOKEN to name the scratch hunt');
      const soar = await ctx.open(fortisoar, 'soar');
      await ensureHunt(soar);
      await shownShot(soar, 'fsj03-41-gap-c-hunt-created', soar.ui.agenticAssistantMonitor.monitorRoot());
    },

    'fsj03-42-gap-c-hunt-ran': {
      spend: 'ai',
      run: async (ctx: StepCtx) => {
        if (!TOKEN) return skipStep('fsj03-42-gap-c-hunt-ran', 'set GAP_TOKEN to name the scratch hunt');
        const soar = await ctx.open(fortisoar, 'soar');
        await ensureHunt(soar);
        await monitorAt(soar, origin(soar), 'hunts');
        await soar.ui.agenticAssistantMonitor.runHuntNow(HUNT_NAME);
        // The run goes through the scheduler: reload the list until the row reports an outcome.
        const done = await pollUntil('the hunt reports its last run', async () => {
          await monitorAt(soar, origin(soar), 'queue');
          const h = await soar.ui.agenticAssistantMonitor.readHunt(HUNT_NAME);
          return h.outcome && h.outcome !== '-' ? h : false;
        }, { timeoutMs: 12 * 60_000, intervalMs: 10_000 });
        console.log(`HUNT_RESULT outcome=${done.outcome} case=${done.hasCase} last=${done.last}`);
        await soar.ui.agenticAssistantMonitor.huntRow(HUNT_NAME).scrollIntoViewIfNeeded();
        await shownShot(soar, 'fsj03-42-gap-c-hunt-ran', soar.ui.agenticAssistantMonitor.monitorRoot());
      },
    },

    'fsj03-43-gap-c-case': async (ctx: StepCtx) => {
      // The hunt's case is a FortiSOAR alert, not an auto-triage session: the Monitor's Cases queue does not list it.
      const caseId = env.value('GAP_CASE_ID', '');
      if (!caseId) return skipStep('fsj03-43-gap-c-case', 'set GAP_CASE_ID to the case the hunt opened (read from the hunt row)');
      const soar = await ctx.open(fortisoar, 'soar');
      await soar.ui.modules.openRecord('alerts', caseId, { tab: 'Alert Details' });
      await soar.ui.modules.waitForRecordSettled();
      await shownShot(soar, 'fsj03-43-gap-c-case');
    },

    'fsj03-44-gap-c-hunt-deleted': async (ctx: StepCtx) => {
      if (!TOKEN) return skipStep('fsj03-44-gap-c-hunt-deleted', 'set GAP_TOKEN to name the scratch hunt');
      const soar = await ctx.open(fortisoar, 'soar');
      await monitorAt(soar, origin(soar), 'hunts');
      // deleteHunt returns once the row is gone from the reloaded list: that is the read-back.
      if (await soar.ui.agenticAssistantMonitor.huntRow(HUNT_NAME).isVisible().catch(() => false)) await soar.ui.agenticAssistantMonitor.deleteHunt(HUNT_NAME);
    },

    // ---- D: why did this run fail -----------------------------------------------------------------------------------
    'fsj03-45-gap-d-diagnosis': {
      spend: 'ai',
      run: async (ctx: StepCtx) => {
        const playbook = env.value('GAP_FAIL_PLAYBOOK', '');
        const collection = env.value('GAP_FAIL_COLLECTION', '');
        if (!playbook || !collection) return skipStep('fsj03-45-gap-d-diagnosis', 'set GAP_FAIL_PLAYBOOK and GAP_FAIL_COLLECTION to a failing scratch playbook');
        const soar = await ctx.open(fortisoar, 'soar');
        await soar.ui.designer.openPlaybook({ collectionName: collection, playbookName: playbook });
        await soar.ui.agenticAssistant.openAgentic();
        await soar.ui.agenticAssistantRecord.newAgenticConversation();
        await soar.ui.agenticAssistantRecord.askAgenticAssistant(feedOf(soar), 'Why did this run fail?');
        await soar.ui.agenticAssistantRecord.scrollAgenticTranscript('top');
        await shownShot(soar, 'fsj03-45-gap-d-diagnosis');
      },
    },

    // ---- G: the connector configuration, every secret and address masked (display only, nothing is saved) -------------
    'fsj03-48-gap-g-connector-config': async (ctx: StepCtx) => {
      const soar = await ctx.open(fortisoar, 'soar');
      await openConfig(soar);
      await soar.ui.contentHub.maskConfigSecrets();
      await shownShot(soar, 'fsj03-48-gap-g-connector-config');
    },

    'fsj03-49-gap-g-redaction': async (ctx: StepCtx) => {
      const soar = await ctx.open(fortisoar, 'soar');
      await openConfig(soar);
      await soar.ui.contentHub.maskConfigSecrets();
      await soar.ui.contentHub.revealConfigField('Model Provider Redaction:');
      await shownShot(soar, 'fsj03-49-gap-g-redaction');
    },
  },
});
