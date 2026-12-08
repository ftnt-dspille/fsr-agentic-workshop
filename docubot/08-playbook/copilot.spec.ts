// Chapter 8, Copilot tab: the one-call playbook run (page 04) in GitHub Copilot CLI (lib/copilot.ts). The only write
// allowed is run_playbook_yaml on the page's own probe (it publishes, runs and cleans up the Probe Playbook). The
// effect check is the same as chapter.spec.ts: the probe playbook is gone afterwards. Spends Copilot turns.
// Cleanup is ledger-backed (lib/owned.ts): only what the run claimed is deleted.
import { chapter, expect, promptFor, type Capture, type StepCtx } from 'docubot';
import { boxHost, fortisoarPolicy, queryRows } from 'docubot/products/fortisoar';
import { copilotTurn, startCopilotReal } from '../lib/copilot';
import { claimBox, ownedDelete } from '../lib/owned';

const CHAPTER = '08-playbook';
const PROBE_PLAYBOOK = 'Probe Playbook';
const PROBE_COLLECTION = 'Probe Playbook';
const CHAPTER_PLAYBOOKS = ['Tag New Alerts', 'Diagnose Practice', 'Escalate Critical Alerts', 'Extract IOCs', 'Device Down Check', 'Close Port Sweep Alerts'];
const shot = (ctx: StepCtx, id: string, t: Parameters<Capture['agent']>[1]) => {
  const host = boxHost();
  return (ctx.capture as unknown as Capture).agent(id, t, { terms: [...new Set([host, host.split(':')[0]])].filter((x) => x.length >= 4) });
};

export default chapter('08-playbook', {
  devices: ['laptop'],
  policy: fortisoarPolicy,
  stepTimeoutMs: 20 * 60 * 1000,
  steps: {
    'fsa08-05-run-in-one-call-copilot': {
      spend: 'subscription',
      run: async (ctx) => {
        ownedDelete('workflow', PROBE_PLAYBOOK);
        ownedDelete('collection', PROBE_COLLECTION);
        const t = await startCopilotReal(null, { rows: 60 });
        try {
          // The page asks to try the playbook once and remove it: the one-call run (with or without its own cleanup), then
          // deleting what that run made. The check after the turn proves nothing else went (the chapter's playbooks stay).
          const allow = (tool: string, box: string) => (tool === 'run_playbook_yaml' && box.includes(PROBE_PLAYBOOK))
            || (tool === 'delete_record' && /workflows|workflow_collections/.test(box));
          const others = () => CHAPTER_PLAYBOOKS.reduce((n, name) => n + queryRows('workflows', [{ field: 'name', operator: 'eq', value: name }]).length, 0);
          const othersBefore = others();
          const left = await copilotTurn(t, promptFor(CHAPTER, '04-run-a-playbook-in-one-call', 1), 12 * 60_000, allow);
          expect(left, 'Copilot asked for a write the step does not allow').toBeNull();
          expect(t.term.plainScreen()).toMatch(/probe-ok|succe|finished|complete/i);
          expect(queryRows('workflows', [{ field: 'name', operator: 'eq', value: PROBE_PLAYBOOK }]), 'the probe playbook was left on the box').toHaveLength(0);
          expect(others(), 'a chapter playbook other than the probe was deleted').toBe(othersBefore);
          await shot(ctx, 'fsa08-05-run-in-one-call-copilot', t);
        } finally {
          claimBox('workflow', PROBE_PLAYBOOK);
          claimBox('collection', PROBE_COLLECTION);
          ownedDelete('workflow', PROBE_PLAYBOOK);
          ownedDelete('collection', PROBE_COLLECTION);
          t.kill();
        }
      },
    },
  },
});
