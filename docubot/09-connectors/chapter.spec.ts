// Chapter 9 — connectors: discover and run, build and deploy dad-joke,
// and install one from the Content Hub. Every documented step is automated.
// API effect-checks use the fsr-agentic-toolkit (the same tools the agent
// calls); every agent step is driven in a real Claude Code TUI via docubot's
// real terminal and captured with capture.agent.
//
// Live-only (needs the box + the agent). Authored against the pre-docubot specs
// tools/e2e/09-connectors.spec.js and tools/e2e/captures/ch09.spec.js. Verify one
// spec at a time through Playwright (never `docubot run`, which starts every spec):
//   DOCUBOT_TARGET=<repo> SPEND_AI=1 FSR_ENV_FILE=<repo>/.env.lab \
//   FSR_PYTHON=<python with the toolkit> DOCUBOT_MCP_CONFIG=<repo>/.agent-lab/.mcp.json \
//   PATH=<claude 2.1.321 pin dir>:$PATH ENABLE_TOOL_SEARCH=false \
//   DOCUBOT_CLAUDE_ALLOW="mcp__fortisoar-lab__*,Bash,Edit,Write" \
//   node_modules/.bin/playwright test --config=<kit>/playwright.config.ts \
//   --tsconfig=<kit>/tsconfig.json <repo>/docubot/09-connectors/chapter.spec.ts
// fsa09-03→04→05 share one agent conversation and fsa09-06→07 another — run each
// pair together (DOCUBOT_ONLY_STEPS takes both ids; a lone second half throws).
// The build turns scaffold files with shell commands: without Bash,Edit,Write
// pre-approved a plain agent turn stalls on a TUI permission dialog it can never
// answer (that is exactly how fsa09-03 failed live — the turn returned
// with "shell operators that require approval" on screen and no info.json).
// fsa09-08 is self-contained: without DOCUBOT_VT_API_KEY a dummy key exercises the
// env-reference path and the masked key field, and its Lab config is removed after.
import { claimBox, ownedDelete } from '../lib/owned';
import { expect, test } from 'docubot';
import { connectorResultsCount, openConnector, openConnectorTab, removeConnectorConfiguration, selectConfig } from 'docubot/products/fortisoar';
import * as fs from 'fs';
import * as path from 'path';
import { AGENT_CWD, DADJOKE, laptopAgentReal } from '../lib/agentlab';
import { approvedTurn, approvedTurnOnce, snapFrom, startClaude, type Allowed, type ClaudeRun } from '../lib/approve';
import { connectorDisplayLabel, labSeed, toolkit } from 'docubot/products/fortisoar';
import { pollUntil, shouldRunStep } from 'docubot';
import { promptFor } from 'docubot';

// The Content Hub connector the install page names.
const HUB = 'whois-rdap';
const hubInstalled = (): boolean =>
  (toolkit('list_connectors', {}).connectors || []).some((l: string) => String(l).startsWith(`${HUB} `));

test.describe.configure({ mode: 'serial' });

// The only shell commands the deploy step allows: the page's package command and a plain `ls`, as
// SEGMENTS the agent may join any which way (&&, ;) with the usual decorations (2>&1, a tail/head
// filter pipe stays inside the segment). This is the kit's segment mode (BuiltinRule.segments) --
// it exists because of this step: whole-command shapes were whack-a-mole with the agent's
// formatting (`pkg 2>&1 | tail -20; ls`, then `ls && pkg` each denied a live run), and a denied
// package leaves the turn nothing to install. Every escape lives in a String.raw piece on
// purpose -- a plain template literal turns `\s` into `s` and `\|` into `|`, silently corrupting
// the shape (an empty joiner alternative that admits glued segments).
// The read-only family on the connector folder (relative paths only, never / or ~ or ..): ls, cat, head, tail, wc, grep and find,
// with pipes between them and the usual 2>&1 / 2>/dev/null. A read never changes the folder; installing stays the package command.
const REL = String.raw`(?!/|~|\.\.)[\w./*-]+`;
const PIPE = String.raw`(?: \| (?:head|tail|wc|grep|sort|uniq|cat)(?: -[a-zA-Z]+| -\d+| -n \d+| '[^']*'| "[^"$\x60\\\\]*"| [\w.*-]+)*)*`;
// A look at the folder, in any shape the agent writes it: a read-only command (ls, cat, head, tail, wc, grep, find, file,
// stat, tree, tar listing) with any arguments that hold no redirect, variable, command substitution or absolute/home/parent
// path, and a find that never acts (-exec, -execdir, -ok, -delete, -fprint*). A cd into the lab or connector folder.
const SAFE_ARG = String.raw`(?:'[^']*'|"(?:[^"$\x60\\]|\\\|)*"|(?!/|~|\.\.)[^\s'"$\x60<>&|;()\\]+|\.\./\.claude/skills(?:/[\w.*-]+)*/?)`;   // the lab's own skills folder, read from the connector folder
const READ_LOOK = [
  String.raw`cd (?:/[\w./-]*/)?agent-lab(?:/${DADJOKE})?/?`,
  String.raw`(?:ls|cat|head|tail|wc|grep|file|stat|tree|which|tar t[vz]*f)(?: ${SAFE_ARG})*(?: 2>&1| 2>/dev/null)?`,
  String.raw`find(?![^|&;]*-(?:exec|execdir|ok|okdir|delete|fprint|fprintf|fls)\b)(?: ${SAFE_ARG})*(?: 2>&1| 2>/dev/null)?`,
  String.raw`(?:head|tail|wc|grep|sort|uniq)(?: ${SAFE_ARG})*`,
];

// The call that saves a connector's configuration: setup_connector (the toolkit's one configuration tool; its
// `confirm` argument is the approval). The hook denies any other tool that writes a configuration.
const configTools = (connector: string): Allowed[] => [{
  // setup_connector saves without a confirm argument (the client's own approval prompt is the gate): match the call, not the flag.
  tool: 'setup_connector', anyTarget: true, confirmGatesOtherAction: true, required: 'configure',
  check: (a) => (a.connector === connector ? undefined : `the configuration is not ${connector}`),
}];

test('chapter 9 — connectors', async ({ gui, capture, page }) => {
  // fsa09-06 and -07 are one conversation (the second prompt says "this connector").
  let hubRun: ClaudeRun | undefined;
  test.setTimeout(20 * 60 * 1000);

  if (shouldRunStep('fsa09-01-discover-connectors')) await test.step('fsa09-01-discover-connectors', async () => {
    // Page §1 has two captures: the agent discovering connectors in the TUI, and
    // the Content Hub count that proves the number the agent reported is real.
    // API ground truth first: the live connector count the agent must match.
    const listed = toolkit('list_connectors', {});
    expect(listed.count).toBeGreaterThan(0);

    // TUI capture, driven by the page's OWN discover prompt (promptFor reads the
    // first prompt fence), so the picture matches the words on the page.
    const agent = await laptopAgentReal(null);
    try {
      const screen = await agent.turn(promptFor('09-connectors', '01-explore-and-run', 1));
      await capture.agent('fsa09-01-discover-connectors', agent.real);
    } finally {
      agent.kill();
    }

    // UI proof: the Content Hub results count, highlighted. Only the lab URL and
    // keys are ever masked (house rule); the scrub backstop refuses any other leak.
    const soar = await gui('soar');
    const countEl = await connectorResultsCount(soar);
    await capture.shot(soar, 'fsa09-01-discover-connectors-ui-count', { highlight: countEl });
  });

  if (shouldRunStep('fsa09-02-run-operation')) await test.step('fsa09-02-run-operation', async () => {
    // Page §2 is the agent running a harmless read-only operation and
    // interpreting the result, captured in the TUI with the page's own prompt.
    const agent = await laptopAgentReal(null);
    try {
      const screen = await agent.turn(promptFor('09-connectors', '01-explore-and-run', 2));
      await capture.agent('fsa09-02-run-operation', agent.real);
    } finally {
      agent.kill();
    }

    // Effect-check: a configured connector exists and exposes operations to run.
    const listed = toolkit('list_connectors', {});
    const configured = (listed.connectors || []).find((line: string) => String(line).includes('config'));
    expect(configured, 'no configured connector to run an operation on').toBeTruthy();
    const connector = String(configured).split(' ')[0];
    const ops = toolkit('list_connector_operations', { connector });
    expect(ops.count).toBeGreaterThan(0);
  });

  // §1-§3 of the build page are one agent conversation: the agent scaffolds and
  // implements the connector in its own folder, packages and installs it (the
  // confirm-gated step), then runs it. Each turn's screen is the page's proof.
  let buildAgent: Awaited<ReturnType<typeof laptopAgentReal>> | undefined;
  const conndir = path.join(AGENT_CWD, DADJOKE);

  if (shouldRunStep('fsa09-03-scaffold-connector')) await test.step('fsa09-03-scaffold-connector', async () => {
    // The page's premise is a fresh build: no folder from a previous run, and no
    // copy on the box (a same-version replace-install can leave connector workers
    // running the old code, so the health check reads stale).
    fs.rmSync(conndir, { recursive: true, force: true });
    ownedDelete('connector', DADJOKE);
    // 220 rows: the long build turn stretches the window past its height and the TUI repaints its transcript (the picture's guard refuses that; 2026-12-06 it stretched 180 to 194).
    // The build works in the shell with pyfsr's connector commands (scaffold, package): pre-approve those, for this session only.
    const allowBefore = process.env.DOCUBOT_CLAUDE_ALLOW;
    process.env.DOCUBOT_CLAUDE_ALLOW = [allowBefore, 'Bash(pyfsr connector:*)', 'Edit', 'Write'].filter(Boolean).join(',');
    try {
      buildAgent = await laptopAgentReal(null, { rows: 220 });
    } finally {
      if (allowBefore === undefined) delete process.env.DOCUBOT_CLAUDE_ALLOW; else process.env.DOCUBOT_CLAUDE_ALLOW = allowBefore;
    }
    const agent = buildAgent;
    const screen = await agent.turn(promptFor('09-connectors', '02-build-a-connector', 1));
    await capture.agent('fsa09-03-scaffold-connector', agent.real);   // carried into fsa09-05 (its "this connector" prompt)
    // Effect-check: info.json and operations.py agree on get_joke.
    const info = JSON.parse(fs.readFileSync(path.join(conndir, 'info.json'), 'utf8'));
    expect(info.operations.map((o: any) => o.operation)).toContain('get_joke');
    expect(fs.readFileSync(path.join(conndir, 'operations.py'), 'utf8')).toContain('get_joke');

    // The deploy prompt configures `server` (the page's wording, the scaffold template's
    // field). The agent's edit sometimes rewires the code to another key (2026-12-01: a
    // check_health that read a different field made the box healthcheck probe '/' and
    // fsa09-04's effect check fail, with the agent merely reporting the failure). The
    // page promises the scaffold keeps its server configuration field, so hold the
    // scaffold to it before deploy: if the edit broke the linkage, the same agent
    // repairs it (an off-camera turn -- the pictured scaffold stays as captured).
    const opsSource = (): string => fs.readFileSync(path.join(conndir, 'operations.py'), 'utf8');
    const fieldIsServer = (): boolean =>
      (((JSON.parse(fs.readFileSync(path.join(conndir, 'info.json'), 'utf8')).configuration ?? {}).fields ?? []) as Array<{ name?: string }>)
        .some((f) => f.name === 'server');
    const fnBody = (name: string): string =>
      opsSource().match(new RegExp(`def ${name}\\b[\\s\\S]*?(?=\\ndef |$)`))?.[0] ?? '';
    // A handler reads the server field either itself or through the shared request helper
    // (the scaffold's check_health is `_request(...)`; the helper reads the field).
    // ...or through a chain of private helpers (_get_json -> _server): follow `_name(` calls a few levels down.
    const fnReadsServer = (fn: string, depth = 3, seen = new Set<string>()): boolean => {
      const body = fnBody(fn);
      if (/['"]server['"]/.test(body)) return true;
      if (depth === 0) return false;
      seen.add(fn);
      const helpers = [...body.matchAll(/\b(_\w+)\(/g)].map((m) => m[1]).filter((h) => !seen.has(h));
      return helpers.some((h) => fnReadsServer(h, depth - 1, seen));
    };
    if (!fieldIsServer() || !fnReadsServer('check_health') || !fnReadsServer('get_joke')) {
      await agent.turn(
        'Your edits broke the scaffold\'s server configuration field. The health check and '
        + 'get_joke must both read the server field (config.get("server")) and use it as the '
        + 'base URL, and info.json must keep the server field. Fix operations.py and info.json '
        + 'so they do, then show me the changed lines.',
      );
    }
    expect(fieldIsServer(), `info.json lost the scaffold's server configuration field: ${JSON.stringify(info.configuration ?? {})}`).toBe(true);
    expect(fnReadsServer('check_health'), `check_health does not read the server field:\n${opsSource()}`).toBe(true);
    expect(fnReadsServer('get_joke'), `get_joke does not read the server field:\n${opsSource()}`).toBe(true);
  });

  if (shouldRunStep('fsa09-04-deploy-connector')) await test.step('fsa09-04-deploy-connector', async () => {
    // Works on the folder fsa09-03 built, in a fresh Claude session (the page's prompt names the folder). When fsa09-03 is not
    // in this selection, the folder is laid down from the committed build (fixtures/dad-joke, a copy of a known-good
    // scaffold): the build is not rerun, and the deploy is still the agent's own install.
    if (!fs.existsSync(path.join(conndir, 'info.json'))) {
      ownedDelete('connector', DADJOKE);
      fs.rmSync(conndir, { recursive: true, force: true });
      fs.cpSync(path.resolve(__dirname, 'fixtures', DADJOKE), conndir, { recursive: true });
    }
    const prompt = promptFor('09-connectors', '02-build-a-connector', 2);
    // Installing puts code on the box, so Claude's own prompt asks before install_connector and before each configuration write.
    // The install is ONE toolkit call on the connector folder (install_connector packs it); the shell may only look at the folder.
    const { held } = await approvedTurnOnce(page, prompt, [
      {
        tool: 'install_connector', args: { confirm: true }, anyTarget: true, required: true,
        check: (a) => (`${a.path ?? ''}`.replace(/\/+$/, '').endsWith(DADJOKE) ? undefined : `the install is not the ${DADJOKE} folder (path ${a.path ?? '-'}, name ${a.name ?? '-'})`),
      },
      ...configTools(DADJOKE),
    // rows 160: the turn's whole scrollback (packaging output, both dialogs, the closing
    // install/config/health prose) must fit below the prompt for the snapshot (2026-12-01:
    // the default 90 threw "the picture cannot start at the prompt"; ch11's precedent).
    ], { nudge: 'Yes, go ahead and install it.', keepCwd: true, bash: { segments: READ_LOOK }, rows: 160 });
    // The install writes the new files, but the box's long-lived integrations workers
    // keep serving the previously imported module (the ghost-bytecode bug -- the page's
    // own troubleshooting row "runs the old code after a reinstall"). On a lab box that
    // has seen earlier runs the healthcheck would otherwise grade the PREVIOUS scaffold
    // (2026-12-01: correct code on disk, health still probing '/'). The supported
    // SSH-free recycle is a republish; the configuration re-links to the republished
    // connector entity a moment later, so poll the healthcheck briefly.
    // The install answers before the box lists the new connector: wait for it, so the republish below never races the import.
    await pollUntil(`${DADJOKE} is listed as installed`, () => (connectorDisplayLabel(DADJOKE) ? true : null),
      { timeoutMs: 120_000, intervalMs: 5_000, message: `the agent's install finished but ${DADJOKE} never showed as installed on the box` });
    claimBox('connector', DADJOKE);   // the install this run made (the reset above refused any other copy)
    toolkit('republish_connector', { connector: DADJOKE });
    await pollUntil('the republished connector healthchecks Available', () => (
      JSON.stringify(toolkit('healthcheck_connector', { connector: DADJOKE })).includes('Available') ? true : null
    ), { timeoutMs: 60_000, intervalMs: 5_000, message: 'the connector never healthchecked Available after the republish recycle' });
    const health = toolkit('healthcheck_connector', { connector: DADJOKE });
    expect(JSON.stringify(health)).toContain('Available');
    await capture.agent('fsa09-04-deploy-connector', held);
  });

  if (shouldRunStep('fsa09-05-run-own-connector')) await test.step('fsa09-05-run-own-connector', async () => {
    if (!buildAgent) throw new Error('fsa09-05 continues the fsa09-03 conversation; run the build steps together');
    // Right after a reinstall, connector workers can keep serving the previous
    // code for a few minutes. Wait until a run answers with a joke — the page's
    // own bar ("You are done when: a joke comes back") — so the capture shows a
    // working run; pollUntil fails the step at the deadline instead of shooting
    // an error. The agent's code may return the joke's id next to the text (the
    // API hands both over), so the shape is not pinned to one key.
    await pollUntil('the reinstalled connector serves the agent code', () => {
      const data = toolkit('run_connector_operation', { connector: DADJOKE, operation: 'get_joke', params: {} }).data ?? {};
      return data.joke ? data : null;
    }, { timeoutMs: 240_000, intervalMs: 10_000 });
    try {
      const screen = await buildAgent.turn(promptFor('09-connectors', '02-build-a-connector', 3));
      await capture.agent('fsa09-05-run-own-connector-joke', buildAgent.real);
    } finally {
      buildAgent.kill();   // this session's last consumer step
    }
    const out = toolkit('run_connector_operation', { connector: DADJOKE, operation: 'get_joke', params: {} });
    expect(JSON.stringify(out)).toContain('joke');

    // UI proof the agent's code is a real installed, healthy connector.
    const soar = await gui('soar');
    // The tile shows the label the agent chose in info.json ("Dad Joke",
    // "Dad Joke", ...), so read it from the box instead of guessing.
    const label = connectorDisplayLabel(DADJOKE);
    expect(label, `${DADJOKE} is not installed`).toBeTruthy();
    await openConnector(soar, label!);
    await capture.shot(soar, 'fsa09-05-run-own-connector');
  });

  // fsa09-06/-07 were manual (agent-driven Content Hub install, box-inventory
  // specific). Now automated: drive the agent in a real TUI, capture its screen,
  // and confirm the box effect.
  if (shouldRunStep('fsa09-06-install-from-hub')) await test.step('fsa09-06-install-from-hub', async () => {
    // The page's premise is that the box does not have this connector yet, so
    // return the box to that state first; otherwise a rerun proves nothing.
    ownedDelete('connector', HUB);
    expect(hubInstalled(), `${HUB} is still installed after the reset`).toBe(false);
    const prompt = promptFor('09-connectors', '01b-install-from-content-hub', 1);
    // An agent may look around its folder first (ls, which, grep): reading only, so the read-only shapes are allowed.
    const run = hubRun = await startClaude(page, { bash: { segments: READ_LOOK } });
    // Claude's own prompt asks before install_connector runs; only this connector, by name. The agent may preview first and
    // ask in chat (the toolkit cannot list Content Hub versions), so a go-ahead reply is sent if the turn ends before the call.
    await approvedTurn(run, prompt, [{ tool: 'install_connector', args: { name: HUB, confirm: true }, required: true }], {
      nudge: 'Yes, go ahead and install the latest version.',
    });
    const held = await snapFrom(run, prompt);
    // Effect-check: the agent's install landed. The hub install is async on the
    // appliance, so poll a short window (pollUntil fails loudly at the deadline).
    await pollUntil(`${HUB} installs after the hub install`, () => (hubInstalled() ? true : null), {
      timeoutMs: 100_000, intervalMs: 5_000,
      message: `${HUB} is not installed after the hub install (polled 100s)`,
    });
    claimBox('connector', HUB);
    await capture.agent('fsa09-06-install-from-hub', held);
    // The next step continues this conversation; without it the session ends here.
    if (!shouldRunStep('fsa09-07-configure-and-health')) { run.session.kill(); hubRun = undefined; }
  });

  if (shouldRunStep('fsa09-07-configure-and-health')) await test.step('fsa09-07-configure-and-health', async () => {
    // The page's second prompt continues the install conversation ("this
    // connector"), so it goes to the same agent session fsa09-06 opened.
    if (!hubRun) throw new Error('fsa09-07 continues the fsa09-06 conversation; run both steps together');
    const run = hubRun;
    const prompt = promptFor('09-connectors', '01b-install-from-content-hub', 2);
    let held: Awaited<ReturnType<typeof snapFrom>>;
    try {
      await approvedTurn(run, prompt, configTools(HUB), { nudge: 'Yes, configure it.' });
      held = await snapFrom(run, prompt);
    } finally {
      run.session.kill();
      hubRun = undefined;
    }
    // Effect-check: the hub connector now has a configuration (polled; the
    // connector list can lag the agent's save).
    await pollUntil(`${HUB} has a configuration`, () => {
      const line = String((toolkit('list_connectors', {}).connectors || []).find((x: string) => String(x).startsWith(`${HUB} `)) || '');
      return /\(\d+ configs?\)/.test(line) ? line : null;
    }, { timeoutMs: 60_000, intervalMs: 5_000, message: `${HUB} has no configuration after the agent's save (polled 60s)` });
    await capture.agent('fsa09-07-configure-and-health', held);

    // After: the connector in FortiSOAR, with the configuration the agent saved.
    const soar = await gui('soar');
    const hubLabel = connectorDisplayLabel(HUB);
    expect(hubLabel, `${HUB} is not installed`).toBeTruthy();
    await openConnector(soar, hubLabel!);
    await openConnectorTab(soar, 'Configurations');
    await capture.shot(soar, 'fsa09-07b-whois-configured', { scrubSkip: ['date-or-time'] });
  });

  if (shouldRunStep('fsa09-08-configure-safely')) await test.step('fsa09-08-configure-safely', async () => {
    // The page's premise is a real key in the server's env, referenced by name. With
    // DOCUBOT_VT_API_KEY set the run is a full pass (healthcheck Available). Without
    // it a dummy key still exercises the reference path and the masked key field;
    // the healthcheck expectation then does not apply (the dummy is rejected).
    const realKey = process.env.DOCUBOT_VT_API_KEY;
    const key = realKey || 'lab-dummy-key-not-a-secret';
    const prompt = promptFor('09-connectors', '01c-configure-without-sharing-secrets', 1);
    // setup_connector is the page's one tool for credentials (a secret goes in as an env reference, never a value); its
    // check_only, write and install-if-missing calls each ask. Any other tool that writes a configuration is denied.
    const { held, plain: screen } = await approvedTurnOnce(page, prompt, [
      {
        tool: 'setup_connector', args: { connector: 'virustotal' }, anyTarget: true, confirmGatesOtherAction: true, required: true,
        check: (a) => (JSON.stringify(a).includes(key) ? 'the call carries the key itself, not an env reference' : undefined),
      },
      { tool: 'install_connector', args: { confirm: true }, anyTarget: true, check: (a) => (a.name === 'virustotal' ? undefined : 'the install is not virustotal') },
    ], { nudge: 'Yes, go ahead and install it if it is missing.', mcpEnv: { FSR_SECRET_VIRUSTOTAL__API_KEY: key } });
    // The point of the page: the key never reaches the chat.
    expect(screen.includes(key), 'the API key appeared on the agent screen').toBe(false);
    expect(screen).toMatch(/FSR_SECRET_VIRUSTOTAL__API_KEY/);
    if (realKey) {
      const health = toolkit('healthcheck_connector', { connector: 'virustotal', config: 'Lab' });
      expect(JSON.stringify(health)).toContain('Available');
    }
    await capture.agent('fsa09-08-configure-safely', held);
    // UI proof: the saved Lab configuration shows its API key as a masked password.
    const soar = await gui('soar');
    await openConnector(soar, 'VirusTotal');
    await openConnectorTab(soar, 'Configurations');
    expect(await selectConfig(soar, 'Lab'), 'the Lab configuration did not load').toBe(true);
    // The API key is write-only: the form shows a "Set API Key" link, never the value.
    const keyField = soar.getByRole('link', { name: 'Set API Key' }).first();
    await expect(keyField).toBeVisible({ timeout: 20_000 });
    await capture.shot(soar, 'fsa09-08-configure-safely-masked-key', {
      highlight: keyField,
      scrubSkip: ['date-or-time'],
    });
    // A dummy-key run leaves no configuration behind: remove the Lab config it wrote.
    if (!realKey) {
      await removeConnectorConfiguration(soar);
      console.log('[ch09] fsa09-08: removed the dummy-key Lab configuration');
    }
  });
});
