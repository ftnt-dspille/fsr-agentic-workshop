// Chapter 4 - build your own agent (advanced, optional). A mixed chapter: the Content Hub upload panel, the hello
// agent (a fixed answer, NO LLM call, so it spends no FortiAI tokens), the TOOL_LIST routing record, a test
// investigation, the Invoke AI Agent playbook, and read-only looks at the Remote FortiSOAR connector and the
// Advanced Development toggle. Built with chapter(): one test, steps in declaration order.
//
// Opt-in gates (nothing here mutates the box or spends credits by default):
//   DOCUBOT_AGENT_BUILD=1  zip + import the example hello agent. Needs the Advanced Development "Import/Upload Custom AI
//                          Agent" toggle on. fsa04-00-upload-agent and fsa04-01-hello-agent need the agent installed.
//   DOCUBOT_SEED=1         seed the prerequisites (org-context, the playbook from static/examples) when they are absent.
//   DOCUBOT_SPEND_AI=1     fsa04-03-route-check (spend 'ai'): a real FortiAI alert investigation.
//   DOCUBOT_AGENT_PLAYBOOK name of a hand-built route-A playbook in the "SOC Automation" collection (fsa04-04-playbook-branch).
//
// Steps that need the hello agent or the playbook skip with a reason when it is not on the box, so a read-only run
// still captures the upload panel and the TOOL_LIST view.
//
// Live-only (needs the box). Verify one spec at a time through Playwright (never `docubot run`, which starts every spec):
//   DOCUBOT_TARGET=<repo> DOCUBOT_FSR_ENV_FILE=<repo>/.env.lab \
//   node_modules/.bin/playwright test --config=<kit>/playwright.config.ts \
//   --tsconfig=<kit>/tsconfig.json <repo>/docubot/04-build-your-own-agent/chapter.spec.ts
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { chapter, env, expect, settled, skipStep, type StepCtx } from 'docubot';
import { ownedDelete } from '../lib/owned';
import {
  agentInCatalog, agentUploadAvailable, boxHost, ensureInvestigation, findAlert, fortisoar,
  fortisoarPolicy, installedConnectorLabels, labSeed, leaveDesigner, openAgentDetail, openAgentUploadPanel,
  openAlertAiInvestigation, openCanvasStep, openConnector, openConnectorTab, openOrgContextRecord, openPlaybook,
  openPlaybookLogs, openRecord, openRunStep, openSystemConfigSection, openTracePanel, openUploadConnector,
  playbookLogsSideNav, pyfsrEnv, queryRows, readFieldAfterLabel, sectionBarAction, selectConfig, selectTraceStep,
  sh, toolkit, triggerAgent, uploadAgentBundle, type FortisoarSession,
} from 'docubot/products/fortisoar';

const AGENT = 'workshop_hello_agent';
const BEACON_ALERT = 'Outbound beacon to known C2 range from 10-net host';
const AGENT_LABEL = 'Workshop Hello Agent';
const EXAMPLES = path.join(__dirname, '..', '..', 'static', 'examples');
const PLAYBOOK_COLLECTION = 'SOC Automation';
const PLAYBOOK_NAME = env.value('DOCUBOT_AGENT_PLAYBOOK', 'Invoke Hello Agent');
const DEFAULT_TOOL_ROWS = [
  'Approved activity', 'Change authorization', 'Detection quality', 'Historical baseline',
  'Asset criticality', 'Identity status', 'IOC reputation', 'Prior disposition', 'Endpoint behavior',
];

const open = (ctx: StepCtx): Promise<FortisoarSession> => ctx.open(fortisoar, 'soar');
const build = (): boolean => env.flag('DOCUBOT_AGENT_BUILD');
const helloListed = (page: FortisoarSession['page']) => agentInCatalog(page, AGENT_LABEL);

/** Publish the page-03 playbook from the shipped "working version" YAML, when absent (DOCUBOT_SEED=1 only). */
function seedPlaybookIfAsked(): void {
  if (!env.flag('DOCUBOT_SEED')) return;
  if (queryRows('workflows', [{ field: 'name', operator: 'eq', value: PLAYBOOK_NAME }]).length > 0) return;
  const yaml = fs.readFileSync(path.join(EXAMPLES, 'playbooks', 'invoke_hello_agent.yaml'), 'utf8');
  expect(toolkit('publish_playbook', { yaml_text: yaml }).published).toBe(true);
}

/** Open the TOOL_LIST org-context record and verify the nine default rows render. */
async function openToolList(soar: FortisoarSession): Promise<string> {
  // A fresh box has no TOOL_LIST (the chapter 2-3 student never creates it), so create the shipped org-context records
  // once, the same create-only seed a student's box gets from the page.
  let uuid = await openOrgContextRecord(soar.page, 'TOOL_LIST');
  if (!uuid) {
    labSeed('org-context');
    // A duplicate create answers 500 and the record panel can spin on the first detail open after it; the driver's record
    // open retries once after a full app reload (openRecordSettled).
    uuid = await openOrgContextRecord(soar.page, 'TOOL_LIST');
  }
  expect(uuid, 'TOOL_LIST org-context record is absent after the org-context seed').toBeTruthy();
  // The record's grid pages its rows behind a "View More" link; expand until all nine default rows render.
  for (let round = 0; round < 4; round++) {
    let allVisible = true;
    for (const label of DEFAULT_TOOL_ROWS) {
      if (!(await soar.page.getByText(label, { exact: false }).first().isVisible().catch(() => false))) { allVisible = false; break; }
    }
    if (allVisible) break;
    const more = soar.page.getByRole('link', { name: 'View More' }).first();
    if (!(await more.isVisible().catch(() => false))) break;
    await more.click();
    await settled(soar.page, 'fsa04.view-more', { quietMs: 500, timeoutMs: 5_000 });
  }
  for (const label of DEFAULT_TOOL_ROWS) {
    await expect(soar.page.getByText(label, { exact: false }).first()).toBeVisible({ timeout: 20_000 });
  }
  return uuid!;
}

export default chapter('04-build-your-own-agent', {
  devices: ['soar'],
  // The test alert the playbook step fires is tracked here, so teardown removes it and reads back that it is gone.
  scratch: ['alerts'],
  policy: fortisoarPolicy,
  steps: {
    // Page 02 s2: the Content Hub upload panel. Opening it uploads nothing, so it is always safe; skipped (not failed) when
    // the Advanced Development toggle is off.
    'fsa04-00-upload-agent': async (ctx) => {
      const soar = await open(ctx);
      if (!(await openAgentUploadPanel(soar.page))) {
        skipStep('fsa04-00-upload-agent', 'the Import/Upload Custom AI Agent toggle is off');
        return;
      }
      await expect(soar.page.getByText(/Replace existing version/i).first()).toBeVisible({ timeout: 20_000 });
      await soar.shot('fsa04-00-upload-agent-dialog');
      // Package the example bundle exactly as the page tells the student to, then upload it through the panel.
      if (build()) {
        const workdir = fs.mkdtempSync(path.join(os.tmpdir(), 'agentlab-ch04-'));
        const zip = path.join(workdir, `${AGENT}.zip`);
        sh('zip', ['-r', zip, AGENT], EXAMPLES);
        expect(fs.existsSync(zip)).toBe(true);
        if (!(await agentUploadAvailable(soar.page)).available) {
          throw new Error('Upload AI Agent control is off: enable Advanced Development > Import/Upload Custom AI Agent');
        }
        await uploadAgentBundle(soar.page, zip, { replace: true });
        expect(await helloListed(soar.page), 'hello agent not in the catalog after upload').toBe(true);
      }
    },

    // Page 02 s2 note: where the Import/Upload Custom AI Agent toggle lives. Read-only: the toggle is looked at, not changed.
    'fsa04-00-advanced-toggle': async (ctx) => {
      const soar = await open(ctx);
      await openSystemConfigSection(soar.page, 'Advanced Development Features');
      const toggle = soar.page.getByText(/Import\/Upload Custom AI Agent/i).first();
      await expect(toggle).toBeVisible({ timeout: 30_000 });
      await soar.shot('fsa04-00-advanced-toggle', { highlight: toggle });
    },

    // Page 02 s4: the hello agent's detail page. The API round trip below only proves the upload worked; students call it
    // from a playbook on page 03. No LLM call.
    'fsa04-01-hello-agent': async (ctx) => {
      const soar = await open(ctx);
      if (!(await openAgentDetail(soar.page, AGENT_LABEL))) {
        skipStep('fsa04-01-hello-agent', 'hello agent not installed (set DOCUBOT_AGENT_BUILD=1)');
        return;
      }
      await expect(soar.page.getByText(AGENT_LABEL).first()).toBeVisible({ timeout: 20_000 });
      await soar.shot('fsa04-01-hello-agent-detail');

      const { trigger, result } = await triggerAgent(soar.page, AGENT, { entity: 'host-01.example.com' });
      const hello = result as { answer?: string; confidence?: unknown; evidence?: unknown };
      expect((trigger as { answer?: unknown }).answer, 'trigger must return a task_id, not the answer').toBeUndefined();
      expect(hello.answer).toContain('hello from the workshop agent for entity: host-01.example.com');
      expect(hello).toHaveProperty('confidence');
      expect(Array.isArray(hello.evidence)).toBe(true);
    },

    // Page 02 s4: the TOOL_LIST record in organizational context. Editing the record is a person's step; here the record is
    // captured and the nine defaults are asserted intact (replacing it with a short table silently stops the default questions).
    'fsa04-02-tool-list-row': async (ctx) => {
      const soar = await open(ctx);
      await openToolList(soar);
      await soar.shot('fsa04-02-tool-list-row-record');
    },

    // Page 02 s5 step 4: the TOOL_LIST record after the learner's row is saved. The row is added by tools/lab_setup.py
    // tool-list-row (idempotent); this step shows it. Only a row this step added is removed again, in the finally, so a
    // full run's row (and the next step's) is never taken away.
    'fsa04-02-tool-list-row-saved': async (ctx) => {
      const soar = await open(ctx);
      labSeed('org-context');
      const added = /added:/.test(labSeed('tool-list-row'));
      try {
        await openToolList(soar);
        // The hello row, the tenth line: no row, no capture.
        await expect(soar.page.getByText('Workshop Hello Agent', { exact: false }).first(), 'the hello row is saved: tools/lab_setup.py tool-list-row did not add it').toBeVisible({ timeout: 20_000 });
        await soar.shot('fsa04-02-tool-list-row-saved');
      } finally {
        if (added) labSeed('tool-list-row-remove');
      }
    },

    // Page 02 s5: a real investigation, then the trace shows a question answered by the custom agent. Spends FortiAI credits.
    'fsa04-03-route-check': {
      spend: 'ai',
      run: async (ctx): Promise<void> => {
        const soar = await open(ctx);
        // The learner's tenth TOOL_LIST row (page 02 s4); without it no question targets the agent.
        labSeed('tool-list-row');
        // A seeded alert no other chapter investigates. The trace names the agent by its label.
        const reached = (trace: unknown) => /workshop_hello_agent|Workshop Hello Agent/.test(JSON.stringify(trace));
        const openTrace = async () => {
          const alert = await findAlert(soar.page, /Outbound beacon/i, { search: 'Outbound beacon' });
          expect(alert, 'seed the demo alerts first: tools/lab_setup.py seed').toBeTruthy();
          await openAlertAiInvestigation(soar.page, alert!.id);
          // A finished investigation is read, not run again (ensureInvestigation reuses done runs free, waits out a running
          // one, starts only when not-run). A FortiAI investigation runs about six minutes; 15 minutes covers a fresh start.
          const inv = await ensureInvestigation(soar.page, { spend: true, label: 'fsa04-03', timeoutMs: 15 * 60_000 });
          expect(inv?.state, 'the investigation finished').toBe('done');
          return openTracePanel(soar.page);
        };
        let trace = await openTrace();
        if (!reached(trace)) {
          // A finished investigation from before the row existed never reaches the agent: reseed the alert and investigate it fresh.
          ownedDelete('alert', BEACON_ALERT);
          labSeed('seed');
          trace = await openTrace();
        }
        expect(trace.length).toBeGreaterThan(0);
        // The capture is proof only if the trace shows the custom agent answering.
        expect(reached(trace), `the trace never reached ${AGENT}: tighten the TOOL_LIST row. Trace: ${JSON.stringify(trace).slice(0, 600)}`).toBe(true);
        const step = await selectTraceStep(soar.page, 'Workshop Hello Agent');
        await soar.shot('fsa04-03-route-check-trace', { highlight: step });
      },
    },

    // Page 03 s3: route A, the Invoke AI Agent connector operation, with a Decision on confidence. The playbook is built by
    // hand in the designer; this step opens it and captures the canvas. Skipped when the playbook is not there.
    'fsa04-04-playbook-branch': async (ctx) => {
      const soar = await open(ctx);
      seedPlaybookIfAsked();
      const opened = await openPlaybook(soar.page, { collectionName: PLAYBOOK_COLLECTION, playbookName: PLAYBOOK_NAME })
        .then(() => true).catch(() => false);
      if (!opened) {
        skipStep('fsa04-04-playbook-branch', `no "${PLAYBOOK_NAME}" playbook in "${PLAYBOOK_COLLECTION}"`);
        return;
      }
      await expect(soar.page.getByText(/Invoke AI Agent|Decision/i).first()).toBeVisible({ timeout: 20_000 });
      await soar.shot('fsa04-04-playbook-branch-decision');

      // The run's own output: fire the playbook with a test alert, then open that run's Executed Playbook Logs.
      const since = new Date().toISOString();
      const alertName = ctx.scratch.name(`Hello agent test`);
      const created = toolkit('create_record', {
        module: 'alerts',
        data: { name: alertName, severity: 'Low', source: 'EDR', description: 'route A check' },
      });
      ctx.scratch.track({ kind: 'alerts', id: created.uuid, label: alertName });
      const run = toolkit('wait_for_playbook_run', { playbook: PLAYBOOK_NAME, since, timeout: 180 });
      expect(run.status, 'the route-A run did not finish').toBe('finished');
      await openRecord(soar.page, 'alerts', created.uuid, { tab: null });
      await openPlaybookLogs(soar.page, { select: PLAYBOOK_NAME });
      await soar.shot('fsa04-04-playbook-branch-run', { target: playbookLogsSideNav(soar.page) });
      // Open the Invoke AI Agent step to see its returned data (the page branches on it).
      await openRunStep(soar.page, { run: PLAYBOOK_NAME, step: /Invoke AI Agent/, tab: 'output' });
      await soar.shot('fsa04-04-playbook-branch-step-output');
    },

    // Page 03 s1 (the Remote FortiSOAR configuration form): read-only. The Lab configuration is the default and is only looked
    // at; its values are not changed. The endpoint and login are shown under the names the page uses, and the password is masked.
    'fsa04-01-remote-fortisoar-config': async (ctx) => {
      const soar = await open(ctx);
      // The book has the student upload the shipped Remote FortiSOAR build (page 03 s1) and add the Lab configuration by hand.
      if (!(await installedConnectorLabels(soar.page)).some((l) => /^fortisoar$/i.test(l))) {
        skipStep('fsa04-01-remote-fortisoar-config', 'the Remote FortiSOAR connector is not installed (upload remote-fortisoar-2.1.0.tgz per the book, then add the Lab configuration)');
        return;
      }
      await openConnector(soar.page, 'FortiSOAR');
      await openConnectorTab(soar.page, 'Configurations');
      expect(await selectConfig(soar.page, 'Lab'), 'the Lab configuration loads').toBe(true);
      // Checked before the capture: the values the page describes.
      const endpoint = await readFieldAfterLabel(soar.page, 'FortiSOAR Endpoint URL');
      expect(endpoint.kind, 'the form has an Endpoint URL field').toBe('input');
      expect(endpoint.value, 'the endpoint is the box').toContain(boxHost());
      expect((await readFieldAfterLabel(soar.page, 'Authentication Type')).value, 'Authentication Type is Basic').toBe('Basic');
      expect((await readFieldAfterLabel(soar.page, 'Verify SSL')).checked, 'Verify SSL is off').toBe(false);
      expect((await readFieldAfterLabel(soar.page, 'Mark As Default Configuration')).checked, 'the default-configuration checkbox is ticked').toBe(true);
      const hostPort = boxHost();
      const hostname = hostPort.replace(/:\d+$/, '');
      const login = pyfsrEnv().FSR_USERNAME ?? '';
      await soar.shot('fsa04-01-remote-fortisoar-config', {
        showAs: { [hostPort]: 'fortisoar.example.com', [hostname]: 'fortisoar.example.com', ...(login ? { [login]: 'agentlab' } : {}) },
      });
    },

    // Page 03 s1 step 2: the Content Hub upload panel for a connector, opened with no file chosen. Read only.
    'fsa04-01b-upload-connector-dialog': async (ctx) => {
      const soar = await open(ctx);
      await openUploadConnector(soar.page);
      // Checked before the capture: the connector panel is open and no file is chosen.
      const chosen = await soar.page.locator('input[type=file]').first().evaluate((el) => (el as HTMLInputElement).files?.length ?? 0);
      expect(chosen, 'no file is chosen').toBe(0);
      await expect(soar.page.getByText(/Drag and Drop/i).first(), 'the upload panel is open').toBeVisible({ timeout: 20_000 });
      await soar.shot('fsa04-01b-upload-connector-dialog');
    },

    // Page 02 s2 step 4 (the Advanced Development section in edit mode, accept checkbox showing). Nothing is submitted: Cancel
    // leaves the toggle as it was, and the toggle's state is read before and after to prove it.
    'fsa04-00-advanced-toggle-edit': async (ctx) => {
      const soar = await open(ctx);
      await openSystemConfigSection(soar.page, 'Advanced Development Features');
      await expect(soar.page.getByText(/Import\/Upload Custom AI Agent/i).first()).toBeVisible({ timeout: 30_000 });
      const before = await readFieldAfterLabel(soar.page, 'Import/Upload Custom AI Agent');
      await sectionBarAction(soar.page, 'Edit').click();
      await expect(sectionBarAction(soar.page, 'Cancel'), 'edit mode is open').toBeVisible({ timeout: 20_000 });
      // The accept checkbox sits below the fold: scroll it into view, then shoot it.
      const accept = soar.page.getByText(/accept responsibility for enabling Import\/Export and Upload of AI Agent/i).first();
      await expect(accept, 'the Import/Upload accept checkbox shows in edit mode').toBeVisible({ timeout: 20_000 });
      await accept.scrollIntoViewIfNeeded();
      await soar.shot('fsa04-00-advanced-toggle-edit', { highlight: accept });
      // Cancel, never Submit: the section goes back to read-only with its state unchanged.
      await sectionBarAction(soar.page, 'Cancel').click();
      await expect(sectionBarAction(soar.page, 'Edit'), 'back to read-only').toBeVisible({ timeout: 20_000 });
      const after = await readFieldAfterLabel(soar.page, 'Import/Upload Custom AI Agent');
      expect(JSON.stringify(after), 'the toggle is unchanged after Cancel').toBe(JSON.stringify(before));
    },

    // Page 03 s2 (steps 2-3): the Invoke AI Agent step's config in the designer. Opened and read only; the designer is left
    // without saving.
    'fsa04-04-invoke-step-config': async (ctx) => {
      const soar = await open(ctx);
      seedPlaybookIfAsked();
      const opened = await openPlaybook(soar.page, { collectionName: PLAYBOOK_COLLECTION, playbookName: PLAYBOOK_NAME })
        .then(() => true).catch(() => false);
      if (!opened) {
        skipStep('fsa04-04-invoke-step-config', `no "${PLAYBOOK_NAME}" playbook in "${PLAYBOOK_COLLECTION}" (seed it with DOCUBOT_SEED=1 or build it per the book)`);
        return;
      }
      // The canvas node (openCanvasStep scopes to the designer, so the palette entry of the same name cannot win).
      await openCanvasStep(soar.page, 'Invoke AI Agent');
      // Checked before the capture: the two values the page tells the student to set. Agent Name is a typeahead input named
      // agent_name; the payload is an ACE editor whose content renders as text. Both load after the panel opens.
      await expect(soar.page.locator('#csForm-agent_name, input[name="agent_name"]').first(), 'Agent Name is the hello agent').toHaveValue(AGENT, { timeout: 20_000 });
      await expect(soar.page.getByText('"entity": "host-01.example.com"').first(), 'Agent Payload holds the entity JSON').toBeVisible({ timeout: 20_000 });
      await soar.shot('fsa04-04-invoke-step-config');
      await leaveDesigner(soar.page);
    },

    // Page 03 s2 step 4: the Confidence Check decision in the designer. Opened and read only; the designer is left without saving.
    'fsa04-04-decision-config': async (ctx) => {
      const soar = await open(ctx);
      const opened = await openPlaybook(soar.page, { collectionName: PLAYBOOK_COLLECTION, playbookName: PLAYBOOK_NAME })
        .then(() => true).catch(() => false);
      if (!opened) {
        skipStep('fsa04-04-decision-config', `no "${PLAYBOOK_NAME}" playbook in "${PLAYBOOK_COLLECTION}" (seed it with DOCUBOT_SEED=1 or build it per the book)`);
        return;
      }
      await openCanvasStep(soar.page, 'Confidence Check');
      // Checked before the capture: the two branches the page names are the decision's conditions.
      await expect(soar.page.getByText('High confidence', { exact: false }).first(), 'the High confidence branch shows').toBeVisible({ timeout: 30_000 });
      await expect(soar.page.getByText('Low confidence', { exact: false }).first(), 'the Low confidence branch shows').toBeVisible();
      await soar.shot('fsa04-04-decision-config');
      await leaveDesigner(soar.page);
    },
  },
});
