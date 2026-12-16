// Chapter 9 - connectors: discover and run, build and deploy dad-joke, and install one from the Content Hub.
// API effect-checks use the fsr-agentic-toolkit (the same tools the agent calls); every agent step is driven in a real
// Claude Code TUI via docubot's real terminal and captured with capture.agent.
//
// Every agent step is a subscription spend (the Claude operator login): a run without DOCUBOT_SPEND_SUBSCRIPTION=1
// reports those steps "not run" with the reason. Built with chapter(): one test, steps in declaration order.
//   fsa09-03 -> 04 -> 05 share one agent conversation; fsa09-06 -> 07 share another. Run each pair together
//   (ONLY=<both ids>): a lone second half fails with a message that names its first half.
//
// Live-only (needs the box, the agent and its subscription). Verify one spec at a time through Playwright (never
// `docubot run`, which starts every spec):
//   DOCUBOT_TARGET=<repo> DOCUBOT_SPEND_SUBSCRIPTION=1 DOCUBOT_FSR_ENV_FILE=<repo>/.env.lab \
//   FSR_PYTHON=<python with the toolkit> DOCUBOT_MCP_CONFIG=<repo>/.agent-lab/.mcp.json \
//   PATH=<claude pin dir>:$PATH ENABLE_TOOL_SEARCH=false \
//   DOCUBOT_CLAUDE_ALLOW="mcp__fortisoar-lab__*,Bash,Edit,Write" \
//   node_modules/.bin/playwright test --config=<kit>/playwright.config.ts \
//   --tsconfig=<kit>/tsconfig.json <repo>/docubot/09-connectors/chapter.spec.ts
//
// The build turns scaffold files with shell commands: without Bash,Edit,Write pre-approved a plain agent turn stalls on a
// TUI permission dialog it can never answer. fsa09-08 is self-contained: without DOCUBOT_VT_API_KEY a dummy key exercises
// the env-reference path and the masked key field, and its Lab configuration is removed after.
import * as fs from 'fs';
import * as path from 'path';
import { anyStepSelected, chapter, env, expect, jsonField, pollUntil, promptFor, type StepCtx } from 'docubot';
import { connectorResultsCount, connectorDisplayLabel, fortisoar, fortisoarPolicy, openConnector, openConnectorTab, removeConnectorConfiguration, selectConfig, toolkit } from 'docubot/products/fortisoar';
import { claimBox, ownedDelete } from '../lib/owned';
import { AGENT_CWD, DADJOKE, laptopAgentReal } from '../lib/agentlab';
import { approvedTurn, approvedTurnOnce, snapFrom, startClaude, type Allowed, type ClaudeRun } from '../lib/approve';

// The Content Hub connector the install page names.
const HUB = 'whois-rdap';
const hubInstalled = (): boolean =>
  (toolkit('list_connectors', {}).connectors || []).some((l: string) => String(l).startsWith(`${HUB} `));

// The only shell commands the deploy step allows: the page's package command and a plain `ls`, as SEGMENTS the agent may
// join any which way (&&, ;) with the usual decorations (2>&1, a tail/head filter pipe stays inside the segment). This is
// the kit's segment mode (BuiltinRule.segments). Every escape lives in a String.raw piece on purpose: a plain template
// literal turns `\s` into `s` and `\|` into `|`, silently corrupting the shape.
// The read-only family on the connector folder (relative paths only, never / or ~ or ..): ls, cat, head, tail, wc, grep and
// find, with pipes between them and the usual 2>&1 / 2>/dev/null. A read never changes the folder; installing stays the
// package command.
const REL = String.raw`(?!/|~|\.\.)[\w./*-]+`;
const PIPE = String.raw`(?: \| (?:head|tail|wc|grep|sort|uniq|cat)(?: -[a-zA-Z]+| -\d+| -n \d+| '[^']*'| "[^"$\x60\\\\]*"| [\w.*-]+)*)*`;
// A look at the folder, in any shape the agent writes it: a read-only command (ls, cat, head, tail, wc, grep, find, file,
// stat, tree, tar listing) with any arguments that hold no redirect, variable, command substitution, or a path that leaves the
// folder (root, home or parent), and a find that never acts (-exec, -execdir, -ok, -delete, -fprint*). A cd into the lab or connector folder.
const SAFE_ARG = String.raw`(?:'[^']*'|"(?:[^"$\x60\\]|\\\|)*"|(?!/|~|\.\.)[^\s'"$\x60<>&|;()\\]+|\.\./\.claude/skills(?:/[\w.*-]+)*/?)`;   // the lab's own skills folder, read from the connector folder
const READ_LOOK = [
  String.raw`cd (?:/[\w./-]*/)?agent-lab(?:/${DADJOKE})?/?`,
  String.raw`(?:ls|cat|head|tail|wc|grep|file|stat|tree|which|tar t[vz]*f)(?: ${SAFE_ARG})*(?: 2>&1| 2>/dev/null)?`,
  String.raw`find(?![^|&;]*-(?:exec|execdir|ok|okdir|delete|fprint|fprintf|fls)\b)(?: ${SAFE_ARG})*(?: 2>&1| 2>/dev/null)?`,
  String.raw`(?:head|tail|wc|grep|sort|uniq)(?: ${SAFE_ARG})*`,
];

// The call that saves a connector's configuration: setup_connector (the toolkit's one configuration tool; its `confirm`
// argument is the approval). The hook denies any other tool that writes a configuration.
const configTools = (connector: string): Allowed[] => [{
  // setup_connector saves without a confirm argument (the client's own approval prompt is the gate): match the call, not the flag.
  tool: 'setup_connector', anyTarget: true, confirmGatesOtherAction: true, required: 'configure',
  check: (a) => (a.connector === connector ? undefined : `the configuration is not ${connector}`),
}];

type BuildAgent = Awaited<ReturnType<typeof laptopAgentReal>>;
const open = (ctx: StepCtx) => ctx.open(fortisoar, 'soar');
// The approval driver's Playwright page is the FortiSOAR session's (the same pattern the chapter 6 approval step uses).
const approvalPage = async (ctx: StepCtx) => (await open(ctx)).page;
const conndir = path.join(AGENT_CWD, DADJOKE);

// State one step leaves for the next, in the same conversation: the build agent (fsa09-03 -> 05) and the Content Hub agent
// (fsa09-06 -> 07). A step that needs one of them and finds none fails with the pairing it needs.
let buildAgent: BuildAgent | undefined;
let hubRun: ClaudeRun | undefined;

export default chapter('09-connectors', {
  devices: ['soar'],
  policy: fortisoarPolicy,
  stepTimeoutMs: 20 * 60_000,
  steps: {
    'fsa09-01-discover-connectors': {
      spend: 'subscription',
      run: async (ctx): Promise<void> => {
        // Page §1 has two captures: the agent discovering connectors in the TUI, and the Content Hub count that proves the
        // number the agent reported is real. API ground truth first: the live connector count the agent must match.
        const listed = toolkit('list_connectors', {});
        expect(listed.count).toBeGreaterThan(0);

        // TUI capture, driven by the page's OWN discover prompt (promptFor reads the first prompt fence).
        const agent = await laptopAgentReal(null);
        try {
          await agent.turn(promptFor('09-connectors', '01-explore-and-run', 1));
          await ctx.capture.agent('fsa09-01-discover-connectors', agent.real);
        } finally {
          agent.kill();
        }

        // UI proof: the Content Hub results count, highlighted.
        const soar = await open(ctx);
        const countEl = await connectorResultsCount(soar.page);
        await soar.shot('fsa09-01-discover-connectors-ui-count', { highlight: countEl });
      },
    },

    'fsa09-02-run-operation': {
      spend: 'subscription',
      run: async (ctx): Promise<void> => {
        // Page §2 is the agent running a harmless read-only operation and interpreting the result, captured in the TUI with
        // the page's own prompt.
        const agent = await laptopAgentReal(null);
        try {
          await agent.turn(promptFor('09-connectors', '01-explore-and-run', 2));
          await ctx.capture.agent('fsa09-02-run-operation', agent.real);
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
      },
    },

    // §1-§3 of the build page are one agent conversation: the agent scaffolds and implements the connector in its own
    // folder. This step scaffolds it and checks the scaffold holds the server configuration field.
    'fsa09-03-scaffold-connector': {
      spend: 'subscription',
      run: async (ctx): Promise<void> => {
        // The page's premise is a fresh build: no folder from a previous run, and no copy on the box (a same-version
        // replace-install can leave connector workers running the old code, so the health check reads stale).
        fs.rmSync(conndir, { recursive: true, force: true });
        ownedDelete('connector', DADJOKE);
        // The build works in the shell with pyfsr's connector commands (scaffold, package): pre-approve those, for this session only.
        const allowBefore = env.value('DOCUBOT_CLAUDE_ALLOW', '');
        process.env.DOCUBOT_CLAUDE_ALLOW = [allowBefore, 'Bash(pyfsr connector:*)', 'Edit', 'Write'].filter(Boolean).join(',');
        try {
          buildAgent = await laptopAgentReal(null, { rows: 220 });
        } finally {
          if (allowBefore === '') delete process.env.DOCUBOT_CLAUDE_ALLOW; else process.env.DOCUBOT_CLAUDE_ALLOW = allowBefore;
        }
        const agent = buildAgent;
        await agent.turn(promptFor('09-connectors', '02-build-a-connector', 1));
        await ctx.capture.agent('fsa09-03-scaffold-connector', agent.real);   // carried into fsa09-05 (its "this connector" prompt)
        // Effect-check: info.json and operations.py agree on get_joke.
        const info = JSON.parse(fs.readFileSync(path.join(conndir, 'info.json'), 'utf8'));
        expect(info.operations.map((o: { operation: string }) => o.operation)).toContain('get_joke');
        expect(fs.readFileSync(path.join(conndir, 'operations.py'), 'utf8')).toContain('get_joke');

        // The deploy prompt configures `server` (the page's wording, the scaffold template's field). The agent's edit can
        // rewire the code to another key, so hold the scaffold to the server field before deploy: if the edit broke the
        // linkage, the same agent repairs it (an off-camera turn; the pictured scaffold stays as captured).
        const opsSource = (): string => fs.readFileSync(path.join(conndir, 'operations.py'), 'utf8');
        const fieldIsServer = (): boolean =>
          (((JSON.parse(fs.readFileSync(path.join(conndir, 'info.json'), 'utf8')).configuration ?? {}).fields ?? []) as Array<{ name?: string }>)
            .some((f) => f.name === 'server');
        const fnBody = (name: string): string =>
          opsSource().match(new RegExp(`def ${name}\\b[\\s\\S]*?(?=\\ndef |$)`))?.[0] ?? '';
        // A handler reads the server field either itself or through the shared request helper, or through a chain of private
        // helpers (_get_json -> _server): follow `_name(` calls a few levels down.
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
        // The conversation stays open only while its next step is selected.
        if (!anyStepSelected(['fsa09-05-run-own-connector'])) { agent.kill(); buildAgent = undefined; }
      },
    },

    'fsa09-04-deploy-connector': {
      spend: 'subscription',
      run: async (ctx): Promise<void> => {
        // Works on the folder fsa09-03 built, in a fresh Claude session (the page's prompt names the folder). When fsa09-03 is
        // not in this selection, the folder is laid down from the committed build (fixtures/dad-joke, a copy of a known-good
        // scaffold): the build is not rerun, and the deploy is still the agent's own install.
        if (!fs.existsSync(path.join(conndir, 'info.json'))) {
          ownedDelete('connector', DADJOKE);
          fs.rmSync(conndir, { recursive: true, force: true });
          fs.cpSync(path.resolve(__dirname, 'fixtures', DADJOKE), conndir, { recursive: true });
        }
        const prompt = promptFor('09-connectors', '02-build-a-connector', 2);
        // Installing puts code on the box, so Claude's own prompt asks before install_connector and before each configuration
        // write. The install is ONE toolkit call on the connector folder; the shell may only look at the folder.
        const { held } = await approvedTurnOnce(await approvalPage(ctx), prompt, [
          {
            tool: 'install_connector', args: {}, anyTarget: true, required: true,
            check: (a) => (`${a.path ?? ''}`.replace(/\/+$/, '').endsWith(DADJOKE) ? undefined : `the install is not the ${DADJOKE} folder (path ${a.path ?? '-'}, name ${a.name ?? '-'})`),
          },
          ...configTools(DADJOKE),
        // rows 160: the turn's whole scrollback must fit below the prompt for the snapshot.
        ], { nudge: 'Yes, go ahead and install it.', keepCwd: true, bash: { segments: READ_LOOK }, rows: 160 });
        // The install writes the new files, but the box's long-lived integrations workers keep serving the previously imported
        // module. The supported SSH-free recycle is a republish; the configuration re-links to the republished connector a
        // moment later, so poll the healthcheck briefly. The install answers before the box lists the new connector: wait for it.
        await pollUntil(`${DADJOKE} is listed as installed`, () => (connectorDisplayLabel(DADJOKE) ? true : null),
          { timeoutMs: 120_000, intervalMs: 5_000, message: `the agent's install finished but ${DADJOKE} never showed as installed on the box` });
        claimBox('connector', DADJOKE);   // the install this run made (the reset above refused any other copy)
        toolkit('republish_connector', { connector: DADJOKE });
        await pollUntil('the republished connector healthchecks Available', () => (
          JSON.stringify(toolkit('healthcheck_connector', { connector: DADJOKE })).includes('Available') ? true : null
        ), { timeoutMs: 60_000, intervalMs: 5_000, message: 'the connector never healthchecked Available after the republish recycle' });
        const health = toolkit('healthcheck_connector', { connector: DADJOKE });
        expect(JSON.stringify(health)).toContain('Available');
        await ctx.capture.agent('fsa09-04-deploy-connector', held);
      },
    },

    'fsa09-05-run-own-connector': {
      spend: 'subscription',
      run: async (ctx): Promise<void> => {
        if (!buildAgent) throw new Error('fsa09-05 continues the fsa09-03 conversation: run fsa09-03 with it (ONLY=fsa09-03-scaffold-connector,fsa09-04-deploy-connector,fsa09-05-run-own-connector)');
        // Right after a reinstall, connector workers can keep serving the previous code for a few minutes. Wait until a run
        // answers with a joke (the page's own bar: "You are done when: a joke comes back"). The agent's code may return the
        // joke's id next to the text, so the shape is not pinned to one key.
        await pollUntil('the reinstalled connector serves the agent code', () => {
          const data = toolkit('run_connector_operation', { connector: DADJOKE, operation: 'get_joke', params: {} }).data;
          return jsonField(data, 'joke') ? data : null;
        }, { timeoutMs: 240_000, intervalMs: 10_000 });
        try {
          await buildAgent.turn(promptFor('09-connectors', '02-build-a-connector', 3));
          await ctx.capture.agent('fsa09-05-run-own-connector-joke', buildAgent.real);
        } finally {
          buildAgent.kill();   // this session's last consumer step
          buildAgent = undefined;
        }
        const out = toolkit('run_connector_operation', { connector: DADJOKE, operation: 'get_joke', params: {} });
        expect(JSON.stringify(out)).toContain('joke');

        // UI proof the agent's code is a real installed, healthy connector. The tile shows the label the agent chose in
        // info.json, so read it from the box instead of guessing.
        const soar = await open(ctx);
        const label = connectorDisplayLabel(DADJOKE);
        expect(label, `${DADJOKE} is not installed`).toBeTruthy();
        await openConnector(soar.page, label!);
        await soar.shot('fsa09-05-run-own-connector');
      },
    },

    // fsa09-06/-07 were manual (agent-driven Content Hub install). Driven in a real TUI here, with the box effect confirmed.
    'fsa09-06-install-from-hub': {
      spend: 'subscription',
      run: async (ctx): Promise<void> => {
        // The page's premise is that the box does not have this connector yet, so return the box to that state first.
        ownedDelete('connector', HUB);
        expect(hubInstalled(), `${HUB} is still installed after the reset`).toBe(false);
        const prompt = promptFor('09-connectors', '01b-install-from-content-hub', 1);
        // An agent may look around its folder first (ls, which, grep): reading only, so the read-only shapes are allowed.
        const run = hubRun = await startClaude(await approvalPage(ctx), { bash: { segments: READ_LOOK } });
        // Claude's own prompt asks before install_connector runs; only this connector, by name. The agent may preview first and
        // ask in chat, so a go-ahead reply is sent if the turn ends before the call.
        await approvedTurn(run, prompt, [{ tool: 'install_connector', args: { name: HUB }, required: true }], {
          nudge: 'Yes, go ahead and install the latest version.',
        });
        const held = await snapFrom(run, prompt);
        // Effect-check: the agent's install landed. The hub install is async on the appliance, so poll a short window.
        await pollUntil(`${HUB} installs after the hub install`, () => (hubInstalled() ? true : null), {
          timeoutMs: 100_000, intervalMs: 5_000,
          message: `${HUB} is not installed after the hub install (polled 100s)`,
        });
        claimBox('connector', HUB);
        await ctx.capture.agent('fsa09-06-install-from-hub', held);
        if (!anyStepSelected(['fsa09-07-configure-and-health'])) { run.session.kill(); hubRun = undefined; }
      },
    },

    'fsa09-07-configure-and-health': {
      spend: 'subscription',
      run: async (ctx): Promise<void> => {
        // The page's second prompt continues the install conversation ("this connector"), so it goes to the same agent session.
        if (!hubRun) throw new Error('fsa09-07 continues the fsa09-06 conversation: run fsa09-06 with it (ONLY=fsa09-06-install-from-hub,fsa09-07-configure-and-health)');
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
        // Effect-check: the hub connector now has a configuration (polled; the connector list can lag the agent's save).
        await pollUntil(`${HUB} has a configuration`, () => {
          const line = String((toolkit('list_connectors', {}).connectors || []).find((x: string) => String(x).startsWith(`${HUB} `)) || '');
          return /\(\d+ configs?\)/.test(line) ? line : null;
        }, { timeoutMs: 60_000, intervalMs: 5_000, message: `${HUB} has no configuration after the agent's save (polled 60s)` });
        await ctx.capture.agent('fsa09-07-configure-and-health', held);

        // After: the connector in FortiSOAR, with the configuration the agent saved.
        const soar = await open(ctx);
        const hubLabel = connectorDisplayLabel(HUB);
        expect(hubLabel, `${HUB} is not installed`).toBeTruthy();
        await openConnector(soar.page, hubLabel!);
        await openConnectorTab(soar.page, 'Configurations');
        await soar.shot('fsa09-07b-whois-configured');
      },
    },

    'fsa09-08-configure-safely': {
      spend: 'subscription',
      run: async (ctx): Promise<void> => {
        // The page's premise is a real key in the server's env, referenced by name. With DOCUBOT_VT_API_KEY set the run is a
        // full pass (healthcheck Available). Without it a dummy key still exercises the reference path and the masked key field;
        // the healthcheck expectation then does not apply (the dummy is rejected).
        const realKey = env.value('DOCUBOT_VT_API_KEY', '');
        const key = realKey || 'lab-dummy-key-not-a-secret';
        const prompt = promptFor('09-connectors', '01c-configure-without-sharing-secrets', 1);
        // setup_connector is the page's one tool for credentials (a secret goes in as an env reference, never a value); its
        // check_only, write and install-if-missing calls each ask. Any other tool that writes a configuration is denied.
        const { held, plain: screen } = await approvedTurnOnce(await approvalPage(ctx), prompt, [
          {
            tool: 'setup_connector', args: { connector: 'virustotal' }, anyTarget: true, confirmGatesOtherAction: true, required: true,
            check: (a) => (JSON.stringify(a).includes(key) ? 'the call carries the key itself, not an env reference' : undefined),
          },
          { tool: 'install_connector', args: {}, anyTarget: true, check: (a) => (a.name === 'virustotal' ? undefined : 'the install is not virustotal') },
        ], { nudge: 'Yes, go ahead and install it if it is missing.', mcpEnv: { FSR_SECRET_VIRUSTOTAL__API_KEY: key } });
        // The point of the page: the key never reaches the chat.
        expect(screen.includes(key), 'the API key appeared on the agent screen').toBe(false);
        expect(screen).toMatch(/FSR_SECRET_VIRUSTOTAL__API_KEY/);
        if (realKey) {
          const health = toolkit('healthcheck_connector', { connector: 'virustotal', config: 'Lab' });
          expect(JSON.stringify(health)).toContain('Available');
        }
        await ctx.capture.agent('fsa09-08-configure-safely', held);
        // UI proof: the saved Lab configuration shows its API key as a masked password.
        const soar = await open(ctx);
        await openConnector(soar.page, 'VirusTotal');
        await openConnectorTab(soar.page, 'Configurations');
        expect(await selectConfig(soar.page, 'Lab'), 'the Lab configuration did not load').toBe(true);
        // The API key is write-only: the form shows a "Set API Key" link, never the value.
        const keyField = soar.page.getByRole('link', { name: 'Set API Key' }).first();
        await expect(keyField).toBeVisible({ timeout: 20_000 });
        await soar.shot('fsa09-08-configure-safely-masked-key', { highlight: keyField });
        // A dummy-key run leaves no configuration behind: remove the Lab config it wrote.
        if (!realKey) {
          await removeConnectorConfiguration(soar.page);
          console.log('[ch09] fsa09-08: removed the dummy-key Lab configuration');
        }
      },
    },
  },
});
