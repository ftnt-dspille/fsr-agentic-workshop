// Chapter 5 - register MCP servers. Registers the public DeepWiki remote server
// (auth none) through the Connect MCP Server form, checks its row and status,
// grants it to one agent, and (opt-in, spends FortiAI credits) proves the agent
// can use it. Box effects are read back through the app's own authenticated API
// (the same routes the page names: /api/3/mcp_configurations and /api/ai/mcp/status).
//
// Manual steps (performed by a person, no step here, marked `manual` in the
// Markdown): fsa05-06-handshake is automated below as a local step; fsa05-07-json-trap
// (breaks the box on purpose) and fsa05-08-byo-profile (bring-your-own LLM, not GA)
// stay manual.
//
// Cleanup: the DeepWiki row registered by fsa05-01 is tracked on the chapter's
// scratch ledger, so teardown deletes it and reads back that it is gone. It is not
// tracked when DOCUBOT_KEEP_LAB=1 (to inspect the registration by hand).
//
// Seeding (DOCUBOT_SEED=1): fsa05-02 to fsa05-04b need the DeepWiki row. When it is
// absent they run `lab_setup.py mcp-server` (static/examples/mcp-servers/deepwiki.json)
// first, only with DOCUBOT_SEED=1; a seeded row is not tracked, so teardown never
// removes it (the same rule as a student's own server). Without the flag a missing row
// fails the step and names the way to make it.
//
// Opt-ins (everything else is free and read/registration only):
//   DOCUBOT_CH05_GRANT=1   fsa05-04: save the MCP Server selection on the agent
//                          named by DOCUBOT_CH05_AGENT (default Alert Investigation).
//                          Without it the form is filled and captured, never saved.
//   DOCUBOT_SPEND_AI=1     fsa05-05 (spend 'ai'): ask the chat for an IP's reputation
//                          and prove the enrich_indicator tool fired. Uses the built-in
//                          SOC Framework server, so it does NOT need the DeepWiki grant.
//                          REPUTATION_IP overrides the example public IP.
//
// Built with chapter(): one test, steps in declaration order. The FortiSOAR session
// opens on the first step that runs. fsa05-06 needs no device: it runs a local server.
//
// Live-only (needs the box). Verify one spec at a time through Playwright
// (never `docubot run`, which starts every spec):
//   DOCUBOT_TARGET=<repo> DOCUBOT_FSR_ENV_FILE=<repo>/.env.lab \
//   node_modules/.bin/playwright test --config=<kit>/playwright.config.ts \
//   --tsconfig=<kit>/tsconfig.json <repo>/docubot/05-register-mcp-servers/chapter.spec.ts
import { execFileSync, spawn } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { chapter, env, expect, pageMd, pollUntil, skipStep, type StepCtx } from 'docubot';
import { CURL_JSON_ZSHRC } from 'docubot/agents';
import { runReal } from '../lib/agentlab';
import {
  askFortiSOARAssistant, BUILT_IN_MCP_SERVERS, clearMcpServerFilter, closeMcpServerModal, fillAgentConfig,
  fillConnectMcpServer, findAlert, findMcpServerRow, fortisoar, fortisoarPolicy, labSeed, lastChatToolSpans,
  mcpServerListRow, mcpServerTools, mcpStatus, openMcpServers, openRecord, readAgentConfig, saveAgentConfig,
  saveMcpServer, testMcpServerConnection, type FortisoarSession, type McpServerRow,
  openConnector, openConnectorTab, configOptions, selectConfig, checkConnectorHealth, addConfiguration,
} from 'docubot/products/fortisoar';

const NAME = 'DeepWiki';
const SERVER_URL = 'https://mcp.deepwiki.com/mcp';
const BUILT_IN = ['FortiSOAR Module Management', 'FortiSOAR Playbook Management', 'SOC Framework', 'Utility Tools'];
const AGENT = env.value('DOCUBOT_CH05_AGENT', 'Alert Investigation');
// fsa05-05 proves a granted tool runs, in-domain, through the chat. The chat is domain-guarded, so it will not ask an
// off-domain remote server (DeepWiki); it WILL enrich an indicator with the built-in SOC Framework enrich_indicator tool.
// REPUTATION_IP defaults to a public address that VirusTotal and FortiGuard both rated malicious when it was chosen. If the
// answer check fails with "no reputation", the IP has de-listed: point REPUTATION_IP at another one.
const REPUTATION_IP = env.value('REPUTATION_IP', '45.155.205.233');
// A verdict word the answer states, not negated: a preceding no/not/without/nor blocks the match.
const VERDICT = /(?<!\b(?:no|not|without|nor)\s+)\b(malicious|malware|phishing|command-and-control|suspicious)\b/i;
const QUESTION = `Check the reputation of the IP ${REPUTATION_IP} and tell me what you find.`;
const SCRATCH_MODULE = 'mcp_configurations';

const WEATHER_LAB = path.join(__dirname, '..', '..', 'static', 'examples', 'mcp-servers', 'weather-lab');
const LAB_PORT_URL = 'http://localhost:8000/mcp';

const open = (ctx: StepCtx): Promise<FortisoarSession> => ctx.open(fortisoar, 'soar');
const keepLab = (): boolean => env.flag('DOCUBOT_KEEP_LAB');
const uuidOf = (row: McpServerRow): string => String(row['@id'] ?? '').split('/').pop() ?? '';

/** The DeepWiki row the later steps read. Absent: the lab seeder registers it (DOCUBOT_SEED=1), else the step fails. */
async function requireServer(soar: FortisoarSession): Promise<McpServerRow> {
  let row = await findMcpServerRow(soar.page, NAME);
  if (!row && env.flag('DOCUBOT_SEED')) {
    labSeed('mcp-server');
    row = await findMcpServerRow(soar.page, NAME);
  }
  expect(row, `no ${NAME} row: run fsa05-01 or seed it with DOCUBOT_SEED=1`).toBeTruthy();
  return row!;
}

/** The bash fence on a page whose text matches `marker`. */
function bashFence(md: string, marker: RegExp): string {
  for (const m of md.matchAll(/```bash\n([\s\S]*?)```/g)) if (marker.test(m[1])) return m[1].replace(/\n+$/, '');
  throw new Error(`no bash fence matching ${marker} on the page`);
}

export default chapter('05-register-mcp-servers', {
  devices: ['soar'],
  // The DeepWiki row this run registers (fsa05-01), tagged by its uuid with the name it was saved under.
  scratch: [SCRATCH_MODULE],
  policy: fortisoarPolicy,
  // The local curl handshake (fsa05-06) installs a venv before it serves; the default step budget is too small for that.
  stepTimeoutMs: 10 * 60_000,
  steps: {
    'fsa05-01-validate-register': async (ctx) => {
      const soar = await open(ctx);
      // A server of that name no run tagged (the lab seed, a student's) is never deleted: this step is skipped and the later
      // steps use the server that is there.
      if (await findMcpServerRow(soar.page, NAME)) {
        skipStep('fsa05-01-validate-register', `${NAME} is already registered (not by this run); left as is`);
        return;
      }
      const modal = await fillConnectMcpServer(soar.page, {
        name: NAME,
        description: 'Lab: DeepWiki remote server (public, no credentials)',
        transport: 'http',
        url: SERVER_URL,
        authType: 'None',
      });
      // The student types this URL, so it MUST be visible. It is the public DeepWiki endpoint, not a lab secret.
      await soar.shot('fsa05-01-validate-register-connect-form', { target: modal, panel: true });
      // Validate first: Save stays disabled until the handshake succeeds. Effect: the row was persisted with a UUID.
      const row = await saveMcpServer(soar.page, modal, NAME);
      expect(row['@id']).toContain('/api/3/mcp_configurations/');
      if (!keepLab()) ctx.scratch.track({ kind: SCRATCH_MODULE, id: uuidOf(row), label: NAME });
    },

    'fsa05-02-status-check': async (ctx) => {
      const soar = await open(ctx);
      // API ground truth: the status route answers for the whole box and lists ours.
      const status = JSON.stringify(await mcpStatus(soar.page));
      expect(status).toContain(NAME);
      expect(status, 'status route lists a built-in server too').toMatch(/Utility Tools|SOC Framework|Module Management/);
      const row = await requireServer(soar);
      expect(row.active, 'registered server is active').toBe(true);

      await openMcpServers(soar.page);
      for (const name of [NAME, ...BUILT_IN]) {
        await mcpServerListRow(soar.page, name).catch(() => {
          throw new Error(`"${name}" missing from the MCP Servers page (run fsa05-01 / DOCUBOT_SEED=1, or a box without that built-in)`);
        });
      }
      // Leave the grid unfiltered for the capture. The Url column shows localhost for the built-ins and the public deepwiki
      // host for the lab server: none are lab secrets, so the column stays visible.
      await clearMcpServerFilter(soar.page);
      await soar.shot('fsa05-02-status-check-servers-page');
    },

    'fsa05-03-register-remote': async (ctx) => {
      const soar = await open(ctx);
      // Validate, then show the saved server. Validate runs the real handshake and lists the tools; this dialog is cancelled
      // (never saved), so it leaves no row. It uses a scratch name, because the registered name is taken.
      const modal = await fillConnectMcpServer(soar.page, {
        name: `${NAME}-validate`,
        description: 'Lab: DeepWiki remote server (public, no credentials)',
        transport: 'http',
        url: SERVER_URL,
        authType: 'None',
      });
      // Save enables only after the handshake returns a tool list: the same signal saveMcpServer waits on, driven without saving.
      await testMcpServerConnection(soar.page, modal);
      await soar.shot('fsa05-03-register-remote-validate', { target: modal, panel: true });
      await closeMcpServerModal(soar.page, modal);

      // The saved server, as the MCP Servers list shows it.
      await openMcpServers(soar.page);
      const savedRow = await mcpServerListRow(soar.page, NAME);
      await clearMcpServerFilter(soar.page);
      await soar.shot('fsa05-03-register-remote-saved', { highlight: savedRow });

      // The stored row is the remote (external, http) shape.
      const row = await requireServer(soar);
      expect(row.type).toBe('external');
      expect(row.transport).toBe('http');
      // authentication must be stored as a string (the JSON-string rule), never an object.
      expect(typeof row.authentication === 'string' || row.authentication == null).toBe(true);
    },

    // Click the saved server: its detail panel lists the tools the server returned.
    'fsa05-03-register-remote-tools': async (ctx) => {
      const soar = await open(ctx);
      await requireServer(soar);
      const caps = await mcpServerTools(soar.page, NAME);
      // Effect: the server's own tool names came back (a real discovery, not an empty list).
      expect(caps.count, 'the server returned at least one tool').toBeGreaterThan(0);
      expect(caps.tools, 'ask_wiki_question is among the discovered tools').toContain('ask_wiki_question');
      // The picture is the server's detail panel alone: the list behind its backdrop may carry another server's address
      // (a lab SIEM row), which the picture must not show.
      const panel = soar.page.locator('.modal-servers .modal-content').first();
      await soar.shot('fsa05-03-register-remote-tools', { target: panel, panel: true, highlight: [caps.sectionLabel, caps.toolsNames] });
    },

    'fsa05-04-grant-allowlist': async (ctx) => {
      const soar = await open(ctx);
      await requireServer(soar);
      // A custom configuration REPLACES the default server list: keep the built-in servers selected, or the agent loses
      // SOC Framework and every later investigation silently stops writing its verdict back to the alert.
      await fillAgentConfig(soar.page, AGENT, { name: 'DeepWiki', mcpServer: [...BUILT_IN_MCP_SERVERS, NAME] });
      await soar.shot('fsa05-04-grant-allowlist-agent-config');
      if (env.value('DOCUBOT_CH05_GRANT', '') !== '1') {
        console.log('[ch05] fsa05-04 not saved: set DOCUBOT_CH05_GRANT=1 to save the grant on the agent');
        return;
      }
      await saveAgentConfig(soar.page);
      // Verify the write, not the card: read the saved config back.
      const serverUuid = (await findMcpServerRow(soar.page, NAME))?.uuid;
      const cfg = (await readAgentConfig(soar.page, AGENT)) as { config?: { config_type?: string; mcp_server?: unknown } };
      expect(cfg?.config?.config_type, 'the saved config is the custom one').toBe('custom');
      expect(JSON.stringify(cfg?.config?.mcp_server || []), 'the lab server is granted on the agent').toContain(String(serverUuid));
      const soc = (await findMcpServerRow(soar.page, 'SOC Framework'))?.uuid;
      expect(JSON.stringify(cfg?.config?.mcp_server || []), 'SOC Framework stays granted (it writes the investigation verdict)').toContain(String(soc));
    },

    // The stock VirusTotal enrichment playbooks are what enrich_indicator routes IP questions to; they need a VirusTotal API
    // key. This step drives the connector configuration through the UI when the lab env carries the key (FSR_VT_API_KEY),
    // and stays a read-only look once a configuration exists.
    'fsa05-04b-virustotal-config': async (ctx) => {
      const soar = await open(ctx);
      await openConnector(soar.page, 'VirusTotal');
      await openConnectorTab(soar.page, 'Configurations');
      const existing = (await configOptions(soar.page)).filter((o) => o && !/select/i.test(o));
      if (!existing.length) {
        const key = env.value('FSR_VT_API_KEY', '');
        if (!key) {
          skipStep('fsa05-04b-virustotal-config', 'the VirusTotal connector has no configuration (create the free key per the book, or set FSR_VT_API_KEY to configure it here)');
          return;
        }
        await addConfiguration(soar.page, {
          name: 'Lab',
          fields: { 'Server URL': 'https://www.virustotal.com', 'API Key': key, 'Verify SSL': false },
          makeDefault: true,
        });
      } else {
        await selectConfig(soar.page, existing[0]);
      }
      const health = await checkConnectorHealth(soar.page, existing.length ? existing[0] : 'Lab');
      expect(health.status, 'the VirusTotal configuration health-checks').toBe('Available');
      await soar.shot('fsa05-04b-virustotal-config');
    },

    // Spends FortiAI credits (spend 'ai'). Uses the built-in SOC Framework server the chat already carries, so it does
    // NOT need the DeepWiki grant from fsa05-04.
    'fsa05-05-chat-runs-tool': {
      spend: 'ai',
      run: async (ctx): Promise<void> => {
        const soar = await open(ctx);
        // The AI Assistant launcher only appears on a record-detail page.
        const alert = await findAlert(soar.page, /./);
        expect(alert, 'need at least one alert to open the AI Assistant from').toBeTruthy();
        await openRecord(soar.page, 'alerts', alert!.id, { tab: 'Alert Details' });

        const { answer } = await askFortiSOARAssistant(soar.page, QUESTION);
        // The answer must state a verdict the tool returned, not echo the question or say there is none.
        expect(answer, 'the answer states a verdict from the tool').toMatch(VERDICT);
        expect(answer, 'the answer does not say there is no reputation').not.toMatch(/no (reputation|threat intelligence|malicious|suspicious)|not (rated|listed)/i);
        await soar.shot('fsa05-05-chat-runs-tool-answer');

        // Prove the tool fired: the latest Chat Assistant trace must carry a TOOL span for enrich_indicator.
        const toolSpans = await lastChatToolSpans(soar.page);
        const enrich = toolSpans.find((s) => s?.name === 'enrich_indicator');
        expect(enrich, 'the chat called the enrich_indicator tool').toBeTruthy();
        expect(JSON.stringify(enrich?.output || {}), 'the enrich_indicator result came from the SOC Framework server').toContain('SOC Framework');
      },
    },

    // The curl handshake against the weather-lab example, on localhost. The example is copied to a scratch folder, its own
    // venv and server commands run from the page (the first two lines are setup, the last line serves it), and the page's
    // four curl commands run as a script with the protocol version and the session ID filled in from the first response.
    // The server is stopped afterwards. FSA_LAB_SCRATCH picks the scratch root (default: a temp folder).
    'fsa05-06-handshake': async (ctx) => {
      const md = pageMd('05-register-mcp-servers', '03-advanced-build-your-own');
      const serve = bashFence(md, /python3 -m venv/).split('\n');
      const handshake = bashFence(md, /# 1\. initialize/);
      const dir = path.join(env.value('FSA_LAB_SCRATCH', path.join(os.tmpdir(), 'fsa-workshop')), 'weather-lab');
      fs.rmSync(dir, { recursive: true, force: true });
      fs.cpSync(WEATHER_LAB, dir, { recursive: true });

      // Setup: the page's venv and install lines, in the scratch copy.
      execFileSync('bash', ['-c', serve.slice(0, -1).join('\n')], { cwd: dir, encoding: 'utf8', timeout: 5 * 60 * 1000 });
      // Serve: the page's uvicorn line, in its own process group so it can be stopped.
      const log = fs.openSync(path.join(dir, 'server.log'), 'w');
      const server = spawn('bash', ['-c', `. .venv/bin/activate && ${serve[serve.length - 1]}`], { cwd: dir, detached: true, stdio: ['ignore', log, log] });
      try {
        await pollUntil('the weather-lab server', () => {
          const code = (() => { try { return execFileSync('curl', ['-s', '-o', '/dev/null', '-w', '%{http_code}', LAB_PORT_URL], { encoding: 'utf8' }); } catch { return '000'; } })();
          return code !== '000';
        }, { timeoutMs: 60_000, intervalMs: 500, message: `the weather-lab server did not answer on ${LAB_PORT_URL}: see ${path.join(dir, 'server.log')}` });

        // The protocol version the SDK supports, from the server's own venv (the page's instruction).
        const version = execFileSync(path.join(dir, '.venv', 'bin', 'python'), ['-c', 'from mcp.types import LATEST_PROTOCOL_VERSION as v; print(v)'], { encoding: 'utf8' }).trim();
        // The four curl commands as the page writes them, typed into a real shell one line at a time, with the values the page
        // says to substitute filled in as a student would: the protocol version up front, the session ID read off the first
        // response for the rest. The capture-only zsh colors JSON responses through jq; the typed commands stay verbatim page text.
        const chunks = handshake.split('\n\n');
        if (chunks.length !== 4) throw new Error(`the page's handshake fence has ${chunks.length} commands, expected 4`);
        // runReal removes its zsh ZDOTDIR right after it kills the shell; zsh can still write into that folder then, and
        // rmSync fails with ENOTEMPTY. That error is the cleanup's, after the run: the same run once more.
        const handshakeRun = () => runReal(null, ctx.capture as never, 'fsa05-06-handshake-curl', {
          cwd: dir,
          rows: 140,
          zshRc: CURL_JSON_ZSHRC,
          script: async (t) => {
            const typeCommand = async (chunk: string): Promise<void> => {
              for (const line of chunk.split('\n')) { t.type(line); t.enter(); }
              await t.waitForPrompt();
            };
            await typeCommand(chunks[0].replace('<protocol-version-your-sdk-supports>', version));
            const sid = /mcp-session-id:\s*(\S+)/i.exec(t.screen())?.[1];
            expect(sid, 'the initialize response shows its mcp-session-id response header').toBeTruthy();
            for (const chunk of chunks.slice(1)) await typeCommand(chunk.replace('<session-id-from-step-1>', sid as string));
          },
          // Checked on the screen text: the session ID came back, the tool list names get_forecast, and the forecast returned.
          expect: [/mcp-session-id/i, /"name":\s*"get_forecast"/, /Sunny, 24 C/],
          timeoutMs: 3 * 60 * 1000,
        });
        try { await handshakeRun(); } catch (err) {
          if (!/ENOTEMPTY[^\n]*docubot-zsh-/.test(String(err))) throw err;
          await handshakeRun();
        }
      } finally {
        try { process.kill(-server.pid!, 'SIGTERM'); } catch { /* already stopped */ }
        fs.closeSync(log);
      }
    },
  },
});
