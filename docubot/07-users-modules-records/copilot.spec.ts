// Chapter 7, Copilot tabs: two of the page prompts driven in GitHub Copilot CLI (lib/copilot.ts, a real terminal), with
// the same effect checks on the box as chapter.spec.ts. Copilot asks before every tool: reads are answered by the
// driver, and the one write this chapter allows is the bulk-triage status change on the demo alerts (the lab's own
// scratch records, reset first by `reset-alerts`). Nothing else is approved; "don't ask again" is never pressed.
// Spends Copilot turns (subscription): SPEND=subscription.
import { chapter, expect, promptFor, type Capture, type StepCtx } from 'docubot';
import { boxHost, fortisoarPolicy, labSeed, queryRows } from 'docubot/products/fortisoar';
import { copilotTurn, startCopilotReal } from '../lib/copilot';
import { demoAlertRows } from '../lib/demo-alerts';
import { ensureDeviceInventory } from '../lib/device-inventory';

const CHAPTER = '07-users-modules-records';
const MODULE = 'device_inventory';
const text = (v: unknown) => JSON.stringify(v ?? '');
const shot = (ctx: StepCtx, id: string, t: Parameters<Capture['agent']>[1]) => {
  const host = boxHost();
  return (ctx.capture as unknown as Capture).agent(id, t, { terms: [...new Set([host, host.split(':')[0]])].filter((x) => x.length >= 4) });
};

export default chapter('07-users-modules-records', {
  devices: ['laptop'],
  policy: fortisoarPolicy,
  stepTimeoutMs: 20 * 60 * 1000,
  steps: {
    'fsa07-01-bulk-triage-copilot': {
      spend: 'subscription',
      run: async (ctx) => {
        const lab = () => demoAlertRows(['name', 'status']);
        labSeed('reset-alerts');
        const before = lab().filter((r) => /\bOpen\b/.test(text(r.status)));
        expect(before.length, 'no Open demo alert to triage').toBeGreaterThan(0);
        const t = await startCopilotReal(null, { rows: 50 });
        try {
          // The only write allowed: a status change to Investigating on alerts. verify_write is the read-back of that write
          // (it reads the record, changes nothing), so the step lets Copilot check its own change.
          const allow = (tool: string, box: string) => (/^(update_record|bulk_update_records)$/.test(tool) && /"alerts"/.test(box) && /Investigating/.test(box))
            || tool === 'verify_write';
          const left = await copilotTurn(t, promptFor(CHAPTER, '01-bulk-triage', 1), 15 * 60_000, allow);
          // Copilot stops at the first ask this step does not allow: a question or a tool outside the status change. Name it.
          expect(left, `Copilot asked for something the step does not allow (tool: ${left}): ${t.term.plainScreen().split('\n').filter((l) => /\S/.test(l)).slice(-12).join(' | ').slice(0, 600)}`).toBeNull();
          const after = lab();
          const beacon = (n: unknown) => /Beaconing from web-server-01|Outbound beacon to known C2 range/.test(String(n));
          expect(after.filter((x) => beacon(x.name) && !/Investigating/.test(text(x.status))), 'a beacon alert is not Investigating').toHaveLength(0);
          expect(after.filter((x) => !beacon(x.name) && !/\bOpen\b/.test(text(x.status))), 'an alert the prompt does not name changed').toHaveLength(0);
          await shot(ctx, 'fsa07-01-bulk-triage-copilot', t);
        } finally {
          t.kill();
        }
      },
    },

    'fsa07-04-record-lifecycle-copilot': {
      spend: 'subscription',
      run: async (ctx) => {
        // Arrange: the module, its seed records and the 03b handover (what the earlier steps leave), so ONLY=<this id> runs alone.
        ensureDeviceInventory({ handover: true });
        const rec = queryRows(MODULE, [{ field: 'hostname', operator: 'eq', value: 'core-switch-01' }])[0];
        expect(rec, 'core-switch-01 not found after the arrange').toBeTruthy();
        const t = await startCopilotReal(null, { rows: 50 });
        try {
          const allowHistory = (tool: string) => /^(get_record_history|record_timeline)$/.test(tool);
          const left = await copilotTurn(t, promptFor(CHAPTER, '03-work-with-records', 3), 10 * 60_000, allowHistory);
          expect(left, 'a read-only turn never asks for a write').toBeNull();
          // The prompt asks who changed it and when: the answer must name the actor and a date (the field list is optional).
          expect(t.term.plainScreen()).toMatch(/(CS Admin|admin)[\s\S]{0,200}\d{4}-\d{2}-\d{2}|\d{4}-\d{2}-\d{2}[\s\S]{0,200}(CS Admin|admin)/i);
          await shot(ctx, 'fsa07-04-record-lifecycle-copilot', t);
        } finally {
          t.kill();
        }
      },
    },
  },
});
