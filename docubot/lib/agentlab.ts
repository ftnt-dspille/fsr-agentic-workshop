// Workshop-local helpers layered on docubot's device modules. Everything product-generic (the toolkit CLI, the
// lab seeder, the agent launcher, login, nav, capture, pty) comes from docubot; this file holds only what is
// specific to THIS workshop: the persona the shots show and the connector the ch09 lab builds.
import './pageToolkit';  // refuse a run whose DOCUBOT_PYTHON is not the pages' pinned install
import { claudeTmpMasks, createAgentLab } from 'docubot/agents';
import type { BrowserSource } from 'docubot/agents';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { boxMasks as boxMasksFor, pyfsrEnv, toolkitSkills, toolkitVenvMasks } from 'docubot/products/fortisoar';

/** The connector the ch09 build lab produces (one source of truth). */
export const DADJOKE = 'dad-joke';

/** The login the captures show, as the page names it (`connected: agentlab`). The box's real login is masked. */
export const SHOWN_LOGIN = 'agentlab';
/** The box URL the captures show. */
export const SHOWN_BOX_URL = 'https://fortisoar.example.com';

/** Replace the box's real URL, host, login and display name with the page's placeholders. */
export const boxMasks = () => boxMasksFor({ login: SHOWN_LOGIN, name: 'Agent Lab', url: SHOWN_BOX_URL });

/**
 * The lab's box, the page's way. The page's agent configs carry no env ("the config has nothing
 * secret in it"): the server reads the box from pyfsr's registry instead. The lab pins that
 * registry to its own box — a small instances.toml, one per box, whose default instance is the
 * lab's env file — and exports it as PYFSR_INSTANCES, so every child this run
 * spawns (the agents, the server each agent starts, the shells) reaches the same box without any
 * secret ever sitting in an agent config.
 */
function pinLabBox(): void {
  const envFile = process.env.DOCUBOT_FSR_ENV_FILE;
  if (!envFile) return;   // no lab env configured: nothing to pin
  // The registry is keyed by the box's env file, so each box has its own file and no run rewrites another box's. A registry
  // shared by every run (one beside the MCP config) was rewritten by a second run on another box, and this run's checks then
  // read that box while its agent read this one (pyfsr reads the registry before FSR_* env). Never deleted on exit: a FortiAgent
  // app started by this run keeps its MCP servers, which read the registry again on each new chat. Without a registry the
  // operator's default pyfsr instance answers, which is the wrong box too.
  const dir = path.join(os.homedir(), '.docubot', 'lab-registry');
  const key = crypto.createHash('sha1').update(path.resolve(envFile)).digest('hex').slice(0, 16);
  const registry = path.join(dir, `${key}.toml`);
  const body = `default = "lab"\n\n[instances.lab]\nenv_file = ${JSON.stringify(path.resolve(envFile))}\n`;
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!fs.existsSync(registry) || fs.readFileSync(registry, 'utf8') !== body) fs.writeFileSync(registry, body, { mode: 0o600 });
  process.env.PYFSR_INSTANCES = registry;
}

/**
 * A short stable path for the toolkit venv (`/tmp/fsa-venv`): the pictured `command` values keep
 * the page's shape ("/your/venv/bin/fsr-agentic-toolkit") without wrapping codex's MCP table at
 * 100 columns. Idempotent — recreated when the run's venv differs; a failure is non-fatal (the
 * long real path still works, the table just wraps).
 */
function shortVenvLink(): void {
  const py = process.env.DOCUBOT_PYTHON;
  if (!py) return;
  const abs = py.startsWith('~') ? path.join(os.homedir(), py.slice(1)) : py;
  const venv = path.dirname(path.dirname(abs));   // <venv>/bin/python -> <venv>
  if (!venv || venv === path.parse(venv).root) return;
  const link = '/tmp/fsa-venv';
  try {
    if (fs.readlinkSync(link) === venv) return;
  } catch { /* absent: create it below */ }
  try {
    fs.rmSync(link, { force: true });
    fs.symlinkSync(venv, link);
  } catch { /* non-fatal */ }
}

pinLabBox();
shortVenvLink();

// The agent lab: this workshop's temp folder name, box masks, and how the toolkit's skills install.
// Terminal shots (docubot's shellShot) get the lab env, the toolkit venv as /your/venv, the kit's
// claude tmp scratch masks (agent screens apply them automatically), and the box masks.
//
// claudeMd pins the student-laptop fiction: the agent works from the page's prompt plus this note.
// Without it the agent reads the capturing operator's global instructions as "lab setup" context and
// improvises box plumbing the book never asks for (twice on 2026-12-01: an SSH key append to the
// operator's own ~/.ssh/authorized_keys, which a plain turn rightly refuses to approve).
const lab = createAgentLab({
  name: 'fsa-workshop',
  masks: boxMasks,
  skills: toolkitSkills,
  claudeMd: `# Agent lab

You are a student's laptop agent working through a FortiSOAR workshop. This folder
(~/agent-lab) is your whole workspace: build here, and only here.

- The FortiSOAR box is reached through the fortisoar MCP tools and the pyfsr CLI's
  own registry - never through SSH, and never by editing anything under ~/.ssh.
- The connector you build is packaged and installed later by the workshop's own
  steps (pyfsr connector package, then the MCP install tool). Do not install or
  upload anything yourself unless the prompt says to.
- When a toolkit workflow hands you a fix or a result (repair_playbook, a
  published playbook, an investigation verdict), use exactly what it returned:
  never re-apply or sync its changes into local files yourself, and never
  retype its output by hand. Its output is the source of truth. A local file
  that differs from the live box is expected here -- do not reconcile them.
  This run's evidence has to show the TOOL made the change; a matching hand
  edit voids the proof and the whole capture is thrown away.
- There is no shell workflow in this lab: do the work with the fortisoar MCP
  tools and the files already in this folder. To wait for a long box operation,
  call the toolkit tool that waits for it (pass wait=true) rather than sleeping
  or polling in a shell.
- When you do run a shell command, spell its values out: no shell variables,
  $(...) or backticks (the client stops to ask before running those).
- Stay on the prompt's task; improvise no infrastructure.`,
  shot: () => ({ baseEnv: pyfsrEnv(), replaceFirst: toolkitVenvMasks(), masks: [...claudeTmpMasks(), ...boxMasks()] }),
});
export const { AGENT_CWD, CODEX_HOME, agentScreen, codexScreen, startAgent, agentTurn, startCodex, startCodexApproval, startClaudeApproval, startOpencodeApproval, codexShell, shellShot, startAgentReal, startCodexReal } = lab;

/**
 * The lab's real-terminal shots box the lab's terms by default. The kit's shellReal/runReal leave redaction OFF unless a
 * shot opts in, and a shot that did not opt in printed the box's real host (2026-12-05: fsa06-02). The lab is public, so
 * every real shell shot redacts the box unless it says otherwise (`redact: false`).
 */
type RealOpts = Parameters<typeof lab.shellReal>[3];
export const shellReal = (source: Parameters<typeof lab.shellReal>[0], capture: Parameters<typeof lab.shellReal>[1], id: string, opts: RealOpts) =>
  lab.shellReal(source, capture, id, { redact: true, ...opts });
export const runReal = (source: Parameters<typeof lab.runReal>[0], capture: Parameters<typeof lab.runReal>[1], id: string, opts: Parameters<typeof lab.runReal>[3]) =>
  lab.runReal(source, capture, id, { redact: true, ...opts });

/** The workshop's Claude agent in a REAL terminal (the laptop device): picture it with `capture.agent(id, a.real)`. */
export const laptopAgentReal = (source: BrowserSource, opts?: { cols?: number; rows?: number; mcpEnv?: Record<string, string> }) =>
  startAgentReal(source, 'laptop', opts);
