// Chapter 10 (widgets and dashboards), FortiAgent tab: the dashboard widget build driven in the FortiAgent desktop
// app. The widget's folder is the agent's own scratch; writes are approved only when they are the step's own
// (allowOnly). Setup is lib/fortiagent-page.ts. SPEND_AI=1.
//   DOCUBOT_TARGET=<repo> SPEND_AI=1 DOCUBOT_PYTHON=<repo>/.page-venv/bin/python DOCUBOT_FSR_ENV_FILE=<repo>/.env.lab \
//   node_modules/.bin/playwright test --config=<kit>/playwright.config.ts <repo>/docubot/10-widgets-dashboards/fortiagent.spec.ts
import { env, expect, test, shouldRunStep, promptFor } from 'docubot';
import { withFortiagentApp, waitForFortiagentLock } from 'docubot/agents';
import { labSeed, toolkit } from 'docubot/products/fortisoar';
import { allowOnly, fortiagentShot, prepareFortiagent, recommended, stamp, finishFortiagent } from '../lib/fortiagent-page';

const CHAPTER = '10-widgets-dashboards';
const PAGE = '01-dashboard-widget';
const STEP = 'fsa10-13-dashboard-widget-fortiagent';
const OPEN_WORK = 'Agent Lab Open Work';
const WIDGET_CMD = /^(?:pwd|ls(?: -[a-zA-Z]+)?(?: [\w./*-]+)*|mkdir -p [\w./-]+|cat [\w./-]+|npm (?:install|i|test)(?: [\w@./=-]+)*|npx (?:--yes )?jest(?: [\w@./=-]+)*|node [\w./-]+(?: [\w./=-]+)*)(?: 2>&1)?(?: \| (?:tail|head)(?: -n \d+| -\d+)?)?$/;
/** Every segment of the command (split on ; && ||) is a build command, and no path climbs out (.., ~, or absolute outside /tmp). */
const widgetShellOk = (cmd: string): boolean =>
  !/\.\.|~|(?:^|\s)\/(?!tmp\/|private\/tmp\/)/.test(cmd) && cmd.split(/\s*(?:;|&&|\|\|)\s*/).filter(Boolean).every((seg) => WIDGET_CMD.test(seg.trim()));
const log = stamp('fsa10-widget-fortiagent');

test.describe.configure({ mode: 'serial' });

test('chapter 10 widgets - fortiagent', async ({ capture }) => {
  test.skip(!env.flag('SPEND_AI'), 'FortiAgent turns: set SPEND_AI=1');
  test.skip(!shouldRunStep(STEP), 'no FortiAgent step selected');
  test.setTimeout(75 * 60_000);
  const shot = fortiagentShot(capture);
  const server = prepareFortiagent(log);

  await waitForFortiagentLock(() => withFortiagentApp(server, 'prompt', async (app, proof) => {
    // The operator's FortiAgent may hold a second FortiSOAR-type server beside the lab's (a student's has one): a
    // "which box?" question is answered with the lab, every other question as the page's rule (Recommended or decline).
    const labOrRecommended = async (q: { prompt: string; options: { label: string }[] }): Promise<{ answer: RegExp } | undefined> =>
      (/\bbox|instance|server\b/i.test(q.prompt) && q.options.some((o) => /\blab\b/i.test(o.label)) ? { answer: /\blab\b/i }
        // FortiAgent asks what "not closed" means for cases (they have no Closed status); the page tells the student to take
        // the first choice, the agent's own reading, which the chapter spec's recount accepts.
        // An older wording said "cases"; an agent that still asks which module that is gets Incidents.
        : /\bcases?\b/i.test(q.prompt) && q.options.some((o) => /^incidents?$/i.test(o.label)) ? { answer: /^incidents?$/i }
        : /closed/i.test(q.prompt) && q.options.length ? { answer: new RegExp(`^${q.options[0].label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }
        : recommended(q));
    try {
      await proof.assertManual();
      await test.step('fsa10-13-dashboard-widget-fortiagent', async () => {
        try { toolkit('delete_dashboard', { dashboard: OPEN_WORK, confirm: true }); } catch { /* absent already */ }
        // As chapter.spec.ts: three cases (two open), so the agent has cases to count and no reason to make its own.
        labSeed('delete-prefix', 'incidents', 'name', 'Agent Lab open case');
        for (const [n, status] of [[1, 'Open'], [2, 'In Progress'], [3, 'Resolved']] as const) {
          toolkit('create_record', { module: 'incidents', data: { name: `Agent Lab open case ${n}`, status }, confirm: true });
        }
        await app.newChat();
        await app.send(promptFor(CHAPTER, PAGE, 1));
        const r = await app.runTurn({
          allow: allowOnly([
            // Local writes in the agent's own folder: the widget's files, and its version bump before a redeploy.
            [/scaffold_widget|bump_widget/, () => true],
            // The build's own shell work in the agent's folder (look around, make the folder, the widget's tests); anything
            // else, and any path that leaves the folder, is declined.
            [/^bash$/, (i) => widgetShellOk(String(i.command ?? ''))],
            [/deploy_widget/, () => true],
            [/place_widget|update_dashboard/, (i) => i.dashboard === OPEN_WORK],
            [/create_dashboard/, (i) => i.name === OPEN_WORK],
          ]),
          onSheet: async () => 'approve',
          onQuestion: labOrRecommended,
        });
        log(`cards ${r.sheets.length}, approved ${r.answers.filter((a) => a === 'approve').length}`);
        const d = toolkit('get_dashboard', { dashboard: OPEN_WORK });
        const tiles = (d.rows ?? []).flatMap((row: any) => (row.columns ?? []).flatMap((c: any) => c.tiles ?? []));
        expect(tiles.length, `no tile on ${OPEN_WORK}`).toBeGreaterThan(0);
        await shot(app, STEP);
      });
    } finally {
      await app.cleanup();
    }
  }, { launch: true, dismissUpdateNotice: true, log, rule: { log, read: 'allow' } }), { log });
  await finishFortiagent();
});
