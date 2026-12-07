// Chapter 8, Copilot tab: the one-call playbook run (page 04) in GitHub Copilot CLI (lib/copilot.ts). The only write
// allowed is run_playbook_yaml on the page's own probe (it publishes, runs and cleans up the Agent Lab Probe). The
// effect check is the same as chapter.spec.ts: the probe playbook is gone afterwards. Spends Copilot turns.
import { chapter, expect, promptFor, type Capture, type StepCtx } from 'docubot';
import { boxHost, fortisoarPolicy, labSeed, queryRows } from 'docubot/products/fortisoar';
import { copilotTurn, startCopilotReal } from '../lib/copilot';

const CHAPTER = '08-playbook';
const PROBE_PLAYBOOK = 'Agent Lab Probe';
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
        labSeed('delete-records', 'workflows', 'name', PROBE_PLAYBOOK);
        const t = await startCopilotReal(null, { rows: 60 });
        try {
          const allow = (tool: string, box: string) => tool === 'run_playbook_yaml' && box.includes(PROBE_PLAYBOOK);
          const left = await copilotTurn(t, promptFor(CHAPTER, '04-run-a-playbook-in-one-call', 1), 12 * 60_000, allow);
          expect(left, 'Copilot asked for a write the step does not allow').toBeNull();
          expect(t.term.plainScreen()).toMatch(/agent-lab-ok|succe|finished|complete/i);
          expect(queryRows('workflows', [{ field: 'name', operator: 'eq', value: PROBE_PLAYBOOK }]), 'the probe playbook was left on the box').toHaveLength(0);
          await shot(ctx, 'fsa08-05-run-in-one-call-copilot', t);
        } finally {
          labSeed('delete-records', 'workflows', 'name', PROBE_PLAYBOOK);
          t.kill();
        }
      },
    },
  },
});
