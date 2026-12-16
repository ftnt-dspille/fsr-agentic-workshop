// Chapter 1, page 3 - install the Agentic Assistant solution pack: download the
// pack zip and import it through the Application Editor's Import & Export wizard
// (the only import path that installs a pack's bundled connector and widget tgz
// files - a Content Hub upload registers the pack and installs neither), publish
// the widgets, configure the connector and verify it end to end on a record and
// on the Monitor dashboard.
//
// The import REINSTALLS the pack on the capture box (an approved upgrade to the
// connector version the pack carries; the poll reads that version from the pack). The connector's configuration is
// backed up before the run; the run proves the connector's health after.
//
// Verify on a box with
//   DOCUBOT_TARGET=<repo> node_modules/.bin/playwright test --config=playwright.config.ts 01-intro/chapter
import '../lib/pageToolkit';  // refuse a run whose DOCUBOT_PYTHON is not the pages' pinned install
import { env, expect, jsonString, pollUntil, test, type JsonObject } from 'docubot';
import { runReal } from 'docubot/agents';
import {
  apiViaApp, findAlert, gotoDashboards, importFromFile, ngGo, openConnector, openImportWizard, openManage, openRecord,
  runImport, selectDashboard, checkConnectorHealth, wizardDump, waitForRecordSettled, labSeed, pyfsrEnv,
} from 'docubot/products/fortisoar';
import { anyStepSelected, shouldRunStep, SCRUB } from 'docubot';
import { queryRows } from 'docubot/products/fortisoar';
import { governedTurnOnce } from '../lib/approve';
import type { GovernedAllow } from 'docubot/agents';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFileSync } from 'child_process';

test.describe.configure({ mode: 'serial' });

// Record pages, the wizard's history list and the dashboards show dates and
// record ids as legitimate content; the scan still refuses a real lab IP or
// hostname, and the pack import must never leak a stored secret.
const SKIP = SCRUB.dates;
const STEPS = [
  'fsa01-02-instances-add',
  'fsa01-05-assistant-present',
  'fsa01-15-dev-features',
  'fsa01-20-import-upload',
  'fsa01-22-import-installed',
  'fsa01-25-widgets-published',
  'fsa01-30-connector-config',
  'fsa01-35-connector-health',
  'fsa01-40-record-launcher',
  'fsa01-45-monitor-dashboard',
] as const;

// The pack the page tells students to download; the spec imports exactly that file.
const PACK = path.resolve(process.env.DOCUBOT_TARGET || '.', 'static/downloads/agentic-assistant-pack-1.2.2.zip');
const CONNECTOR = 'connector-fsr-agentic-assistant';
// The configuration the page keeps: the connector's default one (the page says keep an existing default, create one only when
// none exists). Its name is the box's, not the page's example, so ask pyfsr (read-only) rather than hard-code a name.
const DEFAULT_CONFIG_PY = `from pyfsr import FortiSOAR
cfgs = FortiSOAR.from_env().connectors.list_configurations(connector='${CONNECTOR}')
d = next((c for c in cfgs if getattr(c, 'default', False)), None)
print(d.name if d else '')
`;
const defaultAssistantConfig = (): string => execFileSync(env.value('DOCUBOT_PYTHON', 'python3'), ['-I', '-c', DEFAULT_CONFIG_PY], { encoding: 'utf8', env: pyfsrEnv(), timeout: 60_000 }).trim();

// The connector version the pack carries, read from the pack itself (connectors/data.json inside the zip), so the
// poll follows a re-cut pack instead of a version typed into the spec. The pack was re-cut from 0.6.1 to 0.6.50
// without this spec changing, and the poll then waited 15 minutes for a version the box would never have.
function packedConnectorVersion(): string {
  const raw = execFileSync('unzip', ['-p', PACK, '*/connectors/data.json'], { encoding: 'utf8' });
  const rec = (JSON.parse(raw) as Array<{ name?: string; version?: string }>).find((r) => r.name === CONNECTOR);
  if (!rec?.version) throw new Error(`fsa01-22: the pack carries no ${CONNECTOR} version in connectors/data.json`);
  return rec.version;
}

test('chapter 1 - install the Agentic Assistant', async ({ gui, capture }) => {
  test.setTimeout(40 * 60 * 1000);
  if (!anyStepSelected([...STEPS])) return;
  const soar = await gui('soar');

  // Page 2, the box registration: the real prompt flow of `pyfsr instances add lab` against the lab box,
  // in a throwaway $HOME — the student's own registry (and this run's lab pin) is never touched, the
  // credentials land in the throwaway and are removed with it, and the password is typed blind (no echo).
  if (shouldRunStep('fsa01-02-instances-add')) await test.step('fsa01-02-instances-add', async () => {
    const lab = pyfsrEnv();
    const url = String(lab.FSR_BASE_URL ?? '').replace(/\/+$/, '');
    const user = String(lab.FSR_USERNAME ?? '');
    const password = String(lab.FSR_PASSWORD ?? '');
    if (!url || !user || !password) throw new Error('fsa01-02: the lab env file lacks FSR_BASE_URL / FSR_USERNAME / FSR_PASSWORD');
    const py = process.env.DOCUBOT_PYTHON;
    if (!py) throw new Error('fsa01-02: DOCUBOT_PYTHON is not set (the capture venv carries the pyfsr this picture shows)');
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'fsa01-student-home-'));
    try {
      await runReal(null, capture, 'fsa01-02-instances-add', {
        cwd: home,
        prompt: 'student@laptop:~$ ',
        env: { HOME: home, PATH: `${path.dirname(py)}:${process.env.PATH ?? ''}` },
        script: async (t) => {
          t.type('pyfsr instances add lab');
          t.enter();
          await t.waitFor(/FortiSOAR or FortiSOC URL/);
          t.type(url);
          t.enter();
          await t.waitFor(/Sign in with an API key/);
          t.type('n');
          t.enter();
          await t.waitFor(/Username:/);
          t.type(user);
          t.enter();
          await t.waitFor(/Password for /);
          t.type(password);
          t.enter();
          await t.waitFor(/Verify the TLS certificate/);
          t.type('n');
          t.enter();
          await t.waitForPrompt({ timeoutMs: 120_000 });
        },
        expect: [/connected to/, /saved lab to ~\/\.pyfsr\/instances\.toml as the default/, /credentials: ~\/\.pyfsr\/lab\.env/],
        timeoutMs: 180_000,
      });
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });

  if (shouldRunStep('fsa01-05-assistant-present')) await test.step('fsa01-05-assistant-present', async () => {
    await openManage(soar, { type: 'widget' });
    await expect(soar.getByText('Agentic Assistant', { exact: true }).first()).toBeVisible({ timeout: 30_000 });
    await capture.shot(soar, 'fsa01-05-assistant-present', SKIP);
  });

  if (shouldRunStep('fsa01-15-dev-features')) await test.step('fsa01-15-dev-features', async () => {
    // A goto of the deep URL bounces to root during the SPA's boot; the app is
    // already booted here (login or fsa01-05), so navigate by state name.
    await ngGo(soar, 'main.system.configuration.advancedDevelopment');
    await expect(soar.getByText(/development/i).first()).toBeVisible({ timeout: 30_000 });
    await capture.shot(soar, 'fsa01-15-dev-features', SKIP);
  });

  if (shouldRunStep('fsa01-20-import-upload')) await test.step('fsa01-20-import-upload', async () => {
    await openImportWizard(soar);
    await importFromFile(soar, PACK);
    // The screen after the upload moved between builds; log what it offers so a
    // changed flow is readable in the run log, then photograph it.
    const offered = await wizardDump(soar);
    console.log('[fsa01-20] wizard offers:', JSON.stringify(offered, null, 1));
    // Shoot the wizard dialog itself (the dimmed importer page behind it is
    // noise), and skip the key-like-token category for this picture: the dialog
    // legitimately displays the pack's own file name on every configuration row
    // ("agentic-assistant-pack-1.2.2.zip" reads as a 24-char token), and it is
    // the student's downloaded file, not a secret. IPs/hosts/emails still scan.
    const dialog = soar.locator('.modal-content, [role=dialog]').first();
    await capture.shot(soar, 'fsa01-20-import-upload', { ...SCRUB.with(SCRUB.dates, 'key-like-token'), target: dialog });
  });

  // The real install (user-approved on this box: the connector is reinstalled at the pack's version). The
  // wizard's own steps are Upload File -> Configurations -> Options -> Run
  // Import; completion is polled from the API, not the wizard's wording: the
  // connector's version flips to the version the pack carries.
  if (shouldRunStep('fsa01-22-import-installed')) await test.step('fsa01-22-import-installed', async () => {
    const want = packedConnectorVersion();
    await runImport(soar);
    await pollUntil(`fsa01-22 connector upgraded to the packed version ${want}`, async () => {
      // An API hiccup mid-import (the SPA reboots around the system publish)
      // must not end the poll: swallow it and keep polling.
      try {
        const res = await apiViaApp(soar, 'GET', '/api/integration/connectors/?page_size=1000&active=true') as
          { data?: Array<{ name?: string; version?: string }> } | null;
        const c = (res?.data ?? []).find((r) => r.name === CONNECTOR);
        return c && c.version === want ? c : null;
      } catch { return null; }
    }, { timeoutMs: 15 * 60 * 1000, intervalMs: 15_000 });
    // Same dialog-target rule as fsa01-20; if the wizard closed itself on
    // completion, fall back to the page and skip the key-like-token category for
    // this one picture: the tokens in play are the pack's own file names in the
    // recent-uploads list (identifiers, not secrets) -- IPs/hosts still scan.
    const dialog = soar.locator('.modal-content, [role=dialog]').first();
    // key-like-token skip: same reason as fsa01-20 (the pack's own file name is
    // displayed throughout the wizard).
    if (await dialog.isVisible()) {
      await capture.shot(soar, 'fsa01-22-import-installed', { ...SCRUB.with(SCRUB.dates, 'key-like-token'), target: dialog });
    } else {
      await capture.shot(soar, 'fsa01-22-import-installed', SCRUB.with(SCRUB.dates, 'key-like-token'));
    }
  });

  if (shouldRunStep('fsa01-25-widgets-published')) await test.step('fsa01-25-widgets-published', async () => {
    await openManage(soar, { type: 'widget' });
    await expect(soar.getByText('Agentic Assistant', { exact: true }).first()).toBeVisible({ timeout: 30_000 });
    await capture.shot(soar, 'fsa01-25-widgets-published', SKIP);
  });

  if (shouldRunStep('fsa01-30-connector-config')) await test.step('fsa01-30-connector-config', async () => {
    await openConnector(soar, 'FSR Agentic Assistant');
    await expect(soar.getByText('Configurations', { exact: true }).first()).toBeVisible({ timeout: 30_000 });
    await capture.shot(soar, 'fsa01-30-connector-config', SKIP);
  });

  if (shouldRunStep('fsa01-35-connector-health')) await test.step('fsa01-35-connector-health', async () => {
    const config = defaultAssistantConfig();
    expect(config, 'the connector has a default configuration (the page keeps it)').toBeTruthy();
    // Arrange: the connector's page (step 30 leaves it open; run alone, the step opens it).
    if (!(await soar.getByText('Configurations', { exact: true }).first().isVisible().catch(() => false))) {
      await openConnector(soar, 'FSR Agentic Assistant');
    }
    const { status } = await checkConnectorHealth(soar, config);
    expect(status, 'the connector health check passes').toMatch(/Available|Connected/i);
    await capture.shot(soar, 'fsa01-35-connector-health', SKIP);
  });

  if (shouldRunStep('fsa01-40-record-launcher')) await test.step('fsa01-40-record-launcher', async () => {
    labSeed('seed');
    const alert = await findAlert(soar, /Beaconing from web-server-01/i, { search: 'Beaconing from web-server-01', oldest: true });
    expect(alert, 'an alert to show the launcher on').toBeTruthy();
    await openRecord(soar, 'alerts', alert!.id, { tab: 'Alert Details' });
    await waitForRecordSettled(soar);
    await expect(soar.locator('img[title="Agentic Assistant"]').first()).toBeVisible({ timeout: 60_000 });
    await soar.locator('img[title="Agentic Assistant"]').first().hover();
    await capture.shot(soar, 'fsa01-40-record-launcher', SKIP);
  });

  if (shouldRunStep('fsa01-45-monitor-dashboard')) await test.step('fsa01-45-monitor-dashboard', async () => {
    await gotoDashboards(soar);
    await selectDashboard(soar, 'Agentic Assistant Monitor');
    await capture.shot(soar, 'fsa01-45-monitor-dashboard', SKIP);
  });
});

// Chapter 1, page 2 (step 4) - the alerts prompt: the student's agent creates the lab alerts from the prompt on the page,
// and the spec reads the prompt from the page itself so the two cannot drift. The arrange removes two of the nine alerts
// (only the names the prompt gives), so the one turn must create those two and skip the seven that stay. The effect checks
// read the box: every named alert exists once, with the fields the prompt gives, and the seven kept alerts keep their uuid.
const PREPARE_PAGE = path.resolve(process.env.DOCUBOT_TARGET || '.', 'content/01-intro/02-prepare-your-box.md');
const ALERT_PROMPT = (() => {
  const m = /```text\n([\s\S]*?)\n```/.exec(fs.readFileSync(PREPARE_PAGE, 'utf8'));
  if (!m) throw new Error('fsa01-02-alerts-prompt: the prepare page has no text block for the alerts prompt');
  return m[1]!;
})();
// The nine alerts as the prompt lists them: "N. name: X" then indented "key: value" lines (sourcedata is one JSON line).
interface PromptAlert { name: string; type: string; severity: string; source: string; sourceIp: string; description: string; sourcedata?: string }
const PROMPT_ALERTS: PromptAlert[] = (() => {
  const out: PromptAlert[] = [];
  let cur: Record<string, string> | null = null;
  for (const line of ALERT_PROMPT.split('\n')) {
    const head = /^\d+\. name: (.*)$/.exec(line);
    if (head) { if (cur) out.push(cur as unknown as PromptAlert); cur = { name: head[1]! }; continue; }
    const kv = /^\s{3}(type|severity|source|sourceIp|description|sourcedata): (.*)$/.exec(line);
    if (kv && cur) cur[kv[1]!] = kv[2]!;
  }
  if (cur) out.push(cur as unknown as PromptAlert);
  return out;
})();
// The two the arrange removes: the prompt names them, and neither is a chapter 3 alert (those keep their investigation history).
const ARRANGE_ABSENT = ['Mass file rename burst on the finance share', 'Credential-stuffing spray against the VPN portal'];

const alertRows = (name: string) => queryRows('alerts', [{ field: 'name', operator: 'eq', value: name }], {
  fields: ['uuid', 'name', 'type', 'severity', 'source', 'sourceIp', 'description', 'status', 'sourcedata'],
}).filter((r) => r.name === name);
// A picklist reads as its text: the quoted value must appear in the row's JSON (a picklist row is an object with the text in it).
const picklistIs = (v: unknown, want: string): boolean => JSON.stringify(v ?? '').includes(JSON.stringify(want));

test('chapter 1 - the alerts prompt creates the lab alerts', async ({ page }) => {
  test.setTimeout(30 * 60 * 1000);
  if (!shouldRunStep('fsa01-02-alerts-prompt')) return;
  await test.step('fsa01-02-alerts-prompt', async () => {
    expect(PROMPT_ALERTS.length, 'the prompt lists nine alerts').toBe(9);
    // Arrange: remove the two absent alerts by uuid (hard delete, as lab_setup reset does), keep a record of the seven kept.
    for (const name of ARRANGE_ABSENT) for (const r of alertRows(name)) {
      execFileSync(env.value('DOCUBOT_PYTHON', 'python3'), ['-I', '-c', `from pyfsr import FortiSOAR
FortiSOAR.from_env().records('alerts').delete(${JSON.stringify(String(r.uuid))}, hard=True)`], { env: pyfsrEnv(), timeout: 120_000 });
    }
    const kept = Object.fromEntries(PROMPT_ALERTS.filter((a) => !ARRANGE_ABSENT.includes(a.name)).map((a) => [a.name, alertRows(a.name).map((r) => String(r.uuid))]));
    expect(ARRANGE_ABSENT.every((n) => alertRows(n).length === 0), 'the arrange removed the two absent alerts').toBe(true);

    const allowed = new Set(PROMPT_ALERTS.map((a) => a.name));
    const writeCheck = (a: JsonObject) => (allowed.has(jsonString(a.data, 'name')) ? undefined : 'the only alerts this prompt creates are the nine it names');
    const { record, plain } = await governedTurnOnce(page, ALERT_PROMPT, [
      { tool: 'create_record', args: { module: 'alerts' }, required: true, check: writeCheck },
      { tool: 'upsert_record', args: { module: 'alerts' }, required: false, check: writeCheck },
      // Reads act without a prompt: declared confirm false (the policy refuses a read with no confirm declared).
      ...['find_records', 'search_records', 'get_record', 'describe_module', 'verify_write', 'list_modules'].map((tool): GovernedAllow => ({ tool, args: { confirm: false }, required: false })),
    ], {
      nudge: 'Yes, go ahead.', timeoutMs: 15 * 60_000,
      tolerateDeny: [
        { tool: 'Bash', reason: 'the student agent may look for the pyfsr instance on disk; the declared calls are what the step judges' },
        { tool: 'AskUserQuestion', reason: 'the agent may stop to ask; the question is declined and the turn goes on' },
      ],
    });
    // Every call the turn made, with its decision and the refusal reason: the create must show as approved.
    const calls = record.calls.map((c) => ({ tool: c.tool, decision: c.decision, reason: (c as { reason?: string }).reason ?? null, args: JSON.stringify(c.args ?? {}).slice(0, 240) }));
    console.log(`[fsa01-02-alerts-prompt] calls ${JSON.stringify(calls)}`);
    // The recorded tool name carries the server prefix (mcp__<server>__create_record): match the bare name.
    expect(record.calls.some((c) => c.decision === 'approved' && /(^|__)create_record$/.test(c.tool)), `the agent created at least one alert through the box; calls: ${JSON.stringify(calls)}`).toBe(true);

    // Effect checks: every named alert exists exactly once, with the prompt's fields; kept alerts are untouched.
    const problems: string[] = [];
    const evidence: Array<Record<string, unknown>> = [];
    for (const want of PROMPT_ALERTS) {
      const rows = alertRows(want.name);
      if (rows.length !== 1) { problems.push(`${want.name}: ${rows.length} copies on the box (want 1)`); evidence.push({ name: want.name, copies: rows.length }); continue; }
      const r = rows[0];
      const got: Record<string, unknown> = { name: want.name, uuid: String(r.uuid), open: /\bOpen\b/.test(JSON.stringify(r.status ?? '')), sourceIp: r.sourceIp };
      const before = kept[want.name];
      // A name that existed before the turn is skipped by the prompt: only its uuid must stay (its fields are not the prompt's to change).
      if (before && before.length) {
        if (!before.includes(String(r.uuid))) problems.push(`${want.name}: the kept alert was replaced`);
        got.kept = before.includes(String(r.uuid));
        evidence.push(got);
        continue;
      }
      got.created = true;
      if (!got.open) problems.push(`${want.name}: status is not Open`);
      for (const f of ['type', 'severity', 'source'] as const) if (!picklistIs(r[f], want[f])) problems.push(`${want.name}: ${f} is not ${want[f]}`);
      if (String(r.sourceIp ?? '') !== want.sourceIp) problems.push(`${want.name}: sourceIp is not ${want.sourceIp}`);
      if (String(r.description ?? '') !== want.description) problems.push(`${want.name}: description differs from the prompt`);
      if (want.sourcedata) {
        const same = (() => { try { return JSON.stringify(JSON.parse(String(r.sourcedata ?? ''))) === JSON.stringify(JSON.parse(want.sourcedata!)); } catch { return false; } })();
        if (!same) problems.push(`${want.name}: sourcedata differs from the prompt`);
        got.sourcedata = same ? 'matches' : 'differs';
      }
      evidence.push(got);
    }
    expect(problems, 'the alerts on the box match the prompt').toEqual([]);
    // The run's own proof: a record of what was checked, kept with the step result.
    console.log(`[fsa01-02-alerts-prompt] ${JSON.stringify(evidence)} plain=${plain.length} chars`);
  });
});
