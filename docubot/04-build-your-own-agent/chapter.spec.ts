// Chapter 4 - build your own agent (advanced, optional). Mixed UI + API chapter:
// the Content Hub upload panel, the hello agent (a fixed answer, NO LLM call, so
// it spends no FortiAI tokens), the TOOL_LIST routing record, a test
// investigation, and the Invoke AI Agent playbook.
//
// Opt-in gates (nothing here mutates the box or spends credits by default):
//   DOCUBOT_AGENT_BUILD=1  zip + import the example hello agent. Needs the Advanced
//                          Development "Import/Upload Custom AI Agent" toggle on.
//   SPEND_AI=1             run a real FortiAI alert investigation (fsa04-03).
//   DOCUBOT_AGENT_PLAYBOOK  name of a hand-built route-A playbook in the
//                          "SOC Automation" collection (fsa04-04); defaults below.
//
// Steps that need the hello agent skip (with a log line) when it is not
// installed, so a read-only run still captures the upload panel and the
// TOOL_LIST view. Authored OFFLINE from the pre-docubot spec
// tools/e2e/captures/ch04.spec.js; selectors and the /ai/* API paths are
// unverified - live-only (needs the box). Verify one spec at a time through
// Playwright (never `docubot run`, which starts every spec):
//   DOCUBOT_TARGET=<repo> FSR_ENV_FILE=<repo>/.env.lab \
//   node_modules/.bin/playwright test --config=<kit>/playwright.config.ts \
//   --tsconfig=<kit>/tsconfig.json <repo>/docubot/04-build-your-own-agent/chapter.spec.ts
// The opt-in gates above decide what runs; the default pass is read-only.
import { ownedDelete } from '../lib/owned';
import { env, expect, test, skipStep } from 'docubot';
import { agentInCatalog, agentUploadAvailable, findAlert, openAgentDetail, openAgentUploadPanel, openPlaybookLogs, openRecord, openAlertAiInvestigation, openOrgContextRecord, openPlaybook, openTracePanel, selectTraceStep, triggerAgent, uploadAgentBundle, openConnector, installedConnectorLabels, selectConfig, readFieldAfterLabel, leaveDesigner, openUploadConnector, openSystemConfigSection, openCanvasStep, sectionBarAction, ensureInvestigation, openRunStep, openConnectorTab, playbookLogsSideNav } from 'docubot/products/fortisoar';
import type { Page } from '@playwright/test';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { SCRUB } from 'docubot';
import { boxHost, labSeed, pyfsrEnv, queryRows, sh, toolkit } from 'docubot/products/fortisoar';
import { anyStepSelected, shouldRunStep } from 'docubot';

// Mask only truly sensitive values; the scrub backstop still refuses a real lab
// IP, hostname, key or sensitive term. On-screen dates are legitimate content.
// Record/agent/designer pages show record UUIDs, which read as key-like tokens but
// are not secrets (and these pages never show a real key), so they skip that too.
const SKIP = SCRUB.dates;
const SKIP_RECORD = SCRUB.record;

test.describe.configure({ mode: 'serial' });

const AGENT = 'workshop_hello_agent';
const BEACON_ALERT = 'Outbound beacon to known C2 range from 10-net host';
const AGENT_LABEL = 'Workshop Hello Agent';
const EXAMPLES = path.join(__dirname, '..', '..', 'static', 'examples');
const PLAYBOOK_COLLECTION = 'SOC Automation';
const PLAYBOOK_NAME = process.env.DOCUBOT_AGENT_PLAYBOOK || 'Invoke Hello Agent';
const DEFAULT_TOOL_ROWS = [
  'Approved activity', 'Change authorization', 'Detection quality', 'Historical baseline',
  'Asset criticality', 'Identity status', 'IOC reputation', 'Prior disposition', 'Endpoint behavior',
];

const build = () => env.flag('DOCUBOT_AGENT_BUILD');

/** Trigger the hello agent and check the documented async shape (task_id first, then the answer). */
async function triggerHello(soar: Page, entity: string): Promise<any> {
  const { trigger, result } = await triggerAgent(soar, AGENT, { entity });
  expect(trigger.answer, 'trigger must return a task_id, not the answer').toBeUndefined();
  return result;
}

const helloListed = (soar: Page) => agentInCatalog(soar, AGENT_LABEL);

/** Upload the bundle through the panel (uploads AND activates); fail when the toggle is off. */
async function uploadHello(soar: Page, zip: string): Promise<void> {
  if (!(await agentUploadAvailable(soar)).available) {
    throw new Error('Upload AI Agent control is off: enable Advanced Development > Import/Upload Custom AI Agent');
  }
  await uploadAgentBundle(soar, zip, { replace: true });
}

/** Publish the page-03 playbook from the shipped "working version" YAML, when absent. */
function publishPlaybookIfAbsent(): void {
  if (queryRows('workflows', [{ field: 'name', operator: 'eq', value: PLAYBOOK_NAME }]).length === 0) {
    const yaml = fs.readFileSync(path.join(EXAMPLES, 'playbooks', 'invoke_hello_agent.yaml'), 'utf8');
    expect(toolkit('publish_playbook', { yaml_text: yaml }).published).toBe(true);
  }
}

/** Open the TOOL_LIST org-context record and verify the nine default rows render. */
async function openToolList(soar: Page): Promise<string> {
  // openOrgContextRecord returns null only when the title is absent from the list. A fresh box has no TOOL_LIST
  // (the chapter 2-3 student never creates it), so create the shipped org-context records once, the same
  // create-only seed a student's box gets from the page. A record that IS there but fails to open (the record
  // panel never settled) throws its own error, so the real cause is reported instead of a "missing record" message.
  let uuid = await openOrgContextRecord(soar, 'TOOL_LIST');
  if (!uuid) {
    labSeed('org-context');
    // A duplicate create answers 500 UniqueConstraintViolation and the record panel can spin forever on the first
    // detail open after it; the driver's record open retries once after a full app reload (openRecordSettled).
    uuid = await openOrgContextRecord(soar, 'TOOL_LIST');
  }
  expect(uuid, 'TOOL_LIST org-context record is absent after the org-context seed').toBeTruthy();
  // The record's grid pages its rows behind a "View More" link; expand until all nine
  // default rows render (a box that shows them all at once has no link and is untouched).
  for (let round = 0; round < 4; round++) {
    let allVisible = true;
    for (const label of DEFAULT_TOOL_ROWS) {
      if (!(await soar.getByText(label, { exact: false }).first().isVisible().catch(() => false))) { allVisible = false; break; }
    }
    if (allVisible) break;
    const more = soar.getByRole('link', { name: 'View More' }).first();
    if (!(await more.isVisible().catch(() => false))) break;
    await more.click();
    await soar.waitForTimeout(500);
  }
  for (const label of DEFAULT_TOOL_ROWS) {
    await expect(soar.getByText(label, { exact: false }).first()).toBeVisible({ timeout: 20_000 });
  }
  return uuid!;
}

test('chapter 4 - build your own agent', async ({ gui, capture }) => {
  test.setTimeout(20 * 60 * 1000);
  // Skip the whole test (and its setup) when --only selects none of its steps.
  if (!anyStepSelected([
    'fsa04-00-advanced-toggle',
    'fsa04-00-upload-agent',
    'fsa04-01-hello-agent',
    'fsa04-02-tool-list-row',
    'fsa04-03-route-check',
    'fsa04-04-playbook-branch',
  ])) return;
  const soar = await gui('soar');
  const workdir = fs.mkdtempSync(path.join(os.tmpdir(), 'agentlab-ch04-'));
  const zip = path.join(workdir, `${AGENT}.zip`);

  // CONFIGURE: seed this chapter's prerequisites through the repeatable python
  // seeder (tools/lab_setup.py), the same artifacts students download from
  // static/examples. Idempotent (create-if-absent), gated so a plain read-only
  // capture run never mutates the box. Set DOCUBOT_SEED=1 to seed.
  if (env.flag('DOCUBOT_SEED')) await test.step('configure: seed prerequisites', async () => {
    labSeed('org-context');          // the TOOL_LIST record fsa04-02 reads
    if (build()) labSeed('install-agent'); // the hello agent fsa04-01 checks
    publishPlaybookIfAbsent();       // the page-03 playbook, from the shipped "working version" YAML
  });

  // Page 02 s2: the Content Hub upload panel. Opening it uploads nothing, so it is
  // always safe; skipped (not failed) when the Advanced Development toggle is off.
  if (shouldRunStep('fsa04-00-upload-agent')) await test.step('fsa04-00-upload-agent', async () => {
    if (!(await openAgentUploadPanel(soar))) {
      skipStep('fsa04-00-upload-agent', 'the Import/Upload Custom AI Agent toggle is off');
      return;
    }
    await expect(soar.getByText(/Replace existing version/i).first()).toBeVisible({ timeout: 20_000 });
    await capture.shot(soar, 'fsa04-00-upload-agent-dialog', SKIP);
    // Package the example bundle exactly as the page tells the student to.
    if (build()) {
      sh('zip', ['-r', zip, AGENT], EXAMPLES);
      expect(fs.existsSync(zip)).toBe(true);
      await uploadHello(soar, zip);
      expect(await helloListed(soar), 'hello agent not in the catalog after upload').toBe(true);
    }
  });

  // Page 02 s2 note: where the Import/Upload Custom AI Agent toggle lives. Opens the
  // AI Configurations page, then its System > System Configuration screen, and shows
  // the Advanced Development section. Read-only: the toggle is looked at, not changed.
  if (shouldRunStep('fsa04-00-advanced-toggle')) await test.step('fsa04-00-advanced-toggle', async () => {
    await openSystemConfigSection(soar, 'Advanced Development Features');
    const toggle = soar.getByText(/Import\/Upload Custom AI Agent/i).first();
    await expect(toggle).toBeVisible({ timeout: 30_000 });
    await capture.shot(soar, 'fsa04-00-advanced-toggle', { highlight: toggle, ...SKIP });
  });

  // Page 02 s4: the hello agent's detail page. The API round trip below only proves
  // the upload worked; students call it from a playbook on page 03. No LLM call.
  if (shouldRunStep('fsa04-01-hello-agent')) await test.step('fsa04-01-hello-agent', async () => {
    if (!(await openAgentDetail(soar, AGENT_LABEL))) {
      skipStep('fsa04-01-hello-agent', 'hello agent not installed (set DOCUBOT_AGENT_BUILD=1)');
      return;
    }
    await expect(soar.getByText(AGENT_LABEL).first()).toBeVisible({ timeout: 20_000 });
    await capture.shot(soar, 'fsa04-01-hello-agent-detail', SKIP_RECORD);

    const result = await triggerHello(soar, 'host-01.example.com');
    expect(result.answer).toContain('hello from the workshop agent for entity: host-01.example.com');
    expect(result).toHaveProperty('confidence');
    expect(Array.isArray(result.evidence)).toBe(true);
  });

  // Page 02 s4: the TOOL_LIST record in organizational context. Editing the record
  // is a person's step; here we capture the record and assert the nine defaults are
  // intact (replacing it with a short table silently stops the default questions).
  if (shouldRunStep('fsa04-02-tool-list-row')) await test.step('fsa04-02-tool-list-row', async () => {
    // Seed it first with DOCUBOT_SEED=1 (or `python3 tools/lab_setup.py org-context`).
    await openToolList(soar);
    await capture.shot(soar, 'fsa04-02-tool-list-row-record', SKIP_RECORD);
  });

  // Page 02 s5: a real investigation, then the trace shows a question answered by
  // the custom agent. Spends FortiAI credits, so it is opt-in.
  if (shouldRunStep('fsa04-03-route-check')) await test.step('fsa04-03-route-check', async () => {
    if (!env.flag('SPEND_AI')) {
      skipStep('fsa04-03-route-check', 'set SPEND_AI=1 to run a FortiAI investigation');
      return;
    }
    // The learner's tenth TOOL_LIST row (page 02 s4); without it no question targets the agent.
    labSeed('tool-list-row');
    // A seeded alert no other chapter investigates (ch03 and ch10 own "beaconing from web-server-01").
    // The trace names the agent by its label.
    const reached = (trace: unknown) => /workshop_hello_agent|Workshop Hello Agent/.test(JSON.stringify(trace));
    const openTrace = async () => {
      const alert = await findAlert(soar, /Outbound beacon/i, { search: 'Outbound beacon' });
      expect(alert, 'seed the demo alerts first: tools/lab_setup.py seed').toBeTruthy();
      await openAlertAiInvestigation(soar, alert!.id);
      // A finished investigation is read, not run again (ensureInvestigation reuses
      // done runs free, waits out a running one, starts only when not-run). The
      // wait covers a fresh start too: a FortiAI investigation runs ~6 min, so the
      // 15 min here is the value the live end-to-end run used, not 60s.
      const inv = await ensureInvestigation(soar, { spend: true, label: 'fsa04-03', timeoutMs: 15 * 60_000 });
      expect(inv.state).toBe('done');
      return openTracePanel(soar);
    };
    let trace = await openTrace();
    if (!reached(trace)) {
      // A finished investigation from before the row existed never reaches the
      // agent: reseed the alert and investigate it fresh.
      ownedDelete('alert', BEACON_ALERT);
      labSeed('seed');
      trace = await openTrace();
    }
    expect(trace.length).toBeGreaterThan(0);
    // The capture is proof only if the trace shows the custom agent answering.
    // The message carries what the trace did show, so a live failure says which questions the row produced (or none).
    expect(reached(trace), `the trace never reached ${AGENT}: tighten the TOOL_LIST row. Trace: ${JSON.stringify(trace).slice(0, 600)}`).toBe(true);
    // Open the agent's own step so the capture shows it, not just the top of the list.
    const step = await selectTraceStep(soar, 'Workshop Hello Agent');
    await capture.shot(soar, 'fsa04-03-route-check-trace', { ...SKIP_RECORD, highlight: step });
  });

  // Page 03 s3: route A, the Invoke AI Agent connector operation, with a Decision
  // on confidence. The playbook is built by hand in the designer (the connector
  // login and step wiring are not scripted); this step opens it and captures the
  // canvas. Skipped when the playbook is not there.
  if (shouldRunStep('fsa04-04-playbook-branch')) await test.step('fsa04-04-playbook-branch', async () => {
    const opened = await openPlaybook(soar, { collectionName: PLAYBOOK_COLLECTION, playbookName: PLAYBOOK_NAME })
      .then(() => true).catch(() => false);
    if (!opened) {
      skipStep('fsa04-04-playbook-branch', `no "${PLAYBOOK_NAME}" playbook in "${PLAYBOOK_COLLECTION}"`);
      return;
    }
    await expect(soar.getByText(/Invoke AI Agent|Decision/i).first()).toBeVisible({ timeout: 20_000 });
    // The designer header carries a "Last Modified <date> by <user>" line; the date
    // is benign content and the user name is a display name, so leave them visible.
    await capture.shot(soar, 'fsa04-04-playbook-branch-decision', SKIP_RECORD);

    // The run's own output: fire the playbook with a test alert, then open that run's
    // Executed Playbook Logs. The Invoke AI Agent step's data is what the page branches on.
    const since = new Date().toISOString();
    const created = toolkit('create_record', {
      module: 'alerts',
      data: { name: `Hello agent test (${Date.now()})`, severity: 'Low', source: 'EDR', description: 'route A check' },
    });
    const run = toolkit('wait_for_playbook_run', { playbook: PLAYBOOK_NAME, since, timeout: 180 });
    expect(run.status, 'the route-A run did not finish').toBe('finished');
    await openRecord(soar, 'alerts', created.uuid, { tab: null });
    await openPlaybookLogs(soar, { select: PLAYBOOK_NAME });
    await capture.shot(soar, 'fsa04-04-playbook-branch-run', { target: playbookLogsSideNav(soar), ...SKIP_RECORD });
    // Open the Invoke AI Agent step to see its returned data (the page branches on it);
    // openRunStep also switches to the output tab and expands the data node so its
    // fields (what the Decision reads) show.
    await openRunStep(soar, { run: PLAYBOOK_NAME, step: /Invoke AI Agent/, tab: 'output' });
    const dataFields = await soar.getByText('confidence', { exact: true }).count();
    console.log(`[ch04] fsa04-04: confidence key shown in the step output: ${dataFields > 0}`);
    await capture.shot(soar, 'fsa04-04-playbook-branch-step-output', SKIP_RECORD);
  });
});

// Page 03 s1 (the Remote FortiSOAR configuration form): read-only. The Lab
// configuration is the default and is only looked at; its values are not changed.
// The endpoint and login are shown under the names the page uses (showAs), and the
// password field is masked.
test('chapter 4 - remote fortisoar config', async ({ gui, capture }) => {
  test.setTimeout(10 * 60 * 1000);
  if (!shouldRunStep('fsa04-01-remote-fortisoar-config')) return;
  const soar = await gui('soar');

  await test.step('fsa04-01-remote-fortisoar-config', async () => {
    // The book has the student upload the shipped Remote FortiSOAR build
    // (static/examples/connectors/remote-fortisoar-2.1.0.tgz, page 03 s1) and add
    // the Lab configuration by hand. On a box without it this step cannot run:
    // skip like the other prerequisite-gated steps.
    if (!(await installedConnectorLabels(soar)).some((l) => /^fortisoar$/i.test(l))) {
      skipStep('fsa04-01-remote-fortisoar-config', 'the Remote FortiSOAR connector is not installed (upload remote-fortisoar-2.1.0.tgz per the book, then add the Lab configuration)');
      return;
    }
    await openConnector(soar, 'FortiSOAR');
    await openConnectorTab(soar, 'Configurations');
    expect(await selectConfig(soar, 'Lab'), 'the Lab configuration loads').toBe(true);
    // Checked before the capture: the values the page describes.
    const endpoint = await readFieldAfterLabel(soar, 'FortiSOAR Endpoint URL');
    expect(endpoint.kind, 'the form has an Endpoint URL field').toBe('input');
    expect(endpoint.value, 'the endpoint is the box').toContain(boxHost());
    expect((await readFieldAfterLabel(soar, 'Authentication Type')).value, 'Authentication Type is Basic').toBe('Basic');
    expect((await readFieldAfterLabel(soar, 'Verify SSL')).checked, 'Verify SSL is off').toBe(false);
    expect((await readFieldAfterLabel(soar, 'Mark As Default Configuration')).checked, 'the default-configuration checkbox is ticked').toBe(true);
    const hostPort = boxHost();
    const hostname = hostPort.replace(/:\d+$/, '');
    const login = pyfsrEnv().FSR_USERNAME ?? '';
    await capture.shot(soar, 'fsa04-01-remote-fortisoar-config', {
      showAs: { [hostPort]: 'fortisoar.example.com', [hostname]: 'fortisoar.example.com', ...(login ? { [login]: 'agentlab' } : {}) },
      scrubSkip: ['date-or-time'],
    });
  });
});

// Page 03 s2 (steps 2-3): the Invoke AI Agent step's config in the designer. Opened
// and read only; the designer is left without saving. DOCUBOT_SEED=1 publishes the
// playbook from static/examples when it is missing.
test('chapter 4 - invoke step config', async ({ gui, capture }) => {
  test.setTimeout(10 * 60 * 1000);
  if (!shouldRunStep('fsa04-04-invoke-step-config')) return;
  const soar = await gui('soar');

  if (env.flag('DOCUBOT_SEED')) await test.step('configure: seed prerequisites', async () => {
    publishPlaybookIfAbsent();
  });

  await test.step('fsa04-04-invoke-step-config', async () => {
    // The playbook is built by hand in the book (or published by DOCUBOT_SEED=1);
    // without it this read-only look cannot run.
    const opened = await openPlaybook(soar, { collectionName: PLAYBOOK_COLLECTION, playbookName: PLAYBOOK_NAME })
      .then(() => true).catch(() => false);
    if (!opened) {
      skipStep('fsa04-04-invoke-step-config', `no "${PLAYBOOK_NAME}" playbook in "${PLAYBOOK_COLLECTION}" (seed it with DOCUBOT_SEED=1 or build it per the book)`);
      return;
    }
    // The canvas node (openCanvasStep scopes to #designer-container, so the palette
    // entry of the same name cannot win), then its config panel.
    await openCanvasStep(soar, 'Invoke AI Agent');
    // Checked before the capture: the two values the page tells the student to set.
    // Agent Name is a typeahead input named agent_name (no <label>; the selected
    // agent only flashes as dropdown text, so text lookups race) — assert its
    // value. The payload is an ACE code editor: its content renders as text.
    // Both load asynchronously after the panel opens, hence the retrying waits.
    await expect(soar.locator('#csForm-agent_name, input[name="agent_name"]').first(), 'Agent Name is the hello agent').toHaveValue('workshop_hello_agent', { timeout: 20_000 });
    await expect(soar.getByText('"entity": "host-01.example.com"').first(), 'Agent Payload holds the entity JSON').toBeVisible({ timeout: 20_000 });
    await capture.shot(soar, 'fsa04-04-invoke-step-config', SKIP_RECORD);
    // Leave without saving: nothing was changed.
    await leaveDesigner(soar);
  });
});

// Page 03 s1 step 2: the Content Hub upload panel for a connector, opened with no
// file chosen. Opening it uploads nothing; the panel is only looked at.
test('chapter 4 - upload connector dialog', async ({ gui, capture }) => {
  test.setTimeout(5 * 60 * 1000);
  if (!shouldRunStep('fsa04-01b-upload-connector-dialog')) return;
  const soar = await gui('soar');

  await test.step('fsa04-01b-upload-connector-dialog', async () => {
    await openUploadConnector(soar);
    // Checked before the capture: the connector panel is open and no file is chosen.
    const chosen = await soar.locator('input[type=file]').first().evaluate((el) => (el as HTMLInputElement).files?.length ?? 0);
    expect(chosen, 'no file is chosen').toBe(0);
    await expect(soar.getByText(/Drag and Drop/i).first(), 'the upload panel is open').toBeVisible({ timeout: 20_000 });
    await capture.shot(soar, 'fsa04-01b-upload-connector-dialog', SKIP);
  });
});

// Page 03 s2 step 4: the Confidence Check decision in the designer. Opened and read
// only; the designer is left without saving.
test('chapter 4 - decision config', async ({ gui, capture }) => {
  test.setTimeout(10 * 60 * 1000);
  if (!shouldRunStep('fsa04-04-decision-config')) return;
  const soar = await gui('soar');

  await test.step('fsa04-04-decision-config', async () => {
    // Same prerequisite as the invoke-step look: the hand-built playbook.
    const opened = await openPlaybook(soar, { collectionName: PLAYBOOK_COLLECTION, playbookName: PLAYBOOK_NAME })
      .then(() => true).catch(() => false);
    if (!opened) {
      skipStep('fsa04-04-decision-config', `no "${PLAYBOOK_NAME}" playbook in "${PLAYBOOK_COLLECTION}" (seed it with DOCUBOT_SEED=1 or build it per the book)`);
      return;
    }
    await openCanvasStep(soar, 'Confidence Check');
    // Checked before the capture: the two branches the page names are the decision's conditions.
    await expect(soar.getByText('High confidence', { exact: false }).first(), 'the High confidence branch shows').toBeVisible({ timeout: 30_000 });
    await expect(soar.getByText('Low confidence', { exact: false }).first(), 'the Low confidence branch shows').toBeVisible();
    await capture.shot(soar, 'fsa04-04-decision-config', SKIP_RECORD);
    // Leave without saving: nothing was changed.
    await leaveDesigner(soar);
  });
});

// Page 02 s2 step 4: the Advanced Development section in edit mode, with the accept
// checkbox showing. Nothing is submitted: Cancel leaves the toggle as it was, and the
// checkbox state is read before and after to prove it.

test('chapter 4 - advanced toggle edit', async ({ gui, capture }) => {
  test.setTimeout(10 * 60 * 1000);
  if (!shouldRunStep('fsa04-00-advanced-toggle-edit')) return;
  const soar = await gui('soar');

  await test.step('fsa04-00-advanced-toggle-edit', async () => {
    await openSystemConfigSection(soar, 'Advanced Development Features');
    await expect(soar.getByText(/Import\/Upload Custom AI Agent/i).first()).toBeVisible({ timeout: 30_000 });
    const before = await readFieldAfterLabel(soar, 'Import/Upload Custom AI Agent');
    await sectionBarAction(soar, 'Edit').click();
    await expect(sectionBarAction(soar, 'Cancel'), 'edit mode is open').toBeVisible({ timeout: 20_000 });
    // The accept checkbox sits below the fold: scroll it into view, then shoot it.
    const accept = soar.getByText(/accept responsibility for enabling Import\/Export and Upload of AI Agent/i).first();
    await expect(accept, 'the Import/Upload accept checkbox shows in edit mode').toBeVisible({ timeout: 20_000 });
    await accept.scrollIntoViewIfNeeded();
    await capture.shot(soar, 'fsa04-00-advanced-toggle-edit', { highlight: accept, ...SKIP });
    // Cancel, never Submit: the section goes back to read-only with its state unchanged.
    await sectionBarAction(soar, 'Cancel').click();
    await expect(sectionBarAction(soar, 'Edit'), 'back to read-only').toBeVisible({ timeout: 20_000 });
    const after = await readFieldAfterLabel(soar, 'Import/Upload Custom AI Agent');
    expect(JSON.stringify(after), 'the toggle is unchanged after Cancel').toBe(JSON.stringify(before));
  });
});

// Page 02 s5 step 4: the TOOL_LIST record after the learner's row is saved. The row
// is added by tools/lab_setup.py tool-list-row (idempotent); this step only shows it.
test('chapter 4 - tool list row saved', async ({ gui, capture }) => {
  test.setTimeout(10 * 60 * 1000);
  if (!shouldRunStep('fsa04-02-tool-list-row-saved')) return;
  const soar = await gui('soar');

  await test.step('fsa04-02-tool-list-row-saved', async () => {
    // Arrange: a full run builds the hello row in fsa04-03; an ONLY run of this step alone finds none. Seed the record
    // (create-only, a hand-edited TOOL_LIST is untouched) and the row when absent. Only a row this step added is removed
    // again, in the finally, so a full run's row (and the next step's) is never taken away.
    labSeed('org-context');
    const added = /added:/.test(labSeed('tool-list-row'));
    try {
      await openToolList(soar);
      // The hello row, the tenth line: no row, no capture.
      await expect(soar.getByText('Workshop Hello Agent', { exact: false }).first(), 'the hello row is saved: tools/lab_setup.py tool-list-row did not add it').toBeVisible({ timeout: 20_000 });
      await capture.shot(soar, 'fsa04-02-tool-list-row-saved', SKIP_RECORD);
    } finally {
      if (added) labSeed('tool-list-row-remove');
    }
  });
});
