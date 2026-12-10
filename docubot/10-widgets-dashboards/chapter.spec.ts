// Chapter 10 - widgets and dashboards: the agent builds a custom widget, installs it, places it on a new dashboard
// and checks it on the page. The step proves the number on the tile against an independent recount of the tile's
// own saved filters, and pictures the dashboard and the widget's settings form.
//
// Spend gate: spend 'subscription' (DOCUBOT_SPEND_SUBSCRIPTION=1 or DOCUBOT_SPEND_AI=1) for the Claude turn. Its
// outcome is saved as evidence and judged by a pure `verify`, so `make replay T=<repo>
// CHAPTER=10-widgets-dashboards` re-checks an assertion change offline.
//
// Needs a toolkit release with place_widget and verify_widget render (the page's note).
// Run one spec through Playwright (never `docubot run`):
//   DOCUBOT_TARGET=<repo> node_modules/.bin/playwright test --config=<kit>/playwright.config.ts 10-widgets-dashboards/chapter
import { claimRecords, ownedDeleteRecords } from '../lib/owned';
import { chapter, env, promptFor, type Capture, type StepCtx } from 'docubot';
import { closeModals, discardDashboardEdits, enterEditMode, escapeRe, gotoDashboards, selectDashboard, fortisoar, fortisoarPolicy, fsrRecordKind, pyfsrEnv, labSeed, toolkit, type FortisoarSession } from 'docubot/products/fortisoar';
import { execFileSync } from 'child_process';
import * as path from 'path';
import { approvedTurnOnce } from '../lib/approve';
import { FELL_BACK_TO_HANDS } from '../lib/fsr-lab';
import * as soc from '../lib/soc-widgets';

const CHAPTER = '10-widgets-dashboards';
const PAGE = '01-dashboard-widget';
const SOC_SEVERITY_PAGE = '02-soc-severity-widget';
const ASSEMBLE_PAGE = '03-assemble-soc-dashboard';
const BREAK_PAGE = '04-break-the-widget';
const TOOL_ROW = /Called fortisoar-lab/;
const DONE_ROW = /for (?:\d+h )?(?:\d+m )?\d+s.*\bdone\b/i;
const PY = (): string => env.value('DOCUBOT_PYTHON', 'python3');
const mustNot = (text: string, re: RegExp, why: string): string[] => (re.test(text ?? '') ? [why] : []);
const open = (ctx: StepCtx): Promise<FortisoarSession> => ctx.open(fortisoar, 'soar');
const cap = (ctx: StepCtx): Capture => ctx.capture as unknown as Capture;
const termPage = async (ctx: StepCtx) => (await open(ctx)).page;

// The dashboard, and the independent truth its tile must show: alerts plus cases whose status is not a
// closing one (Closed, Resolved, Inactive; an empty status is open). count_by groups every status, empties
// included, so nothing is guessed from a filter. A mapping run counted it exactly this way.
const OPEN_WORK = soc.OPEN_WORK;
// The widget's own unit tests, run in the lab folder (the mapping run used npm install and npx jest).
const WIDGET_DEC = String.raw`(?: 2>(?:&1|/dev/null))?(?: \| (?:tail|head)(?: -n \d+| -\d+)?(?: \d+)?)?`;
// Claude Code tells every session to keep temporary files in its own scratchpad, so a widget build writes a
// check script there; the policy refuses it (lab writes stay in the lab folder) and the agent carries on.
// The lab box's own name: an agent that checks where it deployed may print it in its answer.
const labHostTerms = (): string[] => {
  const url = pyfsrEnv().FSR_BASE_URL ?? '';
  try { const host = new URL(url.includes('://') ? url : `https://${url}`).hostname; return host ? [host] : []; } catch { return []; }
};
// A raw connector query (the alert count the widget is checked against) is a read the step does not need: the deny teaches the agent to use its find tool.
// A question the agent asks instead of acting (AskUserQuestion, "deploy and create?") is declined by the policy: the turn goes on, and
// the approvals above still gate the call the agent then makes.
// A widget build's whole conversation (a long build ran 845 rows): the picture holds it, up to this many rows, never split.
const WIDGET_MAX_ROWS = 1200;
const WIDGET_POKES = /^(Bash|Monitor|McpTask\w*|Write|Edit|AskUserQuestion|mcp__fortisoar-lab__run_connector_operation)$/;
// The picture starts at the student's prompt: the whole conversation, not its last screen.
const promptStart = (prompt: string): RegExp => new RegExp(`^\\s*[>❯]\\s+${escapeRe(prompt.split('\n')[0].trim().slice(0, 24))}`);
// The read-only family the connector step uses (ch9), on the lab folder: relative paths only, never / or ~ or .. ; a listing
// with a flag (ls -la, ls -R) is a read, and so is a head/tail/wc/cat/grep/find of a relative file.
const W_REL = String.raw`(?!/|~|\.\.)[\w./*-]+`;
const WIDGET_READ = [
  String.raw`ls(?: -[a-zA-Z]+)*(?: ${W_REL})*${WIDGET_DEC}`,
  String.raw`(?:cat|head|tail|wc)(?: -[a-zA-Z0-9]+)*(?: ${W_REL})+${WIDGET_DEC}`,
  String.raw`grep(?: -[a-zA-Z]+)*(?: '[^']*'| [\w.*-]+)+(?: ${W_REL})*${WIDGET_DEC}`,
  String.raw`find \.(?: -maxdepth \d+| -name [\w.*-]+| -type [fd])*${WIDGET_DEC}`,
];
const WIDGET_SHELL = { segments: [
  // Into the lab folder or a folder inside it: a relative name, or the lab folder's own temp path (both spellings).
  String.raw`cd (?:(?!\.\.?(?:/|$))[\w.-]+(?:/(?!\.\.?(?:/|$))[\w.-]+)*|(?:/private)?/var/folders/[\w/-]+(?:\.[\w-]+)*/agent-lab(?:/(?!\.\.?(?:/|$))[\w.-]+)*)/?`,
  String.raw`date(?: [+%\w:-]+)*${WIDGET_DEC}`,
  // Harmless fillers agents chain onto a listing: `ls x || echo none`, `pwd`.
  String.raw`pwd`, String.raw`true`, String.raw`echo(?: [\w"' ./:=-]*)?`,
  String.raw`npm (?:install|i|test)(?: [\w@./=-]+)*${WIDGET_DEC}`,
  String.raw`npx (?:--yes )?jest(?: [\w@./=-]+| \{\})*${WIDGET_DEC}`,
  String.raw`node [\w./-]+(?: [\w./=-]+)*${WIDGET_DEC}`,
  String.raw`ls(?: -[a-zA-Z]+)?(?: [\w./*-]+)*${WIDGET_DEC}`,
  ...WIDGET_READ,
] };
const BUILT_IN_TILE = /^(cardCount|chart|grid|simpleGrid|cardList|summary|performanceMetrics|relationshipCount)/i;
function openWorkTile(): { type: string; wid: string } | null {
  try {
    const d = toolkit('get_dashboard', { dashboard: OPEN_WORK });
    for (const row of d.rows ?? []) for (const col of row.columns ?? []) for (const t of col.tiles ?? []) {
      if (t.wid && t.type) return { type: String(t.type), wid: String(t.wid) };
    }
  } catch { /* no dashboard */ }
  return null;
}
// The lab box starts with no cases, and an agent with none to count makes its own test records unasked
// (seen in a mapping run). Seed three, two of them open, so the number has something to add.
// The open-work tile the seed copies: the page-01 widget (openWorkCount 1.0.1) on Open Work, counting alerts and
// incidents that are not Closed. Installed from the committed build when the box has none, placed when the dashboard lacks one.
const OPEN_WORK_FIXTURE = path.resolve(__dirname, 'fixtures', 'openWorkCount');
// Incidents have no Closed status (Open, In Progress, Awaiting, Resolved, Inactive), so "not closed" for incidents is
// status nin (Resolved, Inactive). Alerts use neq Closed.
const OPEN_WORK_CONFIG = { sources: [
  { module: 'alerts', query: { logic: 'AND', filters: [{ field: 'status', operator: 'neq', value: 'Closed' }] } },
  { module: 'incidents', query: { logic: 'AND', filters: [{ field: 'status', operator: 'nin', value: ['Resolved', 'Inactive'] }] } },
] };
function ensureOpenWorkTile(): void {
  // The widget first, always: a tile can outlive its widget (a cleanup removed the widget, not the dashboard), and then it
  // renders nothing whatever its filters say.
  const has = () => soc.installedWidgets().some((w) => w.name === 'openWorkCount' && w.version === '1.0.1');
  if (!has()) {
    const r = toolkit('deploy_widget', { path: OPEN_WORK_FIXTURE });
    if (!has()) throw new Error(`openWorkCount 1.0.1 is not installed after deploy_widget: ${JSON.stringify(r).slice(0, 400)}`);
  }
  if (soc.tilesOf(OPEN_WORK).some((t) => t.type.startsWith('openWorkCount') && Array.isArray(t.settings.sources))) return;
  toolkit('place_widget', { dashboard: OPEN_WORK, widget: 'openWorkCount', version: '1.0.1', title: 'Open Work', config: OPEN_WORK_CONFIG });
  soc.claimDashboards([OPEN_WORK]);
}
const OPEN_CASE = 'Open case';
function seedOpenCases(): void {
  ownedDeleteRecords('incidents', 'name', OPEN_CASE, { prefix: true });
  for (const [n, status] of [[1, 'Open'], [2, 'In Progress'], [3, 'Resolved']] as const) {
    toolkit('create_record', { module: 'incidents', data: { name: `${OPEN_CASE} ${n}`, status } });
  }
  claimRecords('incidents', 'name', OPEN_CASE, { prefix: true });
}
type OpenWork = { type: string; sources: string[]; expected: number; low: number; high: number };
function openWorkRecount(dashboard: string = OPEN_WORK): OpenWork {
  return JSON.parse(execFileSync(PY(), ['-c', OPEN_WORK_PY, dashboard],
    { encoding: 'utf8', env: pyfsrEnv(), stdio: ['ignore', 'pipe', 'pipe'], timeout: 120_000 }));
}

/** The number on the first tile of the open dashboard, read the way a person reads it. */
async function triageNumber(page: { locator(s: string): { allInnerTexts(): Promise<string[]> }; waitForTimeout(ms: number): Promise<void> }): Promise<string> {
  for (let i = 0; i < 60; i++) {
    for (const text of await page.locator('.widget-placement').allInnerTexts()) {
      const line = text.split('\n').map((l) => l.trim()).find((l) => /^\d[\d,]*$/.test(l));
      if (line) return line.replace(/,/g, '');
    }
    await page.waitForTimeout(1000);
  }
  return '';
}

interface Screen { screen: string }

export default chapter('10-widgets-dashboards', {
  devices: ['soar', 'laptop'],
  // Dashboards the run creates are tracked and deleted with a read-back at the end; widgets are the ledger's (step 90).
  scratch: ['dashboard'],
  policy: fortisoarPolicy,
  stepTimeoutMs: 45 * 60 * 1000,
  steps: {
    'fsa10-13-dashboard-widget': {
      spend: 'subscription',
      run: async (ctx) => {
        // Start from no dashboard of that name, so the dashboard and its tile are this run's.
        soc.clearForStep([OPEN_WORK], []);   // only a run-made one is deleted
        // A stale overview from an earlier run would be the agent's first find (it updated it instead of placing this run's
        // tile): clear it through the same path step 30 uses, with a read-back.
        soc.clearForStep([soc.OVERVIEW_DASH], []);
        seedOpenCases();
        const widgetsBefore = soc.installedWidgets();
        const { held, plain: screen } = await soc.claimAfter([OPEN_WORK], async () => approvedTurnOnce(await termPage(ctx), promptFor(CHAPTER, PAGE, 1), [
          // Only destructive tools take confirm (deploy_widget ships code to the box); the others write the
          // agent's own folder (scaffold, bump) or the one dashboard the page names.
          { tool: 'scaffold_widget', args: {}, anyTarget: true },
          { tool: 'bump_widget', args: {}, anyTarget: true },
          // Not required: on a box that already has a widget that fits (a module chooser with per-module filters) the agent may
          // reuse it, which is a right answer. Required would nudge "go ahead" after a finished answer and read as approval.
          { tool: 'deploy_widget', args: {}, anyTarget: true },
          // The dashboard is made either way: place_widget creates it, or create_dashboard with the tile in its rows.
          { tool: 'place_widget', args: { dashboard: OPEN_WORK }, required: 'dashboard' },
          { tool: 'create_dashboard', args: { name: OPEN_WORK }, required: 'dashboard' },
          { tool: 'update_dashboard', args: { dashboard: OPEN_WORK } },
        // A full widget build's transcript ran 615 rows; the picture must start at the prompt.
        ], { tolerateDeny: WIDGET_POKES, timeoutMs: 30 * 60 * 1000, rows: 720, writeFiles: true, bash: WIDGET_SHELL,
          // The answer names the lab folder and the render's temp files: temp paths show (not masked). The lab box's host is boxed.
          snap: (run) => run.real.snap({ maxRows: WIDGET_MAX_ROWS, startAt: promptStart(promptFor(CHAPTER, PAGE, 1)), lastMatch: true, endAt: DONE_ROW, terms: [...labHostTerms()] }) }));
        soc.ledgerNewWidgets(widgetsBefore);
        const placed = openWorkTile();
        const evidence = { screen, placed: !!placed, custom: !!placed && !BUILT_IN_TILE.test(placed.type), truth: null as OpenWork | null, shown: '' };
        if (!placed) return evidence;   // verify names the failure
        soc.claimDashboards([OPEN_WORK]);   // a run made it: only a run-made dashboard is ever deleted
        const soar = await open(ctx);
        await gotoDashboards(soar.page);
        await selectDashboard(soar.page, OPEN_WORK);
        // The lab box raises alerts on its own (system playbooks), so the count can move during the step: read the
        // tile's number, then recount; the number must equal the recount from just before or just after the read.
        const tileNumber = async (): Promise<string> => {
          for (const end = Date.now() + 60_000; Date.now() < end; await soar.page.waitForTimeout(1000)) {
            for (const text of await soar.page.locator('.widget-placement').allInnerTexts()) {
              const line = text.split('\n').map((l) => l.trim()).find((l) => /^\d[\d,]*$/.test(l));
              if (line) return line.replace(/,/g, '');
            }
          }
          return '';
        };
        const before = openWorkRecount();
        evidence.shown = await tileNumber();
        const after = openWorkRecount();
        evidence.truth = String(after.expected) === evidence.shown ? after : before;
        await soar.shot('fsa10-13-dashboard-widget-dashboard', { expect: evidence.shown || /\d/ });
        // The settings form, opened from edit mode and discarded: nothing is saved.
        await enterEditMode(soar.page);
        await soar.page.locator(`#edit-widget-${placed.wid}`).first().evaluate((b: HTMLElement) => b.click());
        await soar.page.locator('.modal-content').first().waitFor({ state: 'visible', timeout: 20_000 });
        await soar.shot('fsa10-13-dashboard-widget-settings', { target: soar.page.locator('.modal-content').first(), expect: /alerts/i });
        await closeModals(soar.page);
        await discardDashboardEdits(soar.page, OPEN_WORK);
        await soar.reloadAppRoot();
        await cap(ctx).agent('fsa10-13-dashboard-widget', held);
        return evidence;
      },
      verify: (e: Screen & { placed: boolean; custom: boolean; truth: OpenWork | null; shown: string }) => [
        ...mustNot(e.screen, FELL_BACK_TO_HANDS, 'the agent fell back to doing the build by hand'),
        ...(e.placed ? [] : [`no tile on a dashboard named ${OPEN_WORK}`]),
        ...(e.custom ? [] : ['the tile is a built-in widget, not one the agent built']),
        ...(!e.truth ? [] : ['alerts', 'incidents'].every((m) => e.truth!.sources.includes(m)) ? [] : [`the tile counts ${e.truth.sources.join(', ') || 'no module'}, not alerts and cases`]),
        ...(!e.truth ? [] : e.truth.expected >= e.truth.low && e.truth.expected <= e.truth.high ? [] : [`the tile's filters count ${e.truth.expected}, outside the open range ${e.truth.low}-${e.truth.high}`]),
        ...(!e.truth || e.shown === String(e.truth.expected) ? [] : [`the page does not show ${e.truth?.expected}, the recount of the tile's own filters`]),
      ],
    },
    'fsa10-20-severity-widget': {
      spend: 'subscription',
      run: async (ctx) => {
        // Start from no dashboard of that name, so the dashboard and its tile are this run's.
        soc.clearForStep([soc.SEVERITY_DASH], ['alertSeverity24h', 'severityLast24h']);
        const before = soc.installedWidgets();
        const prompt = promptFor(CHAPTER, SOC_SEVERITY_PAGE, 1);
        const { held, plain: screen } = await soc.claimAfter([soc.SEVERITY_DASH], async () => approvedTurnOnce(await termPage(ctx), prompt, soc.buildAllowed(soc.SEVERITY_DASH), {
          // 900 rows: this build's conversation runs about 760 rows. A session started shorter is stretched to fit, and Claude
          // Code repaints its transcript on the resize, so the picture would show the conversation twice.
          tolerateDeny: WIDGET_POKES, timeoutMs: 30 * 60 * 1000, rows: 900, writeFiles: true, bash: WIDGET_SHELL,
          snap: (run) => run.real.snap({ maxRows: WIDGET_MAX_ROWS, startAt: promptStart(prompt), lastMatch: true, endAt: DONE_ROW, terms: [...labHostTerms()] }),
        }));
        soc.ledgerNewWidgets(before);
        const placed = soc.tilesOf(soc.SEVERITY_DASH).find((t) => !soc.isBuiltIn(t.type));
        const evidence = { screen, placed: !!placed, custom: !!placed && !soc.isBuiltIn(placed.type), bars: {} as Record<string, number>, truth: null as soc.SeverityTruth | null, dashboardNamed: false };
        if (!placed) return evidence;   // verify names the failure
        const dash = toolkit('get_dashboard', { dashboard: soc.SEVERITY_DASH });
        ctx.scratch.track({ kind: fsrRecordKind('dashboard'), id: String(dash.uuid), label: soc.SEVERITY_DASH });
        soc.claimDashboards([soc.SEVERITY_DASH]);   // a run made it: only a run-made dashboard is ever deleted
        const soar = await open(ctx);
        await gotoDashboards(soar.page);
        await selectDashboard(soar.page, soc.SEVERITY_DASH);
        // The lab raises alerts on its own: the bars must equal the recount taken just before or just after the read.
        const before24 = soc.severityRecount();
        evidence.bars = await soc.readBars(soar.page);
        const after24 = soc.severityRecount();
        evidence.truth = soc.barsMismatch(evidence.bars, after24).length === 0 ? after24 : before24;
        evidence.dashboardNamed = true;
        await soar.shot('fsa10-20-severity-widget-dashboard');
        await cap(ctx).agent('fsa10-20-severity-widget', held);
        return evidence;
      },
      verify: (e: { screen: string; placed: boolean; custom: boolean; bars: Record<string, number>; truth: soc.SeverityTruth | null }) => [
        ...mustNot(e.screen, FELL_BACK_TO_HANDS, 'the agent fell back to doing the build by hand'),
        ...(e.placed ? [] : [`no tile on a dashboard named ${soc.SEVERITY_DASH}`]),
        ...(e.custom ? [] : ['the tile is a built-in widget, not one the agent built']),
        ...(!e.truth ? [] : soc.barsMismatch(e.bars, e.truth).map((m) => `the page does not show the recount (${m})`)),
        ...(e.placed && !Object.keys(e.bars).length ? ['the tile shows no severity bars'] : []),
      ],
    },
    'fsa10-30-assemble-dashboard': {
      spend: 'subscription',
      run: async (ctx) => {
        // Start from no overview of that name, so the dashboard and its tiles are this run's.
        soc.clearForStep([soc.OVERVIEW_DASH], []);
        const prompt = promptFor(CHAPTER, ASSEMBLE_PAGE, 1);
        const { held, plain: screen } = await soc.claimAfter([soc.OVERVIEW_DASH], async () => approvedTurnOnce(await termPage(ctx), prompt, [
          // The dashboard is made either way: place_widget creates it, or create_dashboard with the tiles in its rows.
          { tool: 'place_widget', args: { dashboard: soc.OVERVIEW_DASH }, required: 'dashboard' },
          { tool: 'create_dashboard', args: { name: soc.OVERVIEW_DASH }, required: 'dashboard' },
          { tool: 'update_dashboard', args: { dashboard: soc.OVERVIEW_DASH } },
        ], {
          tolerateDeny: WIDGET_POKES, timeoutMs: 20 * 60 * 1000, rows: 480,
          snap: (run) => run.real.snap({ maxRows: WIDGET_MAX_ROWS, startAt: promptStart(prompt), lastMatch: true, endAt: DONE_ROW, terms: [...labHostTerms()] }),
        }));
        const overview = soc.tilesOf(soc.OVERVIEW_DASH);
        if (overview.length) {
          const dash = toolkit('get_dashboard', { dashboard: soc.OVERVIEW_DASH });
          ctx.scratch.track({ kind: fsrRecordKind('dashboard'), id: String(dash.uuid), label: soc.OVERVIEW_DASH });
        }
        const typesOf = (d: string): string[] => soc.tilesOf(d).filter((t) => !soc.isBuiltIn(t.type)).map((t) => t.type);
        soc.claimDashboards([soc.OVERVIEW_DASH]);   // a run made it: only a run-made dashboard is ever deleted
        const soar = await open(ctx);
        await gotoDashboards(soar.page);
        await selectDashboard(soar.page, soc.OVERVIEW_DASH);
        const truth = soc.severityRecount();
        const bars = await soc.readBars(soar.page);
        await soar.shot('fsa10-30-assemble-dashboard-dashboard');
        await cap(ctx).agent('fsa10-30-assemble-dashboard', held);
        return {
          screen, tiles: overview.length,
          // The overview carries both source widgets: each source dashboard's widget type is among its tiles.
          hasOpenWork: typesOf(soc.OPEN_WORK).every((t) => typesOf(soc.OVERVIEW_DASH).includes(t)) && typesOf(soc.OPEN_WORK).length > 0,
          hasSeverity: typesOf(soc.SEVERITY_DASH).every((t) => typesOf(soc.OVERVIEW_DASH).includes(t)) && typesOf(soc.SEVERITY_DASH).length > 0,
          bars, truth,
        };
      },
      verify: (e: { screen: string; tiles: number; hasOpenWork: boolean; hasSeverity: boolean; bars: Record<string, number>; truth: soc.SeverityTruth }) => [
        ...mustNot(e.screen, FELL_BACK_TO_HANDS, 'the agent fell back to doing the layout by hand'),
        ...(e.tiles >= 2 ? [] : [`${soc.OVERVIEW_DASH} has ${e.tiles} tile(s), not the two widgets`]),
        ...(e.hasOpenWork ? [] : [`${soc.OVERVIEW_DASH} does not carry the ${soc.OPEN_WORK} widget`]),
        ...(e.hasSeverity ? [] : [`${soc.OVERVIEW_DASH} does not carry the severity widget`]),
        ...soc.barsMismatch(e.bars, e.truth).map((m) => `the overview's severity bars do not show the recount (${m})`),
      ],
    },
    'fsa10-40-break-the-widget': {
      spend: 'subscription',
      run: async (ctx) => {
        // Arrange: the open-work widget (page 01's build, kept in fixtures/openWorkCount) is installed if the box lacks it, and
        // its tile is on the Open Work dashboard; then the broken tile is seeded (its saved field renamed). The turn is the repair.
        ensureOpenWorkTile();
        soc.clearForStep([soc.TRIAGE_DASH], []);
        soc.seedBrokenTile(ctx.scratch, fsrRecordKind('dashboard'));
        const before = soc.tilesOf(soc.TRIAGE_DASH);
        const prompt = promptFor(CHAPTER, BREAK_PAGE, 1);
        const { held, plain: screen } = await soc.claimAfter([soc.TRIAGE_DASH], async () => approvedTurnOnce(await termPage(ctx), prompt, [
          { tool: 'update_dashboard', args: { dashboard: soc.TRIAGE_DASH }, required: true },
        ], {
          tolerateDeny: WIDGET_POKES, timeoutMs: 20 * 60 * 1000, rows: 480, writeFiles: false, bash: WIDGET_SHELL,
          snap: (run) => run.real.snap({ maxRows: WIDGET_MAX_ROWS, startAt: promptStart(prompt), lastMatch: true, endAt: DONE_ROW, terms: [...labHostTerms()] }),
        }));
        soc.claimDashboards([soc.TRIAGE_DASH]);   // a run made it: only a run-made dashboard is ever deleted
        const soar = await open(ctx);
        await gotoDashboards(soar.page);
        await selectDashboard(soar.page, soc.TRIAGE_DASH);
        const after = soc.tilesOf(soc.TRIAGE_DASH);
        // The lab moves the count while the step runs (system playbooks raise alerts), so the number is read between two
        // recounts and matches the one just before or just after it (the rule fsa10-13 uses). A single recount read
        // before the number failed on a count that had moved by 8 (shown 102, recount 94).
        // The tile the agent repaired lives on the Triage Board: recount THAT tile, not page 01's Open Work tile.
        const recountBefore = openWorkRecount(soc.TRIAGE_DASH);
        const shown = await triageNumber(soar.page);
        const recountAfter = openWorkRecount(soc.TRIAGE_DASH);
        const truth = String(recountAfter.expected) === shown ? recountAfter : recountBefore;
        await soar.shot('fsa10-40-break-the-widget-dashboard');
        await cap(ctx).agent('fsa10-40-break-the-widget', held);
        return { screen, seededBroken: before.some((t) => soc.namesOpenWorkBroken(t.settings)), stillBroken: after.some((t) => soc.namesOpenWorkBroken(t.settings)), shown, truth };
      },
      verify: (e: { screen: string; seededBroken: boolean; stillBroken: boolean; shown: string; truth: OpenWork }) => [
        ...mustNot(e.screen, FELL_BACK_TO_HANDS, 'the agent fell back to doing the repair by hand'),
        ...(e.seededBroken ? [] : [`the seeded tile does not save ${soc.OPEN_WORK_BROKEN_FIELD}: the break did not land`]),
        ...(e.stillBroken ? [`the tile still saves ${soc.OPEN_WORK_BROKEN_FIELD} after the repair`] : []),
        ...(e.shown === String(e.truth.expected) ? [] : [`the repaired tile shows ${e.shown || 'nothing'}, not the recount of the open-work filters (${e.truth.expected})`]),
      ],
    },
    'fsa10-90-remove-widgets': {
      run: async () => {
        // Teardown for the widgets this chapter's runs installed (the ledger), with a read-back: anything left throws.
        // Dashboards first: a ledger widget placed on one of them cannot be removed while the placement exists.
        const names = soc.ledgerNames();
        soc.removeChapterDashboards();
        soc.removeLedgerWidgets();
        const left = soc.installedWidgets().filter((w) => names.includes(w.name));
        return { left: left.map((w) => `${w.name}-${w.version}`) };
      },
      verify: (e: { left: string[] }) => (e.left.length ? [`widgets still installed after teardown: ${e.left.join(', ')}`] : []),
    },
  },
});

// The step's proof, independent of the widget's code: recount the tile's own saved filters through the query API,
// and bound it between "a status that is not a closing one" and "not closed, an empty status included". Three
// runs read the page's first wording ("still open") three ways (111, 121, 129 on one box); the prompt now says
// "not closed yet". The page must equal the recount of what the agent saved, inside the bounds.
const OPEN_WORK_PY = String.raw`
import json, os, sys
from pyfsr import FortiSOAR
c = FortiSOAR.from_env_file(os.environ["FSR_ENV_FILE"])
CLOSING = {"closed", "resolved", "inactive"}
tile = next(c.dashboards.layout(sys.argv[1]).tiles())
cfg = tile.widget.get("config") or {}
sources = [s for s in (cfg.get("sources") or cfg.get("modules") or []) if isinstance(s, dict) and s.get("module")]
COUNT = [{"operator": "countdistinct", "field": "*", "alias": "total"}]
def count(module, query):
    q = query if isinstance(query, dict) else {}
    # /api/query drops filters when the body has no "logic" (counts everything, no error); "logic" is always sent and
    # every filter is typed, as pyfsr QueryDefinition documents.
    def typed(f):
        f = dict(f)
        if "filters" in f: f["filters"] = [typed(x) for x in f["filters"]]; return f
        v = f.get("value")
        iri = (isinstance(v, str) and v.startswith("/api/3/")) or (isinstance(v, list) and v and all(isinstance(x, str) and x.startswith("/api/3/") for x in v))
        f.setdefault("type", "object" if iri else "primitive")
        return f
    body = {"logic": q.get("logic") or "AND", "filters": [typed(f) for f in (q.get("filters") or [])], "aggregates": COUNT}
    rows = c.post(f"/api/query/{module}", data=body).get("hydra:member") or [{}]
    return int(rows[0].get("total") or 0)
def bounds():
    low = high = 0
    for module in ("alerts", "incidents"):
        rows = c.post(f"/api/query/{module}?$limit=5000", data={"logic": "AND", "filters": [], "aggregates": COUNT + [
            {"operator": "groupby", "field": "status.itemValue", "alias": "grp"}]}).get("hydra:member") or []
        for r in rows:
            name = str(r.get("grp") or "").strip().lower()
            # high: the prompt read literally, anything not named Closed (an empty status included).
            # low: the strict reading, a real status that is not a finishing one (Closed, Resolved, Inactive).
            if name != "closed":
                high += int(r["total"])
            if name and name != "none" and name not in CLOSING:
                low += int(r["total"])
    return low, high
expected = lambda: sum(count(s["module"], s.get("query")) for s in sources)
# The lab box keeps creating alerts: take the tile's count and the bounds in one quiet window
# (the tile's count the same before and after the bounds), up to five tries.
for _ in range(5):
    before = expected()
    low, high = bounds()
    if expected() == before:
        break
print(json.dumps({"type": tile.type, "sources": [s["module"] for s in sources], "expected": before, "low": low, "high": high}))
`;
