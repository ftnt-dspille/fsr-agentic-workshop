// Chapter 3, page 4 - chat with the assistants: the two chat surfaces FortiSOAR shows on a record, side by side.
//   - AI Assistant (built in, launcher "AI Assistant"): read-only Q&A about the page it is opened on.
//   - Agentic Assistant (launcher "Agentic Assistant"): conversational triage that ends in a verdict card, and that
//     parks any write on an approval card for the analyst.
//   - Agentic Assistant Monitor: the lead's dashboard over the Agentic Assistant.
//
// Spend gate: every chat turn spends FortiAI tokens (spend 'ai', DOCUBOT_SPEND_AI=1). The launcher, monitor and
// pending-tab steps spend nothing. The containment request in fsa03-23 is always REJECTED: a capture never changes the
// gate, and the step proves nothing was written. The approve lab (fsa03-25..27) asks the same thing in a fresh
// conversation, approves the FortiGate block card, reads the effect back from the gate's ban list (never off the chat)
// and undoes it from the Monitor. fsa03-26 and fsa03-27 arrange that block themselves when it is not there, so each
// step runs alone with DOCUBOT_ONLY_STEPS.
//
// The lab alert is seeded (idempotent) by the first step that needs it. The approve lab's block is the only write.
// Pictures that the widget docs use at widget scope (fsa03-63, fsa03-64) are taken in the same step as their turn.
//
//   DOCUBOT_TARGET=<repo> DOCUBOT_SPEND_AI=1 DOCUBOT_ONLY_STEPS=fsa03-25-agentic-assistant-approve \
//     make chapter CHAPTER=03-investigation-insights
import { chapter, expect, fortisoarPolicy, skipStep, type StepCtx } from 'docubot';
import {
  ASSISTANTS, askAgenticAssistant, askFortiSOARAssistant, askUntilStaged, assistantLauncher, closeAgenticAssistant,
  decideAgenticCard, fortisoar, newAgenticConversation, openAgenticAssistant, openMonitor, openMonitorTab, openRecord,
  scrollAgenticTranscript, undoableDecisions, undoEnforcedAction, verdictCards, waitForAssistantLaunchers, waitForFortigateBan,
  waitForRecordSettled, agenticWidget, type FortisoarSession,
} from 'docubot/products/fortisoar';
import {
  CONTAINMENT_IP, FGT_CONFIG, CONTAIN_PROMPT_BLOCK_LIST, approveContainment, ensureExecutedBlock, feedOf, labAlertId,
  newestThreatFeed, openChatOn, shownShot, TRIAGE_PROMPT,
} from '../lib/assistantChapter';

const origin = (s: FortisoarSession): string => new URL(s.page.url()).origin;

export default chapter('03-assistants', {
  devices: ['soar'],
  policy: fortisoarPolicy,
  steps: {
    'fsa03-20-assistant-launchers': async (ctx: StepCtx) => {
      const soar = await ctx.open(fortisoar, 'soar');
      const alertId = await labAlertId(soar);
      await openRecord(soar.page, 'alerts', alertId, { tab: 'Alert Details' });
      await waitForRecordSettled(soar.page);
      // Both launchers sit on the right edge of the record page and differ only by title.
      await waitForAssistantLaunchers(soar.page);
      await assistantLauncher(soar.page, ASSISTANTS.agentic).hover();
      await shownShot(soar, 'fsa03-20-assistant-launchers');
    },

    'fsa03-21-ai-assistant-answer': {
      spend: 'ai',
      run: async (ctx: StepCtx) => {
        const soar = await ctx.open(fortisoar, 'soar');
        const alertId = await labAlertId(soar);
        // Alert Details is the context behind the drawer; the drawer opens from the record's own launcher.
        await openRecord(soar.page, 'alerts', alertId, { tab: 'Alert Details' });
        const { answer } = await askFortiSOARAssistant(soar.page,
          'What is this alert about, how severe is it, and what should I check first? Do not change anything.');
        // Grounded, not generic: the answer talks about THIS alert's beaconing / C2 and its severity.
        expect(String(answer), 'the answer is about this alert').toMatch(/beacon|command.and.control|C2/i);
        expect(String(answer), 'the answer states the severity').toMatch(/high/i);
        await waitForRecordSettled(soar.page);
        await shownShot(soar, 'fsa03-21-ai-assistant-answer');
      },
    },

    'fsa03-22-agentic-assistant-triage': {
      spend: 'ai',
      run: async (ctx: StepCtx) => {
        const soar = await ctx.open(fortisoar, 'soar');
        const feed = feedOf(soar);
        await openAgenticAssistant(soar.page, origin(soar), 'alerts', await labAlertId(soar));
        await newAgenticConversation(soar.page);
        await askAgenticAssistant(soar.page, feed, TRIAGE_PROMPT);
        expect((await verdictCards(soar.page)).length, 'the Agentic Assistant drew a verdict card').toBeGreaterThan(0);
        await shownShot(soar, 'fsa03-22-agentic-assistant-triage');
        // The same turn at widget scope, bottom of the transcript (the widget docs' picture).
        await scrollAgenticTranscript(soar.page, 'bottom');
        await shownShot(soar, 'fsa03-63-chat-triage-full-turn', agenticWidget(soar.page));
      },
    },

    'fsa03-23-agentic-assistant-approval': {
      spend: 'ai',
      run: async (ctx: StepCtx) => {
        const soar = await ctx.open(fortisoar, 'soar');
        const feed = feedOf(soar);
        await openChatOn(soar, origin(soar), await labAlertId(soar));
        const before = await newestThreatFeed(soar);
        const staged = await askUntilStaged(soar.page, feed, CONTAIN_PROMPT_BLOCK_LIST, ['Go ahead.']);
        if (!staged) {
          skipStep('fsa03-23-agentic-assistant-approval', 'the assistant did not stage a write for approval on this turn (read the transcript)');
          return;
        }
        // Reject: the card is captured with the card on screen, the widget-scope picture of the same card follows.
        await decideAgenticCard(soar.page, feed, 'reject', {
          onCard: async () => {
            await shownShot(soar, 'fsa03-23-agentic-assistant-approval');
            await shownShot(soar, 'fsa03-64-chat-approval-request', agenticWidget(soar.page));
          },
        });
        expect(await newestThreatFeed(soar), 'a rejected card writes nothing').toBe(before);
        await closeAgenticAssistant(soar.page);
      },
    },

    'fsa03-24-agentic-assistant-monitor': async (ctx: StepCtx) => {
      const soar = await ctx.open(fortisoar, 'soar');
      await openMonitor(soar.page, origin(soar));
      await openMonitorTab(soar.page, 'pending');
      await shownShot(soar, 'fsa03-24-agentic-assistant-monitor');
    },

    'fsa03-25-agentic-assistant-approve': {
      spend: 'ai',
      run: async (ctx: StepCtx) => {
        const soar = await ctx.open(fortisoar, 'soar');
        const outcome = await approveContainment(soar, feedOf(soar), origin(soar), await labAlertId(soar), {
          onCard: () => shownShot(soar, 'fsa03-25-agentic-assistant-approve'),
        });
        if (outcome === 'busy') skipStep('fsa03-25-agentic-assistant-approve', `the FortiGate still holds the block from an earlier run (${CONTAINMENT_IP}); lift it first`);
        if (outcome === 'not-staged') skipStep('fsa03-25-agentic-assistant-approve', 'the assistant did not stage a write for approval on this turn (read the transcript)');
      },
    },

    'fsa03-26-agentic-assistant-executed': {
      spend: 'ai',
      run: async (ctx: StepCtx) => {
        const soar = await ctx.open(fortisoar, 'soar');
        // The lead's view of the same event: the Autonomy tab lists the executed block (arranged when it is not there).
        if (!(await ensureExecutedBlock(soar, feedOf(soar), origin(soar)))) {
          skipStep('fsa03-26-agentic-assistant-executed', 'no executed FortiGate block in the Monitor (the containment was not approved)');
          return;
        }
        await shownShot(soar, 'fsa03-26-agentic-assistant-executed');
      },
    },

    'fsa03-27-agentic-assistant-undo': {
      spend: 'ai',
      run: async (ctx: StepCtx) => {
        const soar = await ctx.open(fortisoar, 'soar');
        if (!(await ensureExecutedBlock(soar, feedOf(soar), origin(soar)))) {
          skipStep('fsa03-27-agentic-assistant-undo', 'no executed FortiGate block to undo (the containment was not approved)');
          return;
        }
        // The reverse is one click: the Undo on the executed action runs the paired unblock, and the row reads Undone.
        await undoEnforcedAction(soar.page, undoableDecisions(soar.page, /block_ip_new|203\.0\.113\.99/i));
        expect(await waitForFortigateBan(CONTAINMENT_IP, 'absent', { config: FGT_CONFIG }), 'the undo lifted the block on the FortiGate').toBeTruthy();
        await shownShot(soar, 'fsa03-27-agentic-assistant-undo');
      },
    },
  },
});
