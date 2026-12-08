// GitHub Copilot CLI in a real terminal (the kit's RealTerminal: ttyd + Playwright), the way a student runs `copilot`
// in the lab folder. Copilot keeps its settings in COPILOT_HOME (default ~/.copilot); a run uses its own home under
// .agent-lab/copilot-home holding only the student's mcp-config.json, so the operator's own Copilot settings are never
// read or changed. Sign-in comes from the operator's stored login (the OS keychain), which an isolated home still sees.
//
// Approvals: Copilot asks before EVERY MCP tool, reads included ("Do you want to use this tool?" with 1. Yes,
// 2. Yes, and don't ask again..., 3. No (Esc)). The driver answers 1 (Enter) for a tool this run knows reads, and
// only for those; a write is answered by the step itself. Row 2 is never pressed.
import { chromium } from '@playwright/test';
import { RealTerminal } from 'docubot';
import { env } from 'docubot';
import * as fs from 'fs';
import * as path from 'path';
import { AGENT_CWD } from './agentlab';

export const COPILOT_HOME = path.join(env.value('DOCUBOT_TARGET', process.cwd()), '.agent-lab', 'copilot-home');
/** Copilot's per-tool approval box. */
export const COPILOT_ASK = /Do you want to use this tool\?/;
/** The folder-trust gate shown the first time Copilot opens a folder. */
const TRUST = /Do you trust the files in this folder\?/;
/** A turn still running: the footer offers ctrl+c to interrupt it. */
const RUNNING = /ctrl\+c interrupt/;
/** FortiSOAR tools that change nothing: the driver approves these on its own. Anything else stops the turn loop. */
export const COPILOT_READS = new Set([
  'whoami', 'list_instances', 'list_modules', 'describe_module', 'list_connectors', 'list_connector_operations',
  'lookup_connector_operation', 'search_records', 'find_records', 'get_record', 'picklists', 'survey_box',
  'list_related_records', 'record_timeline', 'list_playbook_runs', 'get_playbook_run', 'get_playbook_yaml',
  'list_ai_config', 'list_agent_sessions', 'list_pending_inputs', 'playbook_yaml_reference', 'healthcheck_connector',
]);

/** The student's mcp-config.json: the box server from the run's .mcp.json, in Copilot's form (type local, all tools). */
function writeStudentConfig(): void {
  const src = process.env.DOCUBOT_MCP_CONFIG;
  if (!src || !fs.existsSync(src)) throw new Error('DOCUBOT_MCP_CONFIG must point at a .mcp.json with the box fortisoar server (an env setup problem, not a content failure).');
  const servers = (JSON.parse(fs.readFileSync(src, 'utf8')).mcpServers ?? {}) as Record<string, { command: string; args?: string[]; env?: Record<string, string> }>;
  const srv = servers.fortisoar ?? Object.values(servers)[0];
  if (!srv) throw new Error(`${src} names no MCP server`);
  fs.mkdirSync(COPILOT_HOME, { recursive: true, mode: 0o700 });
  const cfg = { mcpServers: { fortisoar: { type: 'local', command: srv.command, args: srv.args ?? ['mcp'], ...(srv.env ? { env: srv.env } : {}), tools: ['*'] } } };
  fs.writeFileSync(path.join(COPILOT_HOME, 'mcp-config.json'), JSON.stringify(cfg, null, 2), { mode: 0o600 });
}

const settle = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The tool name the open approval box asks about (its title row), or null when none is open. */
export function askedTool(screen: string): string | null {
  if (!COPILOT_ASK.test(screen)) return null;
  const head = screen.slice(0, screen.search(COPILOT_ASK));
  const titles = [...head.matchAll(/^│ ([a-z_]+)\s+│\s*$/gm)];
  return titles.length ? titles[titles.length - 1][1] : null;
}

/** Start Copilot in the lab folder: trust gate answered "1. Yes" (this session only), ready at the prompt. */
export async function startCopilotReal(source: Parameters<typeof RealTerminal.start>[0] | null, opts: { cols?: number; rows?: number } = {}): Promise<RealTerminal> {
  writeStudentConfig();
  fs.mkdirSync(AGENT_CWD, { recursive: true, mode: 0o700 });
  const own = source ? null : await chromium.launch();
  const t = await RealTerminal.start(source ?? own!, {
    file: 'copilot', cwd: AGENT_CWD, cols: opts.cols ?? 110, rows: opts.rows ?? 40,
    env: { ...process.env, COPILOT_HOME, COPILOT_AUTO_UPDATE: 'false', TERM: 'xterm-256color', COLORTERM: 'truecolor' },
    envKeys: ['COPILOT_HOME', 'COPILOT_AUTO_UPDATE', ...(process.env.PYFSR_INSTANCES ? ['PYFSR_INSTANCES'] : [])],
  });
  if (own) {
    const kill = t.kill.bind(t);
    t.kill = () => { kill(); void own.close().catch(() => undefined); };
  }
  await t.waitFor('copilot started', (s) => TRUST.test(s) || /Interactive/.test(s), 90_000);
  if (TRUST.test(t.term.plainScreen())) {
    t.term.enter();   // "1. Yes" is the highlighted row; never row 2 (remember this folder)
    await t.waitFor('trust accepted', (s) => !TRUST.test(s), 30_000);
  }
  await t.waitFor('copilot prompt', (s) => /Interactive/.test(s) && !RUNNING.test(s), 60_000);
  return t;
}

/** Type a slash command and submit it. */
export async function copilotSlash(t: RealTerminal, cmd: string): Promise<void> {
  t.term.type(cmd);
  await settle(500);
  t.term.enter();
}

/**
 * Send `prompt` and drive the turn: every READ tool's approval, and every write `allow` accepts (the step's own scratch
 * target, judged on the box's tool name and arguments), is answered 1. Yes. Returns when the turn ends (null)
 * or when a non-read tool asks (its name; the box is left open for the step to photograph and answer).
 */
export async function copilotTurn(t: RealTerminal, prompt: string | null, timeoutMs = 8 * 60_000, allow: (tool: string, box: string) => boolean = () => false): Promise<string | null> {
  if (prompt !== null) {
    t.term.type(prompt);
    // A long prompt is typed key by key (a YAML prompt takes over a minute). An Enter sent before the input box has
    // drawn the last line is dropped, so wait for that line, then submit, and submit again if the turn has not started.
    const last = prompt.split('\n').filter((l) => l.trim()).pop()!.trim().slice(-30);
    await t.waitFor('prompt typed', (s) => s.includes(last), 5 * 60_000);
    const started = (s: string) => RUNNING.test(s) || COPILOT_ASK.test(s);
    for (let i = 0; ; i++) {
      await settle(1_000);
      t.term.enter();
      try { await t.waitFor('turn started', started, 15_000); break; } catch (e) { if (i >= 2) throw e; }
    }
  }
  const end = Date.now() + timeoutMs;
  let idleSince = 0;
  while (Date.now() < end) {
    const s = t.term.plainScreen();
    const tool = askedTool(s);
    if (COPILOT_ASK.test(s)) {
      idleSince = 0;
      // The open box's text (tool + arguments): what a step's allow rule judges a write by.
      const boxOf = (x: string) => x.slice(Math.max(0, x.lastIndexOf('╭', x.search(COPILOT_ASK))));
      const box = boxOf(s);
      if (!tool || !(COPILOT_READS.has(tool) || allow(tool, box))) return tool ?? 'unknown';
      t.term.enter();   // 1. Yes (highlighted); never row 2
      // Answered once this box is gone. Copilot often asks for the same tool again at once (two searches in a
      // row), so a tool-name test would wait on the next ask forever; the box's arguments tell the two apart.
      await t.waitFor(`${tool} answered`, (x) => !COPILOT_ASK.test(x) || boxOf(x) !== box, 30_000);
      continue;
    }
    if (!RUNNING.test(s)) {
      if (!idleSince) idleSince = Date.now();
      if (Date.now() - idleSince > 4_000) return null;
    } else idleSince = 0;
    await settle(500);
  }
  throw new Error(`copilot turn did not finish in ${Math.round(timeoutMs / 1000)}s\n${t.term.plainScreen().split('\n').slice(-20).join('\n')}`);
}
