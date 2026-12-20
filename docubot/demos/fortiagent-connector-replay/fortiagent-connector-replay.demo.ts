// fortiagent-connector-replay: a voiceless replay of the saved FortiAgent chat that built a FortiSOAR ConnectorsV2 connector for
// Arctic Wolf Aurora with the new-connector skill. Read only: the running FortiAgent window is attached over its CDP port (never
// launched or quit), the saved chat is opened and its tool rows are expanded one step at a time. Nothing is sent, renamed or deleted.
// The chat's own text is the proof: each step's claims are read on its settled frame.
//
//   make demo DEMO=<this file> LINT=1          (static gate)
//   make demo-step DEMO=<this file> STEP=<id>  (one step on the kept window)
//   make demo DEMO=<this file>                 (record and assemble)
import { demo } from '../../../../docubot/src/core/demo';
import type { DemoCtx } from '../../../../docubot/src/core/demo';
import { FortiagentApp } from '../../../../docubot/src/agents/fortiagent/app';

const PORT = 9333;
const CHAT_QUERY = 'Arctic Wolf Aurora';
const CHAT_TITLE = /FortiSOAR Arctic Wolf Aurora connector/;

/** The chat's app, as the steps get it (ctx.s). */
const app = (ctx: DemoCtx<any>): FortiagentApp => ctx.s as FortiagentApp;   // eslint-disable-line @typescript-eslint/no-explicit-any

/** A driver method that finds nothing to show fails the take loudly (the step is retaken, then dropped), never a silent blank. */
const need = (ok: boolean, what: string): void => { if (!ok) throw new Error(`the chat has no ${what}`); };

/** Bring the saved chat to its first prompt with every tool row closed. Used by a retake's arrange (never recorded). */
const reopen = async (ctx: DemoCtx<any>): Promise<void> => {   // eslint-disable-line @typescript-eslint/no-explicit-any
  await app(ctx).openChatToRead(CHAT_QUERY, CHAT_TITLE);
  await app(ctx).closeToolBlocks();
  await app(ctx).scrollToFirstPrompt();
};

export default demo<any>('fortiagent-connector-replay', {   // eslint-disable-line @typescript-eslint/no-explicit-any
  product: 'FortiAgent',
  // The window is attached, not a labconfig device: opened read only, the chat already shown at its prompt (not recorded).
  attach: {
    open: async (log) => {
      const a = await FortiagentApp.open({
        port: PORT, launch: false, ensureEngine: false, ensureCloudSignIn: false, restoreInference: false, pictureLayout: true, log,
      });
      try {
        await a.openChatToRead(CHAT_QUERY, CHAT_TITLE);
        await a.closeToolBlocks();
        await a.scrollToFirstPrompt();
      } catch (e) {
        await a.close();
        throw e;
      }
      return { page: a.page, session: a, close: () => a.close() };
    },
  },
  targetS: [60, 90],
  intro: { title: 'FortiAgent builds a FortiSOAR connector', subtitle: 'A replay of the saved chat, read only' },
  outro: { title: 'Built with the new-connector skill, then checked', subtitle: 'Tests, loadcheck and the soarshelf check all run in the chat.' },
  output: { gif: 'full' },
  steps: {
    prompt: {
      caption: 'One prompt asks FortiAgent for a FortiSOAR connector for Arctic Wolf Aurora',
      run: async (ctx) => { await app(ctx).scrollToFirstPrompt(); },
      until: { text: /Build a complete FortiSOAR ConnectorsV2 connector/ },
      claims: [/Build a complete FortiSOAR ConnectorsV2 connector/, /Endpoint Defense/],
      arrange: reopen,
    },
    skills: {
      caption: 'It loads the new-connector and connector-building skills before it writes code',
      run: async (ctx) => {
        await app(ctx).closeToolBlocks();
        need(await app(ctx).expandToolBlock(/Using new-connector/), 'new-connector skill row');
        need(await app(ctx).expandToolBlock(/Using connector-building/), 'connector-building skill row');
      },
      until: { text: /Using connector-building/ },
      decorative: true,
      arrange: reopen,
    },
    scaffold: {
      caption: 'It scaffolds the connector and reads the operation list from the Fortisoc tool',
      run: async (ctx) => {
        await app(ctx).closeToolBlocks();
        need(await app(ctx).expandToolBlock(/Scaffold Connector via Fortisoc/), 'scaffold row');
      },
      until: { text: 'list_alert_groups' },
      claims: ['Scaffold Connector via Fortisoc', 'list_alert_groups'],
      arrange: reopen,
    },
    build: {
      caption: 'The second build call returns answered',
      run: async (ctx) => {
        await app(ctx).closeToolBlocks();
        need(await app(ctx).expandToolBlock(/Build Connector via Fortisoc/, { nth: 1 }), 'second build row');
      },
      until: { text: /Connector passes the static checks/ },
      claims: ['Build Connector via Fortisoc', 'answered'],
      arrange: reopen,
    },
    tests: {
      caption: 'It reruns the offline tests with a coverage report',
      run: async (ctx) => {
        await app(ctx).closeToolBlocks();
        need(await app(ctx).expandToolBlock(/Rerun tests with coverage/), 'tests row');
      },
      until: { text: /Stmts/ },
      claims: ['Rerun tests with coverage', 'Stmts'],
      arrange: reopen,
    },
    loadcheck: {
      caption: 'The soarshelf loadcheck loads the package: one connector package loads',
      run: async (ctx) => {
        await app(ctx).closeToolBlocks();
        need(await app(ctx).expandToolBlock(/Run loadcheck main\(\) directly on the package dir/), 'loadcheck row');
      },
      until: { text: /1\/1 connector package/ },
      claims: [/1\/1 connector package/],
      arrange: reopen,
    },
    'check-reject': {
      caption: 'The first soarshelf check returns REJECT for an unknown use case',
      run: async (ctx) => {
        await app(ctx).closeToolBlocks();
        need(await app(ctx).expandToolBlock(/Run soarshelf check on the package/), 'first soarshelf check row');
      },
      until: { text: /Unknown use case/ },
      claims: ['REJECT', 'Unknown use case'],
      arrange: reopen,
    },
    'check-fix': {
      caption: 'It fixes meta.json in the connector package',
      run: async (ctx) => {
        await app(ctx).closeToolBlocks();
        // The last meta.json edit before the re-run (the rows match on the file name; the last match is the fix).
        need(await app(ctx).expandToolBlock(/Edit file: .*meta\.json/), 'meta.json fix row');
      },
      until: { text: 'meta.json' },
      claims: ['meta.json'],
      arrange: reopen,
    },
    'check-review': {
      caption: 'The re-run of the soarshelf check returns REVIEW, with no credentials found',
      run: async (ctx) => {
        await app(ctx).closeToolBlocks();
        need(await app(ctx).expandToolBlock(/Re-run soarshelf check/), 'final soarshelf check row');
      },
      until: { text: /REVIEW/ },
      claims: ['No credentials found', 'REVIEW'],
      arrange: reopen,
    },
    'reply-operations': {
      caption: 'The final reply has a table of the operations, with method and path',
      run: async (ctx) => {
        await app(ctx).closeToolBlocks();
        need(await app(ctx).revealInLastReply('Method / path'), 'operations table in the final reply');
      },
      until: { text: 'Method / path' },
      claims: ['Method / path', 'list_alert_groups'],
      transition: 'live',
      arrange: reopen,
    },
    'reply-unverified': {
      caption: 'It says what is not built or verified, and that a live tenant is still needed',
      run: async (ctx) => {
        await app(ctx).closeToolBlocks();
        need(await app(ctx).revealInLastReply('Not built / unverified'), 'unverified list in the final reply');
      },
      until: { text: 'Not built / unverified' },
      claims: ['Not built / unverified', /live tenant/i],
      transition: 'live',
      arrange: reopen,
    },
  },
});
