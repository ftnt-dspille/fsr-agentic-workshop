// Chapter 10, FortiAgent tabs: the investigation page's staging and investigate prompts and the registered-MCP-tool lab,
// driven in the FortiAgent desktop app with the same effect checks as chapter.spec.ts. Not here yet: the labs that save
// files or need extra environment (repair, connector review, staging vs production) stay Claude Code only until FortiAgent's
// folder handling is mapped by hand; the native compare and the manual gates are FortiSOAR UI steps. The dashboard
// widget build is chapter 10-widgets-dashboards/fortiagent.spec.ts.
//
// Setup is lib/fortiagent-page.ts; writes are approved only when they are the step's own (allowOnly). SPEND_AI=1.
//   DOCUBOT_TARGET=<repo> SPEND_AI=1 DOCUBOT_PYTHON=<repo>/.page-venv/bin/python DOCUBOT_FSR_ENV_FILE=<repo>/.env.lab \
//   DOCUBOT_ONLY_STEPS=fsa10-01-stage-alert-fortiagent node_modules/.bin/playwright test --config=<kit>/playwright.config.ts \
//   <repo>/docubot/10-agent-led-investigation/fortiagent.spec.ts
import { env, expect, test, shouldRunStep, promptFor, pollUntil } from 'docubot';
import { FortiagentApp, withFortiagentApp, waitForFortiagentLock } from 'docubot/agents';
import { labSeed, toolkit } from 'docubot/products/fortisoar';
import { allowOnly, fortiagentShot, prepareFortiagent, recommended, stamp, text, finishFortiagent } from '../lib/fortiagent-page';

const CHAPTER = '10-agent-led-investigation';
const PAGE = '01-investigation';
const LABS = '03-advanced-labs';
const ALERT_NAME = 'Agent Lab - beaconing from web-server-01';
const IDS = ['fsa10-01-stage-alert-fortiagent', 'fsa10-02-investigate-fortiagent', 'fsa10-04-registered-mcp-tool-fortiagent',
  'fsa10-07-schedule-and-prove-fortiagent', 'fsa10-08-plan-and-build-fortiagent', 'fsa10-09-record-forensics-fortiagent'];

const HEARTBEAT = 'Agent Lab heartbeat';
const LOST = 'agentlab_lost_devices';
const yamlHas = (name: string) => (i: Record<string, any>) => JSON.stringify(i).includes(name);
const rows = (v: any): any[] => (Array.isArray(v) ? v : v?.members ?? v?.records ?? v?.data ?? v?.['hydra:member'] ?? []);
const FELL_BACK = /couldn't (?:finish|complete|publish|build)|could not (?:finish|complete|publish|build)|(?:do|finish|create|publish|run) (?:it|this|that|them) (?:by hand|manually)/i;
const log = stamp('fsa10-fortiagent');

type Staged = { uuid?: string; name?: string; severity?: unknown; description?: string };
function stagedAlerts(): Staged[] {
  const out = toolkit('search_records', { module: 'alerts', term: 'Agent Lab - beaconing', fields: ['uuid', 'name', 'severity', 'description'], summary: false });
  const found: Staged[] = [];
  const walk = (v: any) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') {
      if (typeof v.name === 'string' && v.name.startsWith(ALERT_NAME)) found.push(v);
      else Object.values(v).forEach(walk);
    }
  };
  walk(out);
  return found;
}
const hasFindings = (a: Staged) => {
  const t = String(a.description || '');
  return !/^Triaged automatically/.test(t) && /verdict/i.test(t) && /confidence/i.test(t);
};
// Enrichment the page allows: a read-only lookup on any connector (chapter.spec.ts's rule).
const LOOKUP = /^(query_ip|[a-z0-9_]*(search|lookup|reputation|whois|rdap)[a-z0-9_]*)$/i;

test.describe.configure({ mode: 'serial' });

test('chapter 10 - fortiagent', async ({ capture }) => {
  test.skip(!env.flag('SPEND_AI'), 'FortiAgent turns: set SPEND_AI=1');
  test.skip(!IDS.some((id) => shouldRunStep(id)), 'no FortiAgent step selected');
  test.setTimeout(75 * 60_000);
  const shot = fortiagentShot(capture);
  const server = prepareFortiagent(log);

  await waitForFortiagentLock(() => withFortiagentApp(server, 'prompt', async (app, proof) => {
    // The operator's FortiAgent may hold a second FortiSOAR-type server beside the lab's (a student's has one): a
    // "which box?" question is answered with the lab, every other question as the page's rule (Recommended or decline).
    const labOrRecommended = async (q: { prompt: string; options: { label: string }[] }): Promise<{ answer: RegExp } | undefined> =>
      (/\bbox|instance|server\b/i.test(q.prompt) && q.options.some((o) => /\blab\b/i.test(o.label)) ? { answer: /\blab\b/i }
        // FortiAgent asks what "not closed" means for cases (they have no Closed status); the page tells the student to take
        // the first choice, the agent's own reading, which the step's recount accepts.
        // An older wording said "cases"; an agent that still asks which module that is gets Incidents.
        : /\bcases?\b/i.test(q.prompt) && q.options.some((o) => /^incidents?$/i.test(o.label)) ? { answer: /^incidents?$/i }
        : /closed/i.test(q.prompt) && q.options.length ? { answer: new RegExp(`^${q.options[0].label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }
        : recommended(q));
    const turn = async (allow: ReturnType<typeof allowOnly>, onQuestion: typeof labOrRecommended = labOrRecommended) => {
      const r = await app.runTurn({ allow, onSheet: async () => 'approve', onQuestion });
      log(`cards ${r.sheets.length}, approved ${r.answers.filter((a) => a === 'approve').length}`);
      return r;
    };
    try {
      await proof.assertManual();

      if (shouldRunStep('fsa10-01-stage-alert-fortiagent')) await test.step('fsa10-01-stage-alert-fortiagent', async () => {
        // The page's premise is one alert with this name; with two the agent stops to ask which.
        labSeed('delete-records', 'alerts', 'name', ALERT_NAME);
        await app.newChat();
        await app.send(promptFor(CHAPTER, PAGE, 1));
        await turn(allowOnly([[/create_record/, (i) => i.module === 'alerts' && String(i.data?.name ?? '').startsWith(ALERT_NAME)]]));
        expect(stagedAlerts().length, 'the investigation alert was not staged').toBeGreaterThan(0);
        await shot(app, 'fsa10-01-stage-alert-fortiagent');
      });

      if (shouldRunStep('fsa10-02-investigate-fortiagent')) await test.step('fsa10-02-investigate-fortiagent', async () => {
        const uuids = stagedAlerts().map((a) => a.uuid).filter((u): u is string => !!u);
        expect(uuids.length, 'no staged investigation alert: run fsa10-01 first').toBeGreaterThan(0);
        await app.newChat();
        await app.send(promptFor(CHAPTER, PAGE, 2));
        await turn(allowOnly([
          // The write-back: the investigation alert only, and never closed (the page says so).
          [/update_record/, (i) => i.module === 'alerts' && uuids.some((u) => String(i.ref ?? '').includes(u)) && !/closed/i.test(text(i.data?.status ?? ''))],
          [/run_connector_operation/, (i) => LOOKUP.test(String(i.operation ?? ''))],
        ]));
        await pollUntil('the findings are written back', () => (stagedAlerts().some(hasFindings) ? true : null), { timeoutMs: 60_000, intervalMs: 5_000 });
        expect(stagedAlerts().filter(hasFindings).some((a) => a.severity != null), 'the alert with findings lost its severity').toBe(true);
        await shot(app, 'fsa10-02-investigate-fortiagent');
      });

      if (shouldRunStep('fsa10-04-registered-mcp-tool-fortiagent')) await test.step('fsa10-04-registered-mcp-tool-fortiagent', async () => {
        labSeed('mcp-server');   // agentlab-deepwiki, as chapter.spec.ts seeds it (chapter 5 removes its own copy)
        const listed = toolkit('list_registered_mcp_tools', { server: 'agentlab-deepwiki' });
        expect(listed.tools?.length, 'agentlab-deepwiki is not registered: run chapter 5 page 2 first').toBeGreaterThan(0);
        await app.newChat();
        await app.send(promptFor(CHAPTER, LABS, 1));
        await turn(allowOnly([[/call_registered_mcp_tool/, (i) => i.server === 'agentlab-deepwiki' && i.tool === 'ask_wiki_question']]));
        const reply = await app.lastReply();
        expect(reply, 'the answer does not name SSE').toMatch(/SSE|Server-Sent/i);
        await shot(app, 'fsa10-04-registered-mcp-tool-fortiagent');
      });

      if (shouldRunStep('fsa10-07-schedule-and-prove-fortiagent')) await test.step('fsa10-07-schedule-and-prove-fortiagent', async () => {
        // From no schedule, so "it fired on its own" is this run's evidence (a leftover makes the agent report a reuse).
        try { toolkit('delete_schedule', { name: HEARTBEAT, confirm: true }); } catch { /* absent already */ }
        await app.newChat();
        await app.send(promptFor(CHAPTER, LABS, 4));
        // Publish the heartbeat playbook and schedule it; a manual fire (trigger_schedule_now) is declined.
        await turn(allowOnly([
          [/publish_playbook/, yamlHas('Agent Lab Heartbeat')],
          [/schedule_playbook/, (i) => i.name === HEARTBEAT],
        ]));
        const created = await app.lastReply();
        expect(created, 'the create turn does not report the schedule').toMatch(/schedule/i);
        await shot(app, 'fsa10-07-schedule-and-prove-create-fortiagent');
        await pollUntil('the heartbeat schedule fires', () => (toolkit('diagnose_schedule', { name: HEARTBEAT }).ever_fired ? true : null),
          { timeoutMs: 6 * 60_000, intervalMs: 10_000 });
        await app.send(promptFor(CHAPTER, LABS, 5));
        await turn(allowOnly([[/delete_schedule/, (i) => i.name === HEARTBEAT]]));
        expect(JSON.stringify(toolkit('last_playbook_run', { playbook: 'Agent Lab Heartbeat' })), 'the heartbeat run did not finish').toMatch(/finished/i);
        let gone = '';
        try { gone = JSON.stringify(toolkit('diagnose_schedule', { name: HEARTBEAT })); } catch (e: any) { gone = String(e?.message ?? e); }
        expect(gone, 'the heartbeat schedule is still on the box').toMatch(/No scheduled task|exit|Command failed|not found/i);
        await shot(app, 'fsa10-07-schedule-and-prove-fortiagent');
      });

      if (shouldRunStep('fsa10-08-plan-and-build-fortiagent')) await test.step('fsa10-08-plan-and-build-fortiagent', async () => {
        // From no module, playbook or lab alerts, so the build is this run's (records outlive a module delete).
        labSeed('delete-records', 'workflows', 'name', 'Agent Lab Lost Device Alert');
        labSeed('delete-prefix', 'alerts', 'name', 'Agent Lab lost device');
        try { labSeed('delete-prefix', LOST, 'uuid', ''); } catch { /* no module */ }
        try { toolkit('delete_module', { module: LOST, confirm: true }); } catch { /* absent */ }
        await app.newChat();
        await app.send(promptFor(CHAPTER, LABS, 6));
        const inLost = (i: Record<string, any>) => i.module === LOST;
        await turn(allowOnly([
          [/provision_module|create_module/, inLost],
          [/publish_module_changes/, () => true],
          [/publish_playbook/, yamlHas('Agent Lab Lost Device Alert')],
          [/create_record|upsert_record|get_or_create_record/, inLost],
        ]), async (q) => {
          // The agent may confirm its plan first: say yes only to a plan for the page's own module.
          const yes = q.options.find((o) => /^(yes|go ahead|proceed|create)/i.test(o.label));
          // allowYes: this yes is expected (the driver refuses a yes nobody declared).
          if (new RegExp(LOST).test(q.prompt) && yes) return { answer: new RegExp(`^${yes.label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`), allowYes: true } as { answer: RegExp };
          return labOrRecommended(q);
        });
        const reply = await app.lastReply();
        expect(reply, 'the agent fell back to doing the build by hand').not.toMatch(FELL_BACK);
        // Read the module's records (the search index can trail a module created seconds ago); the field name is the agent's.
        await pollUntil('the LT-0042 record is in agentlab_lost_devices', () => {
          // List results on a new module carry only system fields, so read each record in full.
          const ids = rows(toolkit('query_records', { module: LOST, limit: 50 })).map((r: any) => r.uuid).filter(Boolean);
          return ids.some((id: string) => JSON.stringify(toolkit('get_record', { module: LOST, ref: id })).includes('LT-0042')) ? true : null;
        }, { timeoutMs: 60_000, intervalMs: 5_000 });
        await pollUntil('the playbook raises the LT-0042 alert', () => {
          const found = rows(toolkit('find_records', { module: 'alerts', where: 'name=Agent Lab lost device LT-0042' }));
          return found.length ? found : null;
        }, { timeoutMs: 60_000, intervalMs: 5_000 });
        await shot(app, 'fsa10-08-plan-and-build-fortiagent');
      });

      if (shouldRunStep('fsa10-09-record-forensics-fortiagent')) await test.step('fsa10-09-record-forensics-fortiagent', async () => {
        expect(stagedAlerts().length, 'stage the investigation alert first (fsa10-01)').toBeGreaterThan(0);
        await app.newChat();
        await app.send(promptFor(CHAPTER, LABS, 7));
        await turn(allowOnly([]));   // reads only
        const reply = await app.lastReply();
        expect(reply, 'the forensics answer does not name the playbook').toMatch(/Tag Agent Lab Alerts|playbook/i);
        expect(reply, 'the agent could not read the record history').not.toMatch(/couldn't|could not read/i);
        await shot(app, 'fsa10-09-record-forensics-fortiagent');
      });
    } finally {
      await app.cleanup();
    }
  }, { launch: true, dismissUpdateNotice: true, log, rule: { log, read: 'allow' } }), { log });
  await finishFortiagent();
});
