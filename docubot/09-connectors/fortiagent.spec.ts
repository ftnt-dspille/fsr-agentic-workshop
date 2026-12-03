// Chapter 9, FortiAgent tabs: the page prompts that run through the toolkit alone (discover, run an operation, install from
// the Content Hub, configure), driven in the FortiAgent desktop app with the same effect checks as chapter.spec.ts.
// Not here yet: the build-a-connector steps (fsa09-03..05 work in a local folder with shell commands) and fsa09-08 (a
// secret in the toolkit server's environment); those stay Claude Code only until FortiAgent's folder and env handling are
// mapped by hand.
//
// Setup is lib/fortiagent-page.ts; writes are approved only when they are the step's own (allowOnly). SPEND_AI=1.
//   DOCUBOT_TARGET=<repo> SPEND_AI=1 DOCUBOT_PYTHON=<repo>/.page-venv/bin/python DOCUBOT_FSR_ENV_FILE=<repo>/.env.lab \
//   DOCUBOT_ONLY_STEPS=fsa09-01-discover-connectors-fortiagent node_modules/.bin/playwright test --config=<kit>/playwright.config.ts \
//   <repo>/docubot/09-connectors/fortiagent.spec.ts
import { env, expect, test, shouldRunStep, promptFor, pollUntil } from 'docubot';
import { FortiagentApp, withFortiagentApp, waitForFortiagentLock } from 'docubot/agents';
import { labSeed, toolkit } from 'docubot/products/fortisoar';
import { allowOnly, fortiagentShot, prepareFortiagent, recommended, stamp, text, finishFortiagent } from '../lib/fortiagent-page';

const CHAPTER = '09-connectors';
const HUB = 'whois-rdap';
const IDS = ['fsa09-01-discover-connectors-fortiagent', 'fsa09-02-run-operation-fortiagent',
  'fsa09-06-install-from-hub-fortiagent', 'fsa09-07-configure-and-health-fortiagent'];
const log = stamp('fsa09-fortiagent');
const connectorLines = (): string[] => toolkit('list_connectors', {}).connectors || [];
const hubLine = () => connectorLines().find((l) => String(l).startsWith(`${HUB} `));
// A read-shaped operation, or the page's fallback (code snippet / utilities evaluating 2+2). Anything else is declined.
const READ_OP = /^(get|list|search|lookup|check|query|fetch|describe|find|whois|resolve|ping|test|health)/i;
const harmless = (i: Record<string, any>) => READ_OP.test(String(i.operation ?? '')) || /code[-_]?snippet|utilit/i.test(String(i.connector ?? ''));
const CONFIG_TOOLS = /setup_connector|upsert_connector_configuration|create_connector_configuration|update_connector_configuration|set_default_connector_config/;

test.describe.configure({ mode: 'serial' });

test('chapter 9 - fortiagent', async ({ capture }) => {
  test.skip(!env.flag('SPEND_AI'), 'FortiAgent turns: set SPEND_AI=1');
  test.skip(!IDS.some((id) => shouldRunStep(id)), 'no FortiAgent step selected');
  test.setTimeout(60 * 60_000);
  const shot = fortiagentShot(capture);
  const server = prepareFortiagent(log);

  await waitForFortiagentLock(() => withFortiagentApp(server, 'prompt', async (app, proof) => {
    const turn = async (allow: ReturnType<typeof allowOnly>) => {
      const r = await app.runTurn({ allow, onSheet: async () => 'approve', onQuestion: recommended });
      log(`cards ${r.sheets.length}, approved ${r.answers.filter((a) => a === 'approve').length}`);
      return r;
    };
    try {
      await proof.assertManual();

      // Page 1's two prompts share one chat: the second says "that connector".
      if (shouldRunStep('fsa09-01-discover-connectors-fortiagent')) await test.step('fsa09-01-discover-connectors-fortiagent', async () => {
        await app.newChat();
        await app.send(promptFor(CHAPTER, '01-explore-and-run', 1));
        const r = await turn(allowOnly([]));
        expect(r.sheets, 'listing and a health check ask nothing').toHaveLength(0);
        const count = toolkit('list_connectors', {}).count;
        expect(await app.lastReply(), `the answer names the box's ${count} connectors`).toMatch(new RegExp(`\\b${count}\\b`));
        await shot(app, 'fsa09-01-discover-connectors-fortiagent');
      });

      if (shouldRunStep('fsa09-02-run-operation-fortiagent')) await test.step('fsa09-02-run-operation-fortiagent', async () => {
        if (!shouldRunStep('fsa09-01-discover-connectors-fortiagent')) {
          await app.newChat();
          await app.send(promptFor(CHAPTER, '01-explore-and-run', 1));
          await turn(allowOnly([]));
        }
        await app.send(promptFor(CHAPTER, '01-explore-and-run', 2));
        const r = await turn(allowOnly([[/run_connector_operation/, harmless]]));
        expect(r.answers.filter((a) => a === 'approve').length, 'the agent ran one harmless operation').toBeGreaterThan(0);
        await shot(app, 'fsa09-02-run-operation-fortiagent');
      });

      // The Content Hub page's two prompts share one chat: the second says "this connector".
      if (shouldRunStep('fsa09-06-install-from-hub-fortiagent')) await test.step('fsa09-06-install-from-hub-fortiagent', async () => {
        labSeed('reset-connector', HUB);
        expect(hubLine(), `${HUB} is still installed after the reset`).toBeUndefined();
        await app.newChat();
        await app.send(promptFor(CHAPTER, '01b-install-from-content-hub', 1));
        const first = await turn(allowOnly([[/install_connector/, (i) => i.name === HUB]]));
        // A capture that says "already installed" contradicts the page; fail instead of shooting it.
        expect(text(first) + await app.lastReply(), 'the agent found the connector already installed: the reset did not hold').not.toMatch(/already installed/i);
        if (!hubLine()) {
          // The page asks the agent to say what it will install first; it may stop there and wait for a go-ahead.
          await app.send('Yes, go ahead and install the latest version.');
          await turn(allowOnly([[/install_connector/, (i) => i.name === HUB]]));
        }
        await pollUntil(`${HUB} installs`, () => (hubLine() ? true : null), { timeoutMs: 100_000, intervalMs: 5_000 });
        await shot(app, 'fsa09-06-install-from-hub-fortiagent');
      });

      if (shouldRunStep('fsa09-07-configure-and-health-fortiagent')) await test.step('fsa09-07-configure-and-health-fortiagent', async () => {
        expect(hubLine(), `${HUB} is not installed: run fsa09-06 first`).toBeTruthy();
        if (!shouldRunStep('fsa09-06-install-from-hub-fortiagent')) await app.newChat();
        await app.send(promptFor(CHAPTER, '01b-install-from-content-hub', 2));
        await turn(allowOnly([[CONFIG_TOOLS, (i) => i.connector === HUB]]));
        await pollUntil(`${HUB} has a configuration`, () => (/\(\d+ configs?\)/.test(String(hubLine() ?? '')) ? true : null),
          { timeoutMs: 60_000, intervalMs: 5_000 });
        await shot(app, 'fsa09-07-configure-and-health-fortiagent');
      });
    } finally {
      await app.cleanup();
    }
  }, { launch: true, dismissUpdateNotice: true, log, rule: { log, read: 'allow' } }), { log });
  await finishFortiagent();
});
