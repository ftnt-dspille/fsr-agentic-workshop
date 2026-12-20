// Claude Code under docubot's ClaudeApproval, for the chapters whose page has the agent make several writes the student
// approves (chapters 7 to 10). The client's own prompt is the only gate: the toolkit adds no approval form of its own, and
// nothing here decides an answer from screen text. A step declares the calls its page lets the agent make (`Allowed`); the
// hook denies every other write, ClaudeApproval reports each declared call from Claude's own events, and the step approves it
// (its `check` first reads the call's arguments). The picture is the real terminal's screenshot (`capture.agent`).
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { Page } from '@playwright/test';
import { buildExpect, governClaude, governedTurn, type Expect, type GovernedAllow, type GovernedRecord, type GovernedTolerate, type PendingCall } from 'docubot/agents';
import { escapeRe, toolkitSkills } from 'docubot/products/fortisoar';
import { env, type JsonValue } from 'docubot';
import { AGENT_CWD, startClaudeApproval } from './agentlab';

/** Lab-scoped claude settings: deferred tool loading off. ENABLE_TOOL_SEARCH is honored
 * from a settings file's env block, not the process environment (the 2.1.33x help text:
 * "set ENABLE_TOOL_SEARCH to false in the env block of ... Claude Code managed settings"),
 * so the process-env pin was a no-op and phantom tool names reached the policy. This file
 * is passed with --settings -- the operator's own ~/.claude/settings.json is not touched. */
const LAB_SETTINGS_JSON = (() => {
  const p = path.join(os.tmpdir(), 'docubot-lab-settings.json');
  fs.writeFileSync(p, JSON.stringify({
    env: { ENABLE_TOOL_SEARCH: 'false' },
    // Cloud scheduling tools act on the operator's account, never the lab box: off, so the agent never reaches for them.
    permissions: { deny: ['RemoteTrigger', 'CronCreate', 'CronDelete', 'CronList', 'ScheduleWakeup'] },
  }), { mode: 0o644 });
  return p;
})();

/** Argument names that name a target on the FortiSOAR toolkit, beside `module` and `instance`. */
// `dashboard` names the one dashboard a widget lab places on (place_widget, update_dashboard).
const TOOLKIT_TARGET_KEYS = ['module', 'connector', 'server', 'name', 'dashboard'];
/** Claude's own tools that never change anything on the box or the machine; every other built-in is denied unless the step lists it. */
export const READ_BUILTINS = ['Read', 'Glob', 'Grep', 'TodoWrite', 'ToolSearch', 'Skill', 'WaitForMcpServers'];

export type Args = Record<string, JsonValue>;

/** Observe mode: see the builtinRules note in startClaude and the event log in approvedTurn. */
const OBSERVE = process.env.DOCUBOT_OBSERVE === '1';

/** One call a step lets the agent make, and approves when it is asked. */
export interface Allowed {
  tool: string;
  /** Arguments the call must carry (deep equality per declared key). (toolkit 0.4.30+ takes no confirm argument: the client prompt is the gate.) */
  args?: Expect['args'];
  /** The tool acts on the one box the server is configured for and has no argument naming a narrower target. */
  anyTarget?: true;
  /** The tool's confirm gates another action (setup_connector: delete only); the call is matched without one. */
  confirmGatesOtherAction?: true;
  /** The turn is not done until this was approved: `true` keys it by tool, a string is a group (any member satisfies it). */
  required?: boolean | string;
  /** Read the captured call before it is approved. A complaint declines the call and fails the step. */
  check?: (args: Args) => string | undefined;
  /** A complaint declines the call but lets the turn go on: the decline message reaches the agent,
   * which retries with better arguments (an optional enrichment the agent may have to shop for).
   * The turn's own timeout still bounds a agent that never finds an acceptable call. */
  soft?: boolean;
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const matches = (declared: Expect['args'], actual: Args): boolean => Object.entries(declared).every(([k, v]) => same(actual[k], v));
const keyOf = (a: Allowed): string | undefined => (a.required === true ? a.tool : a.required || undefined);

export type ClaudeRun = Awaited<ReturnType<typeof startClaudeApproval>> & {
  /** Where the agent works (the lab folder). */
  cwd: string;
};

/**
 * Start Claude Code in a real terminal under the policy hook, on the operator's own login. The working folder is wiped first
 * unless `keepCwd`. `bash` and `writeFiles` open the narrow built-in rules described below (a step that works on what an earlier step built). The page's skills are installed as the page has a student do it.
 * `mcpEnv` adds server env (a page's FSR_SECRET_* reference) to a private copy of the box's .mcp.json.
 */
export async function startClaude(page: Page, o: { bash?: string | Array<string | { matches?: string; segments?: string[] }> | { matches?: string; segments?: string[] }; writeFiles?: boolean; mcpEnv?: Record<string, string>; keepCwd?: boolean; cols?: number; rows?: number } = {}): Promise<ClaudeRun> {
  const mcp = process.env.DOCUBOT_MCP_CONFIG;
  if (!mcp || !fs.existsSync(mcp)) throw new Error('DOCUBOT_MCP_CONFIG must point at a .mcp.json with the box fortisoar server (an env setup problem, not a content failure).');
  // The operator's subscription login only: an API key in the environment would be used instead and bill the wrong account.
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_AUTH_TOKEN;
  const cwd = AGENT_CWD;
  if (!o.keepCwd) fs.rmSync(cwd, { recursive: true, force: true });
  fs.mkdirSync(cwd, { recursive: true, mode: 0o700 });
  const skills = path.join(cwd, '.claude', 'skills');
  fs.rmSync(skills, { recursive: true, force: true });
  if (!env.flag('DOCUBOT_NO_SKILLS')) toolkitSkills.claude?.(skills);
  let config = path.resolve(mcp);
  if (o.mcpEnv) {
    const conf = JSON.parse(fs.readFileSync(config, 'utf8')) as { mcpServers?: Record<string, { env?: Record<string, string> }> };
    for (const server of Object.values(conf.mcpServers ?? {})) server.env = { ...server.env, ...o.mcpEnv };
    config = path.join(fs.mkdtempSync(path.join(path.dirname(cwd), 'mcp-')), '.mcp.json');
    fs.writeFileSync(config, JSON.stringify(conf, null, 2), { mode: 0o600 });
  }
  // Built-ins that change the machine are allowed only in the shape the step names: a Bash command that fits one of the given
  // shapes (a string is a whole-command shape; an object with `segments` lets the agent join the allowed commands any which
  // way -- the kit's segment mode; a bare object is one shape), and Write/Edit only on a path inside the lab folder (both
  // spellings of a temp path).
  const dirs = [...new Set([cwd, fs.realpathSync(cwd)])];
  // Claude Code tells every session to keep its temporary files in its own scratchpad (/tmp/claude-<uid>/...): a write there is
  // the agent's own scratch, never the box or the student's files, so it is allowed with the lab folder.
  const scratch = typeof process.getuid === 'function' ? [`/tmp/claude-${process.getuid()}`, `/private/tmp/claude-${process.getuid()}`] : [];
  const bashShapes = o.bash === undefined ? [] : Array.isArray(o.bash) ? o.bash : [o.bash];
  const builtinRules = [
    // Observe mode (DOCUBOT_OBSERVE=1, for building a step by hand): any shell command fits, so the trial shows what the
    // agent does instead of where the step's rule stops it. Never set in a capture run.
    ...(OBSERVE ? [{ tool: 'Bash', key: 'command', matches: '[\\s\\S]*' }] : []),
    ...bashShapes.map((b) => (typeof b === 'string' ? { tool: 'Bash', key: 'command', matches: b } : { tool: 'Bash', key: 'command', ...b })),
    ...(o.writeFiles ? ['Write', 'Edit'].map((tool) => ({ tool, key: 'file_path', under: [...dirs, ...scratch] })) : []),
  ];
  if (OBSERVE) console.log('[docubot observe] startClaude: launching');
  const run = await startClaudeApproval(page, {
    mcpConfig: config, cwd, isolation: 'operator-login', callRunMs: 15 * 60 * 1000, cols: o.cols ?? 100, rows: o.rows ?? 90,
    // Deferred tool loading: best-effort off. A settings file env block is the knob's
    // documented home, but on 2.1.33x a session --settings file did NOT disable tool
    // search in practice (seen live: a bare hallucinated McpTaskCheck still reached the
    // hook). The specs therefore also tolerate these denies (SHELL_POKES) -- the deny
    // message teaches the agent either way. The operator's own settings are untouched.
    env: { ENABLE_TOOL_SEARCH: 'false' },
    // --disallowedTools takes the tools out of the model's list (a settings deny only refuses the call, which still shows).
    args: ['--settings', LAB_SETTINGS_JSON, '--disallowedTools', 'RemoteTrigger', 'CronCreate', 'CronDelete', 'CronList', 'ScheduleWakeup'],
    policyExtra: { noConfirm: true, targetKeys: TOOLKIT_TARGET_KEYS, builtins: READ_BUILTINS, builtinRules },
  });
  if (OBSERVE) console.log('[docubot observe] startClaude: launched');
  return { ...run, cwd };
}

/**
 * Decline a call, but do not wait out the client: a declined Claude dialog can take the full call-resolve budget (15 min) to settle,
 * and every caller of this throws right after (or, in observe mode, moves on). The decision is written at once; a bounded wait
 * is enough to let it land.
 */
async function declineQuickly(approval: ClaudeRun['approval'], call: PendingCall): Promise<void> {
  await Promise.race([approval.answer(call, 'decline').catch(() => undefined), new Promise((r) => setTimeout(r, 20_000))]);
}

/**
 * One turn: send the prompt, then approve each declared call as Claude asks, until the turn ends. A write that is not declared is
 * denied by the hook and fails the wait with the policy's reason. When the turn ends before a required call was asked (the
 * model previewed and asked in chat), `nudge` is sent as the student's own reply, up to twice; it decides nothing, the dialog does.
 * Returns the approved calls, in order.
 */
export async function approvedTurn(run: ClaudeRun, prompt: string, allowed: Allowed[], o: { nudge?: string; timeoutMs?: number; tolerateDeny?: RegExp } = {}): Promise<PendingCall[]> {
  try {
    return await approvedTurnInner(run, prompt, allowed, o);
  } catch (err) {
    saveAgentEvidence(run, prompt, err);
    throw err;
  }
}

/**
 * A failed agent turn keeps its evidence: the screen text and every tool call with the policy's verdict, in
 * <target>/.docubot/failures/agent/<time>.json (never wiped by a later run). The failure line alone cannot say what the
 * agent tried; this can, so the cause is found from disk rather than by another live run.
 */
function saveAgentEvidence(run: ClaudeRun, prompt: string, err: unknown): void {
  try {
    const dir = path.join(process.env.DOCUBOT_TARGET ?? '.', '.docubot', 'failures', 'agent');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    fs.writeFileSync(file, JSON.stringify({
      error: String((err as Error)?.message ?? err), prompt,
      calls: run.approval.events().filter((e) => e.hook_event_name === 'PreToolUse')
        .map((e) => ({ tool: e.tool_name, input: e.tool_input, verdict: e.verdict })),
      screen: run.real.term.plainScreen(),
    }, null, 1));
    console.log(`[docubot] agent evidence kept: ${file}`);
  } catch { /* evidence is best effort; the original failure is what the caller sees */ }
}

async function approvedTurnInner(run: ClaudeRun, prompt: string, allowed: Allowed[], o: { nudge?: string; timeoutMs?: number; tolerateDeny?: RegExp } = {}): Promise<PendingCall[]> {
  const { approval, policy, session } = run;
  const timeoutMs = o.timeoutMs ?? 10 * 60 * 1000;
  approval.setExpects(allowed.map((a): Expect => buildExpect(policy, { tool: a.tool, args: a.args ?? {}, decision: 'approve', ...(a.anyTarget ? { anyTarget: true as const } : {}), ...(a.confirmGatesOtherAction ? { confirmGatesOtherAction: true as const } : {}) })));
  const need = new Set(allowed.map(keyOf).filter((k): k is string => !!k));
  const got = new Set<string>();
  const approved: PendingCall[] = [];
  if (OBSERVE) console.log('[docubot observe] approvedTurn: sending the prompt');
  await session.send(prompt);
  if (OBSERVE) console.log('[docubot observe] approvedTurn: prompt sent');
  // A read-only turn lists nothing: there is no call to wait for (pendingAny refuses an empty list), only the turn's end.
  for (let nudges = 0; allowed.length;) {
    const call = await approval.pendingAny(timeoutMs);
    if (OBSERVE) {
      const tail = run.real.term.plainScreen().split('\n').filter((r) => r.trim()).slice(-12).join('\n');
      console.log(`[docubot observe] ${call ? `call ${call.tool} ${JSON.stringify(call.args).slice(0, 200)}` : 'no call (turn ended or wait timed out)'}\n${tail}`);
    }
    if (call) {
      // Several entries can share a tool and its target (a block and a read on the same connector): take the first one whose
      // check accepts these arguments, and complain with the first match's reason only when none does.
      const fits = allowed.filter((a) => a.tool === call.tool && matches(a.args ?? {}, call.args));
      const entry = fits.find((a) => !a.check?.(call.args)) ?? fits[0] ?? allowed.find((a) => a.tool === call.tool);
      // A question the agent asks instead of acting (AskUserQuestion) is declined and the turn goes on: the nudge after the
      // turn tells it to go ahead, and the calls it then makes are still judged by `allowed`.
      if (!entry && !OBSERVE && o.tolerateDeny?.test(call.tool)) {
        await declineQuickly(approval, call);
        continue;
      }
      if (!entry) {
        // Only reachable in observe mode's wider net or a policy gap: a call the step never listed is declined, never approved.
        await declineQuickly(approval, call);
        if (OBSERVE) { console.log(`[docubot observe] declined unlisted ${call.tool} ${JSON.stringify(call.args).slice(0, 300)}`); continue; }
        throw new Error(`${call.tool} is not a call this step allows. Arguments: ${JSON.stringify(call.args).slice(0, 600)}`);
      }
      const complaint = entry.check?.(call.args);
      if (complaint) {
        await declineQuickly(approval, call);
        if (entry.soft) continue;   // optional call: the decline message teaches the agent; it retries within the turn
        throw new Error(`${call.tool} was declined: ${complaint}. Arguments: ${JSON.stringify(call.args).slice(0, 600)}`);
      }
      await approval.answer(call, 'approve');   // the row named "Yes", never "always"
      approved.push(call);
      const key = keyOf(entry);
      if (key) got.add(key);
      continue;
    }
    const missing = [...need].filter((k) => !got.has(k));
    if (!missing.length) break;
    if (nudges++ >= 2) throw new Error(`the turn ended without an approved call for: ${missing.join(', ')}`);
    await session.send(o.nudge ?? 'Yes, go ahead.');
  }
  await approval.turnDone(timeoutMs);
  // A denied call is on the screen the picture would show (and the agent's answer is about it): that is a finding, not a picture.
  // Denies matching `tolerateDeny` are the exception: the agent poked a tool the step deliberately keeps out of its policy
  // (a harmless `ls`, a sleep while waiting) and the deny message taught it; the poke is not a broken capture.
  const deniedAll = approval.events().filter((e) => e.hook_event_name === 'PreToolUse' && e.verdict?.effect === 'deny');
  const denied = o.tolerateDeny ? deniedAll.filter((e) => !o.tolerateDeny!.test(e.tool_name)) : deniedAll;
  if (OBSERVE) {
    const dir = path.join(process.env.DOCUBOT_TARGET ?? '.', '.docubot', 'observe');
    fs.mkdirSync(dir, { recursive: true });
    const out = path.join(dir, `observe-${Date.now()}.json`);
    fs.writeFileSync(out, JSON.stringify(approval.events().filter((e) => e.hook_event_name === 'PreToolUse')
      .map((e) => ({ tool: e.tool_name, input: e.tool_input, verdict: e.verdict })), null, 1));
    console.log(`[docubot observe] ${approval.events().length} hook events, ${denied.length} denied: ${out}`);
    return approved;
  }
  if (denied.length) throw new Error(`the policy denied ${denied.length} call(s): ${denied.map((e) => `${e.tool_name} ${JSON.stringify(e.tool_input).slice(0, 200)} (${e.verdict.reason})`).join('; ')}`);
  return approved;
}

/**
 * The governedTurn form of approvedTurnOnce: one claude session, one turn, the same picture. The step declares its calls as
 * GovernedAllow entries (exact tool names; `required: false` for an optional call), and a refused call fails the turn unless
 * its tool is listed in `tolerateDeny` with a reason. Chapters move onto this one at a time; approvedTurnOnce stays for the rest.
 */
export async function governedTurnOnce(
  page: Page,
  prompt: string,
  allow: GovernedAllow[],
  o: { nudge?: string; timeoutMs?: number; tolerateDeny?: GovernedTolerate[]; snap?: (run: ClaudeRun) => ReturnType<typeof snapFrom> } & Parameters<typeof startClaude>[1] = {},
): Promise<{ record: GovernedRecord; held: Awaited<ReturnType<typeof snapFrom>>; plain: string }> {
  const run = await startClaude(page, o);
  try {
    const record = await governedTurn(governClaude(run.approval, run.session, run.policy), {
      // A declared call with no args means "any arguments" (as in approvedTurnInner): undefined args crash the hook's matcher.
      prompt, allow: allow.map((a) => ({ ...a, args: a.args ?? {} })), tolerateDeny: o.tolerateDeny, nudge: o.nudge, timeoutMs: o.timeoutMs,
    });
    return { record, held: await (o.snap ? o.snap(run) : snapFrom(run, prompt)), plain: run.real.term.plainScreen() };
  } finally {
    run.session.kill();
  }
}

/**
 * governedTurn inside a session the step already started (startClaude) and will picture itself (capture.agent(id, run.real)):
 * the same turn as governedTurnOnce, without starting or killing the session.
 */
export async function governedTurnIn(
  run: ClaudeRun,
  prompt: string,
  allow: GovernedAllow[],
  o: {
    nudge?: string; timeoutMs?: number; tolerateDeny?: GovernedTolerate[];
    /** A new Claude session for a retake: a take that showed a refused call is not kept (kit governedTurn). */
    fresh?: () => Promise<ClaudeRun>;
    /** Called with the run whose take was kept (the clean one): capture its terminal, not the first run's. */
    onKeep?: (kept: ClaudeRun) => void;
    /** Put the box back before a retake (kit governedTurn): a writing take is never retaken without it. */
    rearrange?: () => unknown | Promise<unknown>;
  } = {},
): Promise<GovernedRecord> {
  const runs = new Map<unknown, ClaudeRun>();
  const first = governClaude(run.approval, run.session, run.policy);
  runs.set(first, run);
  return governedTurn(first, {
    prompt, allow: allow.map((a) => ({ ...a, args: a.args ?? {} })), tolerateDeny: o.tolerateDeny, nudge: o.nudge, timeoutMs: o.timeoutMs,
    rearrange: o.rearrange,
    fresh: o.fresh && (async () => {
      const r = await o.fresh!();
      const s = governClaude(r.approval, r.session, r.policy);
      runs.set(s, r);
      return s;
    }),
    // The picture hook is always set: a take with a refused call is never a keeper (the kit retakes it, or fails the turn).
    shot: (_record, session) => { o.onKeep?.(runs.get(session) ?? run); },
  });
}

/**
 * Claude Code's finished-turn status row: "Baked for 57s . done 9:21 AM" (the verb varies, past a minute
 * "Worked for 4m 0s . done"; docubot's own turn-done detection counts the same shape). The picture ends at the
 * last row matching it, so the empty rows and the idle input box below a short answer drop out of the clip.
 * No `g` flag: a global RegExp keeps lastIndex across `test` calls and would skip every other row.
 */
const TURN_DONE_ROW = /for (?:\d+h )?(?:\d+m )?\d+s.*\bdone\b/i;

/**
 * The terminal now, held until the step's effect checks pass: hand it to `capture.agent(id, held)`. The picture is the WHOLE
 * conversation: it starts at the session's first prompt (the row that starts with the page's first words, the first copy), the
 * terminal is grown to hold every turn, and it ends at the last turn's done row, so trailing blank rows and the idle input box are
 * not in the clip. A picture that cannot hold the conversation is refused by the kit, never cut.
 */
export function snapFrom(run: ClaudeRun, prompt: string) {
  const first = escapeRe(prompt.split('\n')[0].trim().slice(0, 24));
  return run.real.snap({ startAt: new RegExp(`^\\s*[>❯]\\s+${first}`), whole: true, endAt: TURN_DONE_ROW });
}

/** The agent's visible text, for a check that something never reached the screen. */
export const plainScreen = (run: ClaudeRun): string => run.real.term.plainScreen();

/**
 * startClaude -> one approvedTurn -> snapFrom -> plainScreen -> kill: the shape
 * most agent steps use, one turn in a throwaway session. `o` passes straight
 * through to startClaude (bash, writeFiles, mcpEnv, keepCwd) beside the turn's
 * nudge/timeout. For a session that must continue across steps, or several
 * turns in one session, drive startClaude/approvedTurn directly.
 */
export async function approvedTurnOnce(
  page: Page,
  prompt: string,
  allowed: Allowed[],
  // snap: where the picture starts (default: the prompt). A long build passes its own, e.g. the last tool row.
  o: { nudge?: string; timeoutMs?: number; tolerateDeny?: RegExp; snap?: (run: ClaudeRun) => ReturnType<typeof snapFrom> } & Parameters<typeof startClaude>[1] = {},
) {
  const run = await startClaude(page, o);
  try {
    await approvedTurn(run, prompt, allowed, { nudge: o.nudge, timeoutMs: o.timeoutMs, tolerateDeny: o.tolerateDeny });
    return { run, held: await (o.snap ? o.snap(run) : snapFrom(run, prompt)), plain: run.real.term.plainScreen() };
  } finally {
    run.session.kill();
  }
}
