// The proof pictures of ONE FortiAgent chat that built a FortiSOAR ConnectorsV2 connector for Arctic Wolf from a single plain
// sentence ("Can you build me a FortiSOAR connector for Arctic Wolf that pulls their alerts into FortiSOAR?"). Read only: the
// chat is opened and shot. Nothing is sent, renamed, deleted or approved. FortiAgent is the app already running with its debug
// port: it is attached, never launched or quit here.
//
// Each step opens the chat itself, so one step runs alone (DOCUBOT_ONLY_STEPS=<id>) and a failing step is retaken alone.
// Picture map: 1 the one-sentence prompt, 2 the skill loaded and the catalog search, 3 the API question answered "Not sure" and the
// research summary, 4 the scope and credentials questions, 5 the build summary with its grade, 6 the first follow-up (no
// "Configure Data Ingestion"), 7 the last reply (what is fixed and what is unverified).
//
//   DOCUBOT_TARGET=<repo> DOCUBOT_ONLY_STEPS=fac01-03-research \
//   node_modules/.bin/playwright test --config=<kit>/playwright.config.ts <repo>/docubot/09-connectors/fortiagent-chat-proof.spec.ts
import { expect, shouldRunStep, test } from 'docubot';
import { FortiagentApp } from 'docubot/agents';

const PORT = 9333;
const CHAT_QUERY = 'Building Arctic Wolf';
const CHAT_TITLE = /Building Arctic Wolf FortiSOAR connector/;

type Cap = { dir: string; adopt(file: string, o?: { expect?: Array<string | RegExp> }): Promise<string> };

/** Attach to the running window and open the chat to read it (no prompt sent). */
async function openReadOnly(cap: Cap): Promise<FortiagentApp> {
  const app = await FortiagentApp.open({ port: PORT, shotDir: cap.dir });
  try {
    await app.reloadWindow();
    await app.openChatToRead(CHAT_QUERY, CHAT_TITLE);
  } catch (e) {
    await app.close();
    throw e;
  }
  return app;
}

async function picture(app: FortiagentApp, cap: Cap, id: string, expectText: Array<string | RegExp>): Promise<void> {
  await app.waitLoaded();
  const file = await app.screenshot(id);
  await cap.adopt(file, { expect: expectText });
}

test('fac01-01-prompt', async ({ capture }) => {
  test.skip(!shouldRunStep('fac01-01-prompt'), 'not selected');
  const app = await openReadOnly(capture);
  try {
    expect(await app.scrollToFirstPrompt(), 'the chat has a first prompt').toBe(true);
    await picture(app, capture, 'fac01-01-prompt', [/build me a FortiSOAR connector for Arctic Wolf/, 'Using new-connector']);
  } finally { await app.close(); }
});

test('fac01-02-search', async ({ capture }) => {
  test.skip(!shouldRunStep('fac01-02-search'), 'not selected');
  const app = await openReadOnly(capture);
  try {
    await app.closeToolBlocks();
    expect(await app.revealText(/Starting with rung 0/, { block: 'start' }), 'the first reply is on screen').toBe(true);
    await picture(app, capture, 'fac01-02-search', [/new-connector ladder/, /nothing found/]);
  } finally { await app.close(); }
});

test('fac01-03-research', async ({ capture }) => {
  test.skip(!shouldRunStep('fac01-03-research'), 'not selected');
  const app = await openReadOnly(capture);
  try {
    await app.closeToolBlocks();
    expect(await app.revealText(/Research so far/, { block: 'start' }), 'the research summary is on screen').toBe(true);
    await picture(app, capture, 'fac01-03-research', [/Research so far/, /Ticket API/]);
  } finally { await app.close(); }
});

test('fac01-04-questions', async ({ capture }) => {
  test.skip(!shouldRunStep('fac01-04-questions'), 'not selected');
  const app = await openReadOnly(capture);
  try {
    await app.closeToolBlocks();
    expect(await app.revealText(/Two things I need from you/, { block: 'start' }), 'the two questions are on screen').toBe(true);
    await picture(app, capture, 'fac01-04-questions', [/Two things I need from you/, /ship it unverified/]);
  } finally { await app.close(); }
});

test('fac01-05-build-summary', async ({ capture }) => {
  test.skip(!shouldRunStep('fac01-05-build-summary'), 'not selected');
  const app = await openReadOnly(capture);
  try {
    await app.closeToolBlocks();
    expect(await app.revealText(/Built and passing the gate/, { block: 'start' }), 'the build summary is on screen').toBe(true);
    await picture(app, capture, 'fac01-05-build-summary', [/Built and passing the gate/, /quality 76/]);
  } finally { await app.close(); }
});

test('fac01-06-followup', async ({ capture }) => {
  test.skip(!shouldRunStep('fac01-06-followup'), 'not selected');
  const app = await openReadOnly(capture);
  try {
    await app.closeToolBlocks();
    expect(await app.revealText(/there is no .Configure Data Ingestion. option/, { block: 'start' }), 'the follow-up is on screen').toBe(true);
    await picture(app, capture, 'fac01-06-followup', [/Configure Data Ingestion/, /health check passes/]);
  } finally { await app.close(); }
});

test('fac01-07-last-reply', async ({ capture }) => {
  test.skip(!shouldRunStep('fac01-07-last-reply'), 'not selected');
  const app = await openReadOnly(capture);
  try {
    await app.closeToolBlocks();
    await app.scrollToEnd();
    await app.scrollToLatest();
    await picture(app, capture, 'fac01-07-last-reply', [/repo/i]);
  } finally { await app.close(); }
});
