// Chapter 10, FortiAgent tabs: the investigation page's staging and investigate prompts and the registered-MCP-tool lab,
// driven in the FortiAgent desktop app with the same effect checks as chapter.spec.ts. Not here yet: the labs that save
// files or need extra environment (repair, connector review, staging vs production) stay Claude Code only until FortiAgent's
// folder handling is mapped by hand; the native compare and the manual gates are FortiSOAR UI steps. Lab 10's
// widget build runs here too (its folder is the agent's own scratch).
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
const WIDGET = '04-dashboard-widget';
const ALERT_NAME = 'Agent Lab - beaconing from web-server-01';
const IDS = ['fsa10-01-stage-alert-fortiagent', 'fsa10-02-investigate-fortiagent', 'fsa10-04-registered-mcp-tool-fortiagent', 'fsa10-13-dashboard-widget-fortiagent'];
const OPEN_WORK = 'Agent Lab Open Work';
const WIDGET_CMD = /^(?:pwd|ls(?: -[a-zA-Z]+)?(?: [\w./*-]+)*|mkdir -p [\w./-]+|cat [\w./-]+|npm (?:install|i|test)(?: [\w@./=-]+)*|npx (?:--yes )?jest(?: [\w@./=-]+)*|node [\w./-]+(?: [\w./=-]+)*)(?: 2>&1)?(?: \| (?:tail|head)(?: -n \d+| -\d+)?)?$/;
/** Every segment of the command (split on ; && ||) is a build command, and no path climbs out (.., ~, or absolute outside /tmp). */
const widgetShellOk = (cmd: string): boolean =>
  !/\.\.|~|(?:^|\s)\/(?!tmp\/|private\/tmp\/)/.test(cmd) && cmd.split(/\s*(?:;|&&|\|\|)\s*/).filter(Boolean).every((seg) => WIDGET_CMD.test(seg.trim()));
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
    const turn = async (allow: ReturnType<typeof allowOnly>) => {
      const r = await app.runTurn({ allow, onSheet: async () => 'approve', onQuestion: labOrRecommended });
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

      if (shouldRunStep('fsa10-13-dashboard-widget-fortiagent')) await test.step('fsa10-13-dashboard-widget-fortiagent', async () => {
        try { toolkit('delete_dashboard', { dashboard: OPEN_WORK, confirm: true }); } catch { /* absent already */ }
        // As chapter.spec.ts: three cases (two open), so the agent has cases to count and no reason to make its own.
        labSeed('delete-prefix', 'incidents', 'name', 'Agent Lab open case');
        for (const [n, status] of [[1, 'Open'], [2, 'In Progress'], [3, 'Resolved']] as const) {
          toolkit('create_record', { module: 'incidents', data: { name: `Agent Lab open case ${n}`, status }, confirm: true });
        }
        await app.newChat();
        await app.send(promptFor(CHAPTER, WIDGET, 0));
        // The box writes the page allows: installing a widget, and placing or changing tiles on its one dashboard.
        await turn(allowOnly([
          // Local writes in the agent's own folder: the widget's files, and its version bump before a redeploy.
          [/scaffold_widget|bump_widget/, () => true],
          // The build's own shell work in the agent's folder (look around, make the folder, the widget's tests); anything
          // else, and any path that leaves the folder, is declined.
          [/^bash$/, (i) => widgetShellOk(String(i.command ?? ''))],
          [/deploy_widget/, () => true],
          [/place_widget|update_dashboard/, (i) => i.dashboard === OPEN_WORK],
          [/create_dashboard/, (i) => i.name === OPEN_WORK],
        ]));
        const d = toolkit('get_dashboard', { dashboard: OPEN_WORK });
        const tiles = (d.rows ?? []).flatMap((r: any) => (r.columns ?? []).flatMap((c: any) => c.tiles ?? []));
        expect(tiles.length, `no tile on ${OPEN_WORK}`).toBeGreaterThan(0);
        await shot(app, 'fsa10-13-dashboard-widget-fortiagent');
      });
    } finally {
      await app.cleanup();
    }
  }, { launch: true, dismissUpdateNotice: true, log, rule: { log, read: 'allow' } }), { log });
  await finishFortiagent();
});
