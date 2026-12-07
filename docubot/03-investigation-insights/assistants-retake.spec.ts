// Chapter 3 - re-take of the Agentic Assistant and Monitor pictures on the current widget builds (assistant 1.4.x,
// monitor 1.1.x). Each step writes one picture the widget docs and decks use. The triage and approval turns
// (fsa03-63, fsa03-64) are taken in assistants.spec.ts, in the same step as their turn, so they are not repeated here.
//
// Spend gate: the persona offer (fsa03-62) is a model turn (spend 'ai'). The offer is DECLINED, never accepted: accepting
// writes a persona to the Key Store. Every Monitor step opens the tab it shows (DOCUBOT_ONLY_STEPS runs any one alone).
//
//   DOCUBOT_TARGET=<repo> DOCUBOT_SPEND_AI=1 DOCUBOT_ONLY_STEPS=fsa03-74-monitor-policy-editor \
//     make chapter CHAPTER=03-investigation-insights
import { chapter, fortisoarPolicy, type StepCtx } from 'docubot';
import {
  cancelPolicyEditor, declinePersonaOffer, fortisoar, hideAgenticYaml, monitorRoot, newAgenticConversation, openAgentic,
  openAgenticAssistant, openPlaybook, openPolicyEditor, teachPersona, trimMonitorRows, waitForHunts, waitForMonitorOverview,
  waitForMonitorQueue, waitForPlaybookQuickActions, waitForQuickActions, waitForShiftSummary, agenticWidget,
  waitForPersonaResolved, type FortisoarSession,
} from 'docubot/products/fortisoar';
import { labAlertId, monitorAt, openChatOn, shownShot } from '../lib/assistantChapter';

const origin = (s: FortisoarSession): string => new URL(s.page.url()).origin;

export default chapter('03-assistants-retake', {
  devices: ['soar'],
  policy: fortisoarPolicy,
  steps: {
    'fsa03-61-chat-quick-actions': async (ctx: StepCtx) => {
      const soar = await ctx.open(fortisoar, 'soar');
      await openAgenticAssistant(soar.page, origin(soar), 'alerts', await labAlertId(soar));
      await newAgenticConversation(soar.page);
      await waitForQuickActions(soar.page);
      await shownShot(soar, 'fsa03-61-chat-quick-actions', agenticWidget(soar.page));
    },

    'fsa03-62-persona-builder': {
      spend: 'ai',
      run: async (ctx: StepCtx) => {
        const soar = await ctx.open(fortisoar, 'soar');
        await openChatOn(soar, origin(soar), await labAlertId(soar));
        await newAgenticConversation(soar.page);
        // Teach How to Handle These: the draft offer card is awaited, then pictured at widget scope.
        const offer = await teachPersona(soar.page);
        await shownShot(soar, 'fsa03-62-persona-builder', agenticWidget(soar.page));
        // Decline: nothing is saved to the Key Store.
        await declinePersonaOffer(soar.page, offer);
        await waitForPersonaResolved(soar.page);
      },
    },

    'fsa03-65-designer-quick-actions': async (ctx: StepCtx) => {
      const soar = await ctx.open(fortisoar, 'soar');
      await openPlaybook(soar.page, { collectionName: 'Agent Lab', playbookName: 'Agent Lab Diagnose Practice' });
      await openAgentic(soar.page);
      await hideAgenticYaml(soar.page);
      await waitForPlaybookQuickActions(soar.page);
      await shownShot(soar, 'fsa03-65-designer-quick-actions');
    },

    // ---- Monitor ------------------------------------------------------------------------------------------------------
    'fsa03-66-monitor-cases': async (ctx: StepCtx) => {
      const soar = await ctx.open(fortisoar, 'soar');
      await monitorAt(soar, origin(soar), 'queue');
      await waitForMonitorQueue(soar.page);
      await shownShot(soar, 'fsa03-66-monitor-cases', monitorRoot(soar.page));
    },
    'fsa03-67-monitor-overview': async (ctx: StepCtx) => {
      const soar = await ctx.open(fortisoar, 'soar');
      await monitorAt(soar, origin(soar), 'overview');
      await waitForMonitorOverview(soar.page);
      await shownShot(soar, 'fsa03-67-monitor-overview', monitorRoot(soar.page));
    },
    'fsa03-68-monitor-pending': async (ctx: StepCtx) => {
      const soar = await ctx.open(fortisoar, 'soar');
      await monitorAt(soar, origin(soar), 'pending');
      await shownShot(soar, 'fsa03-68-monitor-pending', monitorRoot(soar.page));
    },
    'fsa03-69-monitor-sessions': async (ctx: StepCtx) => {
      const soar = await ctx.open(fortisoar, 'soar');
      await monitorAt(soar, origin(soar), 'sessions');
      await trimMonitorRows(soar.page, 'sm-sessions-row', 6);
      await shownShot(soar, 'fsa03-69-monitor-sessions', monitorRoot(soar.page));
    },
    'fsa03-70-monitor-scheduled': async (ctx: StepCtx) => {
      const soar = await ctx.open(fortisoar, 'soar');
      await monitorAt(soar, origin(soar), 'scheduled');
      await shownShot(soar, 'fsa03-70-monitor-scheduled', monitorRoot(soar.page));
    },
    'fsa03-71-monitor-hunts': async (ctx: StepCtx) => {
      const soar = await ctx.open(fortisoar, 'soar');
      await monitorAt(soar, origin(soar), 'hunts');
      await waitForHunts(soar.page);
      await shownShot(soar, 'fsa03-71-monitor-hunts', monitorRoot(soar.page));
    },
    'fsa03-72-monitor-audit': async (ctx: StepCtx) => {
      const soar = await ctx.open(fortisoar, 'soar');
      await monitorAt(soar, origin(soar), 'audit');
      await trimMonitorRows(soar.page, 'sm-audit-row', 8);
      await shownShot(soar, 'fsa03-72-monitor-audit', monitorRoot(soar.page));
    },
    'fsa03-73-monitor-autonomy': async (ctx: StepCtx) => {
      const soar = await ctx.open(fortisoar, 'soar');
      await monitorAt(soar, origin(soar), 'autonomy');
      await trimMonitorRows(soar.page, 'sm-autonomy-decision', 3);
      await shownShot(soar, 'fsa03-73-monitor-autonomy', monitorRoot(soar.page));
    },
    'fsa03-74-monitor-policy-editor': async (ctx: StepCtx) => {
      const soar = await ctx.open(fortisoar, 'soar');
      // The editor is taller than the Autonomy tab: the picture is taken at the editor's height.
      await monitorAt(soar, origin(soar), 'autonomy', 2300);
      await openPolicyEditor(soar.page);
      await shownShot(soar, 'fsa03-74-monitor-policy-editor', monitorRoot(soar.page));
      // Leave without saving: the policy is never changed by a picture.
      await cancelPolicyEditor(soar.page);
    },
    'fsa03-75-monitor-shift-summary': async (ctx: StepCtx) => {
      const soar = await ctx.open(fortisoar, 'soar');
      await monitorAt(soar, origin(soar), 'shift');
      await waitForShiftSummary(soar.page);
      await shownShot(soar, 'fsa03-75-monitor-shift-summary', monitorRoot(soar.page));
    },
  },
});
