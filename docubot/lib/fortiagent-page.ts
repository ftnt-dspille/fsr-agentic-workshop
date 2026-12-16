import { OPERATOR_EMAIL_RE, UNALLOWED_IPV4_RE, env } from 'docubot';
// Shared setup for the FortiAgent tab specs (chapters 7-10): install the toolkit's skills into FortiAgent, find the MCP
// server that runs the pinned toolkit, the approval rule builder, the question policy, and the picture masks.
// Driving, locking and rule restore stay in docubot's FortiagentApp / withFortiagentApp.
import * as os from 'os';
import * as path from 'path';
import * as fs from 'fs';
import { createHash } from 'crypto';
import { spawn, spawnSync } from 'child_process';
import { expect } from 'docubot';
import { FortiagentApp, FortiagentEngine, type ApprovalSheet } from 'docubot/agents';
import { boxHost, boxIdentity, toolkitVenvMasks } from 'docubot/products/fortisoar';
import './pageToolkit';

/** Two paths name the same program (a linked venv in another checkout counts as the same). */
const sameFile = (a: string, b: string): boolean => {
  if (a === b) return true;
  try { return fs.realpathSync(a) === fs.realpathSync(b); } catch { return false; }
};
import { toolkitReadTools } from './toolkit-reads';


const FA = process.env.FORTIAGENT_BIN || '/Applications/FortiAgent.app/Contents/Resources/bin/fortiagent';

export const text = (v: unknown) => JSON.stringify(v ?? '');
export const stamp = (tag: string) => (m: string) => console.log(`[${tag} ${new Date().toISOString().slice(11, 19)}] ${m}`);

/** The pinned toolkit CLI beside DOCUBOT_PYTHON (the page venv). */
// Same resolution as the toolkit's own CLI path (docubot's env accessor: DOCUBOT_PYTHON, alias FSR_PYTHON), so the check and the
// chapter-6 arrange (writeClaudeMcpJson) name one binary.
export const pageToolkitBin = () => {
  const py = env.optional('DOCUBOT_PYTHON');
  return py && py.includes(path.sep) ? path.join(path.dirname(py), 'fsr-agentic-toolkit') : 'fsr-agentic-toolkit';
};

function fa(args: string[]): string {
  const r = spawnSync(FA, args, { encoding: 'utf8', input: '', timeout: 60_000 });
  if (r.status !== 0) throw new Error(`fortiagent ${args.join(' ')}: ${r.stderr || r.stdout}`);
  return r.stdout;
}

/** Install the pinned toolkit's skills into FortiAgent (page 06-02 section 4) and return the server that runs it. */
/** One `GET /v1/health` to the engine in runtime.json (about 50 ms). A runtime.json left by a dead engine reads as down. */
function engineHealthy(runtime: string): boolean {
  if (!fs.existsSync(runtime)) return false;
  // A child node: prepareFortiagent is synchronous, and the token stays out of any command line.
  const probe = `const rt=JSON.parse(require('fs').readFileSync(process.argv[1],'utf8'));try{process.kill(rt.pid,0)}catch{process.exit(1)}
fetch('http://'+rt.host+':'+rt.port+'/v1/health',{headers:{Authorization:'Bearer '+rt.token},signal:AbortSignal.timeout(3000)})
.then(r=>r.json()).then(j=>process.exit(j.status==='ok'?0:1),()=>process.exit(1))`;
  return spawnSync(process.execPath, ['-e', probe, runtime], { timeout: 10_000 }).status === 0;
}

/** Run one setup phase, log how long it took, and fail with the phase name when it runs past its limit. */
function phase<T>(log: (m: string) => void, name: string, limitMs: number, fn: () => T): T {
  const t0 = Date.now();
  const out = fn();
  const ms = Date.now() - t0;
  log(`preflight: ${name} ${(ms / 1000).toFixed(1)}s`);
  if (ms > limitMs) log(`preflight: ${name} took over ${limitMs / 1000}s (a healthy run takes far less); see the engine log`);
  return out;
}

/**
 * Remove FortiAgent memory entries that name a lab address, a host or an e-mail address. The agent saves what it learns
 * (a box's host, an operator's address) and repeats it in later answers, where a picture would show it: scrubbed before
 * every spec, so no turn starts with it. Other memories stay. Returns how many entries went.
 */
function scrubFortiagentMemory(runtime: string): number {
  const job = `const rt=JSON.parse(require('fs').readFileSync(process.argv[1],'utf8'));
const base='http://'+rt.host+':'+rt.port+'/v1';const h={Authorization:'Bearer '+rt.token,'Content-Type':'application/json'};
const bad=/\\b10\\.\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}\\b|\\b(?:\\d{1,3}\\.){3}\\d{1,3}:\\d{2,5}\\b|[\\w.+-]+@[\\w-]+\\.[\\w.]+|\\b[\\w-]+\\.(?:fortidemo|fortilab|forticloud|fortinet)\\.[a-z]+\\b|:\\d{4,5}\\b/i;
(async()=>{const m=await (await fetch(base+'/memory',{headers:h,signal:AbortSignal.timeout(10000)})).json();let gone=0;
for(const t of ['memory','user']){const e=(m[t]&&m[t].entries)||[];const txt=(x)=>typeof x==='string'?x:String(x&&x.text||'');const keep=e.filter(x=>!bad.test(txt(x)));
if(keep.length!==e.length){gone+=e.length-keep.length;const r=await fetch(base+'/memory/'+t,{method:'PUT',headers:h,body:JSON.stringify({entries:keep.map(txt)}),signal:AbortSignal.timeout(10000)});if(!r.ok)throw new Error(t+' PUT '+r.status+' '+(await r.text()).slice(0,200));}}
console.log(gone);})().catch(e=>{console.error(String(e));process.exit(1)})`;
  const r = spawnSync(process.execPath, ['-e', job, runtime], { encoding: 'utf8', timeout: 30_000 });
  if (r.status !== 0) throw new Error(`FortiAgent memory scrub failed: ${(r.stderr || '').slice(-300)}`);
  return Number(r.stdout.trim()) || 0;
}

/** KEY=VALUE lines of an env file, quotes stripped (FSR_* only: the box address and its login). */
function boxEnv(file: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^\s*(?:export\s+)?(FSR_[A-Z_]+)\s*=\s*(.*?)\s*$/);
    if (!m) continue;
    let v = m[2];
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    out[m[1]] = v;
  }
  return out;
}

/**
 * Point FortiAgent's lab server at THIS run's box. Chapter 6 adds the server once with the box coordinates of the run that
 * added it, stored as secrets; every later chapter reused them, so a run against another box sent the agent's tools to the
 * old one (live: ch07 checked one box's alerts while the agent changed another's). Each run rewrites the lab registry and
 * the server's FSR_* variables from DOCUBOT_FSR_ENV_FILE, then restarts the server so it reconnects with them.
 */
function syncLabServerBox(bin: string, log: (m: string) => void): void {
  const envFile = process.env.DOCUBOT_FSR_ENV_FILE;
  if (!envFile) throw new Error('DOCUBOT_FSR_ENV_FILE is not set: cannot point the FortiAgent lab server at the run\'s box');
  const file = path.resolve(envFile);
  const vars = boxEnv(file);
  if (!vars.FSR_BASE_URL) throw new Error(`${path.basename(file)} names no FSR_BASE_URL`);
  const reg = path.join(os.homedir(), '.docubot', 'fsa-lab-instances.toml');
  fs.mkdirSync(path.dirname(reg), { recursive: true });
  fs.writeFileSync(reg, `default = "lab"\n\n[instances.lab]\nenv_file = ${JSON.stringify(file)}\n`, { mode: 0o600 });
  type Row = { id: string; userConfig?: { command?: string } };
  const rows = (JSON.parse(fa(['mcp', 'list', '--json'])) as Row[]).filter((s) => String(s.userConfig?.command || '') === bin);
  // An update restarts FortiAgent's whole MCP pool under every running turn (this run's first turn and other sessions' chats:
  // live, the first call then hung 10 min). So the server is written only when its box changed, never disabled and enabled
  // app-wide, and the run waits for it to answer again (the readiness poll in prepareFortiagent).
  const want = Object.entries({ ...vars, PYFSR_INSTANCES: reg }).sort(([a], [b]) => a.localeCompare(b));
  const stamp = path.join(os.homedir(), '.docubot', 'fsa-lab-server.json');
  const digest = createHash('sha256').update(JSON.stringify([bin, want])).digest('hex');
  const had = fs.existsSync(stamp) ? JSON.parse(fs.readFileSync(stamp, 'utf8')) as Record<string, string> : {};
  for (const s of rows) {
    if (had[s.id] === digest) { log(`preflight: lab server ${s.id} already targets ${new URL(vars.FSR_BASE_URL).host}; not restarted`); continue; }
    fa(['mcp', 'update', s.id, ...want.flatMap(([k, v]) => ['--env', `${k}=${v}`])]);
    had[s.id] = digest;
    fs.writeFileSync(stamp, JSON.stringify(had), { mode: 0o600 });
    log(`preflight: lab server ${s.id} now targets ${new URL(vars.FSR_BASE_URL).host}`);
  }
}

export function prepareFortiagent(log: (m: string) => void): string {
  const bin = pageToolkitBin();
  const runtime = path.join(os.homedir(), 'Library', 'Application Support', 'ftnt-ai-agent-harness', 'engine', 'runtime.json');
  phase(log, 'engine answers', 5_000, () => {
    if (engineHealthy(runtime)) return;
    // A cold start (app quit) has no engine: launch the app the way docubot does (9334; 9333 is often another program's).
    log('preflight: no engine answers; launching FortiAgent');
    spawn('/Applications/FortiAgent.app/Contents/MacOS/FortiAgent', ['--remote-debugging-port=9334'], { detached: true, stdio: 'ignore' }).unref();
    const until = Date.now() + 120_000;
    while (!engineHealthy(runtime) && Date.now() < until) spawnSync('sleep', ['2']); // deliberate: poll the engine's health
    expect(engineHealthy(runtime), 'FortiAgent engine did not answer within 120 s of launching the app').toBe(true);
  });
  // A pending skill proposal whose only findings are quality advice (wording) is acknowledged before the install, so the
  // install is not refused by it. Any other finding stops the run here with the kit's message (the kit changes nothing then).
  const kit = process.env.DOCUBOT_KIT ?? path.join(os.homedir(), 'PycharmProjects', 'TEC', 'docubot');
  phase(log, 'skill proposals', 30_000, () => {
    const ack = spawnSync(path.join(kit, 'node_modules', '.bin', 'tsx'), [path.join(kit, 'tools', 'skill-ack-quality.mts')], { encoding: 'utf8', timeout: 60_000 });
    for (const l of `${ack.stdout}`.split('\n').filter(Boolean)) log(`preflight: ${l}`);
    expect(ack.status, `skill-ack-quality: ${ack.stderr || ack.stdout}`.trim()).toBe(0);
  });
  const scrubbed = phase(log, 'memory scrub', 10_000, () => scrubFortiagentMemory(runtime));
  if (scrubbed) log(`preflight: removed ${scrubbed} FortiAgent memory entr${scrubbed === 1 ? 'y' : 'ies'} naming a host, lab address or e-mail`);
  // Idempotent: a skill already filed by this toolkit version costs one read (0.1 s live); a full install is about 5 s.
  // The engine can be slow to answer right after launch ("engine GET /skills: TimeoutError after 20.0s; retrying"): a timed-out
  // install is not a refusal, so it is tried again (twice more at most). Any other failure stays fatal at once.
  const sk = phase(log, 'skills install', 30_000, () => {
    const install = () => spawnSync(bin, ['skills', '--install', '--client', 'fortiagent'], { encoding: 'utf8', timeout: 120_000 });
    let r = install();
    for (let i = 0; i < 2 && r.status !== 0 && /TimeoutError/.test(`${r.stdout}${r.stderr}`); i++) {
      log(`skills install timed out at the engine; trying again (${i + 1} of 2)`);
      r = install();
    }
    return r;
  });
  expect(sk.status, `skills --install --client fortiagent: ${sk.stdout}${sk.stderr}`).toBe(0);
  phase(log, 'lab server box', 30_000, () => syncLabServerBox(bin, log));
  const id = phase(log, 'lab server ready', 60_000, () => {
    type Row = { id: string; enabled?: boolean; status?: string; userConfig?: { command?: string } };
    const mine = (): Row[] => (JSON.parse(fa(['mcp', 'list', '--json'])) as Row[]).filter((s) => s.enabled !== false && sameFile(String(s.userConfig?.command || ''), bin));
    let hit = mine();
    if (hit.length !== 1) {
      // Name every row the check saw, so the failure shows which server is missing, disabled or pointed at another venv.
      const all = (JSON.parse(fa(['mcp', 'list', '--json'])) as Row[])
        .filter((s) => s.userConfig?.command || s.id === 'fortisoar')
        .map((s) => `${s.id} (enabled ${s.enabled !== false}, status ${s.status ?? '?'}, command ${s.userConfig?.command ?? 'none'})`);
      throw new Error(`need exactly one enabled FortiAgent server running ${bin} (chapter 6 adds it); found ${hit.map((s) => s.id).join(', ') || 'none'}; rows: ${all.join('; ') || 'no user servers'}`);
    }
    // A server that never connects leaves every turn without its tools: fail here, not after a silent turn.
    // 1.0.2 reports a running server as "ready" (no app attached) or "connected" (the app open): both mean its tools are listed.
    const up = (st?: string) => st === 'ready' || st === 'connected';
    const until = Date.now() + 60_000;
    while (!up(hit[0]?.status) && Date.now() < until) { spawnSync('sleep', ['2']); hit = mine(); } // deliberate: poll the server's status
    if (!up(hit[0]?.status)) throw new Error(`FortiAgent server ${hit[0]?.id} is "${hit[0]?.status}", not ready or connected, after 60 s; see the engine log (mcp-bridge lines)`);
    return hit[0].id;
  });
  log(`server ${id}; skills: ${sk.stdout.split('\n').filter(Boolean).length} lines`);
  return id;
}

/** Servers this wave turned off, so `make fa-restore` turns exactly those back on. */
export const QUIETED = path.join(os.homedir(), '.docubot', 'fa-quieted.json');

/**
 * Turn off every enabled MCP server except `keep` (the toolkit's). The app starts each enabled server when it connects, and
 * live 1.0.2 the operator's built-ins (Mantis, PMDB, Outlook) held a cold start for ~35 s and the first turn ~10 s more. They
 * stay off for the wave; each id is recorded in QUIETED first, and `make fa-restore` turns them back on.
 */
export function quietOtherServers(keep: string, log: (m: string) => void): void {
  // App-wide OFF breaks every other session's FortiAgent chats: picture runs use enterPictureSpace instead.
  if (!env.flag('FA_FORCE_APPWIDE_OFF')) throw new Error('quietOtherServers turns servers off app-wide and is retired: use enterPictureSpace (FA_FORCE_APPWIDE_OFF=1 forces it)');
  const rows = JSON.parse(fa(['mcp', 'list', '--json'])) as { id: string; enabled?: boolean }[];
  const off = rows.filter((s) => s.enabled !== false && s.id !== keep).map((s) => s.id);
  if (!off.length) return;
  const had: string[] = fs.existsSync(QUIETED) ? JSON.parse(fs.readFileSync(QUIETED, 'utf8')).ids ?? [] : [];
  fs.mkdirSync(path.dirname(QUIETED), { recursive: true });
  fs.writeFileSync(QUIETED, JSON.stringify({ ids: [...new Set([...had, ...off])] }));   // recorded before any change
  for (const id of off) fa(['mcp', 'disable', id]);
  log(`preflight: turned off ${off.join(', ')} for this wave (make fa-restore turns them back on)`);
}

/** Turn the servers quietOtherServers recorded back on, then forget them. */
export function restoreOtherServers(log: (m: string) => void = console.log): void {
  if (!fs.existsSync(QUIETED)) { log('fa-restore: nothing recorded'); return; }
  const ids: string[] = JSON.parse(fs.readFileSync(QUIETED, 'utf8')).ids ?? [];
  for (const id of ids) fa(['mcp', 'enable', id]);
  fs.rmSync(QUIETED);
  log(`fa-restore: turned ${ids.join(', ') || 'nothing'} back on`);
}


/** The step's own writes, and nothing else: tool name plus a check on the engine's real input. */
// A read (the toolkit marks it readOnlyHint) is always approved: a step lists only the writes it allows.
export const allowOnly = (rules: Array<[RegExp, (i: Record<string, any>) => boolean]>) =>
  (s: ApprovalSheet, input?: Record<string, unknown>) => isToolkitRead(s.tool)
    || rules.some(([tool, ok]) => tool.test(s.tool) && !!input && ok(input as Record<string, any>));
const isToolkitRead = (tool: string) => toolkitReadTools().has(tool.replace(/^.*__/, ''));

/** A question card: take the option the agent marks (Recommended); anything else is declined by the driver's policy. */
/**
 * The answer a student would take: the option the agent marks "(Recommended)", else the one it marks "(default)"
 * (FortiAgent's role question marks "Full App Permissions (default)" and nothing else; dismissing it ended the turn
 * with no module made). No marked option: undefined, so the card is declined.
 */
export const recommended = async (q: { options: { label: string }[] }) =>
  (q.options.some((o) => /Recommended/i.test(o.label)) ? { answer: /Recommended/i }
    : q.options.some((o) => /\(default\)/i.test(o.label)) ? { answer: /\(default\)/i } : undefined);

/** What FortiAgent and the agent print for a call the person declined or cancelled (tool rows and reply prose). */
export const SHOWS_A_REFUSAL = /\b(?:was|were|got|been) (?:denied|declined|cancell?ed)\b|\b(?:call|tool|card|approval) was rejected\b|\b(?:denied|declined) at the approval\b|\bdeclined (?:a|one|the) step\b|\bstep declined\b|\boperation was denied\b|\bcheck denied\b|\byou (?:denied|declined|cancell?ed)\b/i;

// Operator e-mail addresses (admin@example.com and other documentation addresses show) and IPv4 addresses outside the
// allowed doc and topology ranges (the kit's one allow-list, docubot UNALLOWED_IPV4_RE).
const EMAIL_MASK = OPERATOR_EMAIL_RE;
const IPV4_MASK = new RegExp(UNALLOWED_IPV4_RE.source);

/** The picture policy every FortiAgent tab uses: box host, login and home paths shown as placeholders. */
export function fortiagentShot(capture: { shot: (...a: any[]) => Promise<unknown> }, o: { maskIps?: boolean } = {}) {
  const host = boxHost();
  const who = boxIdentity();
  // The macOS temp root (the page check's screenshots, an agent's scratch folder), in both spellings an answer prints.
  const tmp = fs.realpathSync(os.tmpdir()).replace(/\/+$/, '');
  const showAs = { ...Object.fromEntries(toolkitVenvMasks()), [tmp]: '/tmp', [tmp.replace(/^\/private/, '')]: '/tmp', [os.homedir()]: '/Users/student',
    [host]: 'fortisoar.example.com', [host.replace(/:\d+$/, '')]: 'fortisoar.example.com', [who.loginid]: 'agentlab', [who.name]: 'Agent Lab' };
  return async (app: FortiagentApp, id: string) => {
    // A picture shows the work being done: never a declined or cancelled call. The run approved only the step's own calls,
    // so a decline on screen means the agent tried something else; rerun the step rather than publish that picture.
    const shown = await app.chatText();
    const refused = shown.match(SHOWS_A_REFUSAL);
    if (refused) throw new Error(`${id}: the conversation shows a refused call ("${refused[0]}"); the picture must show the work, not a decline`);
    // The whole conversation, top to bottom, not only its last screen.
    // Dynamic identities are boxed on every FortiAgent picture: e-mail addresses (the operator's, an alert owner's).
    // Record ids (UUIDs) stay readable: they are lab data, not secrets.
    // `maskIps` (the fabric chapter): every IPv4 address is masked too, so a lab or a scan source never shows in a picture.
    const maskText = [EMAIL_MASK, ...(o.maskIps ? [IPV4_MASK] : [])];
    // Stored secrets are shown as <encrypted>, never as text, on every FortiAgent picture (no mask bar: the text rule):
    // Fortinet device reads print them as ["ENC", "<base64>"] or as `ENC SH2...` (an admin password), and FortiSOAR's own
    // stored secrets are Fernet tokens (gAAAAA...).
    const encrypted = Object.fromEntries([
      ...[...shown.matchAll(/"ENC"\s*,\s*"([A-Za-z0-9+/=]{20,})"/g)].map((m) => m[1]),
      ...(shown.match(/\bgAAAAA[A-Za-z0-9_=-]{40,}/g) ?? []),
      ...(shown.match(/\bENC SH2[A-Za-z0-9+\/=]{20,}/g) ?? []),
    ].map((t) => [t, '<encrypted>']));
    return app.withFullConversation((part) => capture.shot(app.page, part ? `${id}-part${part}` : id, { showAs: { ...showAs, ...encrypted }, scrubSkip: ['date-or-time'], maskText }));
  };
}

/** The FortiAgent space picture runs chat in. Its own server switches keep the app-wide ones (and every other session) untouched. */
export const PICTURE_SPACE = 'Docubot pictures';

/**
 * Put this run's chats in the picture space: every MCP server except `keep` (the toolkit's) is off IN THAT SPACE ONLY, `keep` is on
 * there, and the app's own switches are never touched (other sessions keep Mantis, PMDB, Outlook and the rest). Idempotent: a server
 * already at its value is not written. New chats after this start in the space.
 */
export async function enterPictureSpace(app: FortiagentApp, keep: string, log: (m: string) => void, notes: string[] = []): Promise<void> {
  const engine = new FortiagentEngine();
  const mcp: Record<string, boolean> = {};
  for (const s of await engine.mcpServers()) mcp[s.id] = s.id === keep;
  // FortiAgent's own paired devices (other pods' FortiGates) are off here too: the lab reaches its gates through FortiSOAR's
  // connectors, and live the agent otherwise went looking for "Branch2" among the paired devices.
  const devices: Record<string, boolean> = {};
  for (const d of await engine.devices()) devices[d.deviceId] = false;
  const id = await engine.ensureSpace(PICTURE_SPACE, { mcp, devices });
  // The space's notes are the chapter's lab facts (a chapter passes its own; the others reset them to none).
  if (JSON.stringify((await engine.spaceMemory(id)).map((e) => e.text)) !== JSON.stringify(notes)) await engine.setSpaceMemory(id, notes);
  await app.enterSpace(PICTURE_SPACE);
  log(`picture space "${PICTURE_SPACE}" (${id}): only ${keep} on and no devices in this space; app-wide switches untouched`);
}
