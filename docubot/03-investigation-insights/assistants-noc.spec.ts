// Chapter 3 - the Agentic Assistant on a network problem (the NOC use case): a branch VPN tunnel is down and has flapped
// six times today with 42 users offline. Every step opens what it needs (DOCUBOT_ONLY_STEPS runs any one alone).
//
// The scratch alert is made before the run (its name carries NOC_TOKEN) and is not removed by this spec: it is the
// network lab's seeded alert. The assistant is never asked to change the gate; any card it proposes is declined here.
//
//   DOCUBOT_TARGET=<repo> DOCUBOT_SPEND_AI=1 NOC_TOKEN=<token> \
//     make chapter CHAPTER=03-investigation-insights
import { chapter, env, expect, fortisoarPolicy, skipStep, type StepCtx } from 'docubot';
import {
  apiViaApp, ASSISTANTS, askAgenticAssistant, assistantLauncher, declineAllPending, expandToolRow, fortisoar, lastToolRow,
  newAgenticConversation, openRecord, scrollAgenticTranscript, waitForAssistantLaunchers, waitForRecordSettled, agenticWidget,
  type FortisoarSession,
} from 'docubot/products/fortisoar';
import { feedOf, openChatOn, shownShot } from '../lib/assistantChapter';

const TOKEN = env.value('NOC_TOKEN', '');
const origin = (s: FortisoarSession): string => new URL(s.page.url()).origin;

/** The seeded network alert, by its token. */
async function nocAlertId(soar: FortisoarSession): Promise<string> {
  const r = await apiViaApp<{ 'hydra:member'?: Array<{ uuid?: string; name?: string }> } | null>(
    soar.page, 'GET', `/api/3/alerts?$limit=10&$orderby=-createDate&$search=${encodeURIComponent(TOKEN)}`);
  const hit = (r?.['hydra:member'] || []).find((a) => String(a.name).includes(TOKEN));
  expect(hit, 'the scratch network alert').toBeTruthy();
  return String(hit!.uuid);
}

/** The investigation the NOC beats read: asked once in a fresh conversation (arranged when a beat runs alone). */
async function investigate(soar: FortisoarSession, id: string): Promise<void> {
  await openChatOn(soar, origin(soar), id);
  await newAgenticConversation(soar.page);
  await askAgenticAssistant(soar.page, feedOf(soar), 'Why is the branch tunnel flapping?');
  await declineAllPending(soar.page, feedOf(soar));
}

export default chapter('03-assistants-noc', {
  devices: ['soar'],
  policy: fortisoarPolicy,
  steps: {
    'fsj04-01-noc-alert-record': async (ctx: StepCtx) => {
      if (!TOKEN) return skipStep('fsj04-01-noc-alert-record', 'set NOC_TOKEN to the seeded network alert');
      const soar = await ctx.open(fortisoar, 'soar');
      await openRecord(soar.page, 'alerts', await nocAlertId(soar), { tab: 'Alert Details' });
      await waitForRecordSettled(soar.page);
      await waitForAssistantLaunchers(soar.page);
      await assistantLauncher(soar.page, ASSISTANTS.agentic).hover();
      await shownShot(soar, 'fsj04-01-noc-alert-record');
    },

    'fsj04-02-noc-investigation': {
      spend: 'ai',
      run: async (ctx: StepCtx) => {
        if (!TOKEN) return skipStep('fsj04-02-noc-investigation', 'set NOC_TOKEN to the seeded network alert');
        const soar = await ctx.open(fortisoar, 'soar');
        await investigate(soar, await nocAlertId(soar));
        await scrollAgenticTranscript(soar.page, 'top');
        await shownShot(soar, 'fsj04-02-noc-investigation', agenticWidget(soar.page));
      },
    },

    'fsj04-03-noc-tool-row-open': {
      spend: 'ai',
      run: async (ctx: StepCtx) => {
        if (!TOKEN) return skipStep('fsj04-03-noc-tool-row-open', 'set NOC_TOKEN to the seeded network alert');
        const soar = await ctx.open(fortisoar, 'soar');
        // Arranged: the investigation's tool calls are what this beat opens.
        if (!(await lastToolRow(soar.page, /./))) await investigate(soar, await nocAlertId(soar));
        // The firewall's row when the investigation called it, else the last row it made.
        const opened = (await expandToolRow(soar.page, /FortiGate|firewall/i)) || (await expandToolRow(soar.page, /./));
        expect(opened, 'the investigation called at least one tool').toBeTruthy();
        await shownShot(soar, 'fsj04-03-noc-tool-row-open', agenticWidget(soar.page));
      },
    },

    'fsj04-04-noc-handover': {
      spend: 'ai',
      run: async (ctx: StepCtx) => {
        if (!TOKEN) return skipStep('fsj04-04-noc-handover', 'set NOC_TOKEN to the seeded network alert');
        const soar = await ctx.open(fortisoar, 'soar');
        await openChatOn(soar, origin(soar), await nocAlertId(soar));
        await askAgenticAssistant(soar.page, feedOf(soar), 'Is it the link or the configuration? Write me the handover for the next shift.');
        await declineAllPending(soar.page, feedOf(soar));
        await scrollAgenticTranscript(soar.page, 'bottom');
        await shownShot(soar, 'fsj04-04-noc-handover', agenticWidget(soar.page));
      },
    },
  },
});
