// Chapter 3 - the Autonomy tab: what the assistant did on its own or after a chat approval, and what the lead can undo.
//   fsj06-01..02  an action a rule enforced on its own (no person approved it): listed, then Undone from the Monitor.
//   fsj06-03..05  readiness: each rule counted from real reviewer decisions, shot at three points as the counts grow.
//   fsj06-06..07  an action approved in chat with no reverse: listed under "Approved in chat" as cannot be undone.
//
// The enforced rule is run by the caller (an unattended triage that a rule acted on); this spec only drives and pictures
// the Monitor. AUTONOMY_IP names that action's address (a public address threat intelligence lists; never written here).
// The ticket step (fsj06-06) opens a ServiceNow incident for the lab alert: the ticketing system keeps it.
//
// Step fsj06-06 is the arrange for fsj06-07 (a run that starts at -07 approves the ticket first).
//
//   DOCUBOT_TARGET=<repo> DOCUBOT_SPEND_AI=1 AUTONOMY_IP=<address> make chapter CHAPTER=03-investigation-insights
import { chapter, env, expect, fortisoarPolicy, skipStep, type StepCtx } from 'docubot';
import {
  autonomyDecisionRow, autonomyPolicyState, autonomyReadiness, approvedInChatTable, cannotUndoRows, fortigateBanState, fortisoar, hideApprovedInChat, monitorRoot, policyRulesPanel, revealAutonomyReadiness, scrollAgenticTranscript, showOnlyMonitorRows, agenticWidget, undoableDecisions, undoEnforcedAction, type FortisoarSession,
} from 'docubot/products/fortisoar';
import {
  FGT_CONFIG, ensureTicketApproved, feedOf, hasCannotUndoRow, labAlertId, monitorAt, openAutonomyTab, shownShot,
} from '../lib/assistantChapter';

const IP = env.value('AUTONOMY_IP', '');
const ipRe = (): RegExp => new RegExp(IP.replace(/\./g, '\\.'));
const origin = (s: FortisoarSession): string => s.base();

/** The enforced block's row is listed on the Autonomy tab, with its Undo. Skips the step when the caller did not run the rule. */
async function enforcedRowReady(soar: FortisoarSession): Promise<boolean> {
  await monitorAt(soar, origin(soar), 'autonomy', 2000);
  return (await soar.ui.agenticAssistantMonitor.autonomyDecisionRow(ipRe()).count()) > 0;
}

export default chapter('03-assistants-autonomy', {
  devices: ['soar'],
  policy: fortisoarPolicy,
  steps: {
    'fsj06-01-autonomy-enforced': async (ctx: StepCtx) => {
      if (!IP) return skipStep('fsj06-01-autonomy-enforced', 'set AUTONOMY_IP to the address the caller enforced a rule on');
      const soar = await ctx.open(fortisoar, 'soar');
      if (!(await enforcedRowReady(soar))) return skipStep('fsj06-01-autonomy-enforced', 'no enforced rule action for AUTONOMY_IP on this box (the caller runs the unattended triage)');
      console.log('[autonomy] policy state: ' + (await soar.ui.agenticAssistantMonitor.autonomyPolicyState()).text);
      await expect(soar.ui.agenticAssistantMonitor.autonomyDecisionRow(ipRe()), 'the enforced block of the address is listed').toBeVisible({ timeout: 30_000 });
      await expect(soar.ui.agenticAssistantMonitor.undoableDecisions(ipRe()).first(), 'the enforced row offers Undo').toBeVisible();
      await soar.ui.agenticAssistantMonitor.showOnlyMonitorRows('sm-autonomy-decision', { keep: 0, match: ipRe() });
      await soar.ui.agenticAssistantMonitor.hideApprovedInChat();
      await shownShot(soar, 'fsj06-01-autonomy-enforced', soar.ui.agenticAssistantMonitor.monitorRoot());
    },

    'fsj06-02-autonomy-undone': async (ctx: StepCtx) => {
      if (!IP) return skipStep('fsj06-02-autonomy-undone', 'set AUTONOMY_IP to the address the caller enforced a rule on');
      const soar = await ctx.open(fortisoar, 'soar');
      if (!(await enforcedRowReady(soar))) return skipStep('fsj06-02-autonomy-undone', 'no enforced rule action for AUTONOMY_IP on this box (run fsj06-01 first)');
      expect(fortigateBanState(IP, { config: FGT_CONFIG }), 'the ban is on the FortiGate before Undo').toBe('present');
      await expect(soar.ui.agenticAssistantMonitor.undoableDecisions(ipRe()).first(), 'an undoable row for the address').toBeVisible({ timeout: 30_000 });
      console.log('[autonomy] undone line: ' + (await soar.ui.agenticAssistantMonitor.undoEnforcedAction(soar.ui.agenticAssistantMonitor.undoableDecisions(ipRe()))));
      console.log('[autonomy] read-back after undo: ' + fortigateBanState(IP, { config: FGT_CONFIG }) + ' on the FortiGate');
      await soar.ui.agenticAssistantMonitor.showOnlyMonitorRows('sm-autonomy-decision', { keep: 0, match: ipRe() });
      await soar.ui.agenticAssistantMonitor.hideApprovedInChat();
      await shownShot(soar, 'fsj06-02-autonomy-undone', soar.ui.agenticAssistantMonitor.monitorRoot());
    },

    // ---- readiness: three pictures as the reviewer decisions accumulate ---------------------------------------------
    'fsj06-03-readiness-start': async (ctx: StepCtx) => {
      const soar = await ctx.open(fortisoar, 'soar');
      await readinessPicture(soar, 'fsj06-03-readiness-start');
    },
    'fsj06-04-readiness-partway': async (ctx: StepCtx) => {
      const soar = await ctx.open(fortisoar, 'soar');
      await readinessPicture(soar, 'fsj06-04-readiness-partway');
    },
    'fsj06-05-readiness-end': async (ctx: StepCtx) => {
      const soar = await ctx.open(fortisoar, 'soar');
      await readinessPicture(soar, 'fsj06-05-readiness-end');
    },

    // ---- approved in chat, with no reverse -------------------------------------------------------------------------------
    'fsj06-06-chat-ticket-approved': {
      spend: 'ai',
      run: async (ctx: StepCtx) => {
        const soar = await ctx.open(fortisoar, 'soar');
        const feed = feedOf(soar);
        if (!(await ensureTicketApproved(soar, feed, origin(soar), await labAlertId(soar)))) {
          return skipStep('fsj06-06-chat-ticket-approved', 'the assistant did not stage a ticket for approval (read the transcript)');
        }
        await soar.ui.agenticAssistantRecord.scrollAgenticTranscript('bottom');
        await shownShot(soar, 'fsj06-06-chat-ticket-approved', soar.ui.agenticAssistantRecord.agenticWidget());
      },
    },

    'fsj06-07-monitor-cannot-undo': {
      spend: 'ai',
      run: async (ctx: StepCtx) => {
        const soar = await ctx.open(fortisoar, 'soar');
        // Arranged: the approved ticket is the row this picture shows (fsj06-06 is the same approval, run alone when needed).
        if (!(await hasCannotUndoRow(soar, origin(soar)))) {
          if (!(await ensureTicketApproved(soar, feedOf(soar), origin(soar), await labAlertId(soar)))) {
            return skipStep('fsj06-07-monitor-cannot-undo', 'no approved action without a reverse, and the assistant did not stage one');
          }
          await openAutonomyTab(soar, origin(soar));
        }
        await expect(soar.ui.agenticAssistantMonitor.cannotUndoRows().first(), 'an approved action with no reverse says Cannot be undone').toBeVisible({ timeout: 30_000 });
        await soar.ui.agenticAssistantMonitor.showOnlyMonitorRows('sm-autonomy-approved-row', { keepCannotUndo: true });
        await shownShot(soar, 'fsj06-07-monitor-cannot-undo', soar.ui.agenticAssistantMonitor.approvedInChatTable());
      },
    },
  },
});

/** One readiness picture: the rule counts read into the log, the panel shown (the Autonomy tab at its readiness height). */
async function readinessPicture(soar: FortisoarSession, id: string): Promise<void> {
  await monitorAt(soar, origin(soar), 'autonomy', 2000);
  console.log(`[autonomy] ${id} readiness: ` + JSON.stringify(await soar.ui.agenticAssistantMonitor.autonomyReadiness()));
  await soar.ui.agenticAssistantMonitor.revealAutonomyReadiness();
  await shownShot(soar, id, soar.ui.agenticAssistantMonitor.policyRulesPanel());
}
