// Shared pieces for chapter 10's SOC pages (severity widget, assembled overview, break-and-fix): the dashboard names, the
// independent recount a tile must match, the bars read off a tile's text, the seeded broken tile, the widget ledger that
// teardown reads back, and the approval rules the pages allow. Specs: chapter.spec.ts (Claude Code) and fortiagent.spec.ts.
import * as fs from 'fs';
import * as path from 'path';
import { execFileSync } from 'child_process';
import type { Page } from '@playwright/test';
import { env, isJsonObject, jsonField, jsonString, pollUntil } from 'docubot';
import { pyfsrEnv, toolkit, type ToolkitResults } from 'docubot/products/fortisoar';
import type { Allowed } from './approve';
import { claim as claimOwned, owned, LEDGER_DIR } from './owned';

// The toolkit's widget and dashboard tools are off unless this group is on (the page tells students the same line for their MCP config).
// The spec's own toolkit() calls read it from the environment, so set it once here, before the first call.
process.env.FSR_MCP_TOOL_GROUPS ??= 'widgets,dashboards';

export const SEVERITY_DASH = 'SOC Severity';
export const OVERVIEW_DASH = 'SOC Overview';
export const TRIAGE_DASH = 'Triage Board';
export const OPEN_WORK = 'Open Work';
/** The severities as the bars read them, most serious first. Anything else on the box is listed as it reads. */
export const SEVERITY_ORDER = ['Critical', 'High', 'Medium', 'Low'];
/** The label a bar takes for alerts with no severity at all. */
export const NO_SEVERITY = 'None';

/** A tile on a dashboard: its type (`<widget name>-<version>` or a built-in), its placement id and its saved settings. */
export interface Tile { type: string; wid: string; settings: Record<string, unknown> }

export const tilesOf = (dashboard: string): Tile[] => {
  let d: ToolkitResults['get_dashboard'];
  try { d = toolkit('get_dashboard', { dashboard, full: true }); } catch { return []; }
  const out: Tile[] = [];
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) return (v as unknown[]).forEach(walk);
    if (!isJsonObject(v)) return;
    if (typeof v.wid === 'string' && typeof v.type === 'string') {
      const { wid, type, ...settings } = v;
      out.push({ type: String(type), wid: String(wid), settings });
    } else if (typeof v.type === 'string' && isJsonObject(v.config) && typeof v.config.wid === 'string') {
      // The saved layout (config.rows[].columns[].widgets[]): the placement id sits under config, not beside the type.
      out.push({ type: v.type, wid: v.config.wid, settings: v.config });
    }
    Object.values(v).forEach(walk);
  };
  walk(d.config ?? d.rows ?? []);
  return out;
};

/** The calls a build page lets the agent make: its own folder's writes, and the one dashboard the page names. */
export const buildAllowed = (dashboard: string): Allowed[] => [
  { tool: 'scaffold_widget', args: {}, anyTarget: true },
  { tool: 'bump_widget', args: {}, anyTarget: true },
  { tool: 'deploy_widget', args: {}, anyTarget: true, required: 'widget' },
  // The dashboard is made either way: place_widget creates it, or create_dashboard with the tile in its rows.
  { tool: 'place_widget', args: { dashboard }, required: 'dashboard' },
  { tool: 'create_dashboard', args: { name: dashboard }, required: 'dashboard' },
  { tool: 'update_dashboard', args: { dashboard } },
  // A test dashboard of the agent's own choosing (a "probe" to see the render) is not this step's: any other name is declined
  // softly, the decline reaches the agent, and it places the tile on the page's dashboard instead. The step never creates
  // or claims a probe, so nothing is left on the box.
  { tool: 'place_widget', args: {}, anyTarget: true, soft: true, check: onlyDashboard(dashboard, 'dashboard') },
  { tool: 'create_dashboard', args: {}, anyTarget: true, soft: true, check: onlyDashboard(dashboard, 'name') },
  // Replacing its own dashboard (a render check failed, so it deletes the one it made and builds it again): the dashboard by
  // UUID or name is allowed only when its name is this step's own. Any other dashboard is declined, and the decline teaches.
  { tool: 'delete_dashboard', args: {}, anyTarget: true, soft: true, check: ownDashboardOnly(dashboard) },
];

/** A placement check: the dashboard the call names (`key`: `dashboard` for place_widget, `name` for create_dashboard) must be `dashboard`. */
export function onlyDashboard(dashboard: string, key: 'dashboard' | 'name'): (args: Record<string, unknown>) => string | undefined {
  return (args) => (String(args[key] ?? '') === dashboard ? undefined : `this step places the widget on "${dashboard}" only; put the tile there`);
}

/** A delete_dashboard check: the target (name or UUID) must resolve to a dashboard named `dashboard`, else the decline text. */
export function ownDashboardOnly(dashboard: string): (args: Record<string, unknown>) => string | undefined {
  return (args) => {
    const target = String(args.dashboard ?? '');
    let name: unknown;
    try { name = toolkit('get_dashboard', { dashboard: target }).name; } catch { name = undefined; }
    return name === dashboard ? undefined : `only "${dashboard}" may be deleted in this step`;
  };
}

/** The bars on the first placement of the page that shows any (the dashboard the step just opened). */
export async function readBars(page: Page): Promise<Record<string, number>> {
  return pollUntil('the severity bars on the dashboard', async () => {
    for (const text of await page.locator('.widget-placement').allInnerTexts()) {
      const bars = barsFromText(text);
      if (Object.keys(bars).length) return bars;
    }
    return false;
  }, { timeoutMs: 60_000, intervalMs: 1000 });
}

/** A widget tile built by the agent (not a built-in). Built-ins keep their own type names (grid, chart, cardCount, ...). */
export const isBuiltIn = (type: string): boolean => /^(cardCount|chart|grid|simpleGrid|cardList|summary|performanceMetrics|relationshipCount)/i.test(type);

const SEV_PY = String.raw`
import datetime as dt, json, os
from pyfsr import FortiSOAR
c = FortiSOAR.from_env_file(os.environ["FSR_ENV_FILE"])
def window():
    return (dt.datetime.now(dt.timezone.utc) - dt.timedelta(hours=24)).strftime("%Y-%m-%dT%H:%M:%S.000Z")
def counts():
    body = {"logic": "AND", "filters": [{"field": "createDate", "operator": "gte", "value": window()}],
            "aggregates": [{"operator": "countdistinct", "field": "*", "alias": "total"},
                           {"operator": "groupby", "field": "severity.itemValue", "alias": "grp"}]}
    rows = c.post("/api/query/alerts?$limit=5000", data=body).get("hydra:member") or []
    out = {}
    for r in rows:
        name = str(r.get("grp") or "").strip()
        out[name or "None"] = out.get(name or "None", 0) + int(r.get("total") or 0)
    return out
# The lab raises alerts on its own: take the counts twice and keep a quiet pair (up to five tries).
before = counts()
for _ in range(5):
    after = counts()
    if after == before:
        break
    before = after
print(json.dumps({"by": after, "total": sum(after.values())}))
`;

export interface SeverityTruth { by: Record<string, number>; total: number }
/** The independent recount: alerts created in the last 24 hours, grouped by severity, read straight from the box's query API. */
export function severityRecount(): SeverityTruth {
  return JSON.parse(execFileSync(env.value('DOCUBOT_PYTHON', 'python3'), ['-c', SEV_PY], {
    encoding: 'utf8', env: pyfsrEnv(), stdio: ['ignore', 'pipe', 'pipe'], timeout: 120_000,
  }));
}

/** The bars a tile shows, read from its text: a line "Critical 3", or "Critical" with its count on the next line. */
export function barsFromText(text: string): Record<string, number> {
  const out: Record<string, number> = {};
  const label = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  for (let i = 0; i < lines.length; i++) {
    const same = lines[i].match(/^(Critical|High|Medium|Low|None)\b\D*?(\d[\d,]*)$/i);
    if (same) { out[label(same[1])] = Number(same[2].replace(/,/g, '')); continue; }
    if (/^(Critical|High|Medium|Low|None)$/i.test(lines[i]) && /^\d[\d,]*$/.test(lines[i + 1] ?? '')) {
      out[label(lines[i])] = Number(lines[i + 1].replace(/,/g, ''));
      i++;
    }
  }
  return out;
}

/** The bars must equal the recount, severity for severity, and their sum must be the recount's total. */
export function barsMismatch(bars: Record<string, number>, truth: SeverityTruth): string[] {
  const want = truth.by;
  const keys = new Set([...Object.keys(want), ...Object.keys(bars)]);
  const bad: string[] = [];
  for (const k of keys) {
    if ((bars[k] ?? 0) !== (want[k] ?? 0)) bad.push(`${k}: page ${bars[k] ?? 0}, recount ${want[k] ?? 0}`);
  }
  return bad;
}

/** Keys a widget's saved settings can name the field under, and the field it used to name (the break in chapter 10 page 4). */
export const RENAMED_FROM = 'severity';
export const RENAMED_TO = 'severityLevel';

/** Rename the field in every string and key of a settings object: `severity` and `severity.itemValue` become the new name. */
export function renameField(v: unknown): unknown {
  if (typeof v === 'string') return v === RENAMED_FROM ? RENAMED_TO : v === `${RENAMED_FROM}.itemValue` ? `${RENAMED_TO}.itemValue` : v;
  if (Array.isArray(v)) return v.map(renameField);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k === RENAMED_FROM ? RENAMED_TO : k, renameField(x)]));
  return v;
}

/** Whether a settings object still names the old field anywhere. */
export const namesField = (v: unknown, name: string): boolean => JSON.stringify(v).includes(`"${name}"`) || JSON.stringify(v).includes(`"${name}.itemValue"`);

// ---- widget ledger: the widgets this chapter's runs installed, so teardown removes exactly those and reads them back.

const LEDGER = (): string => path.join(LEDGER_DIR, 'soc-widgets-ledger.json');

const WIDGET_PY = String.raw`
import json, os, sys
from pyfsr import FortiSOAR
c = FortiSOAR.from_env_file(os.environ["FSR_ENV_FILE"])
def live():
    return [{"name": w.name, "version": w.version, "uuid": w.uuid} for w in c.widgets.list(installed=True)]
if sys.argv[1] == "remove":
    for uuid in sys.argv[2:]:
        c.widgets.remove(uuid)
print(json.dumps(live()))
`;

/** Every installed widget version on the box (name, version, uuid). */
export function installedWidgets(): Array<{ name: string; version: string; uuid: string }> {
  return JSON.parse(execFileSync(env.value('DOCUBOT_PYTHON', 'python3'), ['-c', WIDGET_PY, 'list'], { encoding: 'utf8', env: pyfsrEnv(), timeout: 120_000 }));
}

/** Record the widgets a step installed (the ones on the box now that were not before it). Called after each agent turn. */
export function ledgerNewWidgets(before: Array<{ uuid: string }>): void {
  const seen = new Set(before.map((w) => w.uuid));
  const fresh = installedWidgets().filter((w) => !seen.has(w.uuid));
  const file = LEDGER();
  const had: Array<{ name: string; version: string; uuid: string }> = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : [];
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify([...had, ...fresh.filter((w) => !had.some((h) => h.uuid === w.uuid))], null, 1));
}

/** The names in the ledger (the widgets this chapter's runs installed), read before teardown removes them. */
export function ledgerNames(): string[] {
  const file = LEDGER();
  return fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, 'utf8')) as Array<{ name: string }>).map((w) => w.name) : [];
}

/** Teardown for the dashboards the FortiAgent spec makes (it has no scratch ledger): delete by name, then read back. */
export function removeChapterDashboards(): void {
  // The Open Work dashboard is this chapter's too (step 13 makes it): its tile holds a ledger widget, so it goes first.
  const names = [SEVERITY_DASH, OVERVIEW_DASH, TRIAGE_DASH, OPEN_WORK];
  for (const dashboard of names) {
    try { toolkit('delete_dashboard', { dashboard }); } catch { /* absent already */ }
  }
  const left = names.filter((n) => { try { toolkit('get_dashboard', { dashboard: n }); return true; } catch { return false; } });
  if (left.length) throw new Error(`dashboard teardown: still present after delete: ${left.join(', ')}`);
}

/** Teardown for widgets: remove every ledger entry by uuid, then read the box back; anything still installed throws. */
export function removeLedgerWidgets(): void {
  const file = LEDGER();
  if (!fs.existsSync(file)) return;
  const want = JSON.parse(fs.readFileSync(file, 'utf8')) as Array<{ name: string; uuid: string }>;
  if (!want.length) return;
  // Remove only what is still installed: the box answers a batch that names an already-removed widget with a 500.
  const live = new Set(installedWidgets().map((w) => w.uuid));
  const present = want.filter((w) => live.has(w.uuid)).map((w) => w.uuid);
  if (present.length) execFileSync(env.value('DOCUBOT_PYTHON', 'python3'), ['-c', WIDGET_PY, 'remove', ...present], { encoding: 'utf8', env: pyfsrEnv(), timeout: 120_000 });
  const left = installedWidgets();
  const stuck = left.filter((w) => want.some((x) => x.uuid === w.uuid));
  if (stuck.length) throw new Error(`widget teardown: still installed after remove: ${stuck.map((w: { name: string; version: string }) => `${w.name}-${w.version}`).join(', ')}`);
  fs.rmSync(file);
}

/** The alerts field the Open Work tile's saved source filter uses, and the name the broken copy saves instead (no such field). */
export const OPEN_WORK_FIELD = 'status';
export const OPEN_WORK_BROKEN_FIELD = 'alertStatus';
/** Whether a tile's saved settings name the broken field. */
export const namesOpenWorkBroken = (settings: unknown): boolean => JSON.stringify(settings).includes(`"${OPEN_WORK_BROKEN_FIELD}"`);

/** Whether the box rejects a query on the field: the same check a tile's saved filter goes through when it renders. */
function fieldRejected(module: string, field: string): boolean {
  try {
    const r = toolkit('query_records', { module, filters: [{ field, operator: 'nin', value: ['x'] }], limit: 1 });
    return Boolean((r as { error?: unknown }).error);
  } catch {
    return true;
  }
}

/**
 * The break-and-fix page's seed: a copy of the Open Work tile whose saved alerts source filter names a field the box does
 * not have (`status` saved as `alertStatus`), placed on the triage board. The copy is read back and the box must reject the
 * saved field before the agent runs; otherwise the seed throws. Arrange only, not the agent's work.
 */
export function seedBrokenTile(scratch: { track(ref: { kind: string; id: string; label?: string }): void } | undefined, kind: string): void {
  const source = tilesOf(OPEN_WORK).find((t) => t.type.startsWith('openWorkCount') && Array.isArray((t.settings.sources)));
  if (!source) throw new Error(`${OPEN_WORK} has no open-work tile with saved sources: the build page (01) must pass before this seed can run`);
  try { toolkit('delete_dashboard', { dashboard: TRIAGE_DASH }); } catch { /* absent already */ }
  const config = JSON.parse(JSON.stringify(source.settings)) as { wid?: string; sources: Array<{ module: string; query: { filters: Array<{ field: string }> } }> };
  delete config.wid;
  for (const src of config.sources) {
    if (src.module !== 'alerts') continue;
    for (const f of src.query.filters) if (f.field === OPEN_WORK_FIELD) f.field = OPEN_WORK_BROKEN_FIELD;
  }
  const [name, version] = [source.type.replace(/-\d+\.\d+\.\d+$/, ''), (source.type.match(/-(\d+\.\d+\.\d+)$/) ?? [])[1]];
  const placed = toolkit('place_widget', { dashboard: TRIAGE_DASH, widget: name, version, title: 'Open work (triage)', config });
  scratch?.track({ kind, id: String(placed.uuid), label: TRIAGE_DASH });
  // Read back: the saved filter must name the broken field, and the box must reject it.
  const seeded = tilesOf(TRIAGE_DASH).find((t) => JSON.stringify(t.settings).includes(`"${OPEN_WORK_BROKEN_FIELD}"`));
  if (!seeded) throw new Error(`seed read-back: ${TRIAGE_DASH} has no tile that saves ${OPEN_WORK_BROKEN_FIELD}`);
  if (!fieldRejected('alerts', OPEN_WORK_BROKEN_FIELD)) throw new Error(`seed is not broken: the box accepts ${OPEN_WORK_BROKEN_FIELD} on alerts`);
  claimDashboards([TRIAGE_DASH]);
}

/**
 * Start a build step from a clean box: delete the named dashboards and remove every installed widget of the given names
 * (the step's own, left by an earlier run), then read both back. Anything still present throws, so the agent never builds
 * on leftovers and a pass means this step's objects exist.
 */
// The dashboards have plain names a box may already use ("SOC Overview"), so a run deletes only what a run created: each one a
// step creates is recorded by uuid (claimDashboards), per box, in a gitignored ledger. A same-named dashboard that is not in the
// ledger is someone else's: the step stops rather than delete it.
const DASH_LEDGER = path.join(LEDGER_DIR, 'owned-dashboards.json');
// Keyed by the box the toolkit calls reach (pyfsrEnv: the lab env file), not the spec's own environment, which may not carry it.
const boxKey = (): string => (pyfsrEnv().FSR_BASE_URL || env.value('FSR_BASE_URL', '') || 'default').replace(/\/+$/, '').toLowerCase();
const readLedger = (): Record<string, string[]> => { try { return JSON.parse(fs.readFileSync(DASH_LEDGER, 'utf8')); } catch { return {}; } };
/** The uuid of the named dashboard on the box; null only when no dashboard has that name. Any other failure (the tool group
 * off, the box unreachable) is thrown: a claim that swallows it leaves the run's dashboard unrecorded, and the next run refuses it. */
function dashboardUuid(dashboard: string): string | null {
  try {
    const d: unknown = toolkit('get_dashboard', { dashboard });
    const u = jsonField(d, 'uuid') ?? jsonField(jsonField(d, 'dashboard'), 'uuid') ?? jsonString(d, '@id').split('/').pop();
    return u ? String(u) : null;
  } catch (err) {
    if (/no dashboard named/i.test(err instanceof Error ? err.message : String(err))) return null;
    throw err;
  }
}
/** Every dashboard uuid a run claimed on this box: the chapter 10 file (read by name-less uuid) and the shared ownership ledger. */
function runMadeUuids(): Set<string> {
  return new Set([...(readLedger()[boxKey()] ?? []), ...owned('dashboard').map((r) => r.id)]);
}
/** Record the named dashboards as created by this run (call after the step that made them). */
export function claimDashboards(dashboards: string[]): void {
  const led = readLedger();
  const mine = new Set(led[boxKey()] ?? []);
  for (const d of dashboards) {
    const u = dashboardUuid(d);
    if (!u) continue;
    mine.add(u);
    claimOwned('dashboard', u, d);   // the shared ledger too: owned.ts and lab_setup.py adopt read it
  }
  led[boxKey()] = [...mine];
  fs.mkdirSync(path.dirname(DASH_LEDGER), { recursive: true });
  fs.writeFileSync(DASH_LEDGER, JSON.stringify(led, null, 1));
}

/**
 * Run a creating turn and record the named dashboards afterwards, even when the turn throws (a refused picture, a timeout):
 * the step cleared same-named dashboards first, so one that exists now is this run's and must stay deletable by a later run.
 */
export async function claimAfter<T>(dashboards: string[], turn: () => Promise<T>): Promise<T> {
  try { return await turn(); } finally { claimDashboards(dashboards); }
}

export function clearForStep(dashboards: string[], widgetNames: string[]): void {
  const mine = runMadeUuids();
  for (const dashboard of dashboards) {
    const uuid = dashboardUuid(dashboard);
    if (!uuid) continue;
    if (!mine.has(uuid)) throw new Error(`a dashboard named "${dashboard}" is on the box and no run created it: rename or remove it by hand; the run never deletes it`);
    toolkit('delete_dashboard', { dashboard });
  }
  const uuids = installedWidgets().filter((w) => widgetNames.includes(w.name)).map((w) => w.uuid);
  if (uuids.length) execFileSync(env.value('DOCUBOT_PYTHON', 'python3'), ['-c', WIDGET_PY, 'remove', ...uuids], { encoding: 'utf8', env: pyfsrEnv(), timeout: 120_000 });
  const stillDash = dashboards.filter(dashboardExists);
  const stillWidgets = installedWidgets().filter((w) => widgetNames.includes(w.name)).map((w) => w.name);
  if (stillDash.length || stillWidgets.length) throw new Error(`clean start: still present after delete: ${[...stillDash, ...stillWidgets].join(', ')}`);
}

function dashboardExists(dashboard: string): boolean {
  try { toolkit('get_dashboard', { dashboard }); return true; } catch { return false; }
}

/**
 * FortiAgent's own registration of the lab server (added by chapter 6) must carry the widget tool group too: a chat started
 * without it asks the student for deploy access instead of building. Set it only when missing; new chats pick it up.
 */
export function ensureFortiagentToolGroup(): void {
  const fa = process.env.FORTIAGENT_BIN || '/Applications/FortiAgent.app/Contents/Resources/bin/fortiagent';
  const shown = JSON.parse(execFileSync(fa, ['mcp', 'show', 'fortisoar', '--json'], { encoding: 'utf8', timeout: 60_000 }));
  const keys: string[] = shown.userConfig?.environmentKeys ?? shown.environmentKeys ?? [];
  if (keys.includes('FSR_MCP_TOOL_GROUPS')) return;
  execFileSync(fa, ['mcp', 'update', 'fortisoar', '--env', 'FSR_MCP_TOOL_GROUPS=widgets,dashboards'], { encoding: 'utf8', timeout: 60_000 });
}
