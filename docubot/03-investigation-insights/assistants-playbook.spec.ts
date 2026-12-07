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
  apiViaApp, askAgenticAssistant, designerComposerOpen, expandToolRow, fortisoar, hideAgenticYaml, newAgenticConversation,
  openAgentic, openAgenticAssistant, openPlaybook, playbookOfferAccept, runPlaybookQuickAction, scrollAgenticTranscript,
  agenticWidget, acceptPlaybookOffer, type FortisoarSession,
} from 'docubot/products/fortisoar';
import {
  feedOf, newestPlaybook, offerPlaybookFromTriage, playbookOfferReady, shownShot, trackSavedPlaybook,
} from '../lib/assistantChapter';

const TOKEN = env.value('JOURNEY_TOKEN', '');
const origin = (s: FortisoarSession): string => new URL(s.page.url()).origin;

/** The seeded alert whose name carries the token and matches `needle`. */
async function seededAlert(soar: FortisoarSession, needle: RegExp): Promise<string> {
  const r = await apiViaApp<{ 'hydra:member'?: Array<{ uuid?: string; name?: string }> } | null>(
    soar.page, 'GET', `/api/3/alerts?$limit=10&$orderby=-createDate&$search=${encodeURIComponent(TOKEN)}`);
  const hit = (r?.['hydra:member'] || []).find((a) => needle.test(String(a.name)));
  expect(hit, `a scratch alert matching ${needle}`).toBeTruthy();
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
    await acceptPlaybookOffer(soar.page);
    pb = await newestPlaybook(soar);
    if (pb) trackSavedPlaybook(ctx, pb);
  }
  expect(pb, 'the saved playbook exists').toBeTruthy();
  return pb!;
}

export default chapter('03-assistants-playbook', {
  devices: ['soar'],
  policy: fortisoarPolicy,
  scratch: ['workflows'],
  steps: {
    'fsj03-07-endpoint-pivot': {
      spend: 'ai',
      run: async (ctx: StepCtx) => {
        if (!TOKEN) return skipStep('fsj03-07-endpoint-pivot', 'set JOURNEY_TOKEN to the seeded alerts');
        const soar = await ctx.open(fortisoar, 'soar');
        await openAgenticAssistant(soar.page, origin(soar), 'alerts', await seededAlert(soar, /host ubuntu/i));
        await newAgenticConversation(soar.page);
        await askAgenticAssistant(soar.page, feedOf(soar),
          'What does the endpoint say about this host? Is there anything running or leaving it that should worry me?');
        await expandToolRow(soar.page, /FortiEDR|EDR|endpoint|host|SIEM/i);
        await shownShot(soar, 'fsj03-07-endpoint-pivot', agenticWidget(soar.page));
      },
    },

    'fsj03-08-playbook-offer': {
      spend: 'ai',
      run: async (ctx: StepCtx) => {
        if (!TOKEN) return skipStep('fsj03-08-playbook-offer', 'set JOURNEY_TOKEN to the seeded alerts');
        const soar = await ctx.open(fortisoar, 'soar');
        const vnc = await seededAlert(soar, /Internet VNC session/i);
        await offerPlaybookFromTriage(soar, feedOf(soar), origin(soar), vnc, {
          onReady: () => shownShot(soar, 'fsj03-08a-ready-to-automate', agenticWidget(soar.page)),
        });
        await playbookOfferAccept(soar.page).scrollIntoViewIfNeeded();
        await shownShot(soar, 'fsj03-08-playbook-offer', agenticWidget(soar.page));
      },
    },

    'fsj03-09-playbook-saved': {
      spend: 'ai',
      run: async (ctx: StepCtx) => {
        if (!TOKEN) return skipStep('fsj03-09-playbook-saved', 'set JOURNEY_TOKEN to the seeded alerts');
        const soar = await ctx.open(fortisoar, 'soar');
        const vnc = await seededAlert(soar, /Internet VNC session/i);
        if (!(await playbookOfferReady(soar))) {
          // Arranged: the offer is taken from the triage first when this step runs alone.
          await offerPlaybookFromTriage(soar, feedOf(soar), origin(soar), vnc);
        }
        await acceptPlaybookOffer(soar.page);
        const pb = await newestPlaybook(soar);
        if (pb) trackSavedPlaybook(ctx, pb);
        await scrollAgenticTranscript(soar.page, 'bottom');
        await shownShot(soar, 'fsj03-09-playbook-saved', agenticWidget(soar.page));
      },
    },

    'fsj03-10-playbook-designer': {
      spend: 'ai',
      run: async (ctx: StepCtx) => {
        if (!TOKEN) return skipStep('fsj03-10-playbook-designer', 'set JOURNEY_TOKEN to the seeded alerts');
        const soar = await ctx.open(fortisoar, 'soar');
        const pb = await savedPlaybook(ctx, soar, await seededAlert(soar, /Internet VNC session/i));
        await openPlaybook(soar.page, { collectionName: pb.collectionName, playbookName: pb.name });
        await shownShot(soar, 'fsj03-10-playbook-designer');
      },
    },

    'fsj03-12-designer-explain': {
      spend: 'ai',
      run: async (ctx: StepCtx) => {
        if (!TOKEN) return skipStep('fsj03-12-designer-explain', 'set JOURNEY_TOKEN to the seeded alerts');
        const soar = await ctx.open(fortisoar, 'soar');
        const pb = await savedPlaybook(ctx, soar, await seededAlert(soar, /Internet VNC session/i));
        await openPlaybook(soar.page, { collectionName: pb.collectionName, playbookName: pb.name });
        await openAgentic(soar.page);
        await hideAgenticYaml(soar.page);
        await runPlaybookQuickAction(soar.page, 'explain');
        await scrollAgenticTranscript(soar.page, 'top');
        await shownShot(soar, 'fsj03-12-designer-explain');
      },
    },

    'fsj03-13-designer-find-issues': {
      spend: 'ai',
      run: async (ctx: StepCtx) => {
        if (!TOKEN) return skipStep('fsj03-13-designer-find-issues', 'set JOURNEY_TOKEN to the seeded alerts');
        const soar = await ctx.open(fortisoar, 'soar');
        const pb = await savedPlaybook(ctx, soar, await seededAlert(soar, /Internet VNC session/i));
        await openPlaybook(soar.page, { collectionName: pb.collectionName, playbookName: pb.name });
        if (!(await designerComposerOpen(soar.page))) await openAgentic(soar.page);
        await newAgenticConversation(soar.page);
        await runPlaybookQuickAction(soar.page, 'find_issues');
        await scrollAgenticTranscript(soar.page, 'bottom');
        await shownShot(soar, 'fsj03-13-designer-find-issues');
      },
    },
  },
});
