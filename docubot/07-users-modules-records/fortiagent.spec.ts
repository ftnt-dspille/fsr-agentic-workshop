// Chapter 7, FortiAgent tabs: the same four page prompts as chapter.spec.ts, driven in the FortiAgent desktop app (docubot's
// FortiagentApp over CDP), with the same effect checks on the box. Each FortiAgent picture is the tab next to the Claude Code
// one on the page.
//
// The MCP server is the one chapter 6 adds (fortiagent.spec.ts there): its command must be the toolkit the pages pin
// (DOCUBOT_PYTHON's venv), so the run proves what a student installs. The toolkit's skills must be in FortiAgent
// (`fsr-agentic-toolkit skills --install --client fortiagent`, page 06-02 section 4); the spec installs them first.
//
// Writes run under withFortiagentApp: the FortiSOAR Change rule is forced to Ask and FortiAI Auto mode off for the run, read
// back and restored. Every card is declined unless it is the exact scratch target of the step (allow below); "Always" and
// "Allow for this thread" are never pressed. Spends FortiAI turns: SPEND_AI=1.
//
// Run one step at a time while building (never `docubot run`):
//   DOCUBOT_TARGET=<repo> SPEND_AI=1 DOCUBOT_PYTHON=<repo>/.page-venv/bin/python FSR_ENV_FILE=<repo>/.env.lab \
//   DOCUBOT_ONLY_STEPS=fsa07-02-create-module-fortiagent node_modules/.bin/playwright test --config=<kit>/playwright.config.ts \
//   <repo>/docubot/07-users-modules-records/fortiagent.spec.ts
import { env, expect, test, shouldRunStep, promptFor } from 'docubot';
import { FortiagentApp, withFortiagentApp, waitForFortiagentLock } from 'docubot/agents';
import { labSeed, moduleExists, queryRows, toolkit } from 'docubot/products/fortisoar';
import { ensureDeviceInventory, grantModuleAccess } from '../lib/device-inventory';
import { allowOnly, fortiagentShot, prepareFortiagent, recommended, stamp, text, finishFortiagent } from '../lib/fortiagent-page';
import { claimBox, ownedDelete, ownedRecords } from '../lib/owned';
import { demoAlertRows } from '../lib/demo-alerts';
import { readOnlyLabCommand } from '../lib/lab-shell';

const CHAPTER = '07-users-modules-records';
const MODULE = 'device_inventory';
const IDS = ['fsa07-01-bulk-triage-fortiagent', 'fsa07-01b-close-false-positive-fortiagent', 'fsa07-02-create-module-fortiagent', 'fsa07-03-seed-records-fortiagent', 'fsa07-03b-handover-fortiagent', 'fsa07-04-record-lifecycle-fortiagent'];
const SEEDS = ['db-server-01', 'web-server-01', 'jump-host-01', 'core-switch-01', 'branch2-firewall'];
const beacon = (n: unknown) => /Beaconing from web-server-01|Outbound beacon to known C2 range/.test(String(n));
const log = stamp('fsa07-fortiagent');
// A read-only look at the lab folder (ls, cat, find of its own files) is the agent's own workspace, not a write: allowed on every sheet.
const READS_OWN_FOLDER: [RegExp, (i: Record<string, any>) => boolean] = [/^Bash$/, (i) => readOnlyLabCommand(String(i.command ?? ''))];

// The close step's question (the closure reason) may carry no Recommended option: take the False Positive one the prompt names.
// The card may word the reason another way than the page names it (Benign, Expected activity, Authorized travel...): take
// any of those. With none and no Recommended option the card is declined, which ends the turn, so the choices are logged.
const CLOSURE_REASON = /False Positive|Benign|Expected|Authori[sz]ed|Travel|Known good|Not malicious/i;
const falsePositiveOrRecommended = async (q: { options: { label: string }[] }) => {
  const pick = q.options.find((o) => /False Positive/i.test(o.label)) ?? q.options.find((o) => CLOSURE_REASON.test(o.label));
  if (pick) return { answer: new RegExp(`^${pick.label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') };
  const rec = await recommended(q);
  if (!rec) log(`closure question offers no reason to take: ${q.options.map((o) => o.label).join(' | ')}`);
  return rec;
};

test.describe.configure({ mode: 'serial' });

test('chapter 7 - fortiagent', async ({ capture }) => {
  test.skip(!env.flag('SPEND_AI'), 'FortiAgent turns: set SPEND_AI=1');
  test.skip(!IDS.some((id) => shouldRunStep(id)), 'no FortiAgent step selected');
  test.setTimeout(60 * 60_000);
  const shot = fortiagentShot(capture);
  const server = prepareFortiagent(log);

  await waitForFortiagentLock(() => withFortiagentApp(server, 'prompt', async (app, proof) => {
    try {
      await proof.assertManual();

      if (shouldRunStep('fsa07-01-bulk-triage-fortiagent')) await test.step('fsa07-01-bulk-triage-fortiagent', async () => {
        const lab = () => demoAlertRows(['name', 'status']);
        labSeed('reset-alerts');
        const before = lab().filter((r) => /\bOpen\b/.test(text(r.status)));
        expect(before.length, 'no Open demo alert to triage').toBeGreaterThan(0);
        await app.newChat();
        await app.send(promptFor(CHAPTER, '01-bulk-triage', 1));
        const r = await app.runTurn({
          allow: allowOnly([READS_OWN_FOLDER,
            [/bulk_update_records/, (i) => i.module === 'alerts' && /Investigating/.test(text(i.set ?? i.records))],
            [/update_record/, (i) => i.module === 'alerts' && /Investigating/.test(text(i.data))],
            [/verify_write/, () => true],   // the read-back of the status change above: reads the record, changes nothing
          ]),
          onSheet: async () => 'approve',
          onQuestion: recommended,
        });
        log(`cards ${r.sheets.length}, approved ${r.answers.filter((a) => a === 'approve').length}`);
        const after = lab();
        expect(after.filter((x) => beacon(x.name) && !/Investigating/.test(text(x.status))), 'a beacon alert is not Investigating').toHaveLength(0);
        expect(after.filter((x) => !beacon(x.name) && !/\bOpen\b/.test(text(x.status))), 'an alert the prompt does not name changed').toHaveLength(0);
        await shot(app, 'fsa07-01-bulk-triage-fortiagent');
      });

      if (shouldRunStep('fsa07-01b-close-false-positive-fortiagent')) await test.step('fsa07-01b-close-false-positive-fortiagent', async () => {
        const okafor = () => queryRows('alerts', [{ field: 'name', operator: 'like', value: '%j.okafor%' }], { fields: ['name', 'status', 'uuid'] });
        if (!okafor().some((r) => /\bOpen\b/.test(text(r.status)))) labSeed('reset-alerts');
        const target = okafor()[0];
        expect(target, 'the j.okafor demo alert is missing').toBeTruthy();
        await app.newChat();
        await app.send(promptFor(CHAPTER, '01-bulk-triage', 2));
        await app.runTurn({
          allow: allowOnly([READS_OWN_FOLDER,
            [/update_record/, (i) => i.module === 'alerts' && /Closed/.test(text(i.data))],
            [/add_comment/, (i) => i.module === 'alerts'],
          ]),
          onSheet: async () => 'approve',
          onQuestion: falsePositiveOrRecommended,
        });
        expect(text(okafor().find((r) => r.uuid === target.uuid)?.status), 'the j.okafor alert is not Closed').toMatch(/Closed/);
        expect(text(toolkit('record_timeline', { ref: target.uuid, module: 'alerts', source: 'comments' })), 'no comment with the reason').toMatch(/Lisbon|conference/i);
        await shot(app, 'fsa07-01b-close-false-positive-fortiagent');
      });

      if (shouldRunStep('fsa07-02-create-module-fortiagent')) await test.step('fsa07-02-create-module-fortiagent', async () => {
        // The chat must show a fresh create (the Claude step, or an earlier run, may have just made it): tear it down first.
        if (moduleExists(MODULE)) ownedDelete('module', MODULE);
        await app.newChat();
        await app.send(promptFor(CHAPTER, '02-create-a-module', 1));
        await app.runTurn({
          allow: allowOnly([READS_OWN_FOLDER,
            [/provision_module/, (i) => i.module === MODULE],
            [/create_record|upsert_record|get_or_create_record/, (i) => i.module === MODULE && i.data?.hostname === 'build-server-01'],
          ]),
          onSheet: async () => 'approve',
          onQuestion: recommended,
        });
        if (moduleExists(MODULE)) claimBox('module', MODULE);
        const schema = text(toolkit('describe_module', { module: MODULE }));
        for (const f of ['hostname', 'ip_address', 'owner', 'criticality', 'notes']) expect(schema).toContain(f);
        const rec = queryRows(MODULE, [{ field: 'hostname', operator: 'eq', value: 'build-server-01' }], { fields: ['criticality'] });
        expect(rec.length, 'the agent created build-server-01').toBeGreaterThan(0);
        expect(text(rec[0].criticality)).toContain('High');
        await shot(app, 'fsa07-02-create-module-fortiagent');
      });

      if (shouldRunStep('fsa07-03-seed-records-fortiagent')) await test.step('fsa07-03-seed-records-fortiagent', async () => {
        expect(moduleExists(MODULE), `${MODULE} missing: run fsa07-02 first`).toBe(true);
        // The page creates these three; left over from a rerun, the agent only reports "already existed".
        for (const h of [...SEEDS, 'build-server-01']) ownedRecords(MODULE, 'hostname', h);
        await app.newChat();
        await app.send(promptFor(CHAPTER, '03-work-with-records', 1));
        await app.runTurn({
          allow: allowOnly([READS_OWN_FOLDER, [/create_record|upsert_record|get_or_create_record|bulk_upsert/, (i) => i.module === MODULE && SEEDS.some((h) => text(i).includes(h))]]),
          onSheet: async () => 'approve',
          onQuestion: recommended,
        });
        const names = queryRows(MODULE, [{ field: 'hostname', operator: 'like', value: '%-%' }], { fields: ['hostname'] }).map((r) => r.hostname);
        for (const h of SEEDS) expect(names.filter((n) => n === h), `${h} exactly once`).toHaveLength(1);
        // The page's query: the answer names the two High/Critical hosts and not the Medium one.
        const reply = await app.lastReply();
        expect(reply).toMatch(/db-server-01/);
        expect(reply).toMatch(/jump-host-01/);
        expect(reply).toMatch(/core-switch-01/);
        await shot(app, 'fsa07-03-seed-records-fortiagent');
      });

      if (shouldRunStep('fsa07-03b-handover-fortiagent')) await test.step('fsa07-03b-handover-fortiagent', async () => {
        const sw = () => queryRows(MODULE, [{ field: 'hostname', operator: 'eq', value: 'core-switch-01' }], { fields: ['owner', 'notes', 'uuid'] })[0];
        expect(sw(), 'core-switch-01 missing: run fsa07-03 first').toBeTruthy();
        toolkit('update_record', { module: MODULE, ref: sw().uuid, data: { owner: 'network-team', notes: '' } });
        await app.newChat();
        await app.send(promptFor(CHAPTER, '03-work-with-records', 2));
        await app.runTurn({
          allow: allowOnly([READS_OWN_FOLDER, [/update_record/, (i) => i.module === MODULE && /net-ops/.test(text(i.data))]]),
          onSheet: async () => 'approve',
          onQuestion: recommended,
        });
        expect(String(sw().owner), 'core-switch-01 is not owned by net-ops').toBe('net-ops');
        await shot(app, 'fsa07-03b-handover-fortiagent');
      });

      if (shouldRunStep('fsa07-04-record-lifecycle-fortiagent')) await test.step('fsa07-04-record-lifecycle-fortiagent', async () => {
        ensureDeviceInventory({ handover: true });   // arrange: the module and the 03b handover, so ONLY=<this id> runs alone
        await app.newChat();
        await app.send(promptFor(CHAPTER, '03-work-with-records', 3));
        const r = await app.runTurn({ allow: () => false });
        expect(r.sheets, 'a read asks nothing').toHaveLength(0);
        expect(await app.lastReply(), 'the answer reports the owner change').toMatch(/owner|net-ops/i);
        await shot(app, 'fsa07-04-record-lifecycle-fortiagent');
      });
    } finally {
      await app.cleanup();
    }
  }, { launch: true, dismissUpdateNotice: true, log, rule: { log, read: 'allow' } }), { log });
  await finishFortiagent();
});
