// Chapter 9, FortiAgent tabs: the page prompts that run through the toolkit alone (discover, run an operation, install from
// the Content Hub, configure), driven in the FortiAgent desktop app with the same effect checks as chapter.spec.ts.
// The build-a-connector steps (fsa09-03..05) share one chat: FortiAgent works in that chat's own scratch folder, and each
// shell command is its own card, approved only for pyfsr and writes inside dad-joke (shellOk). fsa09-08 sets the page's
// secret on the server entry (mcp update --env) and unsets it after.
//
// Setup is lib/fortiagent-page.ts; writes are approved only when they are the step's own (allowOnly).
//   DOCUBOT_TARGET=<repo>  DOCUBOT_PYTHON=<repo>/.page-venv/bin/python DOCUBOT_FSR_ENV_FILE=<repo>/.env.lab \
//   DOCUBOT_ONLY_STEPS=fsa09-01-discover-connectors-fortiagent node_modules/.bin/playwright test --config=<kit>/playwright.config.ts \
//   <repo>/docubot/09-connectors/fortiagent.spec.ts
import { claimBox, ownedDelete } from '../lib/owned';
import { env, expect, jsonField, jsonObjects, jsonString, test, shouldRunStep, promptFor, pollUntil, type JsonObject } from 'docubot';
import fs from 'node:fs';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { FortiagentApp, newestChat, withFortiagentApp } from 'docubot/agents';
import { labSeed, toolkit } from 'docubot/products/fortisoar';
import { allowOnly, fortiagentShot, prepareFortiagent, recommended, stamp, text, enterPictureSpace } from '../lib/fortiagent-page';

const CHAPTER = '09-connectors';
const HUB = 'whois-rdap';
// docubot-chain: fsa09-03-scaffold-connector-fortiagent,fsa09-04-deploy-connector-fortiagent,fsa09-05-run-own-connector-fortiagent
const IDS = ['fsa09-01-discover-connectors-fortiagent', 'fsa09-02-run-operation-fortiagent',
  'fsa09-03-scaffold-connector-fortiagent', 'fsa09-04-deploy-connector-fortiagent', 'fsa09-05-run-own-connector-fortiagent',
  'fsa09-06-install-from-hub-fortiagent', 'fsa09-07-configure-and-health-fortiagent', 'fsa09-08-configure-safely-fortiagent'];
const FA_BIN = process.env.FORTIAGENT_BIN || '/Applications/FortiAgent.app/Contents/Resources/bin/fortiagent';
// fsa09-08: the page puts the key in the server's Environment variables. A dummy unless DOCUBOT_VT_API_KEY is set.
const VT_ENV = 'FSR_SECRET_VIRUSTOTAL__API_KEY';
// FortiAgent 1.0.2 keeps a command server's process across `mcp update --env` ("applies to chats started from now" holds only
// for a new process). Stop the toolkit process the engine started for the lab server (the page venv's binary, `mcp` mode) so the
// engine starts a fresh one with the new environment on the next chat.
function restartLabServer(): void {
  const bin = path.join(path.dirname(process.env.DOCUBOT_PYTHON || ''), 'fsr-agentic-toolkit');
  const ps = spawnSync('pgrep', ['-f', `${bin} mcp`], { encoding: 'utf8' });
  for (const pid of ps.stdout.split('\n').filter(Boolean)) spawnSync('kill', [pid]);
}
const log = stamp('fsa09-fortiagent');
const connectorLines = (): string[] => toolkit('list_connectors', {}).connectors || [];
const hubLine = () => connectorLines().find((l) => String(l).startsWith(`${HUB} `));
// A read-shaped operation, or the page's fallback (code snippet / utilities evaluating 2+2). Anything else is declined.
const READ_OP = /^(get|list|search|lookup|check|query|fetch|describe|find|whois|resolve|ping|test|health)/i;
const harmless = (i: JsonObject) => READ_OP.test(String(i.operation ?? '')) || /code[-_]?snippet|utilit/i.test(String(i.connector ?? ''));
const DADJOKE = 'dad-joke';
// FortiAgent keeps a chat's files in its own scratch folder (one per chat), so the build page's three prompts share ONE chat.
const sessionDir = (id: string) => path.join(os.homedir(), 'Library', 'Application Support', 'ftnt-ai-agent-harness', 'sessions', id);
// Shell cards: every segment (split on && or ;) must be the page's own pyfsr command, a cd, or a read-only look: help, which,
// ls/cat/head/diff/wc, git status/diff. A segment may end in 2>&1 and pipe into head/tail only. Seen live: a declined
// `which pyfsr; pyfsr --help 2>&1 | head -50` sent the agent to the toolkit's own scaffold (field base_url, not the page's server).
// One argument: a bare word or a quoted string (the agent passes --description "..."); `$`, backticks and newlines are refused
// for the whole command, and ; | & > inside quotes are ignored by the splitter only because quoted text is blanked first.
const ARG = String.raw`(?: (?:[\w./=~*:,+-]+|"[^"]*"|'[^']*'))`;
const SHELL_SEGMENT = [
  new RegExp(`^pyfsr connector (scaffold|package) ${DADJOKE}${ARG}*$`),
  /^pyfsr( [a-z-]+)* (--help|-h)$/,
  /^pyfsr --version$/,
  /^pwd$/,
  // A separator or label between outputs (`echo ---`, `echo "=== operations.py ==="`): plain text only ($ and ` are refused above).
  /^echo( (?:[\w=.:\/-]+|"x*"|'x*'))*$/,
  // Writes that stay inside the chat's scratch folder: plain relative paths only (no /, ~ or ..), the page's connector folder.
  new RegExp(`^printf ('[^']*'|"[^"]*") > ${DADJOKE}/[\\w.-]+$`),
  /^mkdir -p (?!.*\.\.)[\w.-]+(\/[\w.-]+)*$/,
  /^cp( -[a-zA-Z]+)?( (?!.*\.\.)[\w.-]+(\/[\w.-]+)*\/?){2,}$/,
  // A backup copy of the scaffold's files into /tmp (the agent keeps the originals to diff against): a file, never a folder.
  /^cp( (?!.*\.\.)[\w.-]+(\/[\w.-]+)*)+ \/tmp\/[\w.-]+$/,
  /^(which|command -v|type) [\w-]+$/,
  // A read-only search, anywhere: find with tests only, never an action (-exec, -delete, -ok, -fprint, -fls).
  /^find(?!.*(?:^|\s)-(?:exec|execdir|delete|ok|okdir|fprint0?|fprintf|fls)\b)( (?:[\w./~*-]+|"[^"]*"|'[^']*'|!|\\?[()]))+$/,
  /^cd( ["']?[\w ./~-]+["']?)?$/,
  /^(ls|cat|head|tail|diff|wc)( -[a-zA-Z0-9]+)*( ["']?[\w ./~*-]+["']?)*$/,
  /^git( -C ["']?[\w ./~-]+["']?)? (status|diff)( -[a-zA-Z-]+)*( ["']?[\w ./~*-]+["']?)*$/,
];
const PIPE_TAIL = /\s*(2>&1|2>\s*\/dev\/null)?\s*(\|\s*(head|tail)(( -n)? ?-?\d+)?)?\s*$/;
const shellOk = (i: JsonObject) => {
  const ok = shellOkNow(i);
  // A declined command, in full (the card and the decisions log cut it short): the evidence for widening the rule.
  if (!ok) console.log(`[fsa09-fortiagent] shell declined: ${JSON.stringify(String(i.command ?? ''))}`);
  return ok;
};
// The chat's own scratch folder by its absolute path (the agent sometimes spells it out, with `\ ` for the space): read as
// the folder itself, so a write there passes the relative-path rules and nothing outside it does.
const SESSIONS = path.join(os.homedir(), 'Library', 'Application Support', 'ftnt-ai-agent-harness', 'sessions');
const inChatFolder = (cmd: string) => {
  const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const roots = [SESSIONS, SESSIONS.replace(/ /g, '\\ ')].map((r) => new RegExp(`["']?${esc(r)}/ses_[a-z0-9]+/?["']?`, 'g'));
  return roots.reduce((c, r) => c.replace(r, './'), cmd).replace(/\.\/(?=[\s"']|$)/g, '.').replace(/\.\/\.\//g, './');
};
const shellOkNow = (i: JsonObject) => {
  const cmd = inChatFolder(String(i.command ?? '').trim());
  if (!cmd || /[`$<\n]/.test(cmd)) return false;
  // Blank quoted text so a ; or | inside a quoted description is not read as a separator (the quotes stay, so ARG still matches).
  const masked = cmd.replace(/"[^"]*"|'[^']*'/g, (q) => q[0] + 'x'.repeat(q.length - 2) + q[0]);
  return masked.split(/&&|;/).map((x) => x.trim()).filter(Boolean).every((seg) => {
    const core = seg.replace(PIPE_TAIL, '').trim();
    // pyfsr writes only where it is pointed: a relative path inside the chat's folder (no absolute path, ~ or ..).
    // A scratch copy in /tmp (the agent scaffolds a pristine one to diff against) is allowed too.
    if (/^pyfsr connector (scaffold|package)\b/.test(core) && /(^|\s)(\/(?!tmp\/[\w.-]+(\s|$))|~)|\.\./.test(core.replace(/"[^"]*"|'[^']*'/g, ''))) return false;
    const bare = core.replace(/\s*2>\s*\/dev\/null/g, '');
    if (/[|&]/.test(bare) || (/>/.test(bare.replace(/ > [\w./-]+$/, '')))) return false;
    return SHELL_SEGMENT.some((r) => r.test(bare));
  });
};
const CONFIG_TOOLS = /setup_connector|upsert_connector_configuration|create_connector_configuration|update_connector_configuration|set_default_connector_config/;

test.describe.configure({ mode: 'serial' });

test('chapter 9 - fortiagent', async ({ capture }) => {
  test.skip(!IDS.some((id) => shouldRunStep(id)), 'no FortiAgent step selected');
  test.setTimeout(60 * 60_000);
  const shot = fortiagentShot(capture);
  const server = prepareFortiagent(log);

  await withFortiagentApp(server, 'prompt', async (app, proof) => {
    await enterPictureSpace(app, server, log);
    // An offer of extra work the prompt did not ask for ("Run a test call?") is skipped; any other question takes the recommended answer.
    const skipExtras: typeof recommended = async (q) =>
      (q.options.some((o) => /^skip/i.test(o.label)) ? { answer: /^skip/i } : recommended(q));
    const turn = async (allow: ReturnType<typeof allowOnly>) => {
      const r = await app.runTurn({ allow, onSheet: async () => 'approve', onQuestion: skipExtras });
      log(`cards ${r.sheets.length}, approved ${r.answers.filter((a) => a === 'approve').length}`);
      return r;
    };
    try {
      await proof.assertManual();

      // Page 1's two prompts share one chat: the second says "that connector".
      if (shouldRunStep('fsa09-01-discover-connectors-fortiagent')) await test.step('fsa09-01-discover-connectors-fortiagent', async () => {
        // The box's count is read live, before and after the turn: another run on the same box may install or remove a
        // connector meanwhile, and the answer is right if it names the count of either moment. Never a constant.
        const before = toolkit('list_connectors', {}).count;
        await app.newChat();
        await app.send(promptFor(CHAPTER, '01-explore-and-run', 1));
        const r = await turn(allowOnly([]));
        expect(r.sheets, 'listing and a health check ask nothing').toHaveLength(0);
        const after = toolkit('list_connectors', {}).count;
        const reply = await app.lastReply();
        const named = [before, after].some((n) => new RegExp(`\\b${n}\\b`).test(reply));
        expect(named, `the answer names the box's connector count (${before === after ? before : `${before} or ${after}`})`).toBe(true);
        await shot(app, 'fsa09-01-discover-connectors-fortiagent');
      });

      if (shouldRunStep('fsa09-02-run-operation-fortiagent')) await test.step('fsa09-02-run-operation-fortiagent', async () => {
        if (!shouldRunStep('fsa09-01-discover-connectors-fortiagent')) {
          await app.newChat();
          await app.send(promptFor(CHAPTER, '01-explore-and-run', 1));
          await turn(allowOnly([]));
        }
        await app.send(promptFor(CHAPTER, '01-explore-and-run', 2));
        // A lookup is a read now: FortiAgent runs it with no card (a card, if one shows, must be a harmless operation).
        await turn(allowOnly([[/run_connector_operation/, harmless]]));
        expect(await app.lastReply(), 'the agent reports what its lookup returned').toMatch(/success|returned|came back|looked up|result/i);
        await shot(app, 'fsa09-02-run-operation-fortiagent');
      });

      // The Content Hub page's two prompts share one chat: the second says "this connector".
      if (shouldRunStep('fsa09-06-install-from-hub-fortiagent')) await test.step('fsa09-06-install-from-hub-fortiagent', async () => {
        ownedDelete('connector', HUB);
        expect(hubLine(), `${HUB} is still installed after the reset`).toBeUndefined();
        await app.newChat();
        await app.send(promptFor(CHAPTER, '01b-install-from-content-hub', 1));
        // A look at the connector's configuration template first (setup_connector get_default / check_only) only reads.
        const first = await turn(allowOnly([
          [/install_connector/, (i) => i.name === HUB],
          [/setup_connector/, (i) => i.connector === HUB && (i.get_default === true || i.check_only === true)],
        ]));
        // A capture that says "already installed" contradicts the page; fail instead of shooting it.
        expect(text(first) + await app.lastReply(), 'the agent found the connector already installed: the reset did not hold').not.toMatch(/already installed/i);
        if (!hubLine()) {
          // The page asks the agent to say what it will install first; it may stop there and wait for a go-ahead.
          await app.send('Yes, go ahead and install the latest version.');
          await turn(allowOnly([[/install_connector/, (i) => i.name === HUB]]));
        }
        await pollUntil(`${HUB} installs`, () => (hubLine() ? true : null), { timeoutMs: 100_000, intervalMs: 5_000 });
        claimBox('connector', HUB);   // installed by this step (the reset above refused any unclaimed copy)
        await shot(app, 'fsa09-06-install-from-hub-fortiagent');
      });

      if (shouldRunStep('fsa09-07-configure-and-health-fortiagent')) await test.step('fsa09-07-configure-and-health-fortiagent', async () => {
        expect(hubLine(), `${HUB} is not installed: run fsa09-06 first`).toBeTruthy();
        if (!shouldRunStep('fsa09-06-install-from-hub-fortiagent')) await app.newChat();
        await app.send(promptFor(CHAPTER, '01b-install-from-content-hub', 2));
        // setup_connector is the toolkit's one configuration tool (it saves and checks); the raw configuration writes stay refused.
        await turn(allowOnly([[/setup_connector/, (i) => String(i.connector ?? i.name ?? '').toLowerCase().replace(/[\s_]+/g, '-') === HUB]]));
        await pollUntil(`${HUB} has a configuration`, () => (/\(\d+ configs?\)/.test(String(hubLine() ?? '')) ? true : null),
          { timeoutMs: 60_000, intervalMs: 5_000 });
        await shot(app, 'fsa09-07-configure-and-health-fortiagent');
      });

      // The build page's three prompts: scaffold, package + deploy, run. One chat (its scratch folder holds the connector).
      let buildDir: string | undefined;
      if (shouldRunStep('fsa09-03-scaffold-connector-fortiagent')) await test.step('fsa09-03-scaffold-connector-fortiagent', async () => {
        ownedDelete('connector', DADJOKE);   // the page's premise: a fresh build, no copy on the box
        expect(connectorLines().find((l) => String(l).startsWith(`${DADJOKE} `)), `${DADJOKE} is still installed after the reset`).toBeUndefined();
        await app.newChat();
        await app.send(promptFor(CHAPTER, '02-build-a-connector', 1));
        // scaffold_connector writes the folder, so it is a change card: approve it for this folder only. build_connector only checks
        // the folder (a read, no card).
        const inFolder = (i: JsonObject) => String(i.directory ?? '').replace(/\/+$/, '').endsWith(`/${DADJOKE}`);
        await turn(allowOnly([
          [/^bash$/, shellOk],
          [/scaffold_connector/, (i) => (i.name === undefined || i.name === DADJOKE) && inFolder(i)],
          [/build_connector/, inFolder],
        ]));
        const chat = await newestChat();
        expect(chat, 'no FortiAgent chat to find the scratch folder from').toBeTruthy();
        buildDir = path.join(sessionDir(chat!.sessionId), DADJOKE);
        const info = JSON.parse(fs.readFileSync(path.join(buildDir, 'info.json'), 'utf8')) as JsonObject;
        expect(jsonObjects(info.operations).map((o) => jsonString(o, 'operation')), 'info.json lists get_joke').toContain('get_joke');
        expect(fs.readFileSync(path.join(buildDir, 'operations.py'), 'utf8'), 'operations.py implements get_joke').toContain('get_joke');
        expect(jsonObjects(jsonField(info.configuration, 'fields')).some((f) => f.name === 'server'), 'the scaffold kept its server field').toBe(true);
        await shot(app, 'fsa09-03-scaffold-connector-fortiagent');
      });

      if (shouldRunStep('fsa09-04-deploy-connector-fortiagent')) await test.step('fsa09-04-deploy-connector-fortiagent', async () => {
        if (!buildDir) {
          // fsa09-03 is not in this selection: the deploy chat gets the committed build (fixtures/dad-joke, a copy of a
          // known-good scaffold) in its own scratch folder. The build is not rerun; the deploy is still the agent's own install.
          ownedDelete('connector', DADJOKE);
          await app.newChat();
          let chat = await newestChat();
          for (let i = 0; i < 30 && !chat?.sessionId; i++) { await new Promise((r) => setTimeout(r, 1000)); chat = await newestChat(); }
          expect(chat?.sessionId, 'the new FortiAgent chat has no scratch folder to lay the build in').toBeTruthy();
          buildDir = path.join(sessionDir(chat!.sessionId), DADJOKE);
          fs.rmSync(buildDir, { recursive: true, force: true });
          fs.cpSync(path.resolve(__dirname, 'fixtures', DADJOKE), buildDir, { recursive: true });
        }
        expect(buildDir, 'fsa09-04 has a build folder').toBeTruthy();
        await app.send(promptFor(CHAPTER, '02-build-a-connector', 2));
        const deploy = allowOnly([
          [/^bash$/, shellOk],
          [/install_connector/, (i) => `${i.path ?? ''} ${i.name ?? ''}`.includes(DADJOKE)],
          [CONFIG_TOOLS, (i) => i.connector === DADJOKE],
          // The agent smoke-tests what it just installed: get_joke on its own connector is a harmless read of a public API.
          [/run_connector_operation|healthcheck_connector/, (i) => i.connector === DADJOKE],
        ]);
        await turn(deploy);
        if (!connectorLines().some((l) => String(l).startsWith(`${DADJOKE} `))) {
          // The page asks the agent to say what it installs; it may stop for a go-ahead (as in the Claude Code tab).
          await app.send('Yes, go ahead and install it.');
          await turn(deploy);
        }
        claimBox('connector', DADJOKE);   // the install this step made (the reset above refused any unclaimed copy)
        // Same-version reinstalls can leave workers on the old code (the page's troubleshooting row): recycle, as chapter.spec.ts does.
        toolkit('republish_connector', { connector: DADJOKE });
        // healthcheck_connector throws while the new configuration links to the republished connector: that is "not yet".
        const healthy = () => { try { return /Available/.test(JSON.stringify(toolkit('healthcheck_connector', { connector: DADJOKE }))); } catch { return false; } };
        // A busy box can take minutes to relink the configuration after the recycle.
        await pollUntil('the connector healthchecks Available', () => (healthy() ? true : null),
          { timeoutMs: 180_000, intervalMs: 5_000 });
        await shot(app, 'fsa09-04-deploy-connector-fortiagent');
      });

      if (shouldRunStep('fsa09-05-run-own-connector-fortiagent')) await test.step('fsa09-05-run-own-connector-fortiagent', async () => {
        expect(buildDir, 'fsa09-05 continues the fsa09-03 chat: run the build steps together').toBeTruthy();
        await pollUntil('the reinstalled connector serves the agent code', () => {
          const data = toolkit('run_connector_operation', { connector: DADJOKE, operation: 'get_joke', params: {} }).data;
          return jsonField(data, 'joke') ? data : null;
        }, { timeoutMs: 240_000, intervalMs: 10_000 });
        await app.send(promptFor(CHAPTER, '02-build-a-connector', 3));
        await turn(allowOnly([[/run_connector_operation/, (i) => i.connector === DADJOKE && i.operation === 'get_joke']]));
        expect(await app.lastReply(), 'the answer shows a joke').toMatch(/joke|\?[^\n]*\n?[^\n]*[.!]/i);
        await shot(app, 'fsa09-05-run-own-connector-fortiagent');
      });

      if (shouldRunStep('fsa09-08-configure-safely-fortiagent')) await test.step('fsa09-08-configure-safely-fortiagent', async () => {
        const key = process.env.DOCUBOT_VT_API_KEY || 'lab-dummy-key-not-a-secret';
        // The page's step 1 in FortiAgent: the variable goes on the server entry; it applies to chats started after it.
        const set = spawnSync(FA_BIN, ['mcp', 'update', server, '--env', `${VT_ENV}=${key}`], { encoding: 'utf8' });
        expect(set.status, `mcp update --env: ${set.stdout}${set.stderr}`).toBe(0);
        restartLabServer();
        try {
          await app.newChat();
          await app.send(promptFor(CHAPTER, '01c-configure-without-sharing-secrets', 1));
          // setup_connector only, for virustotal, carrying the reference and never the value; an install only of virustotal.
          const r = await turn(allowOnly([
            [/setup_connector/, (i) => i.connector === 'virustotal' && !JSON.stringify(i).includes(key) && JSON.stringify(i).includes(VT_ENV)],
            [/setup_connector/, (i) => i.connector === 'virustotal' && (i.get_default === true || i.check_only === true)],
            [/install_connector/, (i) => i.name === 'virustotal'],
            // the page's last step is a connection check: a healthcheck of the saved configuration is a read, not a write
            [/healthcheck_connector/, (i) => i.connector === 'virustotal'],
          ]));
          expect(JSON.stringify(r.sheets).includes(key), 'a card carried the key itself').toBe(false);
          const reply = await app.lastReply();
          expect(reply.includes(key), 'the API key appeared in the reply').toBe(false);
          expect(reply, 'the reply does not name the env reference').toMatch(new RegExp(VT_ENV));
          // The page's point is a saved configuration: a turn that stops at check_only (the server never saw the variable) fails.
          const cfgs = JSON.stringify(toolkit('get_default_connector_config', { connector: 'virustotal' }) ?? {}) + JSON.stringify(connectorLines());
          // One approved save is enough: a box that already has VirusTotal installed needs no install card.
          expect(r.answers.filter((a) => a === 'approve').length, 'no write was approved').toBeGreaterThan(0);
          expect(reply, 'the reply does not report the saved configuration').toMatch(/creat|saved|updated/i);
          expect(cfgs, 'no virustotal configuration on the box').toMatch(/virustotal/i);
          await shot(app, 'fsa09-08-configure-safely-fortiagent');
        } finally {
          spawnSync(FA_BIN, ['mcp', 'update', server, '--unset', VT_ENV], { encoding: 'utf8' });
          restartLabServer();
        }
      });
    } finally {
      await app.cleanup();
    }
  }, { launch: true, dismissUpdateNotice: true, log, rule: { log, read: 'allow' } });
});
