// Chapter 3 - the Autonomy tab: what the assistant did on its own or after a chat approval, and what the lead can undo.
//   fsj06-01..02  an action a rule enforced on its own (no person approved it): listed, then Undone from the Monitor.
//   fsj06-03..05  readiness: each rule counted from real reviewer decisions, shot at three points as the counts grow.
//   fsj06-06..07  an action approved in chat with no reverse: listed under "Approved in chat" as cannot be undone.
//
// The enforced action is arranged by the spec itself (lib/assistantChapter arrangeEnforcedBlock): the connector's
// set_autonomy_policy saves an enforce-mode rule for an address in the documentation range, a seeded alert is triaged
// by the connector's auto_triage, and the rule blocks the address on the FortiGate with no person in the loop. Teardown
// writes the prior policy back, lifts the block and removes the seeded alert, each read back.
// Step fsj06-06 is the arrange for fsj06-07 (a run that starts at -07 approves the ticket first).
// The ticket step (fsj06-06) opens a ServiceNow incident for the lab alert: the ticketing system keeps it.
//
//   DOCUBOT_TARGET=<repo>  make chapter CHAPTER=03-investigation-insights
import { chapter, expect, fortisoarPolicy, skipStep, type StepCtx } from 'docubot';
import {
  autonomyDecisionRow, autonomyPolicyState, autonomyReadiness, approvedInChatTable, cannotUndoRows, fortigateBanState, fortisoar, hideApprovedInChat, monitorRoot, policyRulesPanel, revealAutonomyReadiness, scrollAgenticTranscript, showOnlyMonitorRows, agenticWidget, undoableDecisions, undoEnforcedAction, type FortisoarSession,
} from 'docubot/products/fortisoar';
import {
  AUTONOMY_IP, fgtConfig, arrangeEnforcedBlock, ensureTicketApproved, feedOf, hasCannotUndoRow, labAlertId, monitorAt, openAutonomyTab, shownShot,
} from '../lib/assistantChapter';

const ipRe = (): RegExp => new RegExp(AUTONOMY_IP.replace(/\./g, '\\.'));
const origin = (s: FortisoarSession): string => s.base();

export default chapter('03-assistants-autonomy', {
  devices: ['soar'],
  scratch: ['alerts', 'autonomy-policy', 'fortigate-blocks'],
  policy: fortisoarPolicy,
  // The arrange runs up to three AI triage turns (a fresh alert each), each followed by a wait for the enforced block to
  // reach the FortiGate: more than the default 240 s step budget (fsj06-01 "step deadline exceeded (240s)" on the lab run).
  stepTimeoutMs: 20 * 60 * 1000,
  steps: {
    'fsj06-01-autonomy-enforced': {
      run: async (ctx: StepCtx) => {
        const soar = await ctx.open(fortisoar, 'soar');
        await arrangeEnforcedBlock(ctx);
        await monitorAt(soar, origin(soar), 'autonomy', 2000);
        console.log('[autonomy] policy state: ' + (await soar.ui.agenticAssistantMonitor.autonomyPolicyState()).text);
        await expect(soar.ui.agenticAssistantMonitor.autonomyDecisionRow(ipRe()), 'the enforced block of the address is listed').toBeVisible({ timeout: 30_000 });
        await expect(soar.ui.agenticAssistantMonitor.undoableDecisions(ipRe()).first(), 'the enforced row offers Undo').toBeVisible();
        await soar.ui.agenticAssistantMonitor.showOnlyMonitorRows('sm-autonomy-decision', { keep: 0, match: ipRe() });
        await soar.ui.agenticAssistantMonitor.hideApprovedInChat();
        // The filter re-renders the rows: wait for this address's row to be drawn and in view, so the picture never
        // frames rows left from an earlier run (the filtered list was shot before the new row rendered).
        await expect(soar.ui.agenticAssistantMonitor.autonomyDecisionRow(ipRe()), 'the enforced row is drawn for the picture').toBeVisible({ timeout: 30_000 });
        await soar.ui.agenticAssistantMonitor.autonomyDecisionRow(ipRe()).scrollIntoViewIfNeeded();
        // The real address shows on this picture (approved): no documentation stand-in for this shot; the lab 10.99 boxes stay.
        await soar.shot('fsj06-01-autonomy-enforced', { target: soar.ui.agenticAssistantMonitor.monitorRoot() });
      },
    },

    'fsj06-02-autonomy-undone': {
      run: async (ctx: StepCtx) => {
        const soar = await ctx.open(fortisoar, 'soar');
        await arrangeEnforcedBlock(ctx);
        await monitorAt(soar, origin(soar), 'autonomy', 2000);
        expect(fortigateBanState(AUTONOMY_IP, { config: fgtConfig() }), 'the ban is on the FortiGate before Undo').toBe('present');
        await expect(soar.ui.agenticAssistantMonitor.undoableDecisions(ipRe()).first(), 'an undoable row for the address').toBeVisible({ timeout: 30_000 });
        console.log('[autonomy] undone line: ' + (await soar.ui.agenticAssistantMonitor.undoEnforcedAction(soar.ui.agenticAssistantMonitor.undoableDecisions(ipRe()))));
        console.log('[autonomy] read-back after undo: ' + fortigateBanState(AUTONOMY_IP, { config: fgtConfig() }) + ' on the FortiGate');
        await soar.ui.agenticAssistantMonitor.showOnlyMonitorRows('sm-autonomy-decision', { keep: 0, match: ipRe() });
        await soar.ui.agenticAssistantMonitor.hideApprovedInChat();
        await shownShot(soar, 'fsj06-02-autonomy-undone', soar.ui.agenticAssistantMonitor.monitorRoot());
      },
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
