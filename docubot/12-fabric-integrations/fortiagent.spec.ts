// Chapter 11, FortiAgent tabs: the four wide-fabric labs (pages 05 to 08) driven in the FortiAgent desktop app, with the same
// effect checks as chapter.spec.ts. Writes are approved only when they are the step's own (allowOnly); anything else is declined.
// Setup is lib/fortiagent-page.ts.
//   DOCUBOT_TARGET=<repo>  DOCUBOT_PYTHON=<repo>/.page-venv/bin/python DOCUBOT_FSR_ENV_FILE=<repo>/.env.lab \
//   DOCUBOT_ONLY_STEPS=fsa11-05-enrich-fortiagent node_modules/.bin/playwright test --config=<kit>/playwright.config.ts \
//   <repo>/docubot/12-fabric-integrations/fortiagent.spec.ts
import { env, expect, test, shouldRunStep, promptFor } from 'docubot';
import { withFortiagentApp } from 'docubot/agents';
import { labSeed, toolkit } from 'docubot/products/fortisoar';
import { allowOnly, fortiagentShot, prepareFortiagent, recommended, stamp, enterPictureSpace } from '../lib/fortiagent-page';
import { FAZ_ALERT_PREFIX, FAZ_PLAYBOOK, alertsWithPrefix, namedLeft, removeNamed } from '../lib/fabric-labs';
import { claimBox, claimRecords, ownedDelete } from '../lib/owned';
import { yamlNames } from '../lib/fsr-lab';

const CHAPTER = '12-fabric-integrations';
const P05 = '05-enrich-with-fortianalyzer';
const P06 = '06-approval-gated-containment';
const P07 = '07-scheduled-faz-sweep';
const P08 = '08-fortimanager-faz-crosscheck';
const IDS = ['fsa11-05-enrich-fortiagent', 'fsa11-05-teardown-fortiagent', 'fsa11-06-block-fortiagent', 'fsa11-06-group-check-fortiagent',
  'fsa11-06-teardown-fortiagent', 'fsa11-07-sweep-fortiagent', 'fsa11-07-runs-fortiagent', 'fsa11-07-teardown-fortiagent', 'fsa11-08-crosscheck-fortiagent'];

// Lab B (page 06): the test address and its containment group on Branch2. Same values as chapter.spec.ts.
const GROUP = 'SOAR-Blocklist';
const SEED = 'SOAR-blocklist-seed';
const POLICY = 'SOAR-contain-deny';
const GATE_CONFIG = 'Branch2';
const LAB_B_IP = '198.51.100.77';
const LAB_B_ALERT = 'Agent Lab Contain';
// Lab C (page 07): the sweep playbook, its schedule and the alerts it raises.
const SWEEP_PLAYBOOK = 'Agent Lab FAZ Sweep';
const SWEEP_SCHEDULE = 'Agent Lab FAZ Sweep';
const SWEEP_ALERT_PREFIX = 'Agent Lab Sweep';

const log = stamp('fsa11-fortiagent');
// The page's prompts for 06 and 07 ask the agent to show the plan and wait for a yes: the student's yes is the next turn in the same chat.
const YES = 'Yes, go ahead.';
const YES_SWEEP = 'Yes. Use that sourceId format, publish the playbook and create the schedule. Do not run it.';
const passes = (check: (a: any) => string | undefined) => (i: Record<string, any>) => check(i) === undefined;
// FortiAnalyzer log search (start, then fetch the result by task id) and the get/list reads: no change on the FortiAnalyzer.
const fazRead = (i: Record<string, any>) => i.connector === 'fortinet-fortianalyzer' && i.config === 'faz-branch' && /^(start_and_fetch|start_log_search_request|fetch_log_search_result_by_task_id|get_|list_)/.test(String(i.operation ?? ''));
const gateRead = (i: Record<string, any>) => i.connector === 'fortigatev2' && i.config === GATE_CONFIG && /^get_/.test(String(i.operation ?? ''));
const gateWrite = (ops: RegExp) => (i: Record<string, any>) => i.connector === 'fortigatev2' && i.config === GATE_CONFIG && ops.test(String(i.operation ?? ''));
const fmgRead = (i: Record<string, any>) => i.connector === 'fortinet-fortimanager-json-rpc' && /^(json_rpc_get|get|list)/.test(String(i.operation ?? ''));

// The members of the containment group on the gate (read through the toolkit, no change).
function groupMembers(): string[] {
  const out = toolkit('lookup_connector_operation', { connector: 'fortigatev2', operation: 'get_address_groups', config: GATE_CONFIG, params: { group_name: GROUP } });
  const found: string[] = [];
  const walk = (v: any) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') {
      if (v.name === GROUP && Array.isArray(v.member)) found.push(...v.member.map((m: any) => String(m?.name ?? '')));
      else Object.values(v).forEach(walk);
    }
  };
  walk(out);
  return found;
}
// Make the group hold the test address (a block through the same call the page asks for) or not hold it.
const blockParams = { method: 'Policy Based', ip: [LAB_B_IP], ip_group_name: GROUP, ip_block_policy: POLICY, ip_type: 'IPv4' };
function arrangeGroupHas(): void {
  if (groupMembers().includes(LAB_B_IP)) return;
  toolkit('run_connector_operation', { connector: 'fortigatev2', operation: 'block_ip_new', config: GATE_CONFIG, params: { ...blockParams, is_new: true } });
}
function arrangeGroupClean(): void {
  if (!groupMembers().includes(LAB_B_IP)) return;
  toolkit('run_connector_operation', { connector: 'fortigatev2', operation: 'unblock_ip', config: GATE_CONFIG, params: blockParams });
}
// Lab C: the sweep's schedule, playbook and alerts start from none.
function clearSweep(): void {
  // Leftovers of an earlier run (the agent's own publish, schedule and alerts) are this chapter's objects by name: claim them first.
  // The agent's playbook calls a helper playbook named "<sweep> Source": the same name prefix, so both are claimed and removed.
  claimBox('workflow', SWEEP_PLAYBOOK, { prefix: true });
  claimBox('schedule', SWEEP_SCHEDULE);
  claimBox('alert', SWEEP_ALERT_PREFIX, { prefix: true });
  // The agent may file the sweep playbook in a collection it makes with the same name (it is this chapter's object: claimed here).
  claimBox('collection', SWEEP_PLAYBOOK);
  try { toolkit('delete_schedule', { name: SWEEP_SCHEDULE }); } catch { /* absent is the wanted state */ }
  ownedDelete('workflow', SWEEP_PLAYBOOK, { prefix: true });
  ownedDelete('alert', SWEEP_ALERT_PREFIX, { prefix: true });
  ownedDelete('collection', SWEEP_PLAYBOOK);
}

// The ids of the sweep's own collection on the box (read only), so the teardown may delete that one collection and no other.
function sweepCollectionIds(): string[] {
  const out = toolkit('find_records', { module: 'workflow_collections', where: `name="${SWEEP_PLAYBOOK}"`, limit: 10 });
  const ids: string[] = [];
  const walk = (v: any) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') {
      if (typeof v.uuid === 'string' && v.name === SWEEP_PLAYBOOK) ids.push(v.uuid);
      else Object.values(v).forEach(walk);
    }
  };
  walk(out);
  return ids;
}

// FortiSOAR read tools (list, describe, get, search, find, verify, survey, lookup, compile) run without a card: they never change a record.
// The connector template read (setup_connector get_default / check_only): no write, no config values.
const TEMPLATE_READ: [RegExp, (i: Record<string, any>) => boolean] = [/(?:^|__)setup_connector$/, (i) => (i.get_default === true || i.check_only === true) && !i.delete && !i.values && !i.config];
const READ: [RegExp, (i: Record<string, any>) => boolean] = [/(?:^|__)(?:list_|describe_|get_|search_|find_|verify_|survey_|lookup_|query_|healthcheck_|record_timeline|compile_|build_playbook|playbook_yaml_reference|whoami$|debug_playbook_run$)/, () => true];
const LOOKUP_ONLY = (i: Record<string, any>) => /^(query_ip|[a-z0-9_]*(search|lookup|reputation|whois|rdap)[a-z0-9_]*)$/i.test(String(i.operation ?? ''));

test.describe.configure({ mode: 'serial' });

test('chapter 11 - fortiagent', async ({ capture }) => {
  test.skip(!IDS.some((id) => shouldRunStep(id)), 'no FortiAgent step selected');
  test.setTimeout(90 * 60_000);
  const shot = fortiagentShot(capture, { maskIps: true });
  const server = prepareFortiagent(log);

  await withFortiagentApp(server, 'prompt', async (app, proof) => {
    await enterPictureSpace(app, server, log, [
      'Lab gates in FortiSOAR: the Branch2 gate is the fortigatev2 connector configuration named "Branch2"; pass config "Branch2" for any Branch2 read or change. The default fortigatev2 configuration is another gate.',
    ]);
    const turn = async (allow: ReturnType<typeof allowOnly>) => {
      // The branch ADOM is named `branch` (lab A's FortiAnalyzer search); any other ADOM question takes the page's Recommended option.
      const labQuestion = async (q: { prompt: string; options: { label: string }[] }) =>
        (/\badom\b/i.test(q.prompt) && q.options.some((o) => o.label === 'branch') ? { answer: /^branch$/ }
          // Which gate or connector config: the page's gate is Branch2.
          : q.options.some((o) => /branch2/i.test(o.label)) ? { answer: new RegExp(q.options.find((o) => /branch2/i.test(o.label))!.label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) }
          // A lab turn goes forward: never pick stop/abandon/cancel when the agent offers a way on.
          : (async () => { const go = q.options.filter((o) => !/\b(stop|abandon|cancel|don.?t|skip|leave it)\b/i.test(o.label));
              const esc = (t: string) => new RegExp('^' + t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$');
              const r = (await recommended(q)) as any;
              if (!r) return go.length ? { answer: esc(go[0].label) } : undefined; const picked = q.options.find((o) => r?.answer instanceof RegExp ? r.answer.test(o.label) : false);
              return picked && go.length && !go.includes(picked) ? { answer: esc(go[0].label) } : r; })());
      // A lab turn asks for many reads (the driver's default is 30 cards, then it declines the rest): the step's own writes must not be cut off.
      const r = await app.runTurn({ allow, onSheet: async () => 'approve', onQuestion: labQuestion, maxCards: 120 });
      log(`cards ${r.sheets.length}, approved ${r.answers.filter((a) => a === 'approve').length}`);
      return r;
    };
    try {
      await proof.assertManual();

      // Lab A (page 05): build the enrichment playbook and the test alert; the run comments on the alert.
      if (shouldRunStep('fsa11-05-enrich-fortiagent')) await test.step('fsa11-05-enrich-fortiagent', async () => {
        // Leftovers of an earlier run (the agent's own publish and test alert) are this chapter's objects by name: claim them first.
        claimBox('workflow', FAZ_PLAYBOOK);
        claimBox('alert', FAZ_ALERT_PREFIX, { prefix: true });
        removeNamed('workflows', FAZ_PLAYBOOK);
        ownedDelete('alert', FAZ_ALERT_PREFIX, { prefix: true });
        await app.newChat();
        await app.send(promptFor(CHAPTER, P05, 1));
        await turn(allowOnly([READ, TEMPLATE_READ, 
          [/publish_playbook/, passes(yamlNames(FAZ_PLAYBOOK))],
          [/create_record/, (i) => i.module === 'alerts' && String(i.data?.name ?? '').startsWith(FAZ_ALERT_PREFIX)],
          // Seen live: after a fix the agent re-runs its own playbook on its own test alert.
          [/run_playbook/, (i) => i.playbook === FAZ_PLAYBOOK && i.module === 'alerts'],
          // Seen live: after fixing its playbook the agent deletes its own test alert to fire the create trigger again.
          [/delete_record/, (i) => i.module === 'alerts' && alertsWithPrefix(FAZ_ALERT_PREFIX).some((a) => String(i.ref ?? '').endsWith(a.uuid) && a.uuid !== '')],
          [/run_connector_operation/, fazRead],
        ]));
        expect(alertsWithPrefix(FAZ_ALERT_PREFIX).length, 'the test alert was not created').toBeGreaterThan(0);
        await shot(app, 'fsa11-05-enrich-fortiagent');
      });

      // Lab A teardown: remove the playbook and the test alert, then read them back.
      if (shouldRunStep('fsa11-05-teardown-fortiagent')) await test.step('fsa11-05-teardown-fortiagent', async () => {
        await app.newChat();
        await app.send(promptFor(CHAPTER, P05, 2));
        await turn(allowOnly([READ, TEMPLATE_READ, 
          [/delete_record/, (i) => ['alerts', 'workflows'].includes(String(i.module))],
        ]));
        // Leftovers of an earlier run (the agent's own publish and test alert) are this chapter's objects by name: claim them first.
        claimBox('workflow', FAZ_PLAYBOOK);
        claimBox('alert', FAZ_ALERT_PREFIX, { prefix: true });
        removeNamed('workflows', FAZ_PLAYBOOK);
        ownedDelete('alert', FAZ_ALERT_PREFIX, { prefix: true });
        expect(namedLeft('workflows', FAZ_PLAYBOOK), 'the enrichment playbook is still on the box').toBe(0);
        expect(alertsWithPrefix(FAZ_ALERT_PREFIX).length, 'a test alert is still on the box').toBe(0);
        await shot(app, 'fsa11-05-teardown-fortiagent');
      });

      // Lab B (page 06): a test alert and one approved block of the test address in the containment group.
      if (shouldRunStep('fsa11-06-block-fortiagent')) await test.step('fsa11-06-block-fortiagent', async () => {
        arrangeGroupClean();
        ownedDelete('alert', LAB_B_ALERT);
        await app.newChat();
        await app.send(promptFor(CHAPTER, P06, 1));
        await turn(allowOnly([READ, TEMPLATE_READ]));   // the plan: reads only, nothing changes yet
        await app.send(YES);
        await turn(allowOnly([READ, TEMPLATE_READ, 
          [/create_record/, (i) => i.module === 'alerts' && String(i.data?.name ?? '').startsWith(LAB_B_ALERT)],
          [/run_connector_operation/, gateWrite(/^(block_ip_new|block_ip|update_address_group)$/)],
          [/run_connector_operation/, gateRead],
        ]));
        expect(groupMembers(), `${LAB_B_IP} is not in ${GROUP} after the block`).toContain(LAB_B_IP);
        await shot(app, 'fsa11-06-block-fortiagent');
      });

      // Lab B (page 06): a read of the group, no change.
      if (shouldRunStep('fsa11-06-group-check-fortiagent')) await test.step('fsa11-06-group-check-fortiagent', async () => {
        arrangeGroupHas();
        await app.newChat();
        await app.send(promptFor(CHAPTER, P06, 2));
        await turn(allowOnly([READ, TEMPLATE_READ, [/run_connector_operation/, gateRead]]));
        const members = groupMembers();
        expect(members, `the seed member is missing from ${GROUP}`).toContain(SEED);
        expect(members, `${LAB_B_IP} is not in ${GROUP}`).toContain(LAB_B_IP);
        await shot(app, 'fsa11-06-group-check-fortiagent');
      });

      // Lab B teardown (page 06): unblock the test address and delete the test alert, then read the group back.
      if (shouldRunStep('fsa11-06-teardown-fortiagent')) await test.step('fsa11-06-teardown-fortiagent', async () => {
        arrangeGroupHas();
        // The page also deletes the block step's test alert: a run alone makes it first (claimed, so a later cleanup may remove it).
        if (!alertsWithPrefix(LAB_B_ALERT).length) {
          toolkit('create_record', { module: 'alerts', data: { name: LAB_B_ALERT, sourceIp: LAB_B_IP, severity: 'Medium' }, resolve_picklists: true });
          claimRecords('alerts', 'name', LAB_B_ALERT, { prefix: true });
        }
        await app.newChat();
        await app.send(promptFor(CHAPTER, P06, 3));
        await turn(allowOnly([READ, TEMPLATE_READ]));   // the plan: reads only, nothing changes yet
        await app.send(YES);
        await turn(allowOnly([READ, TEMPLATE_READ, 
          // Taking the test address out of the group: unblock it, or remove it as a member of the group (the page's two ways).
          [/run_connector_operation/, (i) => gateWrite(/^(unblock_ip|update_address_group)$/)(i) && JSON.stringify(i).includes(LAB_B_IP)],
          [/run_connector_operation/, gateRead],
          // Only the test alert this step made (named with the lab prefix, found on the box), never another alert.
          [/delete_record/, (i) => i.module === 'alerts' && alertsWithPrefix(LAB_B_ALERT).some((a) => a.uuid !== '' && String(i.ref ?? '').endsWith(a.uuid))],
        ]));
        expect(groupMembers(), `${LAB_B_IP} is still in ${GROUP}: the agent did not unblock it`).not.toContain(LAB_B_IP);
        ownedDelete('alert', LAB_B_ALERT);
        expect(groupMembers(), `the group is not the seed alone`).toEqual([SEED]);
        expect(alertsWithPrefix(LAB_B_ALERT).length, 'the test alert is still on the box').toBe(0);
        await shot(app, 'fsa11-06-teardown-fortiagent');
      });

      // Lab C (page 07): build and publish the sweep and schedule it (disabled); the runs are the next step.
      if (shouldRunStep('fsa11-07-sweep-fortiagent')) await test.step('fsa11-07-sweep-fortiagent', async () => {
        clearSweep();
        await app.newChat();
        await app.send(promptFor(CHAPTER, P07, 1));
        await turn(allowOnly([READ, TEMPLATE_READ, [/run_connector_operation/, fazRead]]));   // the plan: the steps, no publish or schedule yet
        await app.send(YES_SWEEP);
        await turn(allowOnly([READ, TEMPLATE_READ, 
          [/publish_playbook/, passes(yamlNames(SWEEP_PLAYBOOK))],
          [/schedule_playbook/, (i) => String(i.playbook ?? '') === SWEEP_PLAYBOOK],
          // Seen live: the agent drops its own new schedule to recreate it. Only that schedule, by its exact name.
          [/delete_schedule/, (i) => i.name === SWEEP_SCHEDULE],
          // Seen live: a throwaway probe playbook the toolkit removes again (cleanup) to test one step before the real publish.
          [/run_playbook_yaml/, (i) => i.cleanup === true],
          [/run_connector_operation/, fazRead],
        ]));
        expect(namedLeft('workflows', SWEEP_PLAYBOOK), 'the sweep playbook was not published').toBeGreaterThan(0);
        expect(namedLeft('schedules', SWEEP_SCHEDULE), 'the sweep schedule was not created').toBeGreaterThan(0);
        expect(alertsWithPrefix(SWEEP_ALERT_PREFIX).length, 'the build raised an alert before the runs').toBe(0);
        await shot(app, 'fsa11-07-sweep-fortiagent');
      });

      // Lab C (page 07): two runs of the schedule; the first creates one alert, the second none.
      if (shouldRunStep('fsa11-07-runs-fortiagent')) await test.step('fsa11-07-runs-fortiagent', async () => {
        const before = alertsWithPrefix(SWEEP_ALERT_PREFIX).length;
        await app.newChat();
        await app.send(promptFor(CHAPTER, P07, 2));
        await turn(allowOnly([READ, TEMPLATE_READ, 
          [/trigger_schedule_now/, (i) => String(i.name ?? '').startsWith(SWEEP_SCHEDULE)],
          [/create_record/, (i) => i.module === 'alerts' && String(i.data?.name ?? '').startsWith(SWEEP_ALERT_PREFIX)],
          [/run_connector_operation/, fazRead],
        ]));
        const after = alertsWithPrefix(SWEEP_ALERT_PREFIX).length;
        expect(before === 0 && after === 1, `expected one sweep alert after two runs from none, found ${after} (before ${before})`).toBe(true);
        await shot(app, 'fsa11-07-runs-fortiagent');
      });

      // Lab C teardown (page 07): delete the schedule, the playbook and the alerts, then read them back.
      if (shouldRunStep('fsa11-07-teardown-fortiagent')) await test.step('fsa11-07-teardown-fortiagent', async () => {
        await app.newChat();
        await app.send(promptFor(CHAPTER, P07, 3));
        claimBox('collection', SWEEP_PLAYBOOK);   // the sweep's own collection by name (a run that skipped the build claims it here)
        const collections = sweepCollectionIds();   // the teardown may remove this one collection and no other
        await turn(allowOnly([READ, TEMPLATE_READ, 
          [/delete_schedule/, (i) => String(i.name ?? '').startsWith(SWEEP_SCHEDULE)],
          [/delete_record/, (i) => ['workflows', 'alerts'].includes(String(i.module))],
          [/delete_record/, (i) => i.module === 'workflow_collections' && collections.includes(String(i.ref ?? ''))],
        ]));
        clearSweep();
        expect(alertsWithPrefix(SWEEP_ALERT_PREFIX).length, 'sweep alerts are still on the box').toBe(0);
        expect(namedLeft('workflows', SWEEP_PLAYBOOK), 'the sweep playbook is still on the box').toBe(0);
        await shot(app, 'fsa11-07-teardown-fortiagent');
      });

      // Lab E (page 08): read only. FortiManager and FortiAnalyzer are read; nothing is written.
      if (shouldRunStep('fsa11-08-crosscheck-fortiagent')) await test.step('fsa11-08-crosscheck-fortiagent', async () => {
        await app.newChat();
        await app.send(promptFor(CHAPTER, P08, 1));
        await turn(allowOnly([READ, TEMPLATE_READ, [/run_connector_operation/, (i) => fazRead(i) || fmgRead(i) || LOOKUP_ONLY(i)]]));
        await shot(app, 'fsa11-08-crosscheck-fortiagent');
      });
    } finally {
    }
  }, { log });
});
