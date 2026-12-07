// Chapter 3 - from a triage to a playbook: the assistant offers to save the investigation as a playbook, the analyst
// accepts, and the playbook opens in the designer where the assistant can explain it and find its gaps. The seeded
// alerts are named by JOURNEY_TOKEN (the caller seeds them before the run, as for the network beats).
//
// Spend gate: every chat step is a model turn (spend 'ai', DOCUBOT_SPEND_AI=1). Every step opens what it needs:
// the offer step arranges the triage, the designer steps open the saved playbook, and a playbook saved by this run
// is on the scratch ledger, so the chapter's teardown deletes it and reads back that it is gone.
//
//   DOCUBOT_TARGET=<repo> DOCUBOT_SPEND_AI=1 JOURNEY_TOKEN=<token> make chapter CHAPTER=03-investigation-insights
import { chapter, env, expect, fortisoarPolicy, skipStep, type StepCtx } from 'docubot';
import {
  askAgenticAssistant, designerComposerOpen, expandToolRow, fortisoar, hideAgenticYaml, newAgenticConversation, openAgentic, openAgenticAssistant, openPlaybook, playbookOfferAccept, runPlaybookQuickAction, scrollAgenticTranscript, agenticWidget, acceptPlaybookOffer, type FortisoarSession,
} from 'docubot/products/fortisoar';
import {
  feedOf, newestPlaybook, offerPlaybookFromTriage, playbookOfferReady, shownShot, trackSavedPlaybook,
  trackOnce,
} from '../lib/assistantChapter';
import { fsrRecordKind } from 'docubot/products/fortisoar';

const TOKEN = env.value('JOURNEY_TOKEN', '');
const origin = (s: FortisoarSession): string => s.base();

/** The seeded alert whose name carries the token and matches `needle`. */
async function seededAlert(ctx: StepCtx, soar: FortisoarSession, needle: RegExp): Promise<string> {
  const r = await soar.apiGet<{ 'hydra:member'?: Array<{ uuid?: string; name?: string }> } | null>(`/api/3/alerts?$limit=10&$orderby=-createDate&$search=${encodeURIComponent(TOKEN)}`);
  const hit = (r?.['hydra:member'] || []).find((a) => needle.test(String(a.name)));
  expect(hit, `a scratch alert matching ${needle}`).toBeTruthy();
  trackOnce(ctx, fsrRecordKind('alerts'), String(hit!.uuid), String(hit!.name));
  return String(hit!.uuid);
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
  steps: {
    'fsj03-07-endpoint-pivot': {
      spend: 'ai',
      run: async (ctx: StepCtx) => {
        if (!TOKEN) return skipStep('fsj03-07-endpoint-pivot', 'set JOURNEY_TOKEN to the seeded alerts');
        const soar = await ctx.open(fortisoar, 'soar');
        await soar.ui.agenticAssistantRecord.openAgenticAssistant(origin(soar), 'alerts', await seededAlert(ctx, soar, /host ubuntu/i));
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
        if (!TOKEN) return skipStep('fsj03-08-playbook-offer', 'set JOURNEY_TOKEN to the seeded alerts');
        const soar = await ctx.open(fortisoar, 'soar');
        const vnc = await seededAlert(ctx, soar, /Internet VNC session/i);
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
        if (!TOKEN) return skipStep('fsj03-09-playbook-saved', 'set JOURNEY_TOKEN to the seeded alerts');
        const soar = await ctx.open(fortisoar, 'soar');
        const vnc = await seededAlert(ctx, soar, /Internet VNC session/i);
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
        if (!TOKEN) return skipStep('fsj03-10-playbook-designer', 'set JOURNEY_TOKEN to the seeded alerts');
        const soar = await ctx.open(fortisoar, 'soar');
        const pb = await savedPlaybook(ctx, soar, await seededAlert(ctx, soar, /Internet VNC session/i));
        await soar.ui.designer.openPlaybook({ collectionName: pb.collectionName, playbookName: pb.name });
        await shownShot(soar, 'fsj03-10-playbook-designer');
      },
    },

    'fsj03-12-designer-explain': {
      spend: 'ai',
      run: async (ctx: StepCtx) => {
        if (!TOKEN) return skipStep('fsj03-12-designer-explain', 'set JOURNEY_TOKEN to the seeded alerts');
        const soar = await ctx.open(fortisoar, 'soar');
        const pb = await savedPlaybook(ctx, soar, await seededAlert(ctx, soar, /Internet VNC session/i));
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
        if (!TOKEN) return skipStep('fsj03-13-designer-find-issues', 'set JOURNEY_TOKEN to the seeded alerts');
        const soar = await ctx.open(fortisoar, 'soar');
        const pb = await savedPlaybook(ctx, soar, await seededAlert(ctx, soar, /Internet VNC session/i));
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
