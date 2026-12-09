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
  ASSISTANTS, askAgenticAssistant, askFortiSOARAssistant, askUntilStaged, assistantLauncher, closeAgenticAssistant, decideAgenticCard, fortisoar, newAgenticConversation, openAgenticAssistant, openMonitor, openMonitorTab, openRecord, scrollAgenticTranscript, undoableDecisions, undoEnforcedAction, verdictCards, waitForAssistantLaunchers, waitForFortigateBan, waitForRecordSettled, agenticWidget, type FortisoarSession,
} from 'docubot/products/fortisoar';
import {
  CONTAINMENT_IP, fgtConfig, CONTAIN_PROMPT_BLOCK_LIST, approveContainment, ensureExecutedBlock, feedOf, labAlertId,
  newestThreatFeed, openChatOn, shownShot, TRIAGE_PROMPT,
} from '../lib/assistantChapter';

const origin = (s: FortisoarSession): string => s.base();

export default chapter('03-assistants', {
  devices: ['soar'],
  policy: fortisoarPolicy,
  // Triage and approval turns are model turns with nudges (approveContainment, askUntilStaged): more than the default
  // 240 s step budget allows. Same class as the retake and autonomy chapters (fsj06-01, fsa03-62 on the lab run).
  stepTimeoutMs: 10 * 60 * 1000,
  steps: {
    'fsa03-20-assistant-launchers': async (ctx: StepCtx) => {
      const soar = await ctx.open(fortisoar, 'soar');
      const alertId = await labAlertId(soar);
      await soar.ui.modules.openRecord('alerts', alertId, { tab: 'Alert Details' });
      await soar.ui.modules.waitForRecordSettled();
      // Both launchers sit on the right edge of the record page and differ only by title.
      await soar.ui.agenticAssistantRecord.waitForAssistantLaunchers();
      await soar.ui.agenticAssistantRecord.assistantLauncher(ASSISTANTS.agentic).hover();
      await shownShot(soar, 'fsa03-20-assistant-launchers');
    },

    'fsa03-21-ai-assistant-answer': {
      spend: 'ai',
      run: async (ctx: StepCtx) => {
        const soar = await ctx.open(fortisoar, 'soar');
        const alertId = await labAlertId(soar);
        // Alert Details is the context behind the drawer; the drawer opens from the record's own launcher.
        await soar.ui.modules.openRecord('alerts', alertId, { tab: 'Alert Details' });
        const { answer } = await soar.ui.assistant.askFortiSOARAssistant('What is this alert about, how severe is it, and what should I check first? Do not change anything.');
        // Grounded, not generic: the answer talks about THIS alert's beaconing / C2 and its severity.
        expect(String(answer), 'the answer is about this alert').toMatch(/beacon|command.and.control|C2/i);
        // The seed sets this alert to High; the box showed it Critical when the chapter was checked (the answer may name
        // either). The point is that the answer names a severity from the alert, not a guess.
        expect(String(answer), 'the answer states the severity').toMatch(/critical|high/i);
        // The alert panel can keep redrawing after the assistant's reply; the default 30 s quiet window then never opens.
        // 90 s is the window the chapter's own record wait uses.
        await waitForRecordSettled(soar.page, { timeoutMs: 90_000 });
        await shownShot(soar, 'fsa03-21-ai-assistant-answer');
      },
    },

    'fsa03-22-agentic-assistant-triage': {
      spend: 'ai',
      run: async (ctx: StepCtx) => {
        const soar = await ctx.open(fortisoar, 'soar');
        const feed = feedOf(soar);
        await soar.ui.agenticAssistantRecord.openAgenticAssistant(origin(soar), 'alerts', await labAlertId(soar));
        await soar.ui.agenticAssistantRecord.newAgenticConversation();
        await soar.ui.agenticAssistantRecord.askAgenticAssistant(feed, TRIAGE_PROMPT);
        expect((await soar.ui.agenticAssistantRecord.verdictCards()).length, 'the Agentic Assistant drew a verdict card').toBeGreaterThan(0);
        await shownShot(soar, 'fsa03-22-agentic-assistant-triage');
        // The same turn at widget scope, bottom of the transcript (the widget docs' picture).
        await soar.ui.agenticAssistantRecord.scrollAgenticTranscript('bottom');
        await shownShot(soar, 'fsa03-63-chat-triage-full-turn', soar.ui.agenticAssistantRecord.agenticWidget());
      },
    },

    'fsa03-23-agentic-assistant-approval': {
      spend: 'ai',
      run: async (ctx: StepCtx) => {
        const soar = await ctx.open(fortisoar, 'soar');
        const feed = feedOf(soar);
        await openChatOn(soar, origin(soar), await labAlertId(soar));
        const before = await newestThreatFeed(soar);
        const staged = await soar.ui.agenticAssistantRecord.askUntilStaged(feed, CONTAIN_PROMPT_BLOCK_LIST, ['Go ahead.']);
        if (!staged) {
          skipStep('fsa03-23-agentic-assistant-approval', 'the assistant did not stage a write for approval on this turn (read the transcript)');
          return;
        }
        // Reject: the card is captured with the card on screen, the widget-scope picture of the same card follows.
        await soar.ui.agenticAssistantRecord.decideAgenticCard(feed, 'reject', {
          onCard: async () => {
            await shownShot(soar, 'fsa03-23-agentic-assistant-approval');
            await shownShot(soar, 'fsa03-64-chat-approval-request', soar.ui.agenticAssistantRecord.agenticWidget());
          },
        });
        expect(await newestThreatFeed(soar), 'a rejected card writes nothing').toBe(before);
        await soar.ui.agenticAssistantRecord.closeAgenticAssistant();
      },
    },

    'fsa03-24-agentic-assistant-monitor': async (ctx: StepCtx) => {
      const soar = await ctx.open(fortisoar, 'soar');
      await soar.ui.agenticAssistantMonitor.openMonitor(origin(soar));
      await soar.ui.agenticAssistantMonitor.openMonitorTab('pending');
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
        await soar.ui.agenticAssistantMonitor.undoEnforcedAction(soar.ui.agenticAssistantMonitor.undoableDecisions(/block_ip_new|203\.0\.113\.99/i));
        expect(await waitForFortigateBan(CONTAINMENT_IP, 'absent', { config: fgtConfig() }), 'the undo lifted the block on the FortiGate').toBeTruthy();
        await shownShot(soar, 'fsa03-27-agentic-assistant-undo');
      },
    },
  },
});
