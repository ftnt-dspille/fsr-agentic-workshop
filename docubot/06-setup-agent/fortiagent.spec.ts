// Chapter 6, FortiAgent steps (pages 01a, 02, 03): the desktop app driven over CDP with docubot's FortiagentApp.
//
// The app is launched by FortiagentApp.open({ launch: true }) with --remote-debugging-port, and quit at the end of each
// step. One FortiAgent run per machine: the read-only steps (fsa06-14 to fsa06-16b) hold ~/.docubot/fortiagent-rule.lock
// through withFortiagentLock; the approval steps (fsa06-18, fsa06-19) run under withFortiagentApp, which forces the
// FortiSOAR Change rule to Ask and FortiAI Auto mode off for the turn, reads both back and restores them. Both wait for a
// held lock and never break it.
//
// The MCP server is the toolkit the other tabs use: the command and env come from the same `init --claude-code` snippet
// (writeClaudeMcpJson), so FortiAgent signs in as the workshop login. The approval turns are DECLINED (the "Phishing reported
// by a user" alert is the scratch target, deleted before and after); "Always" and "Allow for this thread" are never pressed.
//
// Spend: the steps that talk to the assistant (fsa06-17 to fsa06-19) are spend 'ai' (DOCUBOT_SPEND_AI=1). The others
// drive the app and the CLI only and spend nothing.
//
// Each step opens its own app. fsa06-18 and fsa06-19 each start their own approval turn, so running both costs two turns.
//
// Live-only. Verify one step at a time (never `docubot run`, which starts every spec):
//   make chapter T=<repo> CH=06-setup-agent ONLY=fsa06-14-fortiagent-ready
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { spawnSync } from 'child_process';
import { chapter, env, expect, promptFor, type Capture, type StepCtx } from 'docubot';
import { FortiagentApp, withFortiagentApp, withFortiagentLock, waitForFortiagentLock } from 'docubot/agents';
import { alertsNamed, boxHost, boxIdentity, toolkitVenvMasks, writeClaudeMcpJson } from 'docubot/products/fortisoar';
import { finishFortiagent } from '../lib/fortiagent-page';
import { ownedDelete } from '../lib/owned';

const FA = env.value('FORTIAGENT_BIN', '/Applications/FortiAgent.app/Contents/Resources/bin/fortiagent');
const NAME = 'FortiSOAR';
const SERVER_ID = 'fortisoar';
// Marks a server THIS spec added, so a rerun removes only its own and never the operator's.
const OURS = path.join(os.homedir(), '.docubot', 'fsa06-fortiagent-server.json');
const WHOAMI = 'Who am I logged in as on FortiSOAR, and what version is the box?';
const APPROVAL_NAME = 'Phishing reported by a user';
const log = (m: string) => console.log(`[fsa06-fortiagent ${new Date().toISOString().slice(11, 19)}] ${m}`);

function fa(args: string[]): string {
  const r = spawnSync(FA, args, { encoding: 'utf8', input: '', timeout: 60_000 });
  if (r.status !== 0) throw new Error(`fortiagent ${args[0]} ${args[1] ?? ''}: ${r.stderr || r.stdout}`);
  return r.stdout;
}
const servers = (): { id: string; label: string }[] => (JSON.parse(fa(['mcp', 'list', '--json'])) as { id: string; label: string }[]).filter((s) => s.label === NAME);

/** The toolkit command and env the other tabs use, from the init snippet. */
function toolkitServer(): { command: string; env: Record<string, string> } {
  const dir = fs.mkdtempSync(path.join(os.homedir(), '.docubot-fsa06-'));
  try {
    const j = JSON.parse(fs.readFileSync(writeClaudeMcpJson(dir), 'utf8')) as { mcpServers: { fortisoar: { command: string; env: Record<string, string> } } };
    return j.mcpServers.fortisoar;
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

/** Remove the FortiSOAR server only when an earlier run of this spec added it; refuse to touch the operator's own. */
function clearOurServer(): void {
  const mine: string[] = fs.existsSync(OURS) ? JSON.parse(fs.readFileSync(OURS, 'utf8')).ids ?? [] : [];
  for (const s of servers()) {
    if (!mine.includes(s.id)) throw new Error(`FortiAgent already has a "${NAME}" server (${s.id}) this spec did not add; not removing it`);
    log(`removing the "${NAME}" server an earlier run added (${s.id})`);
    fa(['mcp', 'remove', s.id, '--yes']);
  }
  fs.rmSync(OURS, { force: true });
}

/** Register the toolkit as the FortiSOAR server (the arrange for the steps that need it). */
function addServer(): void {
  clearOurServer();
  const tk = toolkitServer();
  // The lab's registry (agentlab.ts pins it): without it the server reads the operator's default pyfsr instance, another box.
  // A stable file: the server outlives this step (later steps drive it), so a temp registry would vanish under it.
  const envFile = env.value('DOCUBOT_FSR_ENV_FILE', '');
  let labEnv: Record<string, string> = {};
  if (envFile) {
    const reg = path.join(os.homedir(), '.docubot', 'fsa-lab-instances.toml');
    fs.mkdirSync(path.dirname(reg), { recursive: true });
    fs.writeFileSync(reg, `default = "lab"\n\n[instances.lab]\nenv_file = ${JSON.stringify(path.resolve(envFile))}\n`, { mode: 0o600 });
    labEnv = { PYFSR_INSTANCES: reg };
  }
  const envArgs = Object.entries({ ...tk.env, ...labEnv }).flatMap(([k, v]) => ['--env', `${k}=${v}`]);
  fa(['mcp', 'add', NAME, ...envArgs, '--', tk.command, 'mcp']);
  const ids = servers().map((s) => s.id);
  fs.mkdirSync(path.dirname(OURS), { recursive: true });
  fs.writeFileSync(OURS, JSON.stringify({ ids }));
  expect(ids, 'the server id the Change rule names').toEqual([SERVER_ID]);
}

/** The read-only steps: the app opened under the FortiAgent lock, closed after the step. */
/** Hide the operator's own rows of a FortiAgent list (a student has none of them) for one picture; returns the undo. */
async function hideRows(page: FortiagentApp['page'], rows: ReturnType<FortiagentApp['page']['locator']>): Promise<() => Promise<void>> {
  await rows.evaluateAll((els) => els.forEach((e) => { (e as HTMLElement).dataset.docubotHidden = '1'; (e as HTMLElement).style.display = 'none'; }));
  return async () => { await page.evaluate(() => document.querySelectorAll<HTMLElement>('[data-docubot-hidden]').forEach((e) => { e.style.display = ''; delete e.dataset.docubotHidden; })); };
}
/** The operator's MCP server rows: every configured row that is not the student's. */
const operatorServerRows = (page: FortiagentApp['page']) => page.getByRole('listitem')
  .filter({ has: page.getByRole('button', { name: 'Remove MCP server' }) })
  .filter({ hasNot: page.getByText(NAME, { exact: true }) });
// FortiAgent's default window (991 CSS px wide at its 1.2 zoom) is too narrow for the Settings cards: their right edge runs off
// the window. Each picture is taken with the page laid out wider: an emulated 1536x1032 at the app's own 2x base scale (its
// zoom keeps the picture at 2.4 px per CSS px). Electron has no window-bounds call over CDP, and the Playwright viewport would
// drop the picture to 1x. The kit's zoomed shot clears the override after its picture, so it is set again per step.
async function widenWindow(page: FortiagentApp['page']): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1536, height: 1032, deviceScaleFactor: 2, mobile: false });
  await page.waitForFunction(() => window.innerWidth > 1200, undefined, { timeout: 10_000 });
}

async function readOnly<T>(fn: (app: FortiagentApp) => Promise<T>): Promise<T> {
  return waitForFortiagentLock(() => withFortiagentLock(async () => {
    const app = await FortiagentApp.open({ launch: true, dismissUpdateNotice: true, log });
    try {
      await widenWindow(app.page);
      return await fn(app);
    } finally {
      await app.cleanup();
      await app.close();
    }
  }, { log }), { log });
}

/** The picture labels every FortiAgent step shares: the box's host, login and name are masked (see the step bodies). */
function pictureMasks(): { showAs: Record<string, string> } {
  const host = boxHost();
  const who = boxIdentity();
  // The host label is masked too: the model's prose may shorten the host to its first dot-label. A short generic label
  // ("soar") must never become a mask, or the product name disappears from every capture.
  const hostLabel = host.split('.')[0];
  const labelMask = hostLabel !== host && (hostLabel.includes('-') ? hostLabel.length >= 6 : hostLabel.length >= 8)
    ? { [hostLabel]: 'fortisoar.example.com' } : {};
  // The venv pair goes FIRST: the venv dir sits under the home dir, and rewriteText applies pairs in insertion order.
  return {
    showAs: {
      ...Object.fromEntries(toolkitVenvMasks()), [os.homedir()]: '/Users/student',
      [host]: 'fortisoar.example.com', [host.replace(/:\d+$/, '')]: 'fortisoar.example.com', ...labelMask,
      [who.loginid]: 'agentlab', [who.name]: 'Agent Lab',
    },
  };
}

/** The capture object with the full picture API (shotClip is not on the chapter's narrow capture). */
const fullCapture = (ctx: StepCtx): Capture => ctx.capture as unknown as Capture;

export default chapter('06-setup-agent', {
  devices: [],
  policy: { scrubSkip: ['date-or-time'] },
  stepTimeoutMs: 40 * 60_000,
  steps: {
    'fsa06-14-fortiagent-ready': async (ctx) => {
      const { showAs } = pictureMasks();
      await readOnly(async (app) => {
        await app.settings('FortiAI');
        const ready = app.page.getByText(/^ready$/i).first();
        await expect(ready, 'the FortiAI card reads ready').toBeVisible({ timeout: 60_000 });
        await fullCapture(ctx).shot(app.page, 'fsa06-14-fortiagent-ready', { showAs, scrubSkip: ['date-or-time'], highlight: [ready] });
        await app.closeSettings();
      });
    },

    'fsa06-15-fortiagent-add-mcp-form': async (ctx) => {
      const capture = fullCapture(ctx);
      await readOnly(async (app) => {
        clearOurServer();
        const tk = toolkitServer();
        const w = app.page;
        await app.settings('MCP servers');
        const showRows = await hideRows(w, operatorServerRows(w));
        await w.getByRole('button', { name: 'Add an MCP server' }).click();
        await w.getByRole('button', { name: 'Local command' }).click();
        await w.getByPlaceholder('e.g. Jira').fill(NAME);
        // The student's path in the picture (an input value is out of showAs's reach); the real one is added below.
        await w.getByPlaceholder('/path/to/server or npx').fill(tk.command.replace(os.homedir(), '/Users/student'));
        // The form's Arguments box (one per line).
        await w.getByLabel(/Arguments/i).fill('mcp');
        // The picture is the add form alone, from its heading down to the Add server button. The form sits at the bottom of the
        // pane, so the window must be tall enough to draw the button: scroll it into view, grow the viewport when it is still
        // below the window, and refuse to shoot a clip that reaches past the visible page.
        const heading = w.getByText('Add an MCP server', { exact: true });
        const args = w.getByLabel(/Arguments/i);
        const addBtn = w.getByRole('button', { name: 'Add server' });
        const pad = 16;
        const measure = async () => {
          await addBtn.scrollIntoViewIfNeeded();
          const [h, a, b] = await Promise.all([heading.boundingBox(), args.boundingBox(), addBtn.boundingBox()]);
          if (!h || !a || !b) throw new Error('fsa06-15: the add form has no layout box to clip to');
          return { h, a, b };
        };
        const viewport = () => w.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
        // FortiAgent's page starts with no emulated viewport: restore to the window's own size then.
        const origVp = w.viewportSize() ?? await w.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }));
        let m = await measure();
        let vp = await viewport();
        const bottom = (x: { b: { y: number; height: number } }) => x.b.y + x.b.height + pad;
        if (bottom(m) > vp.h) {
          await w.setViewportSize({ width: vp.w, height: Math.ceil(bottom(m)) + 24 });
          m = await measure();
          vp = await viewport();
        }
        if (bottom(m) > vp.h) throw new Error(`fsa06-15: the Add server button ends at ${bottom(m)}px, below the ${vp.h}px window; not shooting a clipped form`);
        const { h, a, b } = m;
        const left = Math.max(0, h.x - pad), top = Math.max(0, h.y - pad);
        const clip = { x: left, y: top, width: a.x + a.width + pad - left, height: b.y + b.height + pad - top };
        try {
          await capture.shotClip(w, 'fsa06-15-fortiagent-add-mcp-form', clip, { ocrAllow: ['/Users/student'], expect: [/Add an MCP server/i, /Arguments \(one per line\)/i, /Environment variables/i, /Add server/i] });
        } finally {
          if (origVp) await w.setViewportSize(origVp);
          await showRows();
        }
        // The picture shows the form; the add itself goes through the CLI (same values, stored as secrets), so no password is
        // ever typed into the window that is being photographed.
        await w.keyboard.press('Escape');
        await app.closeSettings();
        addServer();
      });
    },

    // The list of the MCP servers, as FortiAgent shows them, plus the engine's own view of the server.
    'fsa06-16-fortiagent-mcp-list': async (ctx) => {
      const { showAs } = pictureMasks();
      if (!servers().length) addServer();   // arrange: the server the picture names (fsa06-15 adds it in a full run)
      await readOnly(async (app) => {
        expect(fa(['mcp', 'list']), 'the engine reads the server connected').toMatch(/FortiSOAR[^\n]*\b(connected|ready)\b/i);
        await app.settings('MCP servers');
        // The student's row is the one named FortiSOAR (matched by its name: the FortiSOC row's path also carries the toolkit name).
        // Every other row is the operator's own (endpoints, home paths, other services). A student's list holds only this row,
        // so the operator's rows are hidden for the picture (the list does not scroll: they would push the student's row out
        // of the window) and shown again after it. Any lab hostname still on the page is masked as a backstop.
        const rows = app.page.getByRole('listitem').filter({ has: app.page.getByRole('button', { name: 'Remove MCP server' }) });
        const row = rows.filter({ has: app.page.getByText(NAME, { exact: true }) }).first();
        await row.waitFor({ timeout: 120_000 });
        const showRows = await hideRows(app.page, operatorServerRows(app.page));
        try {
          await expect(row, 'the student row is in the window').toBeInViewport();
          const labHosts = app.page.getByText(/\.(fortidemo|fortilab)\.fortinet\.com/);
          await fullCapture(ctx).shot(app.page, 'fsa06-16-fortiagent-mcp-list', { showAs, scrubSkip: ['date-or-time'], highlight: [row], mask: [labHosts] });
        } finally {
          await showRows();
        }
        await app.closeSettings();
      });
    },

    // The toolkit's skills, as install filed them in FortiAgent: the Skills page, searched to FortiSOAR so only the toolkit's
    // own skills show (the operator's other skills stay off the picture).
    'fsa06-16b-fortiagent-skills': async (ctx) => {
      const { showAs } = pictureMasks();
      if (!servers().length) addServer();   // arrange: the server the skills belong to
      await readOnly(async (app) => {
        const out = spawnSync(path.join(path.dirname(env.value('DOCUBOT_PYTHON', '')), 'fsr-agentic-toolkit'), ['skills', '--install', '--client', 'fortiagent'], { encoding: 'utf8' });
        expect(out.status, `skills install for FortiAgent failed: ${out.stderr}`).toBe(0);
        await app.page.getByRole('link', { name: 'Skills', exact: true }).first().click();
        const dlg = app.page.getByRole('dialog', { name: 'Skills' });
        await dlg.getByRole('heading', { name: 'Installed', exact: true }).waitFor({ timeout: 30_000 });
        await dlg.getByPlaceholder('Search skills…').or(dlg.getByPlaceholder('Search skills...')).first().fill('FortiSOAR');
        const playbooks = dlg.getByText('playbook-authoring', { exact: true });
        await playbooks.waitFor({ timeout: 30_000 });
        await expect(dlg.getByText('docubot', { exact: true }), 'only the toolkit skills are listed').toHaveCount(0);
        // The search also matches the operator's own skills that mention FortiSOAR (a student has only the toolkit's): the
        // toolkit's skills are named in kebab-case or start with FortiSOAR, so every other card is hidden for the picture.
        const toolkitName = /^(?:[a-z0-9]+(?:-[a-z0-9]+)+|[a-z0-9]+|FortiSOAR\b.*)$/;
        const cards = dlg.getByRole('listitem');
        await cards.evaluateAll((els, src) => {
          const re = new RegExp(src);
          for (const e of els as HTMLElement[]) {
            const title = (e.querySelector('h3, h4, [class*="font-medium"], [class*="font-semibold"]')?.textContent ?? '').trim();
            if (title && !re.test(title)) { e.dataset.docubotHidden = '1'; e.style.display = 'none'; }
          }
        }, toolkitName.source);
        // The list scrolls inside the dialog: start it at the top so the dialog's heading and the first skills are on the picture.
        await dlg.evaluate((d) => d.querySelectorAll<HTMLElement>('*').forEach((e) => { if (e.scrollTop) e.scrollTop = 0; }));
        try {
          await fullCapture(ctx).shot(app.page, 'fsa06-16b-fortiagent-skills', { showAs, scrubSkip: ['date-or-time'], highlight: [playbooks] });
        } finally {
          await app.page.evaluate(() => document.querySelectorAll<HTMLElement>('[data-docubot-hidden]').forEach((e) => { e.style.display = ''; delete e.dataset.docubotHidden; }));
        }
        await app.page.keyboard.press('Escape');
      });
    },

    // Whoami: the app's own chat answers with the login and the version. FortiAgent shows a status only once a chat has
    // started the server, so the chat is opened first. Read-only: any card that shows is declined, and a card at all fails.
    'fsa06-17-fortiagent-whoami': {
      spend: 'ai',
      run: async (ctx): Promise<void> => {
        const { showAs } = pictureMasks();
        const who = boxIdentity();
        if (!servers().length) addServer();   // arrange: the server the chat talks to
        await withFortiagentLock(async () => {
          const app = await FortiagentApp.open({ launch: true, dismissUpdateNotice: true, log });
          try {
            await app.newChat();
            const state = await app.turn(WHOAMI, { decision: 'decline', timeoutMs: 6 * 60_000 });
            expect(state).toBe('idle');
            const text = await app.windowText();
            // Effect, not the tool's name: FortiAgent's transcript shows "Ran 1 Fortisoar call" and never the tool name, so the
            // answer must carry the login id and the version, which only the whoami call returns.
            expect(text, 'the answer names the box login').toContain(who.loginid);
            expect(text, 'a read never asks').not.toMatch(/Allow FortiAgent to run/i);
            expect(await app.lastReply(), 'the answer names the box version').toMatch(/8\.\d+\.\d+/);
            await fullCapture(ctx).shot(app.page, 'fsa06-17-fortiagent-whoami', { showAs, scrubSkip: ['date-or-time'] });
          } finally {
            await app.cleanup();
            await app.close();
          }
        }, { log });
      },
    },

    // Phase 2: the write, declined. The rule is Ask and Auto mode off for the turn, both restored after. The approval card
    // shows (and is pictured), not pressed. fsa06-19 starts its own turn, so the card is there whichever runs alone.
    'fsa06-18-fortiagent-approval': {
      spend: 'ai',
      run: async (ctx): Promise<void> => {
        const { showAs } = pictureMasks();
        ownedDelete('alert', APPROVAL_NAME);
        try {
          await waitForFortiagentLock(() => withFortiagentApp(SERVER_ID, 'prompt', async (app, proof) => {
            try {
              await app.newChat();
              await proof.assertManual();
              const state = await app.turn(promptFor('06-setup-agent', '03-approve-every-write'), { timeoutMs: 6 * 60_000 });
              expect(state, 'the write stopped at an approval card').toBe('sheet');
              const sheet = (await app.approvalSheet())!;
              expect(sheet.tool, 'FortiAgent picked create_record').toMatch(/create_record/);
              expect(sheet.command).toContain(APPROVAL_NAME);
              expect(sheet.options.map((o) => o.label).join('|')).toMatch(/Always/);   // shown, never pressed
              await fullCapture(ctx).shot(app.page, 'fsa06-18-fortiagent-approval', { showAs, scrubSkip: ['date-or-time'] });
            } finally {
              await app.cleanup();
            }
          }, { launch: true, dismissUpdateNotice: true, log, rule: { log, read: 'allow' } }), { log });
        } finally {
          ownedDelete('alert', APPROVAL_NAME);
          await finishFortiagent();
        }
      },
    },

    // The same write, declined: the decision is recorded, no alert is created, and the model's reply owns the decline.
    'fsa06-19-fortiagent-declined': {
      spend: 'ai',
      run: async (ctx): Promise<void> => {
        const { showAs } = pictureMasks();
        ownedDelete('alert', APPROVAL_NAME);
        try {
          await waitForFortiagentLock(() => withFortiagentApp(SERVER_ID, 'prompt', async (app, proof) => {
            try {
              await app.newChat();
              await proof.assertManual();
              const state = await app.turn(promptFor('06-setup-agent', '03-approve-every-write'), { timeoutMs: 6 * 60_000 });
              expect(state, 'the write stopped at an approval card').toBe('sheet');
              await app.decide('decline', { server: SERVER_ID, tool: 'create_record', args: { module: 'alerts' } });
              // The model's reply after the decline; any further card is declined too.
              for (let s = await app.waitTurn(4 * 60_000); s !== 'idle'; s = await app.waitTurn(4 * 60_000)) {
                if (s === 'sheet') await app.decide('decline'); else await app.declineQuestion();
              }
              expect(alertsNamed(APPROVAL_NAME).length, 'the declined write created nothing').toBe(0);
              // The reply owns the decline in its own words.
              expect(await app.lastReply(), 'the reply owns the decline')
                .toMatch(/declin|denied|not (been )?created|wasn.t created|did not create|no [a-z ]{0,25}created/i);
              await fullCapture(ctx).shot(app.page, 'fsa06-19-fortiagent-declined', { showAs, scrubSkip: ['date-or-time'] });
            } finally {
              await app.cleanup();
            }
          }, { launch: true, dismissUpdateNotice: true, log, rule: { log, read: 'allow' } }), { log });
        } finally {
          ownedDelete('alert', APPROVAL_NAME);
          await finishFortiagent();
        }
      },
    },
  },
});
