// Chapter 3 - picture gaps for the Agentic Assistant: a scheduled hunt that has run, a failed-run diagnosis, and the
// connector configuration with every secret and address masked. Each beat opens what it needs (DOCUBOT_ONLY_STEPS runs
// any one alone). The hunt is saved by the arrange (connector save_hunt, named with this run's token), tracked on the
// run's ledger, and read back; its case is the alert the hunt opened, tracked when the case is seen. Teardown removes
// the hunt, the case and every configuration this run made, with a read-back for each.
//
//   DOCUBOT_TARGET=<repo> DOCUBOT_SPEND_AI=1 make chapter CHAPTER=03-investigation-insights
import { chapter, expect, fortisoarPolicy, pollUntil, skipStep, type StepCtx } from 'docubot';
import { fortisoar, type FortisoarSession } from 'docubot/products/fortisoar';
import { mkdirSync, writeFileSync } from 'fs';
import { join } from 'path';
import { feedOf, huntCaseId, listHunts, monitorAt, seedFailingRun, seedHunt, shownShot, trackCase } from '../lib/assistantChapter';

const origin = (s: FortisoarSession): string => s.base();
const QUESTION = 'Is any internal server beaconing on a fixed interval to 203.0.113.99? Check the open alerts and the logs for repeat connections.';
const CONNECTOR = 'FSR Agentic Assistant';

/** The scratch hunt exists on the Monitor's Scheduled hunts tab (saved by the arrange when it is missing). */
async function ensureHunt(ctx: StepCtx, soar: FortisoarSession): Promise<string> {
  const name = await seedHunt(ctx, QUESTION);
  await monitorAt(soar, origin(soar), 'hunts');
  return name;
}

/** Open the connector's Configurations tab on the first configuration the connector lists (selected, not saved). */
async function openConfig(soar: FortisoarSession): Promise<string> {
  await soar.ui.contentHub.openConnector(CONNECTOR);
  await soar.ui.contentHub.openConnectorTab('Configurations');
  const [name] = await soar.ui.contentHub.configNames();
  expect(name, 'the connector lists a configuration to show').toBeTruthy();
  expect(await soar.ui.contentHub.selectConfig(name!), `the configuration ${name} is selected`).toBeTruthy();
  return name!;
}

export default chapter('03-assistants-gaps', {
  devices: ['soar'],
  scratch: ['alerts', 'hunts', 'workflows', 'collections'],
  policy: fortisoarPolicy,
  // The hunt step polls for the scheduler's outcome for up to 12 minutes; the default step budget (240s) cut it off.
  stepTimeoutMs: 15 * 60 * 1000,
  steps: {
    // ---- C: a scheduled hunt that has run --------------------------------------------------------------------------
    'fsj03-41-gap-c-hunt-created': async (ctx: StepCtx) => {
      const soar = await ctx.open(fortisoar, 'soar');
      await ensureHunt(ctx, soar);
      await shownShot(soar, 'fsj03-41-gap-c-hunt-created', soar.ui.agenticAssistantMonitor.monitorRoot());
    },

    'fsj03-42-gap-c-hunt-ran': {
      spend: 'ai',
      run: async (ctx: StepCtx) => {
        const soar = await ctx.open(fortisoar, 'soar');
        const name = await ensureHunt(ctx, soar);
        await soar.ui.agenticAssistantMonitor.runHuntNow(name);
        // The run goes through the scheduler: reload the list until the row reports an outcome.
        const done = await pollUntil('the hunt reports its last run', async () => {
          // The hunt's row (last run, outcome, summary) lives on the Scheduled hunts tab; the Queue tab has no hunt rows.
          await monitorAt(soar, origin(soar), 'hunts');
          const h = await soar.ui.agenticAssistantMonitor.readHunt(name);
          return h.outcome && h.outcome !== '-' ? h : false;
        }, {
          timeoutMs: 12 * 60_000, intervalMs: 10_000,
          // Timeout: keep the hunt record and the Monitor's queue state with the failure, so the cause is diagnosable from
          // the run's files (the wait used to end with a bare "not ready in 720 s" and no evidence).
          orElse: async () => {
            keepHuntEvidence('fsj03-42-gap-c-hunt-ran', name, { hunt: listHunts().find((x) => x.name === name) ?? null, all: listHunts() });
            throw new Error(`fsj03-42-gap-c-hunt-ran: the hunt "${name}" reported no outcome in 720 s (evidence kept under .docubot/failures/)`);
          },
        });
        console.log(`HUNT_RESULT outcome=${done.outcome} case=${done.hasCase} last=${done.last}`);
        await trackCase(ctx, name);
        await soar.ui.agenticAssistantMonitor.huntRow(name).scrollIntoViewIfNeeded();
        await shownShot(soar, 'fsj03-42-gap-c-hunt-ran', soar.ui.agenticAssistantMonitor.monitorRoot());
      },
    },

    'fsj03-43-gap-c-case': {
      spend: 'ai',
      run: async (ctx: StepCtx) => {
        const soar = await ctx.open(fortisoar, 'soar');
        // Arranged: the case the hunt opened. A run that starts here runs the hunt first (the case exists after a run).
        const name = await ensureHunt(ctx, soar);
        let caseId = await huntCaseId(name);
        if (!caseId) {
          await soar.ui.agenticAssistantMonitor.runHuntNow(name);
          await trackCase(ctx, name);
          caseId = await huntCaseId(name);
        }
        if (!caseId) return skipStep('fsj03-43-gap-c-case', 'the hunt did not open a case on this run (read the hunt outcome)');
        await soar.ui.modules.openRecord('alerts', caseId, { tab: 'Alert Details' });
        await soar.ui.modules.waitForRecordSettled();
        await shownShot(soar, 'fsj03-43-gap-c-case');
      },
    },

    'fsj03-44-gap-c-hunt-deleted': async (ctx: StepCtx) => {
      const soar = await ctx.open(fortisoar, 'soar');
      const name = await seedHunt(ctx, QUESTION);
      await monitorAt(soar, origin(soar), 'hunts');
      // deleteHunt returns once the row is gone from the reloaded list; the teardown reads the hunt back once more.
      if (await soar.ui.agenticAssistantMonitor.huntRow(name).isVisible().catch(() => false)) await soar.ui.agenticAssistantMonitor.deleteHunt(name);
    },

    // ---- D: why did this run fail -----------------------------------------------------------------------------------
    'fsj03-45-gap-d-diagnosis': {
      spend: 'ai',
      run: async (ctx: StepCtx) => {
        const soar = await ctx.open(fortisoar, 'soar');
        // Arranged: a scratch playbook whose run failed (published and run by this beat, tracked at creation).
        const failed = await seedFailingRun(ctx);
        await soar.ui.designer.openPlaybook({ collectionName: failed.collection, playbookName: failed.playbook });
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

/** A failure's evidence kept under <repo>/.docubot/failures/<step>.evidence.json (the repo root is two levels up). */
function keepHuntEvidence(step: string, hunt: string, evidence: unknown): void {
  const dir = join(__dirname, '..', '..', '.docubot', 'failures');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${step}.evidence.json`), JSON.stringify({ step, hunt, at: new Date().toISOString(), ...(evidence as object) }, null, 2));
}
