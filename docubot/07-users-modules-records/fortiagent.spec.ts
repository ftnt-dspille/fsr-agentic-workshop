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
import * as os from 'os';
import * as path from 'path';
import { spawnSync } from 'child_process';
import { env, expect, test, shouldRunStep, promptFor } from 'docubot';
import { FortiagentApp, withFortiagentApp, waitForFortiagentLock, type ApprovalSheet } from 'docubot/agents';
import { boxHost, boxIdentity, labSeed, moduleExists, queryRows, toolkit, toolkitVenvMasks } from 'docubot/products/fortisoar';
import '../lib/pageToolkit';

const CHAPTER = '07-users-modules-records';
const MODULE = 'agentlab_assets';
const FA = process.env.FORTIAGENT_BIN || '/Applications/FortiAgent.app/Contents/Resources/bin/fortiagent';
const IDS = ['fsa07-01-bulk-triage-fortiagent', 'fsa07-02-create-module-fortiagent', 'fsa07-03-seed-records-fortiagent', 'fsa07-04-record-lifecycle-fortiagent'];
const SEEDS = ['db-server-01', 'web-server-01', 'jump-host-01'];
const log = (m: string) => console.log(`[fsa07-fortiagent ${new Date().toISOString().slice(11, 19)}] ${m}`);
const text = (v: unknown) => JSON.stringify(v ?? '');

function fa(args: string[]): string {
  const r = spawnSync(FA, args, { encoding: 'utf8', input: '', timeout: 60_000 });
  if (r.status !== 0) throw new Error(`fortiagent ${args.join(' ')}: ${r.stderr || r.stdout}`);
  return r.stdout;
}

/** The enabled FortiAgent server that runs the pinned toolkit (chapter 6 adds it). */
function pageServer(): string {
  const bin = path.join(path.dirname(process.env.DOCUBOT_PYTHON || process.env.FSR_PYTHON || ''), 'fsr-agentic-toolkit');
  const rows = JSON.parse(fa(['mcp', 'list', '--json'])) as { id: string; enabled?: boolean; userConfig?: { command?: string } }[];
  const hit = rows.filter((s) => s.enabled !== false && String(s.userConfig?.command || '') === bin);
  if (hit.length !== 1) throw new Error(`need exactly one enabled FortiAgent server running ${bin} (chapter 6 adds it); found ${hit.map((s) => s.id).join(', ') || 'none'}`);
  return hit[0].id;
}

/** The step's own write, and nothing else: tool name plus a check on the engine's real input. */
/** A question card: take the option the agent marks (Recommended); anything else is declined by the driver's policy. */
const recommended = async (q: { options: { label: string }[] }) =>
  (q.options.some((o) => /Recommended/i.test(o.label)) ? { answer: /Recommended/i } : undefined);

const allowOnly = (rules: Array<[RegExp, (i: Record<string, any>) => boolean]>) =>
  (s: ApprovalSheet, input?: Record<string, unknown>) => rules.some(([tool, ok]) => tool.test(s.tool) && !!input && ok(input as Record<string, any>));

test.describe.configure({ mode: 'serial' });

test('chapter 7 - fortiagent', async ({ capture }) => {
  test.skip(!env.flag('SPEND_AI'), 'FortiAgent turns: set SPEND_AI=1');
  test.skip(!IDS.some((id) => shouldRunStep(id)), 'no FortiAgent step selected');
  test.setTimeout(60 * 60_000);
  const host = boxHost();
  const who = boxIdentity();
  const showAs = { ...Object.fromEntries(toolkitVenvMasks()), [os.homedir()]: '/Users/student',
    [host]: 'fortisoar.example.com', [host.replace(/:\d+$/, '')]: 'fortisoar.example.com', [who.loginid]: 'agentlab', [who.name]: 'Agent Lab' };
  const shot = (app: FortiagentApp, id: string) => capture.shot(app.page, id, { showAs, scrubSkip: ['date-or-time'] });

  const bin = path.join(path.dirname(process.env.DOCUBOT_PYTHON || process.env.FSR_PYTHON || ''), 'fsr-agentic-toolkit');
  // The engine can be slow right after a restart; the install is idempotent, so a second try only finishes it.
  let sk = spawnSync(bin, ['skills', '--install', '--client', 'fortiagent'], { encoding: 'utf8', timeout: 300_000 });
  for (let i = 0; i < 2 && sk.status !== 0; i++) {
    log(`skills install exited ${sk.status}; retrying`);
    sk = spawnSync(bin, ['skills', '--install', '--client', 'fortiagent'], { encoding: 'utf8', timeout: 300_000 });
  }
  expect(sk.status, `skills --install --client fortiagent: ${sk.stdout}${sk.stderr}`).toBe(0);
  const server = pageServer();
  log(`server ${server}; skills: ${sk.stdout.split('\n').filter(Boolean).length} lines`);

  await waitForFortiagentLock(() => withFortiagentApp(server, 'prompt', async (app, proof) => {
    try {
      await proof.assertManual();

      if (shouldRunStep('fsa07-01-bulk-triage-fortiagent')) await test.step('fsa07-01-bulk-triage-fortiagent', async () => {
        const lab = () => queryRows('alerts', [{ field: 'name', operator: 'like', value: 'Agent Lab%' }], { fields: ['name', 'status'] });
        labSeed('reset-alerts');
        const before = lab().filter((r) => /\bOpen\b/.test(text(r.status)));
        expect(before.length, 'no Open "Agent Lab" alert to triage').toBeGreaterThan(0);
        await app.newChat();
        await app.send(promptFor(CHAPTER, '01-bulk-triage', 1));
        const r = await app.runTurn({
          allow: allowOnly([
            [/bulk_update_records/, (i) => i.module === 'alerts' && /Investigating/.test(text(i.set ?? i.records))],
            [/update_record/, (i) => i.module === 'alerts' && /Investigating/.test(text(i.data))],
          ]),
          onSheet: async () => 'approve',
          onQuestion: recommended,
        });
        log(`cards ${r.sheets.length}, approved ${r.answers.filter((a) => a === 'approve').length}`);
        const after = lab();
        expect(after.filter((x) => /\bOpen\b/.test(text(x.status))), 'Open Agent Lab alerts remain').toHaveLength(0);
        await shot(app, 'fsa07-01-bulk-triage-fortiagent');
      });

      if (shouldRunStep('fsa07-02-create-module-fortiagent')) await test.step('fsa07-02-create-module-fortiagent', async () => {
        if (moduleExists(MODULE)) labSeed('delete-records', MODULE, 'hostname', 'build-server-01');
        await app.newChat();
        await app.send(promptFor(CHAPTER, '02-create-a-module', 1));
        await app.runTurn({
          allow: allowOnly([
            [/provision_module/, (i) => i.module === MODULE],
            [/create_record|upsert_record|get_or_create_record/, (i) => i.module === MODULE && i.data?.hostname === 'build-server-01'],
          ]),
          onSheet: async () => 'approve',
          onQuestion: recommended,
        });
        const schema = text(toolkit('describe_module', { module: MODULE }));
        for (const f of ['hostname', 'ip_address', 'owner', 'criticality', 'notes']) expect(schema).toContain(f);
        const rec = queryRows(MODULE, [{ field: 'hostname', operator: 'eq', value: 'build-server-01' }], { fields: ['criticality'] });
        expect(rec.length, 'the agent created build-server-01').toBeGreaterThan(0);
        expect(text(rec[0].criticality)).toContain('High');
        await shot(app, 'fsa07-02-create-module-fortiagent');
      });

      if (shouldRunStep('fsa07-03-seed-records-fortiagent')) await test.step('fsa07-03-seed-records-fortiagent', async () => {
        expect(moduleExists(MODULE), `${MODULE} missing: run fsa07-02 first`).toBe(true);
        await app.newChat();
        await app.send(promptFor(CHAPTER, '03-work-with-records', 1));
        await app.runTurn({
          allow: allowOnly([[/create_record|upsert_record|get_or_create_record|bulk_upsert/, (i) => i.module === MODULE && SEEDS.some((h) => text(i).includes(h))]]),
          onSheet: async () => 'approve',
          onQuestion: recommended,
        });
        const names = queryRows(MODULE, [{ field: 'hostname', operator: 'like', value: '%-%' }], { fields: ['hostname'] }).map((r) => r.hostname);
        for (const h of SEEDS) expect(names.filter((n) => n === h), `${h} exactly once`).toHaveLength(1);
        // The page's query: the answer names the two High/Critical hosts and not the Medium one.
        const reply = await app.lastReply();
        expect(reply).toMatch(/db-server-01/);
        expect(reply).toMatch(/jump-host-01/);
        await shot(app, 'fsa07-03-seed-records-fortiagent');
      });

      if (shouldRunStep('fsa07-04-record-lifecycle-fortiagent')) await test.step('fsa07-04-record-lifecycle-fortiagent', async () => {
        await app.newChat();
        await app.send(promptFor(CHAPTER, '03-work-with-records', 2));
        const r = await app.runTurn({ allow: () => false });
        expect(r.sheets, 'a read asks nothing').toHaveLength(0);
        expect(await app.lastReply(), 'the answer reports the create').toMatch(/creat/i);
        await shot(app, 'fsa07-04-record-lifecycle-fortiagent');
      });
    } finally {
      await app.cleanup();
    }
  }, { launch: true, dismissUpdateNotice: true, log, rule: { log, read: 'allow' } }), { log });
  await FortiagentApp.quitApp();
});
