// Chapter 10 (widgets and dashboards), FortiAgent tab: the widget builds and the dashboard work driven in the FortiAgent
// desktop app. The widget's folder is the agent's own scratch; writes are approved only when they are the step's own
// (allowOnly). Setup is lib/fortiagent-page.ts; the SOC pages' shared pieces are lib/soc-widgets.ts. SPEND_AI=1.
//   DOCUBOT_TARGET=<repo> SPEND_AI=1 DOCUBOT_PYTHON=<repo>/.page-venv/bin/python DOCUBOT_FSR_ENV_FILE=<repo>/.env.lab \
//   node_modules/.bin/playwright test --config=<kit>/playwright.config.ts <repo>/docubot/10-widgets-dashboards/fortiagent.spec.ts
// One step at a time: DOCUBOT_ONLY_STEPS=<id>. fsa10-30 and fsa10-40 need the widgets of the steps before them on the box.
import { claimRecords, ownedDeleteRecords } from '../lib/owned';
import { anyStepSelected, env, expect, test, shouldRunStep, promptFor } from 'docubot';
import { withFortiagentApp, waitForFortiagentLock } from 'docubot/agents';
import { labSeed, toolkit } from 'docubot/products/fortisoar';
import { allowOnly, fortiagentShot, prepareFortiagent, recommended, stamp, finishFortiagent } from '../lib/fortiagent-page';
import * as soc from '../lib/soc-widgets';

const OPEN_CASE = 'Open case';

const CHAPTER = '10-widgets-dashboards';
const PAGE = '01-dashboard-widget';
const SOC_SEVERITY_PAGE = '02-soc-severity-widget';
const ASSEMBLE_PAGE = '03-assemble-soc-dashboard';
const BREAK_PAGE = '04-break-the-widget';
const STEP = 'fsa10-13-dashboard-widget-fortiagent';
const OPEN_WORK = soc.OPEN_WORK;
const WIDGET_CMD = /^(?:pwd|ls(?: -[a-zA-Z]+)?(?: [\w./*-]+)*|mkdir -p [\w./-]+|cat [\w./-]+|npm (?:install|i|test)(?: [\w@./=-]+)*|npx (?:--yes )?jest(?: [\w@./=-]+)*|node [\w./-]+(?: [\w./=-]+)*)(?: 2>&1)?(?: \| (?:tail|head)(?: -n \d+| -\d+)?)?$/;
/** Every segment of the command (split on ; && ||) is a build command, and no path climbs out (.., ~, or absolute outside /tmp). */
const widgetShellOk = (cmd: string): boolean =>
  !/\.\.|~|(?:^|\s)\/(?!tmp\/|private\/tmp\/)/.test(cmd) && cmd.split(/\s*(?:;|&&|\|\|)\s*/).filter(Boolean).every((seg) => WIDGET_CMD.test(seg.trim()));
const log = stamp('fsa10-widget-fortiagent');

// The question policy every build shares: the lab box, the cases' "not closed" reading (the first choice), else Recommended.
const labOrRecommended = async (q: { prompt: string; options: { label: string }[] }): Promise<{ answer: RegExp } | undefined> =>
  (/\bbox|instance|server\b/i.test(q.prompt) && q.options.some((o) => /\blab\b/i.test(o.label)) ? { answer: /\blab\b/i }
    : /\bcases?\b/i.test(q.prompt) && q.options.some((o) => /^incidents?$/i.test(o.label)) ? { answer: /^incidents?$/i }
    : /closed/i.test(q.prompt) && q.options.length ? { answer: new RegExp(`^${q.options[0].label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }
    : recommended(q));

test.describe.configure({ mode: 'serial' });

const STEPS = [STEP, 'fsa10-20-severity-widget-fortiagent', 'fsa10-30-assemble-dashboard-fortiagent', 'fsa10-40-break-the-widget-fortiagent', 'fsa10-90-remove-widgets-fortiagent'];

test('chapter 10 widgets - fortiagent', async ({ capture }) => {
  test.skip(!env.flag('SPEND_AI'), 'FortiAgent turns: set SPEND_AI=1');
  test.skip(!anyStepSelected(STEPS), 'no FortiAgent step selected');
  test.setTimeout(150 * 60_000);
  const shot = fortiagentShot(capture);
  const server = prepareFortiagent(log);
  soc.ensureFortiagentToolGroup();

  await waitForFortiagentLock(() => withFortiagentApp(server, 'prompt', async (app, proof) => {
    try {
      await proof.assertManual();

      await test.step('fsa10-13-dashboard-widget-fortiagent', async () => {
        if (!shouldRunStep(STEP)) return;
        soc.clearForStep([OPEN_WORK], []);   // only a run-made one is deleted
        soc.clearForStep([soc.OVERVIEW_DASH], []);   // a stale overview from an earlier run is not this step's dashboard
        // As chapter.spec.ts: three cases (two open), so the agent has cases to count and no reason to make its own.
        ownedDeleteRecords('incidents', 'name', OPEN_CASE, { prefix: true });
        for (const [n, status] of [[1, 'Open'], [2, 'In Progress'], [3, 'Resolved']] as const) {
          toolkit('create_record', { module: 'incidents', data: { name: `${OPEN_CASE} ${n}`, status }, confirm: true });
        }
        claimRecords('incidents', 'name', OPEN_CASE, { prefix: true });
        const before = soc.installedWidgets();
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
        soc.ledgerNewWidgets(before);
        log(`cards ${r.sheets.length}, approved ${r.answers.filter((a) => a === 'approve').length}`);
        soc.claimDashboards([OPEN_WORK]);
        const d = toolkit('get_dashboard', { dashboard: OPEN_WORK });
        const tiles = (d.rows ?? []).flatMap((row: any) => (row.columns ?? []).flatMap((c: any) => c.tiles ?? []));
        expect(tiles.length, `no tile on ${OPEN_WORK}`).toBeGreaterThan(0);
        // config_saved: the widget the agent placed keeps its module config (the sources of both modules). Read from the dashboard's
        // own widgets, not by widget name: the agent names its widget (openWorkTotal or openWork), and a name lookup misses the other.
        const full = toolkit('get_dashboard', { dashboard: OPEN_WORK, full: true });
        // The stored widgets (with their config) are under config.rows; the top-level rows hold the tiles without it.
        const placed = ((full.config?.rows ?? []) as any[]).flatMap((row) => (row.columns ?? []).flatMap((c: any) => c.widgets ?? c.tiles ?? []));
        const sources: Array<{ module?: string }> = placed.flatMap((w: any) => w.config?.sources ?? []);
        expect(sources.map((x) => x.module).sort(), 'the widget config does not keep both modules (config_saved false)').toEqual(['alerts', 'incidents']);
        await shot(app, STEP);
      });

      await test.step('fsa10-20-severity-widget-fortiagent', async () => {
        if (!shouldRunStep('fsa10-20-severity-widget-fortiagent')) return;
        soc.clearForStep([soc.SEVERITY_DASH], ['alertSeverity24h', 'severityLast24h']);
        const before = soc.installedWidgets();
        await app.newChat();
        await app.send(promptFor(CHAPTER, SOC_SEVERITY_PAGE, 1));
        const r = await app.runTurn({
          allow: allowOnly([
            [/scaffold_widget|bump_widget/, () => true],
            [/^bash$/, (i) => widgetShellOk(String(i.command ?? ''))],
            [/deploy_widget/, () => true],
            // Its own renders of the widget it deployed (PNGs in the render folder: the view and the settings shot), so it can look at
            // the result; nothing else is read.
            [/^read$/i, (i) => /widget-render-[^/"]*\/[^/"]*\.png/.test(JSON.stringify(i))],
            [/place_widget|update_dashboard/, (i) => i.dashboard === soc.SEVERITY_DASH],
            [/create_dashboard/, (i) => i.name === soc.SEVERITY_DASH],
            // Its own dashboard only (a render check failed, so it rebuilds the one it made): any other delete is declined.
            [/delete_dashboard/, (i) => !soc.ownDashboardOnly(soc.SEVERITY_DASH)(i)],
          ]),
          onSheet: async () => 'approve',
          onQuestion: labOrRecommended,
        });
        soc.ledgerNewWidgets(before);
        log(`cards ${r.sheets.length}, approved ${r.answers.filter((a) => a === 'approve').length}`);
        soc.claimDashboards([soc.SEVERITY_DASH]);
        const placed = soc.tilesOf(soc.SEVERITY_DASH).find((t) => !soc.isBuiltIn(t.type));
        expect(placed, `no custom tile on ${soc.SEVERITY_DASH}`).toBeTruthy();
        await shot(app, 'fsa10-20-severity-widget-fortiagent');
      });

      await test.step('fsa10-30-assemble-dashboard-fortiagent', async () => {
        if (!shouldRunStep('fsa10-30-assemble-dashboard-fortiagent')) return;
        soc.clearForStep([soc.OVERVIEW_DASH], []);
        await app.newChat();
        await app.send(promptFor(CHAPTER, ASSEMBLE_PAGE, 1));
        const r = await app.runTurn({
          allow: allowOnly([
            [/place_widget|update_dashboard/, (i) => i.dashboard === soc.OVERVIEW_DASH],
            [/create_dashboard/, (i) => i.name === soc.OVERVIEW_DASH],
            [/delete_dashboard/, (i) => i.dashboard === soc.OVERVIEW_DASH],
          ]),
          onSheet: async () => 'approve',
          onQuestion: labOrRecommended,
        });
        log(`cards ${r.sheets.length}, approved ${r.answers.filter((a) => a === 'approve').length}`);
        soc.claimDashboards([soc.OVERVIEW_DASH]);
        // A turn that proposes no change is answered in text: log that reply, so a failure says what the agent said.
        let lastText = await app.lastTurnText();
        // Observed failure: the agent wrote the create_dashboard call out as JSON text instead of calling the tool,
        // so no card appeared. One nudge asks it to make the call; the approval rules above still gate it.
        if (!r.sheets.length && /mcp__fortisoar__create_dashboard|"name"\s*:\s*"mcp__/.test(lastText)) {
          log(`no card; the turn wrote the tool call as text. Sending one nudge to call the tool.`);
          await app.send('Do not write the tool call out as text. Make the change now by calling the create_dashboard tool with the dashboard "SOC Overview" and the two widgets, then open it.');
          const r2 = await app.runTurn({
            allow: allowOnly([
              [/place_widget|update_dashboard|create_dashboard/, (i) => i.dashboard === soc.OVERVIEW_DASH || i.name === soc.OVERVIEW_DASH],
              [/delete_dashboard/, (i) => i.dashboard === soc.OVERVIEW_DASH],
            ]),
            onSheet: async () => 'approve',
            onQuestion: labOrRecommended,
          });
          log(`nudge: cards ${r2.sheets.length}, approved ${r2.answers.filter((a) => a === 'approve').length}`);
          lastText = await app.lastTurnText();
        }
        if (!soc.tilesOf(soc.OVERVIEW_DASH).length) log(`no dashboard; the newest turn: ${lastText.slice(0, 2000)}`);
        expect(soc.tilesOf(soc.OVERVIEW_DASH).length, `${soc.OVERVIEW_DASH} has fewer than two tiles`).toBeGreaterThanOrEqual(2);
        soc.claimDashboards([soc.OVERVIEW_DASH]);   // also after the retry turn
        await shot(app, 'fsa10-30-assemble-dashboard-fortiagent');
      });

      await test.step('fsa10-40-break-the-widget-fortiagent', async () => {
        if (!shouldRunStep('fsa10-40-break-the-widget-fortiagent')) return;
        // Arrange: the broken tile is seeded (its saved field renamed); the turn is the agent's repair.
        soc.clearForStep([soc.TRIAGE_DASH], []);
        soc.seedBrokenTile(undefined, 'fsr-record:dashboard');
        await app.newChat();
        await app.send(promptFor(CHAPTER, BREAK_PAGE, 1));
        const r = await app.runTurn({
          allow: allowOnly([[/update_dashboard/, (i) => i.dashboard === soc.TRIAGE_DASH]]),
          onSheet: async () => 'approve',
          onQuestion: labOrRecommended,
        });
        log(`cards ${r.sheets.length}, approved ${r.answers.filter((a) => a === 'approve').length}`);
        soc.claimDashboards([soc.TRIAGE_DASH]);
        const stillBroken = soc.tilesOf(soc.TRIAGE_DASH).some((t) => soc.namesOpenWorkBroken(t.settings));
        expect(stillBroken, `${soc.TRIAGE_DASH} still names the renamed field after the repair`).toBeFalsy();
        await shot(app, 'fsa10-40-break-the-widget-fortiagent');
      });

      await test.step('fsa10-90-remove-widgets-fortiagent', async () => {
        if (!shouldRunStep('fsa10-90-remove-widgets-fortiagent')) return;
        // Teardown (shared with the Claude spec's step 90): the ledger's widgets and this chapter's dashboards, read back.
        soc.removeChapterDashboards();
        const names = soc.ledgerNames();
        soc.removeLedgerWidgets();
        const left = soc.installedWidgets().filter((w) => names.includes(w.name));
        expect(left.map((w) => w.name), 'widgets still installed after teardown').toEqual([]);
      });
    } finally {
      await app.cleanup();
    }
  }, { launch: true, dismissUpdateNotice: true, log, rule: { log, read: 'allow' } }), { log });
  await finishFortiagent();
});
