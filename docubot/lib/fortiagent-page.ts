// Shared setup for the FortiAgent tab specs (chapters 7-10): install the toolkit's skills into FortiAgent, find the MCP
// server that runs the pinned toolkit, the approval rule builder, the question policy, and the picture masks.
// Driving, locking and rule restore stay in docubot's FortiagentApp / withFortiagentApp.
import * as os from 'os';
import * as path from 'path';
import * as fs from 'fs';
import { spawn, spawnSync } from 'child_process';
import { expect } from 'docubot';
import type { ApprovalSheet, FortiagentApp } from 'docubot/agents';
import { boxHost, boxIdentity, toolkitVenvMasks } from 'docubot/products/fortisoar';
import './pageToolkit';

const FA = process.env.FORTIAGENT_BIN || '/Applications/FortiAgent.app/Contents/Resources/bin/fortiagent';

export const text = (v: unknown) => JSON.stringify(v ?? '');
export const stamp = (tag: string) => (m: string) => console.log(`[${tag} ${new Date().toISOString().slice(11, 19)}] ${m}`);

/** The pinned toolkit CLI beside DOCUBOT_PYTHON (the page venv). */
export const pageToolkitBin = () =>
  path.join(path.dirname(process.env.DOCUBOT_PYTHON || process.env.FSR_PYTHON || ''), 'fsr-agentic-toolkit');

function fa(args: string[]): string {
  const r = spawnSync(FA, args, { encoding: 'utf8', input: '', timeout: 60_000 });
  if (r.status !== 0) throw new Error(`fortiagent ${args.join(' ')}: ${r.stderr || r.stdout}`);
  return r.stdout;
}

/** Install the pinned toolkit's skills into FortiAgent (page 06-02 section 4) and return the server that runs it. */
export function prepareFortiagent(log: (m: string) => void): string {
  const bin = pageToolkitBin();
  // The skills install talks to the running engine. A cold start (app quit) has none: launch the app the way docubot does
  // (debug port 9334; 9333 is often another program's), then wait for the engine's runtime file.
  const runtime = path.join(os.homedir(), 'Library', 'Application Support', 'ftnt-ai-agent-harness', 'engine', 'runtime.json');
  if (!fs.existsSync(runtime)) {
    log('FortiAgent is not running; launching it');
    spawn('/Applications/FortiAgent.app/Contents/MacOS/FortiAgent', ['--remote-debugging-port=9334'], { detached: true, stdio: 'ignore' }).unref();
    const until = Date.now() + 120_000;
    while (!fs.existsSync(runtime) && Date.now() < until) spawnSync('sleep', ['2']); // deliberate: poll for the engine's file
    expect(fs.existsSync(runtime), 'FortiAgent engine did not start within 120 s').toBe(true);
  }
  // The engine can be slow right after a restart; the install is idempotent, so a second try only finishes it.
  let sk = spawnSync(bin, ['skills', '--install', '--client', 'fortiagent'], { encoding: 'utf8', timeout: 300_000 });
  for (let i = 0; i < 2 && sk.status !== 0; i++) {
    log(`skills install exited ${sk.status}; retrying`);
    sk = spawnSync(bin, ['skills', '--install', '--client', 'fortiagent'], { encoding: 'utf8', timeout: 300_000 });
  }
  expect(sk.status, `skills --install --client fortiagent: ${sk.stdout}${sk.stderr}`).toBe(0);
  const rows = JSON.parse(fa(['mcp', 'list', '--json'])) as { id: string; enabled?: boolean; userConfig?: { command?: string } }[];
  const hit = rows.filter((s) => s.enabled !== false && String(s.userConfig?.command || '') === bin);
  if (hit.length !== 1) throw new Error(`need exactly one enabled FortiAgent server running ${bin} (chapter 6 adds it); found ${hit.map((s) => s.id).join(', ') || 'none'}`);
  log(`server ${hit[0].id}; skills: ${sk.stdout.split('\n').filter(Boolean).length} lines`);
  return hit[0].id;
}

/** The step's own writes, and nothing else: tool name plus a check on the engine's real input. */
export const allowOnly = (rules: Array<[RegExp, (i: Record<string, any>) => boolean]>) =>
  (s: ApprovalSheet, input?: Record<string, unknown>) => rules.some(([tool, ok]) => tool.test(s.tool) && !!input && ok(input as Record<string, any>));

/** A question card: take the option the agent marks (Recommended); anything else is declined by the driver's policy. */
export const recommended = async (q: { options: { label: string }[] }) =>
  (q.options.some((o) => /Recommended/i.test(o.label)) ? { answer: /Recommended/i } : undefined);

/** The picture policy every FortiAgent tab uses: box host, login and home paths shown as placeholders. */
export function fortiagentShot(capture: { shot: (...a: any[]) => Promise<unknown> }) {
  const host = boxHost();
  const who = boxIdentity();
  // The macOS temp root (the page check's screenshots, an agent's scratch folder), in both spellings an answer prints.
  const tmp = fs.realpathSync(os.tmpdir()).replace(/\/+$/, '');
  const showAs = { ...Object.fromEntries(toolkitVenvMasks()), [tmp]: '/tmp', [tmp.replace(/^\/private/, '')]: '/tmp', [os.homedir()]: '/Users/student',
    [host]: 'fortisoar.example.com', [host.replace(/:\d+$/, '')]: 'fortisoar.example.com', [who.loginid]: 'agentlab', [who.name]: 'Agent Lab' };
  return (app: FortiagentApp, id: string) => capture.shot(app.page, id, { showAs, scrubSkip: ['date-or-time'] });
}
