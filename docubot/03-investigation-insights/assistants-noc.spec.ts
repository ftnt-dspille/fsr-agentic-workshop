// Chapter 3 - the Agentic Assistant on a network problem (the NOC use case): a branch VPN tunnel is down and has flapped
// six times today with 42 users offline. Every step opens what it needs (DOCUBOT_ONLY_STEPS runs any one alone).
//
// The scratch alert is created by the first beat that needs it (toolkit create_record, named with this run's token),
// tracked on the run's ledger at creation, and deleted at teardown with a read-back. The assistant is never asked to
// change the gate; any card it proposes is declined here.
//
//   DOCUBOT_TARGET=<repo> DOCUBOT_SPEND_AI=1 \
//     make chapter CHAPTER=03-investigation-insights
import { chapter, expect, fortisoarPolicy, skipStep, type StepCtx } from 'docubot';
import {
  ASSISTANTS, askAgenticAssistant, assistantLauncher, declineAllPending, expandToolRow, fortisoar, lastToolRow, newAgenticConversation, openRecord, scrollAgenticTranscript, waitForAssistantLaunchers, waitForRecordSettled, agenticWidget, type FortisoarSession,
} from 'docubot/products/fortisoar';
import { feedOf, openChatOn, seedAlert, shownShot } from '../lib/assistantChapter';

const origin = (s: FortisoarSession): string => s.base();

/** The network alert this run seeds: a branch tunnel that keeps flapping (created once, tracked on the ledger). */
function nocAlertId(ctx: StepCtx): Promise<string> {
  return seedAlert(ctx, 'noc', 'Branch VPN tunnel down: flapping, 42 users offline', {
    type: 'Denial of Service', severity: 'High', source: 'Firewall',
    description: 'Branch VPN tunnel to the head office has gone down and come back six times today. 42 users at the branch are offline while it is down. No change window is open for the branch.',
    sourceIp: '203.0.113.60',
  });
}

/** The investigation the NOC beats read: asked once in a fresh conversation (arranged when a beat runs alone). */
async function investigate(soar: FortisoarSession, id: string): Promise<void> {
  await openChatOn(soar, origin(soar), id);
  await soar.ui.agenticAssistantRecord.newAgenticConversation();
  await soar.ui.agenticAssistantRecord.askAgenticAssistant(feedOf(soar), 'Why is the branch tunnel flapping?');
  await soar.ui.agenticAssistantRecord.declineAllPending(feedOf(soar));
}

export default chapter('03-assistants-noc', {
  devices: ['soar'],
  scratch: ['alerts'],
  policy: fortisoarPolicy,
  steps: {
    'fsj04-01-noc-alert-record': async (ctx: StepCtx) => {
      const soar = await ctx.open(fortisoar, 'soar');
      await soar.ui.modules.openRecord('alerts', await nocAlertId(ctx), { tab: 'Alert Details' });
      await soar.ui.modules.waitForRecordSettled();
      await soar.ui.agenticAssistantRecord.waitForAssistantLaunchers();
      await soar.ui.agenticAssistantRecord.assistantLauncher(ASSISTANTS.agentic).hover();
      await shownShot(soar, 'fsj04-01-noc-alert-record');
    },

    'fsj04-02-noc-investigation': {
      spend: 'ai',
      run: async (ctx: StepCtx) => {
        const soar = await ctx.open(fortisoar, 'soar');
        await investigate(soar, await nocAlertId(ctx));
        await soar.ui.agenticAssistantRecord.scrollAgenticTranscript('top');
        await shownShot(soar, 'fsj04-02-noc-investigation', soar.ui.agenticAssistantRecord.agenticWidget());
      },
    },

    'fsj04-03-noc-tool-row-open': {
      spend: 'ai',
      run: async (ctx: StepCtx) => {
        const soar = await ctx.open(fortisoar, 'soar');
        // Arranged: the investigation's tool calls are what this beat opens.
        if (!(await soar.ui.agenticAssistantRecord.lastToolRow(/./))) await investigate(soar, await nocAlertId(ctx));
        // The firewall's row when the investigation called it, else the last row it made.
        const opened = (await soar.ui.agenticAssistantRecord.expandToolRow(/FortiGate|firewall/i)) || (await soar.ui.agenticAssistantRecord.expandToolRow(/./));
        expect(opened, 'the investigation called at least one tool').toBeTruthy();
        await shownShot(soar, 'fsj04-03-noc-tool-row-open', soar.ui.agenticAssistantRecord.agenticWidget());
      },
    },

    'fsj04-04-noc-handover': {
      spend: 'ai',
      run: async (ctx: StepCtx) => {
        const soar = await ctx.open(fortisoar, 'soar');
        await openChatOn(soar, origin(soar), await nocAlertId(ctx));
        await soar.ui.agenticAssistantRecord.askAgenticAssistant(feedOf(soar), 'Is it the link or the configuration? Write me the handover for the next shift.');
        await soar.ui.agenticAssistantRecord.declineAllPending(feedOf(soar));
        await soar.ui.agenticAssistantRecord.scrollAgenticTranscript('bottom');
        await shownShot(soar, 'fsj04-04-noc-handover', soar.ui.agenticAssistantRecord.agenticWidget());
      },
    },
  },
});
