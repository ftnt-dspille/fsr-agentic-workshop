// Chapter 3 - from a triage to a playbook: the assistant offers to save the investigation as a playbook, the analyst
// accepts, and the playbook opens in the designer where the assistant can explain it and find its gaps. The journey
// alert is seeded by the first beat that needs it (named with this run's token).
//
// Spend gate: every chat step is a model turn (spend 'ai', DOCUBOT_SPEND_AI=1). Every step opens what it needs:
// the offer step arranges the triage, the designer steps open the saved playbook, and a playbook saved by this run
// is on the scratch ledger, so the chapter's teardown deletes it and reads back that it is gone. The journey's alert
// is created by the first beat that needs it (named with this run's token, tracked at creation).
//
//   DOCUBOT_TARGET=<repo> DOCUBOT_SPEND_AI=1 make chapter CHAPTER=03-investigation-insights
import { chapter, expect, fortisoarPolicy, type StepCtx } from 'docubot';
import {
  askAgenticAssistant, designerComposerOpen, expandToolRow, fortisoar, hideAgenticYaml, newAgenticConversation, openAgentic, openAgenticAssistant, openPlaybook, playbookOfferAccept, runPlaybookQuickAction, scrollAgenticTranscript, agenticWidget, acceptPlaybookOffer, type FortisoarSession,
} from 'docubot/products/fortisoar';
import {
  feedOf, newestPlaybook, offerPlaybookFromTriage, playbookOfferReady, seedAlert, shownShot, trackSavedPlaybook,
} from '../lib/assistantChapter';

const origin = (s: FortisoarSession): string => s.base();

/**
 * The journey's alert: a VNC session from an internet address to an Ubuntu host. One alert serves every beat here (it is
 * created once per run and tracked at creation).
 */
function journeyAlert(ctx: StepCtx): Promise<string> {
  return seedAlert(ctx, 'journey', 'Internet VNC session into host ubuntu-desk', {
    type: 'Malware', severity: 'High', source: 'Firewall',
    description: 'An internet address opened a VNC session to host ubuntu-desk on port 5900 and kept it open for 40 minutes. Keyboard and screen traffic left the host in bursts after office hours.',
    sourceIp: '203.0.113.44',
  });
}

/**
 * The saved playbook the designer steps open: the newest one on the box. When none is saved, the offer is taken and
 * accepted now (an arrange, so the step runs alone) and the saved playbook is put on the run's ledger.
 */
async function savedPlaybook(ctx: StepCtx, soar: FortisoarSession, vncId: string): Promise<{ name: string; collectionName: string }> {
  let pb = await newestPlaybook(soar);
  if (!pb) {
    await offerPlaybookFromTriage(soar, feedOf(soar), origin(soar), vncId);
    await soar.ui.agenticAssistantRecord.acceptPlaybookOffer();
    pb = await newestPlaybook(soar);
    if (pb) trackSavedPlaybook(ctx, pb);
  }
  expect(pb, 'the saved playbook exists').toBeTruthy();
  return pb!;
}

export default chapter('03-assistants-playbook', {
  devices: ['soar'],
  policy: fortisoarPolicy,
  scratch: ['alerts', 'workflows'],
  // A triage turn plus the playbook drafting runs past the default step budget (the offer wait allows 8 minutes).
  stepTimeoutMs: 12 * 60_000,
  steps: {
    'fsj03-07-endpoint-pivot': {
      spend: 'ai',
      run: async (ctx: StepCtx) => {
        const soar = await ctx.open(fortisoar, 'soar');
        await soar.ui.agenticAssistantRecord.openAgenticAssistant(origin(soar), 'alerts', await journeyAlert(ctx));
        await soar.ui.agenticAssistantRecord.newAgenticConversation();
        await soar.ui.agenticAssistantRecord.askAgenticAssistant(feedOf(soar),
          'What does the endpoint say about this host? Is there anything running or leaving it that should worry me?');
        await soar.ui.agenticAssistantRecord.expandToolRow(/FortiEDR|EDR|endpoint|host|SIEM/i);
        await shownShot(soar, 'fsj03-07-endpoint-pivot', soar.ui.agenticAssistantRecord.agenticWidget());
      },
    },

    'fsj03-08-playbook-offer': {
      spend: 'ai',
      run: async (ctx: StepCtx) => {
        const soar = await ctx.open(fortisoar, 'soar');
        const vnc = await journeyAlert(ctx);
        await offerPlaybookFromTriage(soar, feedOf(soar), origin(soar), vnc, {
          onReady: () => shownShot(soar, 'fsj03-08a-ready-to-automate', soar.ui.agenticAssistantRecord.agenticWidget()),
        });
        await soar.ui.agenticAssistantRecord.playbookOfferAccept().scrollIntoViewIfNeeded();
        await shownShot(soar, 'fsj03-08-playbook-offer', soar.ui.agenticAssistantRecord.agenticWidget());
      },
    },

    'fsj03-09-playbook-saved': {
      spend: 'ai',
      run: async (ctx: StepCtx) => {
        const soar = await ctx.open(fortisoar, 'soar');
        const vnc = await journeyAlert(ctx);
        if (!(await playbookOfferReady(soar))) {
          // Arranged: the offer is taken from the triage first when this step runs alone.
          await offerPlaybookFromTriage(soar, feedOf(soar), origin(soar), vnc);
        }
        await soar.ui.agenticAssistantRecord.acceptPlaybookOffer();
        const pb = await newestPlaybook(soar);
        if (pb) trackSavedPlaybook(ctx, pb);
        await soar.ui.agenticAssistantRecord.scrollAgenticTranscript('bottom');
        await shownShot(soar, 'fsj03-09-playbook-saved', soar.ui.agenticAssistantRecord.agenticWidget());
      },
    },

    'fsj03-10-playbook-designer': {
      spend: 'ai',
      run: async (ctx: StepCtx) => {
        const soar = await ctx.open(fortisoar, 'soar');
        const pb = await savedPlaybook(ctx, soar, await journeyAlert(ctx));
        await soar.ui.designer.openPlaybook({ collectionName: pb.collectionName, playbookName: pb.name });
        await shownShot(soar, 'fsj03-10-playbook-designer');
      },
    },

    'fsj03-12-designer-explain': {
      spend: 'ai',
      run: async (ctx: StepCtx) => {
        const soar = await ctx.open(fortisoar, 'soar');
        const pb = await savedPlaybook(ctx, soar, await journeyAlert(ctx));
        await soar.ui.designer.openPlaybook({ collectionName: pb.collectionName, playbookName: pb.name });
        await soar.ui.agenticAssistant.openAgentic();
        await soar.ui.agenticAssistant.hideAgenticYaml();
        await soar.ui.agenticAssistant.runPlaybookQuickAction('explain');
        await soar.ui.agenticAssistantRecord.scrollAgenticTranscript('top');
        await shownShot(soar, 'fsj03-12-designer-explain');
      },
    },

    'fsj03-13-designer-find-issues': {
      spend: 'ai',
      run: async (ctx: StepCtx) => {
        const soar = await ctx.open(fortisoar, 'soar');
        const pb = await savedPlaybook(ctx, soar, await journeyAlert(ctx));
        await soar.ui.designer.openPlaybook({ collectionName: pb.collectionName, playbookName: pb.name });
        if (!(await soar.ui.agenticAssistant.designerComposerOpen())) await soar.ui.agenticAssistant.openAgentic();
        await soar.ui.agenticAssistantRecord.newAgenticConversation();
        await soar.ui.agenticAssistant.runPlaybookQuickAction('find_issues');
        await soar.ui.agenticAssistantRecord.scrollAgenticTranscript('bottom');
        await shownShot(soar, 'fsj03-13-designer-find-issues');
      },
    },
  },
});
