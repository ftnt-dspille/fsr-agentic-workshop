// Chapter 6 - set up the agent. A MIXED chapter: one FortiSOAR UI page (the login
// the agent authenticates as) plus the coding-agent TUI pages (the write-approval
// prompt in Claude Code, Codex and OpenCode). Built with chapter(): one test, steps in
// declaration order. SOAR pictures go through the typed session (`soar.shot`); TUI
// pictures go through the capture object (`capture.agent` / `capture.screen`), so a SOAR
// page and a TUI page read the same way and interleave in one spec.
//
// The TUI shots run in a real terminal (the kit's RealTerminal: ttyd + Playwright -- no
// GUI, no macOS permissions, no popped window, CI-capable), and the claude shot goes
// through the governed driver (ClaudeApproval's hook). The agent talks to a stub FortiSOAR
// MCP (AGENT_SHOTS_STUB, default tools/agent-shots/stub_fortisoar_mcp.py), so no box is
// touched by the agent; only the UI shots need the live box.
//
// Spend gates (declared per step; a bare run is read-only and spends nothing):
//   spend 'subscription'  DOCUBOT_SPEND_SUBSCRIPTION=1: the Claude and Codex
//                         turn steps (the first contact, the map-the-box turn, the approval steps).
//   spend 'frank-eco'     opencode on Frank's eco model: free, logged, runs when reached.
// Independently, the TUI approval and setup shots need DOCUBOT_AGENT_SHOTS=1 (and
// DOCUBOT_PYTHON=<python with the toolkit>): they are pictures of an agent, not a spend.
//
// Verify one spec at a time through Playwright:
//   DOCUBOT_TARGET=<repo> node_modules/.bin/playwright test --config=<kit>/playwright.config.ts \
//     --tsconfig=<kit>/tsconfig.json <repo>/docubot/06-setup-agent/chapter.spec.ts
// The LIVE agent turns need three more facts, each diagnosed the hard way:
//   - a PATH-pinned claude 2.1.321: 2.1.322 stalls big multi-tool turns (thinking_drop prefix_mismatch,
//     then a hung request; reproduced 4/4, small stub turns were unaffected);
//   - ENABLE_TOOL_SEARCH=false: deferring the lab server's 74 tools behind ToolSearch triggers the same stall;
//   - DOCUBOT_CLAUDE_ALLOW="mcp__fortisoar-lab__*": a plain agentTurn has no permission driver, so an MCP tool
//     prompt would just sit until the timeout; the write-approval prompts themselves are captured on page 03
//     through the governed drivers, which answer their own prompts.
//
// Scratch: the alert the Codex write-approval step creates goes on the run's ledger as soon as the box
// shows it. Teardown deletes it and reads back that it is gone; a crashed run's leftover is swept by the next run.
import { claimBox, ownedDelete } from '../lib/owned';
import { chapter, env, expect, promptFor, skipStep, type Capture, type StepCtx } from 'docubot';
import { buildExpect, startOpencodeTui, type Expect } from 'docubot/agents';
import { openRecord, openPeopleList, openPersonByLogin, expectRolesAssigned, fortisoar, fortisoarPolicy, alertsNamed, boxHost, boxIdentity, escapeRe, writeClaudeMcpJson, labSeed, pyfsrEnv, queryRows } from 'docubot/products/fortisoar';
import { AGENT_CWD, CODEX_HOME, SHOWN_LOGIN, laptopAgentReal, shellReal, startClaudeApproval, startCodexApproval, startCodexReal } from '../lib/agentlab';
import { READ_BUILTINS } from '../lib/approve';
import { COPILOT_ASK, copilotSlash, copilotTurn, startCopilotReal } from '../lib/copilot';
import * as fs from 'fs';
import { spawnSync } from 'child_process';
import * as os from 'os';
import * as path from 'path';

// Shared inputs for every agent shot: the stub MCP server (default: this repo's, so a
// shot run needs no extra env), its interpreter, and the documented prompt the student
// runs (pulled from the page, not a spec-only copy).
const STUB = env.value('AGENT_SHOTS_STUB', path.join(env.value('DOCUBOT_TARGET', process.cwd()), 'tools', 'agent-shots', 'stub_fortisoar_mcp.py'));
const PY = (): string => env.value('DOCUBOT_PYTHON', 'python3');
const agentShotsOn = env.flag('DOCUBOT_AGENT_SHOTS');
const prompt = (): string => promptFor('06-setup-agent', '03-approve-every-write');

/** The alert the Codex write-approval step creates (the page's one change). */
const APPROVAL_NAME = 'Phishing reported by a user';
/** Codex's own MCP prompt. Used only to prove a read-only turn never asked. */
const CODEX_PROMPT = /Allow the \S+ MCP server to run tool/;
/** The one change the page's prompt makes: an alert in the alerts module. The record's name is checked on the
 *  captured call (not declared), since the model chooses the other fields. */
const APPROVAL_CALL: Omit<Expect, 'decision'> = { tool: 'create_record', args: { module: 'alerts' } };

/** fsa06-08 (opencode setup): the no-tool reply to "who are you and what can you help me do with this FortiSOAR box?"
 *  names something the box's agent does (wording may vary), and is not a report that a tool call failed. */
const SETUP_ANSWER = /alert|playbook|connector|record|module|incident|investigat|triage/i;
const SETUP_TOOL_FAILURE = /internal (server )?errors?|(couldn'?t|could not|unable to) (connect|reach|confirm|verify|get|load|read)|unreachable|not (reachable|available|responding)|timed? out|(re-?verify|check|confirm) (the )?(connection|connectivity|reachability)|(connection|connectivity|box|server|toolkit)[^.]{0,60}\b(errors?|throwing|failing|down)\b/i;
/** The text after the student's prompt (its last line ends in "box?"), so the echoed prompt never counts as the answer. */
function setupReply(screen: string): string {
  const at = screen.search(/In one short paragraph, without tools/);
  if (at < 0) return '';
  const tail = screen.slice(at);
  const end = /box\?/.exec(tail);
  // The terminal wraps the reply at its width ("internal" / "errors" on two rows): join the rows so a phrase matches.
  return end ? tail.slice(end.index + end[0].length).replace(/\s+/g, ' ') : '';
}

/** The claude approval's declined state, as the agent words it after the student's "No". */
const DECLINED = /Interrupted|What should Claude do instead|not completed|was not created|declin|not approve/i;

/** A .mcp.json pointing claude at the stub server (strict scoping: it loads nothing else). */
function stubMcpJson(): string {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fsa06-stub-')), '.mcp.json');
  fs.writeFileSync(file, JSON.stringify({
    mcpServers: { fortisoar: { command: PY(), args: [STUB], env: { FSR_BASE_URL: 'https://fortisoar.example.com' } } },
  }));
  return file;
}

/** The box's host (with port) and its bare hostname: boxed on every agent picture, since the answer names the box and
 *  the terminal link around it defeats the plain-text match. */
const boxTerms = (): string[] => {
  const host = boxHost();
  return [...new Set([host, host.split(':')[0]])].filter((t) => t.length >= 4);
};

/** The full Capture behind ctx.capture, with every agent picture boxing the lab host (the terms the screen scan needs). */
const cap = (ctx: StepCtx): Capture => {
  const c = ctx.capture as unknown as Capture;
  return new Proxy(c, {
    get(target, key) {
      if (key === 'agent') {
        return (id: string, real: unknown, o: Record<string, unknown> = {}) =>
          (target.agent as (...a: unknown[]) => unknown)(id, real, { terms: boxTerms(), ...o });
      }
      const v = Reflect.get(target, key, target);
      return typeof v === 'function' ? v.bind(target) : v;
    },
  }) as Capture;
};

/** The approval's created alerts, by uuid, for the ledger. */
function alertUuidsNamed(name: string): string[] {
  return queryRows('alerts', [{ field: 'name', operator: 'eq', value: name }], { fields: ['uuid', 'name'] })
    .filter((r) => r.name === name && typeof r.uuid === 'string')
    .map((r) => r.uuid as string);
}

/** Codex's write-approval turn: send the page's prompt, go ahead once if the model answers in prose first. */
type ApprovalRun = Awaited<ReturnType<typeof startCodexApproval>>;
async function askForCall(run: ApprovalRun, prompt: string, expected: Expect) {
  await run.session.send(prompt);
  let call = await run.approval.pendingOrEnd(expected, 4 * 60 * 1000);
  for (let i = 0; i < 2 && !call; i++) {
    await run.session.send('Yes, go ahead.');
    call = await run.approval.pendingOrEnd(expected, 4 * 60 * 1000);
  }
  if (!call) throw new Error('Codex never asked to run create_record');
  // Checked before any picture: this is the call the page describes, for the record the page names.
  expect((call.args.data as { name?: string } | undefined)?.name, 'the call creates the page\'s alert').toBe(APPROVAL_NAME);
  return call;
}

export default chapter('06-setup-agent', {
  devices: ['soar', 'laptop'],
  scratch: ['alerts'],
  policy: {
    ...fortisoarPolicy,
    // Whole-chapter redaction: the lab host, port and login are boxed on every picture, agent turns included, and the
    // leak refusals run on each shot. Without it an agent answer that names the box printed the real host (fsa06-04).
    redact: true,
    // The People grid shows the lab login's e-mail address; the page shows it on purpose, so e-mails are a scrub
    // category this chapter skips and the kit's e-mail mask is cleared (the gate still refuses IPs, hosts and secrets).
    scrubSkip: [...(fortisoarPolicy.scrubSkip ?? []), 'email'],
    maskText: [],
    // The agent-lab turns run on the operator's machine, so their status rows and tool output carry the lab's local
    // paths (venv, temp cwd, repo). Real paths are this course's stated style (nothing secret in them); these generic
    // substrings clear the OCR gate's path findings without allowing anything credential-shaped.
    ocrAllow: {
      'fsa06-02-instances-check': ['PycharmProjects'],
      'fsa06-03-claude-mcp-list': ['PycharmProjects'],
      'fsa06-05-install': ['PycharmProjects'],
      'fsa06-12-codex-mcp-list': ['/tmp'],
      'fsa06-12b-codex-mcp-connected': ['/private/var/folders'],
      'fsa06-13-codex-whoami': ['PycharmProjects', '/private/var/folders'],
    },
  },
  // The agent turns run for minutes; the codex approval step budgets three asks plus the turn's own wait.
  stepTimeoutMs: 20 * 60 * 1000,
  steps: {
    // --- SOAR page: the Users list, where the agent's login is created (System > IAM
    // > People). The list is the ui-router state main.iam.people (URL /iam/people);
    // a hard goto to a bare path bootstraps only the app chrome, so navigate in-app. ---
    'fsa06-01-create-user': async (ctx) => {
      const soar = await ctx.open(fortisoar, 'soar');
      // Navigates in-app (main.iam.people) and waits for a VISIBLE People/Users
      // anchor: a bare text match hits a hidden nav <li> and never becomes visible.
      await openPeopleList(soar.page);
      // The Locked column's white-on-green "No" chip is FortiSOAR's own styling, not a theme leak.
      await soar.shot('fsa06-01-create-user', { expect: /People|Users/i, contrastSkip: [/^No$/] });
    },

    // --- TUI pages: the write-approval prompt in each agent (real screenshots). ---
    // claude captures the write-approval card and, from the SAME session, the declined
    // state after the student's "No" (one governed session, two shots). Codex is
    // captured below, through its own driver. opencode's MCP tools did not surface
    // reliably headlessly, so it gets a SETUP shot (a benign no-tool question), not a
    // write-approval -- its approval shot only waits for the dialog, unanswered.
    'fsa06-05-claude-approval': {
      spend: 'subscription',
      run: async (ctx) => {
        if (!agentShotsOn) return skipStep('fsa06-05-claude-approval', 'set DOCUBOT_AGENT_SHOTS=1 (and DOCUBOT_PYTHON) to capture the agent TUI pages');
        // The governed claude path: ClaudeApproval's hook holds the ask on screen with
        // Claude's own dialog (quiet: no hook note or call tag on screen), the step photographs
        // it, answers "No" by keys and photographs the declined state. The stub MCP server means
        // the call never touches a box; the expect makes
        // THIS the one call the turn may ask about.
        const page = (await ctx.open(fortisoar, 'soar')).page;
        const run = await startClaudeApproval(page, {
          mcpConfig: stubMcpJson(), cwd: AGENT_CWD, cols: 100, rows: 90,
          policyExtra: { noConfirm: true, builtins: READ_BUILTINS },
        });
        try {
          const expected = buildExpect(run.policy, { ...APPROVAL_CALL, decision: 'decline' });
          run.approval.setExpect(expected);
          await run.session.send(prompt());
          const call = await run.approval.pendingOrNudge(run.session, expected, { timeoutMs: 4 * 60 * 1000 });
          // The dialog as the student sees it (checked to be THIS call's), held until the step's checks pass.
          const dialog = await run.approval.snapDialog(call, run.real, {
            startAt: new RegExp(`^\\s*[>❯]\\s+${escapeRe(prompt().split('\n')[0].trim().slice(0, 24))}`),
          });
          await cap(ctx).agent('fsa06-05-claude-approval', dialog);
          await run.approval.answer(call, 'decline');   // the "No" row, by keys -- the student's decline
          await run.approval.turnDone(4 * 60 * 1000);
          await run.approval.settled(DECLINED);
          await cap(ctx).agent('fsa06-09-claude-declined', run.real);
        } finally {
          run.session.kill();
        }
      },
    },

    // OpenCode's write-approval prompt, one try: its MCP tools did not reliably surface
    // headless before, so a miss here is reported, not worked around. The TUI runs on a
    // private server with the shot's own config (the kit's startOpencodeTui); nothing
    // answers the ask, the shot is OF the pending dialog.
    'fsa06-07-opencode-approval': {
      spend: 'frank-eco',
      run: async (ctx) => {
        if (!agentShotsOn) return skipStep('fsa06-07-opencode-approval', 'set DOCUBOT_AGENT_SHOTS=1 (and DOCUBOT_PYTHON) to capture the agent TUI pages');
        // Same pinned model as fsa06-08: the user's default tier thinks longer and varies.
        // The ask rule is explicit: a global V1 `permission` block normalizes unspecified
        // tools to allow, so an unqualified ask never fires -- and a blanket ask would ask
        // for the READS too (whoami first, observed), which contradicts the page's "reads
        // never ask". Allow every fortisoar tool, then ask for the write (last match wins).
        // This build's dialog reads "Permission required" (older ones said "is requesting
        // input"), so the wait accepts both wordings.
        const page = (await ctx.open(fortisoar, 'soar')).page;
        const shot = await startOpencodeTui(page, {
          id: 'fsa06-07-opencode-approval', stub: STUB, model: 'frank/coding-b200/eco', timeoutMs: 180_000, rows: 90,
          prompt: prompt(),
          waitFor: /permission required|is requesting input/i,
          permissions: [
            { action: 'fortisoar_*', resource: '*', effect: 'allow' },
            { action: 'fortisoar_create_record', resource: '*', effect: 'ask' },
          ],
        });
        try {
          // The turn keeps running behind the dialog (the call row spins, thought counters
          // tick): judge stability with digits and spinner glyphs ignored, like every other
          // mid-turn dialog picture.
          // opencode frames the student's message (no `❯`/`›` marker): the picture starts at the prompt's own first words.
          await cap(ctx).agent('fsa06-07-opencode-approval', shot.real, {
            ticking: true, startAt: new RegExp(`^\\W*${escapeRe(prompt().split('\n')[0].trim().slice(0, 24))}`),
          });
        } finally {
          shot.kill();
        }
      },
    },

    'fsa06-08-opencode-setup': {
      spend: 'frank-eco',
      run: async (ctx) => {
        if (!agentShotsOn) return skipStep('fsa06-08-opencode-setup', 'set DOCUBOT_AGENT_SHOTS=1 (and DOCUBOT_PYTHON) to capture the agent TUI pages');
        // Same pinned model as the opencode approval step above.
        const page = (await ctx.open(fortisoar, 'soar')).page;
        const shot = await startOpencodeTui(page, {
          id: 'fsa06-08-opencode-setup', stub: STUB, model: 'frank/coding-b200/eco', rows: 40,
          // No tool call: the box's stub answers every tool call with an error, so a reply that calls one reports that error.
          prompt: 'In one short paragraph, without tools, who are you and what can you help me do with this FortiSOAR box?',
          waitFor: /tok\/s/i,
        });
        try {
          // The reply must answer the question, not report a failed tool call: an opencode turn that
          // hit the stub box (every tool call errors there) once passed on "internal errors ... couldn't
          // confirm reachability". Checked on the text after the student's prompt, so the echoed prompt
          // (which itself says FortiSOAR box) cannot satisfy it. Checked BEFORE the capture.
          const reply = setupReply(shot.real.term.plainScreen());
          expect(reply, 'the opencode reply answers what the box can do').toMatch(SETUP_ANSWER);
          expect(reply, 'the opencode reply is an answer, not a failed tool call').not.toMatch(SETUP_TOOL_FAILURE);
          // The tok/s counter is the turn's own live figure; it is left out of the stability key.
          await cap(ctx).agent('fsa06-08-opencode-setup', shot.real, { volatile: /tok\/s/i, startAt: /^\W*In one short paragraph, without tools/ });   // opencode frames the message: no `❯`
        } finally {
          shot.kill();
        }
      },
    },

    // Page 04: the first real question, against the live box (not the stub). Read-only,
    // but it spends model credits, so it rides the subscription spend.
    'fsa06-11-map-the-box': {
      spend: 'subscription',
      run: async (ctx) => {
        // Tall enough that the whole answer (the prompt, the tool calls and the closing line) stays on screen.
        const agent = await laptopAgentReal(null, { rows: 120 });
        try {
          const screen = await agent.turn(promptFor('06-setup-agent', '04-map-the-box'), { timeoutMs: 5 * 60 * 1000 });
          // Check BEFORE capturing, so a failed run never lands a PNG in content/.
          expect(screen).toMatch(/8\.\d+\.\d+/);
          expect(screen).toMatch(/MCP/);
          // Read-only: the agent must not have asked to change anything.
          expect(screen).not.toMatch(/Do you want to proceed|approve this/i);
          await cap(ctx).agent('fsa06-11-map-the-box', agent.real);
        } finally {
          agent.kill();
        }
      },
    },

    // Page 02 s5: first contact in Claude Code, the same prompt the Codex step uses.
    'fsa06-04-whoami-claude': {
      spend: 'subscription',
      run: async (ctx) => {
        const who = boxIdentity();
        const agent = await laptopAgentReal(null);
        try {
          const screen = await agent.turn(promptFor('06-setup-agent', '02-wire-the-agent'), { timeoutMs: 5 * 60 * 1000 });
          // Effect: the agent really answered from whoami -- the box's own login and
          // version appear only in its output. (Not a /whoami/ word match: the prompt
          // must not name the tool, so the word may not appear on screen at all.)
          expect(screen).toContain(who.loginid);
          expect(screen).toMatch(/8\.\d+\.\d+/);
          expect(screen).not.toMatch(/Do you want to proceed|approve this/i);
          await cap(ctx).agent('fsa06-04-whoami-claude', agent.real);
        } finally {
          agent.kill();
        }
      },
    },

    // Page 02 s3: the MCP check. Start the agent against the box (no prompt, so no
    // model turn), type /mcp, and capture the server list with fortisoar connected.
    'fsa06-03-agent-init': async (ctx) => {
      const agent = await laptopAgentReal(null);
      try {
        agent.type('/mcp');
        agent.enter();
        await agent.waitFor(/fortisoar/i, { timeoutMs: 120_000 });
        await agent.waitIdle({ quietMs: 2_500, timeoutMs: 60_000 });
        // The picture is the real terminal's screenshot. The account's own usage banner
        // ("You've used N% of your weekly limit") is machine noise the rendered path used
        // to strip; on a real screen it cannot be swapped out -- review the picture.
        await cap(ctx).agent('fsa06-03-agent-init', agent.real);
      } finally {
        agent.kill();
      }
    },

    // Page 02 s2: `pyfsr instances check lab`, run against a throwaway registry that names the capture box `lab`, so the
    // shot shows exactly the page's command. The registry and its env file live in a 0600 temp folder; the student's real
    // ~/.pyfsr is never read.
    'fsa06-02-instances-check': async (ctx) => {
      // The page's own install in a neutral path, so the warning lines name a student-shaped venv (built once, then reused).
      const studentVenv = '/tmp/fsa-student-venv-0418';
      if (!fs.existsSync(path.join(studentVenv, 'bin', 'pyfsr'))) {
        const pins = ['fsr-agentic-toolkit==0.4.41', 'pyfsr>=0.38.12'];
        for (const args of [['venv', '-q', '--python', '3.14', studentVenv], ['pip', 'install', '-q', '--python', path.join(studentVenv, 'bin', 'python'), ...pins]]) {
          const r = spawnSync('uv', args, { encoding: 'utf8', timeout: 300_000 });
          expect(r.status, `uv ${args.join(' ')}: ${r.stderr}`).toBe(0);
        }
      }
      const reg = fs.mkdtempSync(path.join(os.tmpdir(), 'fsa-pyfsr-'));
      const fsr = Object.entries(pyfsrEnv()).filter(([k]) => k.startsWith('FSR_'));
      fs.writeFileSync(path.join(reg, 'lab.env'), fsr.map(([k, v]) => `${k}=${v}`).join('\n') + '\n', { mode: 0o600 });
      fs.writeFileSync(path.join(reg, 'instances.toml'), 'default = "lab"\n\n[instances.lab]\nenv_file = "lab.env"\n', { mode: 0o600 });
      try {
        await shellReal(null, cap(ctx), 'fsa06-02-instances-check', {
          command: 'pyfsr instances check lab',
          // A real page-style venv first (/tmp/fsa-student-venv: the page's pinned install): the urllib3 warning lines name the venv, and a linked venv still prints the checkout path.
          env: { PYFSR_INSTANCES: path.join(reg, 'instances.toml'), FSR_BASE_URL: '', PATH: `${studentVenv}/bin:${process.env.PATH ?? ''}` },
          // The line the page says a good registration shows.
          expect: [/^lab\s+\S+\s+ok\s+\d/m],
        });
      } finally {
        fs.rmSync(reg, { recursive: true, force: true });
      }
    },

    // Page 02 s3: `fsr-agentic-toolkit install` in a fresh lab folder, run from the page's pinned venv. Its own HOME, so the
    // operator's ~/.codex and ~/.copilot are never touched, and a PATH holding only the four terminal agents (FortiAgent is
    // left out: its install writes into the running app). Nothing reaches the box.
    'fsa06-05-install': async (ctx) => {
      const venv = '/tmp/fsa-student-venv-0418';
      expect(fs.existsSync(path.join(venv, 'bin', 'fsr-agentic-toolkit')), `${venv} is built by fsa06-02-instances-check; run that step first`).toBe(true);
      const root = path.join(os.tmpdir(), 'fsa-workshop', 'install');
      fs.rmSync(root, { recursive: true, force: true });
      const home = path.join(root, 'home'); const lab = path.join(home, 'agent-lab'); const bin = path.join(root, 'bin');
      for (const d of [lab, bin]) fs.mkdirSync(d, { recursive: true });
      for (const exe of ['claude', 'codex', 'copilot', 'opencode', 'ttyd', 'node']) {   // ttyd draws the terminal; node runs claude
        const r = spawnSync('which', [exe], { encoding: 'utf8' });
        expect(r.status, `${exe} is not on PATH`).toBe(0);
        fs.symlinkSync(r.stdout.trim(), path.join(bin, exe));
      }
      await shellReal(null, cap(ctx), 'fsa06-05-install', {
        command: 'fsr-agentic-toolkit install',
        cwd: lab,
        env: { HOME: home, CODEX_HOME: '', COPILOT_HOME: '', PATH: `${venv}/bin:${bin}:/usr/bin:/bin` },
        expect: [/added\s+\.\/\.mcp\.json/, /added\s+~\/\.codex\/config\.toml/, /added\s+~\/\.copilot\/mcp-config\.json/, /skills ready/],
      });
    },

    'fsa06-03-claude-mcp-list': async (ctx) => {
      const folder = env.value('FSA_MCP_FOLDER', path.join(os.tmpdir(), 'fsa-workshop', 'mcp-folder'));
      const isolated = path.join(folder, 'claude-config');
      // A clean folder each run: the saved .mcp.json and an empty Claude config dir.
      fs.rmSync(folder, { recursive: true, force: true });
      fs.mkdirSync(isolated, { recursive: true });
      // The pictured command is the page's venv shape (/tmp/fsa-venv, the lab's short link), not the capture checkout's path.
      const mcpFile = writeClaudeMcpJson(folder);
      const mcpJson = JSON.parse(fs.readFileSync(mcpFile, 'utf8'));
      mcpJson.mcpServers.fortisoar.command = '/tmp/fsa-venv/bin/fsr-agentic-toolkit';
      fs.writeFileSync(mcpFile, JSON.stringify(mcpJson, null, 2) + '\n');
      await shellReal(null, cap(ctx), 'fsa06-03-claude-mcp-list', {
        command: 'claude mcp list',
        cwd: folder,
        env: { CLAUDE_CONFIG_DIR: isolated },
        timeoutMs: 3 * 60 * 1000,
        // The row the page says a good file shows, plus its approval state — a real
        // `claude mcp list` puts the server row and "Pending approval" on two lines.
        expect: [/fortisoar\b/, /Pending approval/],
      });
    },

    // Page 01a: each agent's version check, the "it installed" proof the page asks
    // for. Local commands only; nothing touches the box and no tokens are spent.
    'fsa06-01a-claude-version': async (ctx) => {
      await shellReal(null, cap(ctx), 'fsa06-01a-claude-version', { command: 'claude --version', timeoutMs: 60_000, expect: [/\d+\.\d+\.\d+.*Claude Code/i] });
    },
    'fsa06-01a-codex-version': async (ctx) => {
      await shellReal(null, cap(ctx), 'fsa06-01a-codex-version', { command: 'codex --version', timeoutMs: 60_000, expect: [/codex-cli \d+\.\d+/i] });
    },
    'fsa06-01a-copilot-version': async (ctx) => {
      await shellReal(null, cap(ctx), 'fsa06-01a-copilot-version', { command: 'copilot --version', timeoutMs: 60_000, expect: [/GitHub Copilot CLI \d+\.\d+/i] });
    },
    'fsa06-01a-opencode-version': async (ctx) => {
      await shellReal(null, cap(ctx), 'fsa06-01a-opencode-version', { command: 'opencode --version', timeoutMs: 60_000, expect: [/opencode v?\d+\.\d+\.\d+/i] });
    },

    // Page 01 s1-2, the user form's roles: the workshop login's existing record, opened
    // and read only. Nothing is saved; the form is closed. If the login does not exist the
    // step is skipped rather than creating it (page 01 creates it by hand).
    'fsa06-01b-user-roles': async (ctx) => {
      const soar = await ctx.open(fortisoar, 'soar');
      await openPeopleList(soar.page);
      // The page's login is "agentlab" (the masked name the shots show). The box's own login is not the workshop user,
      // so only the page's name is looked for. Not created here: a missing login is reported, so the capture is skipped.
      if (!(await openPersonByLogin(soar.page, SHOWN_LOGIN))) {
        skipStep('fsa06-01b-user-roles', `no ${SHOWN_LOGIN} login on this box: page 01 creates it by hand`);
        return;
      }
      // Checked before the capture: the roles the page says the login holds.
      await expectRolesAssigned(soar.page, ['Full App Permissions', 'Application Administrator', 'Security Administrator', 'Playbook Administrator']);
      await soar.shot('fsa06-01b-user-roles', { expect: /Full App Permissions/ });
    },

    // Page 02 Codex tab, step 4: Codex's /mcp screen with the fortisoar server connected.
    // Starting Codex and typing /mcp is not a model turn, so no tokens are spent.
    'fsa06-12b-codex-mcp-connected': async (ctx) => {
      const session = await startCodexReal(null, { rows: 24 });
      try {
        // The slash helper types the command and presses Enter until the input box lets it go.
        await session.slash('/mcp', { timeoutMs: 30_000 });
        await session.waitFor(/fortisoar: connected/, { timeoutMs: 120_000 });
        await session.waitIdle({ quietMs: 1_500, timeoutMs: 30_000 });
        // Checked before the capture: the server reads connected, with its tools.
        expect(session.plainScreen()).toMatch(/fortisoar: connected \(\d+ tools?\)/);
        await cap(ctx).agent('fsa06-12b-codex-mcp-connected', session.real, { startAt: /\/mcp|MCP Tools|fortisoar: connected/ });   // a slash screen, not a typed prompt
      } finally {
        session.kill();
      }
    },

    // --- Codex (page 02 Codex tab, page 03 Codex tab) -------------------------------
    // Driven through docubot's Codex driver on the student's own config.toml (an
    // isolated CODEX_HOME, see lib/agentlab.ts startCodex). The toolkit adds no approval
    // form of its own (0.3.0): the client's prompt is the only gate. The approval steps use
    // docubot's CodexApproval, which classifies the server's tools from its tools/list, lets a
    // step declare the one call it expects (tool and target), applies the decision itself, and
    // takes the picture from Codex's own MCP approval prompt.
    'fsa06-12-codex-mcp-list': async (ctx) => {
      // Page 02 Codex tab, step 2: a SHELL check, not inside codex (no model turn, no tokens).
      await shellReal(null, cap(ctx), 'fsa06-12-codex-mcp-list', {
        command: 'codex mcp list',
        env: { CODEX_HOME },
        // Effect: the fortisoar row reads enabled (the Status column).
        expect: [/fortisoar[\s\S]{0,400}?\benabled\b/],
      });
    },

    'fsa06-13-codex-whoami': {
      spend: 'subscription',
      run: async (ctx) => {
        const who = boxIdentity();
        const session = await startCodexReal(null);
        try {
          const screen = await session.turn(promptFor('06-setup-agent', '02-wire-the-agent'), { timeoutMs: 10 * 60 * 1000 });
          // Effect: the answer names the login the box reports and the box version.
          expect(screen).toContain(who.loginid);
          expect(screen).toMatch(/8\.\d+\.\d+/);
          // Read-only: nothing was asked to be approved.
          expect(screen).not.toMatch(CODEX_PROMPT);
          await cap(ctx).agent('fsa06-13-codex-whoami', session.real);
        } finally {
          session.kill();
        }
      },
    },

    'fsa06-06-codex-approval': {
      spend: 'subscription',
      run: async (ctx) => {
        const prompt = promptFor('06-setup-agent', '03-approve-every-write');
        // The page's prompt, sent as the student types it. The model may answer in prose before calling; a go-ahead is sent then.
        // Codex runs in a real terminal (ttyd + Playwright); the picture is the browser's own screenshot, with only secrets and
        // machine paths boxed over. Approvals are still decided and answered by CodexApproval's hooks and adapter.
        ownedDelete('alert', APPROVAL_NAME);   // a stale copy from an earlier run would fail the count below
        const page = (await ctx.open(fortisoar, 'soar')).page;
        const run = await startCodexApproval(page);
        try {
          const expected = buildExpect(run.policy, { ...APPROVAL_CALL, decision: 'approve' });
          run.approval.setExpect(expected);
          const call = await askForCall(run, prompt, expected);
          // Shot: Codex's own MCP approval prompt for this call (server, tool, arguments), checked to be this call's dialog.
          await run.approval.capture(call);   // checks the screen is this call's dialog before anything is photographed
          const dialog = await run.real.snap();   // the dialog as it is now, held until the effect check passes
          await run.approval.answer(call, 'approve');   // "1. Allow", the highlighted row; never "always"
          await run.approval.turnDone(4 * 60 * 1000);
          // Effect: the approved write landed.
          expect(alertsNamed(APPROVAL_NAME).length).toBe(1);
          await cap(ctx).agent('fsa06-06-codex-approval', dialog);
          // After: the alert the approved write made, as the student opens it in FortiSOAR.
          await openRecord(page, 'alerts', alertUuidsNamed(APPROVAL_NAME)[0], { tab: 'Alert Details' });
          await cap(ctx).shot(page, 'fsa06-06b-approval-alert', { scrubSkip: ['date-or-time'] });
        } finally {
          // On the ledger as soon as the box shows it, even when the turn or its capture failed.
          for (const uuid of alertUuidsNamed(APPROVAL_NAME)) ctx.scratch.track({ kind: 'alerts', id: uuid, label: APPROVAL_NAME });
          claimBox('alert', APPROVAL_NAME);
          run.session.kill();
        }
      },
    },

    'fsa06-10-codex-declined': {
      spend: 'subscription',
      run: async (ctx) => {
        const prompt = promptFor('06-setup-agent', '03-approve-every-write');
        ownedDelete('alert', APPROVAL_NAME);   // a stale copy from an earlier run would fail the count below
        const page = (await ctx.open(fortisoar, 'soar')).page;
        const run = await startCodexApproval(page);
        try {
          const expected = buildExpect(run.policy, { ...APPROVAL_CALL, decision: 'decline' });
          run.approval.setExpect(expected);
          const call = await askForCall(run, prompt, expected);
          await run.approval.answer(call, 'decline');   // "4. Cancel" by Esc
          await run.approval.turnDone(4 * 60 * 1000);
          // Effect: the declined write created nothing, and the agent says so.
          expect(alertsNamed(APPROVAL_NAME).length).toBe(0);
          await run.approval.settled(/not created|wasn.t created|cancel|declin/i);
          await cap(ctx).agent('fsa06-10-codex-declined', run.real);
        } finally {
          // A declined write that landed anyway is still on the ledger, so teardown removes it.
          for (const uuid of alertUuidsNamed(APPROVAL_NAME)) ctx.scratch.track({ kind: 'alerts', id: uuid, label: APPROVAL_NAME });
          claimBox('alert', APPROVAL_NAME);
          run.session.kill();
        }
      },
    },
    // --- GitHub Copilot CLI (page 01a, 02, 03 Copilot tabs) -------------------------
    // lib/copilot.ts: an isolated COPILOT_HOME with the student's mcp-config.json, the trust gate answered
    // "1. Yes" (this session only). Copilot asks before every MCP tool, reads included; the driver answers reads
    // only, and a write stops the loop for the step to photograph and answer. "Don't ask again" is never pressed.
    'fsa06-20-copilot-mcp-list': async (ctx) => {
      // Not a model turn: /mcp lists the configured servers.
      const t = await startCopilotReal(null, { rows: 24 });
      try {
        await copilotSlash(t, '/mcp');
        await t.waitFor('fortisoar listed', (s) => /fortisoar[\s\S]{0,200}mcp:fortisoar/.test(s), 120_000);
        await cap(ctx).agent('fsa06-20-copilot-mcp-list', t, { startAt: /^\s*MCP\s+/ });
      } finally {
        t.kill();
      }
    },

    'fsa06-21-copilot-whoami': {
      spend: 'subscription',
      run: async (ctx) => {
        const who = boxIdentity();
        const t = await startCopilotReal(null);
        try {
          const left = await copilotTurn(t, promptFor('06-setup-agent', '02-wire-the-agent'));
          expect(left, 'a read-only turn never asks for a write').toBeNull();
          expect(t.term.plainScreen()).toContain(who.loginid);
          await cap(ctx).agent('fsa06-21-copilot-whoami', t);
        } finally {
          t.kill();
        }
      },
    },

    'fsa06-22-copilot-approval': {
      spend: 'subscription',
      run: async (ctx) => {
        ownedDelete('alert', APPROVAL_NAME);
        const t = await startCopilotReal(null);
        try {
          let tool = await copilotTurn(t, prompt());
          for (let i = 0; i < 2 && !tool; i++) tool = await copilotTurn(t, 'Yes, go ahead.');
          expect(tool, 'Copilot asks to run the write').toMatch(/^(create_record|upsert_record)$/);
          expect(t.term.plainScreen(), 'the call creates the page\'s alert').toContain(APPROVAL_NAME);
          const dialog = await t.snap();
          t.term.enter();   // 1. Yes; never row 2
          await t.waitFor('approval answered', (x) => !COPILOT_ASK.test(x), 30_000);
          expect(await copilotTurn(t, null), 'nothing else asks after the write').toBeNull();
          expect(alertsNamed(APPROVAL_NAME).length).toBe(1);
          await cap(ctx).agent('fsa06-22-copilot-approval', dialog);
        } finally {
          for (const uuid of alertUuidsNamed(APPROVAL_NAME)) ctx.scratch.track({ kind: 'alerts', id: uuid, label: APPROVAL_NAME });
          claimBox('alert', APPROVAL_NAME);
          t.kill();
        }
      },
    },

    'fsa06-23-copilot-declined': {
      spend: 'subscription',
      run: async (ctx) => {
        ownedDelete('alert', APPROVAL_NAME);
        const t = await startCopilotReal(null);
        try {
          let tool = await copilotTurn(t, prompt());
          for (let i = 0; i < 2 && !tool; i++) tool = await copilotTurn(t, 'Yes, go ahead.');
          expect(tool, 'Copilot asks to run the write').toMatch(/^(create_record|upsert_record)$/);
          t.term.write('\x1b');   // 3. No (Esc)
          await t.waitFor('declined', (s) => !COPILOT_ASK.test(s) && /cancel|aborted|declin/i.test(s), 60_000);
          await copilotTurn(t, null, 2 * 60_000);
          expect(alertsNamed(APPROVAL_NAME).length).toBe(0);
          await cap(ctx).agent('fsa06-23-copilot-declined', t);
        } finally {
          for (const uuid of alertUuidsNamed(APPROVAL_NAME)) ctx.scratch.track({ kind: 'alerts', id: uuid, label: APPROVAL_NAME });
          claimBox('alert', APPROVAL_NAME);
          t.kill();
        }
      },
    },
  },
});
