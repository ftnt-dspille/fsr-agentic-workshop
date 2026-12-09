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
  cancelPolicyEditor, declinePersonaOffer, fortisoar, hideAgenticYaml, monitorRoot, newAgenticConversation, openAgentic, openAgenticAssistant, openPlaybook, openPolicyEditor, teachPersona, trimMonitorRows, waitForHunts, waitForMonitorOverview, waitForMonitorQueue, waitForPlaybookQuickActions, waitForQuickActions, waitForShiftSummary, agenticWidget, waitForPersonaResolved, type FortisoarSession,
} from 'docubot/products/fortisoar';
import { labAlertId, monitorAt, openChatOn, shownShot } from '../lib/assistantChapter';
import { openPlaybookInCollection } from '../lib/playbook-open';

const origin = (s: FortisoarSession): string => s.base();

export default chapter('03-assistants-retake', {
  devices: ['soar'],
  policy: fortisoarPolicy,
  // The persona offer is a model turn the step waits up to 5 minutes for (teachPersona), inside the default 240 s step
  // budget: the deadline always fired first (fsa03-62 "step deadline exceeded (240s)" on the lab run).
  stepTimeoutMs: 10 * 60 * 1000,
  steps: {
    'fsa03-61-chat-quick-actions': async (ctx: StepCtx) => {
      const soar = await ctx.open(fortisoar, 'soar');
      await soar.ui.agenticAssistantRecord.openAgenticAssistant(origin(soar), 'alerts', await labAlertId(soar));
      await soar.ui.agenticAssistantRecord.newAgenticConversation();
      await soar.ui.agenticAssistantRecord.waitForQuickActions();
      await shownShot(soar, 'fsa03-61-chat-quick-actions', soar.ui.agenticAssistantRecord.agenticWidget());
    },

    'fsa03-62-persona-builder': {
      spend: 'ai',
      run: async (ctx: StepCtx) => {
        const soar = await ctx.open(fortisoar, 'soar');
        await openChatOn(soar, origin(soar), await labAlertId(soar));
        await soar.ui.agenticAssistantRecord.newAgenticConversation();
        // Teach How to Handle These: the draft offer card is awaited, then pictured at widget scope.
        const offer = await soar.ui.agenticAssistantRecord.teachPersona();
        await shownShot(soar, 'fsa03-62-persona-builder', soar.ui.agenticAssistantRecord.agenticWidget());
        // Decline: nothing is saved to the Key Store.
        await soar.ui.agenticAssistantRecord.declinePersonaOffer(offer);
        await soar.ui.agenticAssistantRecord.waitForPersonaResolved();
      },
    },

    'fsa03-65-designer-quick-actions': async (ctx: StepCtx) => {
      const soar = await ctx.open(fortisoar, 'soar');
      await openPlaybookInCollection(soar.page, 'SOC Automation', 'Diagnose Practice');
      await soar.ui.agenticAssistant.openAgentic();
      await soar.ui.agenticAssistant.hideAgenticYaml();
      await soar.ui.agenticAssistant.waitForPlaybookQuickActions();
      await shownShot(soar, 'fsa03-65-designer-quick-actions');
    },

    // ---- Monitor ------------------------------------------------------------------------------------------------------
    'fsa03-66-monitor-cases': async (ctx: StepCtx) => {
      const soar = await ctx.open(fortisoar, 'soar');
      await monitorAt(soar, origin(soar), 'queue');
      await soar.ui.agenticAssistantMonitor.waitForMonitorQueue();
      await shownShot(soar, 'fsa03-66-monitor-cases', soar.ui.agenticAssistantMonitor.monitorRoot());
    },
    'fsa03-67-monitor-overview': async (ctx: StepCtx) => {
      const soar = await ctx.open(fortisoar, 'soar');
      await monitorAt(soar, origin(soar), 'overview');
      await soar.ui.agenticAssistantMonitor.waitForMonitorOverview();
      await shownShot(soar, 'fsa03-67-monitor-overview', soar.ui.agenticAssistantMonitor.monitorRoot());
    },
    'fsa03-68-monitor-pending': async (ctx: StepCtx) => {
      const soar = await ctx.open(fortisoar, 'soar');
      await monitorAt(soar, origin(soar), 'pending');
      await shownShot(soar, 'fsa03-68-monitor-pending', soar.ui.agenticAssistantMonitor.monitorRoot());
    },
    'fsa03-69-monitor-sessions': async (ctx: StepCtx) => {
      const soar = await ctx.open(fortisoar, 'soar');
      await monitorAt(soar, origin(soar), 'sessions');
      await soar.ui.agenticAssistantMonitor.trimMonitorRows('sm-sessions-row', 6);
      await shownShot(soar, 'fsa03-69-monitor-sessions', soar.ui.agenticAssistantMonitor.monitorRoot());
    },
    'fsa03-70-monitor-scheduled': async (ctx: StepCtx) => {
      const soar = await ctx.open(fortisoar, 'soar');
      await monitorAt(soar, origin(soar), 'scheduled');
      await shownShot(soar, 'fsa03-70-monitor-scheduled', soar.ui.agenticAssistantMonitor.monitorRoot());
    },
    'fsa03-71-monitor-hunts': async (ctx: StepCtx) => {
      const soar = await ctx.open(fortisoar, 'soar');
      await monitorAt(soar, origin(soar), 'hunts');
      await soar.ui.agenticAssistantMonitor.waitForHunts();
      await shownShot(soar, 'fsa03-71-monitor-hunts', soar.ui.agenticAssistantMonitor.monitorRoot());
    },
    'fsa03-72-monitor-audit': async (ctx: StepCtx) => {
      const soar = await ctx.open(fortisoar, 'soar');
      await monitorAt(soar, origin(soar), 'audit');
      await soar.ui.agenticAssistantMonitor.trimMonitorRows('sm-audit-row', 8);
      await shownShot(soar, 'fsa03-72-monitor-audit', soar.ui.agenticAssistantMonitor.monitorRoot());
    },
    'fsa03-73-monitor-autonomy': async (ctx: StepCtx) => {
      const soar = await ctx.open(fortisoar, 'soar');
      await monitorAt(soar, origin(soar), 'autonomy');
      await soar.ui.agenticAssistantMonitor.trimMonitorRows('sm-autonomy-decision', 3);
      await shownShot(soar, 'fsa03-73-monitor-autonomy', soar.ui.agenticAssistantMonitor.monitorRoot());
    },
    'fsa03-74-monitor-policy-editor': async (ctx: StepCtx) => {
      const soar = await ctx.open(fortisoar, 'soar');
      // The editor is taller than the Autonomy tab: the picture is taken at the editor's height.
      await monitorAt(soar, origin(soar), 'autonomy', 2300);
      await soar.ui.agenticAssistantMonitor.openPolicyEditor();
      await shownShot(soar, 'fsa03-74-monitor-policy-editor', soar.ui.agenticAssistantMonitor.monitorRoot());
      // Leave without saving: the policy is never changed by a picture.
      await soar.ui.agenticAssistantMonitor.cancelPolicyEditor();
    },
    'fsa03-75-monitor-shift-summary': async (ctx: StepCtx) => {
      const soar = await ctx.open(fortisoar, 'soar');
      await monitorAt(soar, origin(soar), 'shift');
      await soar.ui.agenticAssistantMonitor.waitForShiftSummary();
      await shownShot(soar, 'fsa03-75-monitor-shift-summary', soar.ui.agenticAssistantMonitor.monitorRoot());
    },
  },
});
