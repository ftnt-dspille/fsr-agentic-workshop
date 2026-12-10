// Chapter 7 - users, modules and records (Part 2: the agent WRITES to the box).
// Four documented steps: bulk triage, create a custom module, seed records, read
// the record lifecycle. Each step has two halves:
//   1. the agent half (PRIMARY): a real Claude Code TUI turn driven by the
//      page's OWN prompt (promptFor) and captured with capture.agent (a real
//      terminal). It spends
//      credits, so it runs when SPEND_AI=1 (the workshop-wide spend gate). With
//      SPEND_AI unset the TUI captures are skipped (logged, not green) and the
//      toolkit performs the write instead so the effect half still has work.
//   2. the effect half: fsr-agentic-toolkit calls (the same tools the agent
//      uses) that read the box and prove the write really happened. Always on.
//      When the agent half is off, the effect half first performs the same write
//      itself through the toolkit, so the check still has something to prove.
// The two browser captures (module in the UI, records grid) prove the UI view.
//
// Live-only. Ported from tools/e2e/07-users-modules-records.spec.js (API proof)
// and tools/e2e/captures/ch07.spec.js. Verify one spec at a time through Playwright
// (never `docubot run`, which starts every spec):
//   DOCUBOT_TARGET=<repo> SPEND_AI=1 DOCUBOT_SEED=1 FSR_ENV_FILE=<repo>/.env.lab \
//   FSR_PYTHON=<python with the toolkit> DOCUBOT_MCP_CONFIG=<repo>/.agent-lab/.mcp.json \
//   node_modules/.bin/playwright test --config=<kit>/playwright.config.ts \
//   --tsconfig=<kit>/tsconfig.json <repo>/docubot/07-users-modules-records/chapter.spec.ts
// The live TUI turns need the three facts chapter 6 diagnosed the hard way: a
// PATH-pinned claude 2.1.321 (2.1.322 stalls big multi-tool turns), ENABLE_TOOL_SEARCH=false
// (deferring the lab server's 74 tools behind ToolSearch triggers the same stall), and
// DOCUBOT_CLAUDE_ALLOW="mcp__fortisoar-lab__*" for the plain agent turns (fsa07-02's
// governed approval flow answers its own prompts).
//
// Env: SPEND_AI=1 for the agent captures; DOCUBOT_SEED=1 seeds the demo
// alerts (labSeed('seed')); DOCUBOT_MCP_CONFIG for the agent launches. The module and
// records are CREATED by the agent in steps 02/03, so they are not pre-seeded.
//
// Prerequisites: the read-only guard is OFF in DOCUBOT_MCP_CONFIG (no
// FSR_MCP_READONLY); the demo alerts exist and are Open for
// fsa07-01 (the spec resets the demo alerts to the seeded set first).
import { env, expect, test, SCRUB } from 'docubot';
import { clearGridFilter, filterGridRow, goToModuleList, openRecord } from 'docubot/products/fortisoar';
import { laptopAgentReal } from '../lib/agentlab';
import { claimBox, ownedDelete, ownedRecords } from '../lib/owned';
import { ensureDeviceInventory } from '../lib/device-inventory';
import { demoAlertRows } from '../lib/demo-alerts';
import { governedTurnIn, snapFrom, startClaude } from '../lib/approve';
import type { GovernedAllow } from 'docubot/agents';
import { LAB_READ_SHELL } from '../lib/lab-shell';
import { labSeed, moduleExists, queryRows, toolkit } from 'docubot/products/fortisoar';
import { shouldRunStep } from 'docubot';
import { promptFor } from 'docubot';

// Mask only truly sensitive values; the scrub backstop still refuses a real lab
// IP, hostname, key or sensitive term. These grids show TEST-NET documentation
// IPs (203.0.113.x, which pass), dates, and record UUIDs (read as key-like tokens
// but not secrets, and no real key renders here), so those categories are skipped.
const SKIP_RECORD = SCRUB.record;

test.describe.configure({ mode: 'serial' });

const CHAPTER = '07-users-modules-records';
const MODULE = 'device_inventory';
const RUN_AGENT = env.flag('SPEND_AI');
// Read-only shell for the build steps (lib/lab-shell.ts): the agent lists and reads the lab folder it works in.
const READ_SHELL = LAB_READ_SHELL;

const text = (v: unknown) => JSON.stringify(v ?? '');
const query = queryRows;

const SEEDS = [
  { hostname: 'db-server-01', ip_address: '203.0.113.10', owner: 'dba-team', criticality: 'Critical' },
  { hostname: 'web-server-01', ip_address: '203.0.113.20', owner: 'web-team', criticality: 'Medium' },
  { hostname: 'jump-host-01', ip_address: '203.0.113.30', owner: 'secops', criticality: 'High' },
  { hostname: 'core-switch-01', ip_address: '203.0.113.1', owner: 'network-team', criticality: 'Critical' },
  { hostname: 'branch2-firewall', ip_address: '203.0.113.2', owner: 'network-team', criticality: 'High' },
];
// The two the page's prompt adds new (the network devices); the arrange removes them so the agent adds them.
const NEW_SEEDS = ['core-switch-01', 'branch2-firewall'];
// The two demo alerts page 1 asks the agent to take: the C2 beacons. Every other demo alert stays Open.
const BEACONS = [/Beaconing from web-server-01/, /Outbound beacon to known C2 range/];
const FALSE_POSITIVE = /Impossible-travel sign-in for j\.okafor/;

test('chapter 7 - users, modules and records', async ({ gui, capture, page }) => {
  test.setTimeout(30 * 60 * 1000);

  // CONFIGURE: gated so a plain capture run never mutates the box. Seeds the
  // The demo alerts that fsa07-01 triages (idempotent). The custom
  // module and its records are built by the agent itself in 02/03.
  if (env.flag('DOCUBOT_SEED')) await test.step('configure: seed prerequisites', async () => {
    labSeed('seed');
  });
  if (!RUN_AGENT) console.log('[ch07] agent-TUI captures skipped: set SPEND_AI=1 (spends credits); effect checks still run');

  if (shouldRunStep('fsa07-01-bulk-triage')) await test.step('fsa07-01-bulk-triage', async () => {
    const lab = () => demoAlertRows(['name', 'status']);
    const isOpen = (r: any) => /\bOpen\b/.test(text(r.status));
    const isInvestigating = (r: any) => /Investigating/.test(text(r.status));

    // Precondition: exactly the seeded demo alerts, all Open. Earlier chapters and
    // reruns leave extra alerts behind, which would change what the
    // agent moves; the reset returns the box to the page's starting state.
    labSeed('reset-alerts');
    const openBefore = lab().filter(isOpen);
    expect(openBefore.length, 'the reset should leave every demo alert Open').toBe(lab().length);
    expect(openBefore.length, 'no Open demo alert to triage').toBeGreaterThan(0);

    if (RUN_AGENT) {
      // The status change is approved only on the two beacon alerts. The box has look-alike beacon alerts (an older copy
      // from an earlier run), so the agent may stop to ask which two: that question is declined, and the turn is nudged
      // to go ahead. A wrong pick is declined softly, so the agent retries on the right one.
      const prompt = promptFor(CHAPTER, '01-bulk-triage', 1);
      const run = await startClaude(page, { bash: READ_SHELL });
      let kept = run;
      try {
        // Either write may make the two beacon changes: both are optional, and the turn must approve one of them.
        const record = await governedTurnIn(run, prompt, [
          { tool: 'update_record', args: { module: 'alerts' }, required: false, soft: true,
            check: (a: any) => (/Investigating/.test(text(a.data)) ? undefined : 'only the status changes, to Investigating') },
          { tool: 'bulk_update_records', args: { module: 'alerts' }, required: false, soft: true,
            check: (a: any) => (/Investigating/.test(text(a.set ?? a.records)) ? undefined : 'only the status changes, to Investigating') },
        ], { nudge: 'Yes, go ahead.', timeoutMs: 15 * 60_000, fresh: () => startClaude(page, { bash: READ_SHELL }), rearrange: () => labSeed('reset-alerts'), onKeep: (r) => { kept = r; }, tolerateDeny: [{ tool: 'AskUserQuestion', reason: 'the agent may stop to ask which two alerts are the beacons; the question is declined and the turn goes on' }, { tool: 'Bash', reason: 'read-only lab shell refuses exploration' }] });
        expect(record.calls.some((c) => c.decision === 'approved'), 'no beacon status change was approved').toBe(true);
        await capture.agent('fsa07-01-bulk-triage', kept.real);
      } finally {
        run.session.kill();
        kept.session.kill();
      }
    } else {
      // Same mechanism without the agent: one update per matching alert.
      for (const r of openBefore.filter((x) => BEACONS.some((re) => re.test(String(x.name))))) {
        toolkit('update_record', { module: 'alerts', ref: r['@id'] || `/api/3/alerts/${r.uuid}`, data: { status: 'Investigating' } });
      }
    }

    // Effect: the two beacon alerts are Investigating, and every other demo alert is still Open.
    const after = lab();
    for (const re of BEACONS) {
      const hit = after.filter((r) => re.test(String(r.name)));
      expect(hit.length, `no alert matching ${re}`).toBeGreaterThan(0);
      for (const r of hit) expect(isInvestigating(r), `${r.name} is not Investigating`).toBe(true);
    }
    const others = after.filter((r) => !BEACONS.some((re) => re.test(String(r.name))));
    for (const r of others) expect(isOpen(r), `${r.name} changed, but the prompt names only the two beacons`).toBe(true);

    // UI: the alerts grid searched for the beacons, showing their new status.
    const soar = await gui('soar');
    await goToModuleList(soar, 'alerts');
    await filterGridRow(soar, 'beacon');
    await capture.shot(soar, 'fsa07-01-bulk-triage-grid', SKIP_RECORD);
  });

  if (shouldRunStep('fsa07-01b-close-false-positive')) await test.step('fsa07-01b-close-false-positive', async () => {
    // Arrange: the j.okafor alert Open (the demo reset reopens every demo alert).
    const find = () => query('alerts', [{ field: 'name', operator: 'like', value: '%j.okafor%' }], { fields: ['name', 'status', 'uuid'] })
      .filter((r) => FALSE_POSITIVE.test(String(r.name)));
    if (!find().some((r) => /\bOpen\b/.test(text(r.status)))) labSeed('reset-alerts');
    const target = find()[0];
    expect(target, 'the j.okafor demo alert is missing: paste the alerts prompt from the prepare page again').toBeTruthy();
    if (RUN_AGENT) {
      // The close and the comment are the two writes this page allows; a question from the agent is declined and the turn nudged on.
      const prompt = promptFor(CHAPTER, '01-bulk-triage', 2);
      const run = await startClaude(page, { bash: READ_SHELL });
      let kept = run;
      try {
        // The close and the reason comment are the two writes; both are optional, and the turn must approve one of them.
        const record = await governedTurnIn(run, prompt, [
          { tool: 'update_record', args: { module: 'alerts' }, required: false, soft: true,
            check: (a: any) => (/Closed/.test(text(a.data)) ? undefined : 'the only status change this page makes is Closed') },
          { tool: 'add_comment', args: { module: 'alerts' }, required: false, soft: true,
            check: (a: any) => (/Lisbon|conference|hotel/i.test(text(a.text ?? a.comment ?? a.data)) ? undefined : 'the comment gives the reason') },
        ], { nudge: 'Yes, go ahead.', timeoutMs: 15 * 60_000, fresh: () => startClaude(page, { bash: READ_SHELL }), rearrange: () => labSeed('reset-alerts'), onKeep: (r) => { kept = r; }, tolerateDeny: [{ tool: 'AskUserQuestion', reason: 'the agent may stop to ask before closing; the question is declined and the turn goes on' }, { tool: 'Bash', reason: 'read-only lab shell refuses exploration' }] });
        expect(record.calls.some((c) => c.decision === 'approved'), 'no close or comment was approved').toBe(true);
        await capture.agent('fsa07-01b-close-false-positive', kept.real);
      } finally {
        run.session.kill();
        kept.session.kill();
      }
    } else {
      toolkit('update_record', { module: 'alerts', ref: target.uuid, data: { status: 'Closed', closureReason: 'False Positive', closureNotes: 'User at a conference in Lisbon; sign-in from the hotel.' } });
      toolkit('add_comment', { module: 'alerts', ref: target.uuid, text: 'False positive: j.okafor is at a conference in Lisbon this week and signed in from the hotel.' });
    }
    // Effect: Closed, with a comment that gives the reason.
    const now = find().find((r) => r.uuid === target.uuid) ?? find()[0];
    expect(text(now.status), 'the j.okafor alert is not Closed').toMatch(/Closed/);
    const notes = text(toolkit('record_timeline', { ref: target.uuid, module: 'alerts', source: 'comments' }));
    expect(notes, 'no comment that gives the reason').toMatch(/Lisbon|conference/i);

    const soar = await gui('soar');
    await openRecord(soar, 'alerts', target.uuid, { tab: 'Alert Details' });
    await capture.shot(soar, 'fsa07-01b-close-false-positive-alert', SKIP_RECORD);
  });

  if (shouldRunStep('fsa07-02-create-module')) await test.step('fsa07-02-create-module', async () => {
    // The real-terminal picture, held until the effect checks below pass.
    let held: Awaited<ReturnType<typeof snapFrom>> | undefined;
    if (RUN_AGENT) {
      // provision_module publishes the module: Claude's own prompt asks the student before it runs (the toolkit adds no
      // form of its own). The step declares that one call; ClaudeApproval's hook denies every other write and the step approves it.
      // Skipped when the module already exists (the agent would only re-verify).
      // The page has the agent create build-server-01 as its test record; remove
      // earlier runs' copies so a rerun does not add a duplicate.
      // A module an earlier run left without role grants is repaired first (provision_module is idempotent): the owned-
      // records cleanup reads the module as the lab login, and every role was "read denied" on it.
      // Leftovers of an earlier run are torn down first, so the student's chat creates the module fresh (not "already exists, holds 5
      // records"). The ledger names what this chapter made: ownedDelete throws on a module it did not claim and deletes nothing.
      if (moduleExists(MODULE)) ownedDelete('module', MODULE);
      const prompt = promptFor(CHAPTER, '02-create-a-module', 1);
      const run = await startClaude(page, { bash: READ_SHELL });
      let kept = run;
      try {
        // The module and the test record are the writes this page allows; all are optional, and the turn must approve one of them.
        const record: any = await governedTurnIn(run, prompt, [
          // A new module is provisioned; one that already exists is only checked, and the page's test record is then a plain write.
          { tool: 'provision_module', args: { module: MODULE }, required: false },
          ...['create_record', 'upsert_record'].map((tool): GovernedAllow => ({
            tool, args: { module: MODULE }, required: false,
            check: (a: any) => (a.data?.hostname === 'build-server-01' ? undefined : 'the only record this page writes is build-server-01'),
          })),
          // get_or_create_record is not a tool the box's MCP server lists (the toolkit answers it as an alias of upsert_record),
          // so declaring it made buildExpect refuse the whole step before the turn; the listed write tools above cover it.
        ], {
          nudge: 'Yes, go ahead and publish it.',
          timeoutMs: 600_000,
          fresh: () => startClaude(page, { bash: READ_SHELL }),
          rearrange: () => { if (moduleExists(MODULE)) ownedDelete('module', MODULE); },
          onKeep: (r: any) => { kept = r; },
          tolerateDeny: [{ tool: 'Bash', reason: 'read-only lab shell refuses exploration' }],
        });
        expect(record.calls.some((c: any) => c.decision === 'approved'), 'no module or test record was approved').toBe(true);
        held = await snapFrom(kept, prompt);
      } finally {
        run.session.kill();
        kept.session.kill();
      }
    } else if (!moduleExists(MODULE)) {
      toolkit('provision_module', {
        module: MODULE,
        label: 'Device Inventory',
        fields: [
          { name: 'hostname', type: 'text', required: true },
          { name: 'ip_address', type: 'text' },
          { name: 'owner', type: 'text' },
          { name: 'criticality', type: 'picklist', picklist: 'Severity' },
          { name: 'notes', type: 'richtext' },
        ],
      });
    }

    if (moduleExists(MODULE)) claimBox('module', MODULE);   // made by this run (or claimed by an earlier one); teardown deletes only claimed modules
    // Effect: the module has the five fields and the key can write to it.
    const schema = text(toolkit('describe_module', { module: MODULE }));
    for (const f of ['hostname', 'ip_address', 'owner', 'criticality', 'notes']) expect(schema).toContain(f);
    toolkit('get_or_create_record', { module: MODULE, data: { hostname: 'build-server-01', criticality: 'High' }, key: 'hostname' });
    const probe = query(MODULE, [{ field: 'hostname', operator: 'eq', value: 'build-server-01' }], { fields: ['hostname', 'criticality'] });
    expect(probe.length, 'build-server-01 probe record missing').toBeGreaterThan(0);
    expect(text(probe[0].criticality)).toContain('High');
    if (held) await capture.agent('fsa07-02-create-module', held);

    // UI: the new module in the left navigation / list. goToModuleList reloads
    // the app state, so the module appears without a manual browser reload.
    const soar = await gui('soar');
    await goToModuleList(soar, MODULE);
    await filterGridRow(soar, 'build-server-01', { column: 'hostname' }); // the module step created it
    await capture.shot(soar, 'fsa07-02-create-module-ui', SKIP_RECORD);
  });

  if (shouldRunStep('fsa07-03-seed-records')) await test.step('fsa07-03-seed-records', async () => {
    expect(moduleExists(MODULE), 'device_inventory missing: run fsa07-02 first').toBe(true);
    for (const h of NEW_SEEDS) ownedRecords(MODULE, 'hostname', h);
    const hostnames = () => query(MODULE, [{ field: 'hostname', operator: 'like', value: '%-%' }], { fields: ['hostname'] }).map((r) => r.hostname);
    if (RUN_AGENT) {
      const agent = await laptopAgentReal(null, { cols: 100, rows: 40 });
      try {
        const screen = await agent.turn(promptFor(CHAPTER, '03-work-with-records', 1));
        await capture.agent('fsa07-03-seed-records', agent.real);
      } finally {
        agent.kill();
      }
    } else {
      for (const data of SEEDS) toolkit('get_or_create_record', { module: MODULE, data, key: 'hostname' });
    }

    // Effect: all three seeds exist exactly once (upsert, not blind create).
    const names = hostnames();
    for (const s of SEEDS) expect(names.filter((n) => n === s.hostname), `${s.hostname} count`).toHaveLength(1);

    // Effect: the page's query. High or Critical, sorted by hostname.
    const hi = query(
      MODULE,
      [
        { field: 'criticality.itemValue', operator: 'eq', value: 'Critical' },
        { field: 'criticality.itemValue', operator: 'eq', value: 'High' },
      ],
      { logic: 'OR', sort: [{ field: 'hostname', direction: 'ASC' }], fields: ['hostname', 'criticality'] },
    ).map((r) => r.hostname);
    expect(hi).toEqual(expect.arrayContaining(['db-server-01', 'jump-host-01', 'core-switch-01', 'branch2-firewall']));
    expect(hi).not.toContain('web-server-01');

    // UI: the grid. IPs are TEST-NET documentation ranges (safe to show).
    const soar = await gui('soar');
    await goToModuleList(soar, MODULE);
    await filterGridRow(soar, 'db-server-01', { column: 'hostname' }); // run fsa07-03 (agent or toolkit) first
    // Show all the seeded assets, not just the row the filter proved exists.
    await clearGridFilter(soar, { column: 'hostname' });
    await capture.shot(soar, 'fsa07-03-seed-records-grid', SKIP_RECORD);
  });

  const asset = (h: string) => query(MODULE, [{ field: 'hostname', operator: 'eq', value: h }], { fields: ['hostname', 'owner', 'notes', 'uuid'] })[0];

  if (shouldRunStep('fsa07-03b-handover')) await test.step('fsa07-03b-handover', async () => {
    // Arrange: core-switch-01 owned by network-team with no note, as step 03 leaves it.
    const before = asset('core-switch-01')
      ?? toolkit('get_or_create_record', { module: MODULE, data: SEEDS[3], key: 'hostname' });
    const uuid = (before.uuid || String(before['@id'] || '').split('/').pop()) as string;
    // Reset only what a rerun changed: a needless write shows up in the history the next step reads.
    if (before.owner !== 'network-team' || before.notes) {
      toolkit('update_record', { module: MODULE, ref: uuid, data: { owner: 'network-team', notes: null } });
    }
    if (RUN_AGENT) {
      const agent = await laptopAgentReal(null, { cols: 100, rows: 40 });
      try {
        await agent.turn(promptFor(CHAPTER, '03-work-with-records', 2));
        await capture.agent('fsa07-03b-handover', agent.real);
      } finally {
        agent.kill();
      }
    } else {
      toolkit('update_record', { module: MODULE, ref: uuid, data: { owner: 'net-ops', notes: 'Handed over to net-ops in the change window.' } });
    }
    // Effect: the owner is net-ops and the note names the handover.
    const now = asset('core-switch-01');
    expect(String(now.owner), 'core-switch-01 is not owned by net-ops').toBe('net-ops');
    expect(text(now.notes), 'no handover note').toMatch(/hand|change window|net-ops/i);

    const soar = await gui('soar');
    await openRecord(soar, MODULE, uuid, { tab: null });
    await capture.shot(soar, 'fsa07-03b-handover-record', SKIP_RECORD);
  });

  if (shouldRunStep('fsa07-04-record-lifecycle')) await test.step('fsa07-04-record-lifecycle', async () => {
    // Arrange: the module, seeds and handover the earlier steps leave (idempotent), so ONLY=<this id> runs alone.
    ensureDeviceInventory({ handover: true });
    if (RUN_AGENT) {
      const agent = await laptopAgentReal(null, { cols: 100, rows: 40 });
      try {
        await agent.turn(promptFor(CHAPTER, '03-work-with-records', 3));
        await capture.agent('fsa07-04-record-lifecycle', agent.real);
      } finally {
        agent.kill();
      }
    }

    // Effect: the history of core-switch-01 has its create and the handover's owner change.
    const rec = asset('core-switch-01');
    expect(rec, 'core-switch-01 not found: run fsa07-03 first').toBeTruthy();
    const life = text(toolkit('record_timeline', { ref: rec.uuid, module: MODULE, source: 'history' }));
    expect(life).toMatch(/Create/);
    expect(life, 'no owner change in the history: run fsa07-03b first').toMatch(/Owner/);
  });
});
