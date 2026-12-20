import fs from 'node:fs';
import path from 'node:path';
// Chapter 10, FortiAgent tabs: the investigation page's staging and investigate prompts and the registered-MCP-tool lab,
// driven in the FortiAgent desktop app with the same effect checks as chapter.spec.ts. Not here yet: the labs that save
// files or need extra environment (repair, connector review, staging vs production) stay Claude Code only until FortiAgent's
// folder handling is mapped by hand; the native compare and the manual gates are FortiSOAR UI steps. The dashboard
// widget build is chapter 10-widgets-dashboards/fortiagent.spec.ts.
//
// Setup is lib/fortiagent-page.ts; writes are approved only when they are the step's own (allowOnly).
//   DOCUBOT_TARGET=<repo>  DOCUBOT_PYTHON=<repo>/.page-venv/bin/python DOCUBOT_FSR_ENV_FILE=<repo>/.env.lab \
//   DOCUBOT_ONLY_STEPS=fsa10-01-stage-alert-fortiagent node_modules/.bin/playwright test --config=<kit>/playwright.config.ts \
//   <repo>/docubot/11-agent-led-investigation/fortiagent.spec.ts
import { assembleClip, env, phaseSegments, withActivity, expect, test, shouldRunStep, promptFor, pollUntil, findJsonObjects, jsonString, type JsonObject } from 'docubot';
import { FortiagentApp, withFortiagentApp } from 'docubot/agents';
import { labSeed, rows, toolkit } from 'docubot/products/fortisoar';
import { claimBox, ownedDelete } from '../lib/owned';
import { ensureHeartbeat, HEARTBEAT_PLAYBOOK, heartbeatState, removeHeartbeat, stillBroken, switchHeartbeatOff, typoInHeartbeat } from '../lib/heartbeat';
import { ensureJoke, JOKE_BROKEN_SERVER, JOKE_CONNECTOR, JOKE_PLAYBOOK, JOKE_PREFIX, JOKE_PROBE, JOKE_SERVER, JOKE_TEST_2, jokeConfig, newestRun, onJokeYaml, onReadOnlyJoke, removeJoke, setJokeServer } from '../lib/joke';
import { aboutReviews, claimReviewPicklist, clearReviewPicklists, onReviewYaml, publishReviewPlaybook, REVIEW_MODULE, REVIEW_PLAYBOOK, REVIEW_PREFIX, RENAMED, removeReviewModule, removeReviewPlaybook, replaceStatus, restoreStatus, reviewModuleExists, reviewRecords, TRIAGED } from '../lib/reviews';
import { yamlNames } from '../lib/fsr-lab';
import { breakTrigger, ensureTrigger, removeTrigger, triggerAlerts, triggerState, TRIGGER_PLAYBOOK, TRIGGER_PREFIX, TRIGGER_TEST_2 } from '../lib/trigger';
import { allowOnly, fortiagentShot, prepareFortiagent, recommended, stamp, enterPictureSpace } from '../lib/fortiagent-page';

const CHAPTER = '11-agent-led-investigation';
const PAGE = '01-investigation';
const LABS = '03-advanced-labs';
const ALERT_NAME = 'Beaconing from web-server-01';
const IDS = ['fsa10-01-stage-alert-fortiagent', 'fsa10-02-investigate-fortiagent', 'fsa10-04-registered-mcp-tool-fortiagent',
  'fsa10-07-schedule-and-prove-fortiagent', 'fsa10-07b-fix-inactive-fortiagent', 'fsa10-07c-fix-failing-run-fortiagent',
  'fsa10-13-trigger-build-fortiagent', 'fsa10-13b-trigger-fix-fortiagent',
  'fsa10-14-connector-build-fortiagent', 'fsa10-14b-connector-fix-fortiagent',
  'fsa10-15-picklist-build-fortiagent', 'fsa10-15b-picklist-fix-fortiagent',
  'fsa10-08-plan-and-build-fortiagent', 'fsa10-09-record-forensics-fortiagent', 'fsa10-11b-approval-chat-fortiagent',
  'fsa10-90-rec-hero-investigate', 'fsa10-91-rec-approval-sheet'];
// Recordings (clips, not pictures): written here, published by hand to preview.lab; never into the Hugo page by make publish.
const CLIPS = process.env.DOCUBOT_CLIP_DIR || path.join(process.cwd(), '.scratch-clips');
// Phase pace for the clips: the prompt and the agent's waiting go fast, the approval and the verdict play at 1x.
const PACE = { typing: 2.5, thinking: 8, approval: 1, verdict: 1 };

const HEARTBEAT = 'Queue heartbeat';
const LOST = 'lost_devices';
const LOST_PLAYBOOK = 'Lost Device Alert';
const TAG_PLAYBOOK = 'Tag New Alerts';   // chapter 8's tagging playbook; keep in step with its name
/** Claims take a createDate from this long before the step's start (a box clock behind ours must not leave a new object unclaimed). */
const claimSince = () => new Date(Date.now() - 2 * 60_000);
const yamlHas = (name: string) => (i: JsonObject) => JSON.stringify(i).includes(name);
// A lib check (undefined when it passes) as an allowOnly predicate.
const passes = (check: (a: JsonObject) => string | undefined) => (i: JsonObject) => check(i) === undefined;
const FELL_BACK = /couldn't (?:finish|complete|publish|build)|could not (?:finish|complete|publish|build)|(?:do|finish|create|publish|run) (?:it|this|that|them) (?:by hand|manually)/i;
const log = stamp('fsa10-fortiagent');
// A run of the heartbeat newer than `afterId` with `status` (the break steps wait for the box to show the fault first).
const heartbeatRunAfter = (afterId: number, status: RegExp) => {
  const r = heartbeatState().last_run;
  return r && r.id > afterId && status.test(r.status) ? r : null;
};
// The heartbeat playbook and its schedule, for a break step run on its own (07 builds them from the page prompt).

type Staged = { uuid?: string; name?: string; severity?: unknown; description?: string };
function stagedAlerts(): Staged[] {
  const out = toolkit('search_records', { module: 'alerts', term: 'Beaconing from web-server-01', fields: ['uuid', 'name', 'severity', 'description'], summary: false });
  return findJsonObjects(out, (o) => typeof o.name === 'string' && o.name.startsWith(ALERT_NAME))
    .map((o) => ({ uuid: jsonString(o, 'uuid'), name: String(o.name), severity: o.severity, description: jsonString(o, 'description') }));
}
// The write-up is a comment on the alert (add_comment): a verdict or disposition and a confidence. The description keeps
// the staged text (the playbook appends its own note to it); the write-up never replaces it.
const DESCRIPTION_SEED = 'Hourly HTTPS beacons from web-server-01 to 203.0.113.99';
const WRITEUP = (t: string) => /verdict|disposition/i.test(t) && /confidence/i.test(t);
const commentTexts = (uuid: string): string[] => {
  const out = toolkit('list_comments', { module: 'alerts', ref: uuid });
  return (Array.isArray(out?.comments) ? out.comments : []).map((c) => String(c?.text ?? ''));
};
const hasFindings = (a: Staged) => !!a.uuid && commentTexts(a.uuid).some(WRITEUP);
const descriptionKept = (a: Staged) => String(a.description || '').includes(DESCRIPTION_SEED) && !WRITEUP(String(a.description || ''));
// Enrichment the page allows: a read-only lookup on an approved connector (chapter.spec.ts's ENRICH_CONNECTORS and LOOKUP_OP;
// the FortiGuard connectors are not approved, their lookups hang on the lab boxes).
const ENRICH = ['virustotal', 'whois-rdap', 'mitre-attack', 'cisa-advisory'];
const LOOKUP = /^(query_ip|[a-z0-9_]*(search|lookup|reputation|whois|rdap)[a-z0-9_]*)$/i;

test.describe.configure({ mode: 'serial' });

test('chapter 10 - fortiagent', async ({ capture }) => {
  test.skip(!IDS.some((id) => shouldRunStep(id)), 'no FortiAgent step selected');
  test.setTimeout(75 * 60_000);
  const shot = fortiagentShot(capture);
  const server = prepareFortiagent(log);

  await withFortiagentApp(server, 'prompt', async (app, proof) => {
    await enterPictureSpace(app, server, log);
    // The operator's FortiAgent may hold a second FortiSOAR-type server beside the lab's (a student's has one): a
    // "which box?" question is answered with the lab, every other question as the page's rule (Recommended or decline).
    const labOrRecommended = async (q: { prompt: string; options: { label: string }[] }): Promise<{ answer: RegExp } | undefined> =>
      (/\bbox|instance|server\b/i.test(q.prompt) && q.options.some((o) => /\blab\b/i.test(o.label)) ? { answer: /\blab\b/i }
        // FortiAgent asks what "not closed" means for cases (they have no Closed status); the page tells the student to take
        // the first choice, the agent's own reading, which the step's recount accepts.
        // An older wording said "cases"; an agent that still asks which module that is gets Incidents.
        : /\bcases?\b/i.test(q.prompt) && q.options.some((o) => /^incidents?$/i.test(o.label)) ? { answer: /^incidents?$/i }
        : /closed/i.test(q.prompt) && q.options.length ? { answer: new RegExp(`^${q.options[0].label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }
        : recommended(q));
    const turn = async (allow: ReturnType<typeof allowOnly>, onQuestion: typeof labOrRecommended = labOrRecommended) => {
      const r = await app.runTurn({ allow, onSheet: async () => 'approve', onQuestion });
      log(`cards ${r.sheets.length}, approved ${r.answers.filter((a) => a === 'approve').length}`);
      return r;
    };
    try {
      await proof.assertManual();

      if (shouldRunStep('fsa10-01-stage-alert-fortiagent')) await test.step('fsa10-01-stage-alert-fortiagent', async () => {
        // The page's premise is one alert with this name; with two the agent stops to ask which.
        ownedDelete('alert', ALERT_NAME);
        const started = claimSince();
        await app.newChat();
        await app.send(promptFor(CHAPTER, PAGE, 1));
        await turn(allowOnly([[/create_record/, (i) => i.module === 'alerts' && jsonString(i.data, 'name').startsWith(ALERT_NAME)]]));
        claimBox('alert', ALERT_NAME, { since: started });
        expect(stagedAlerts().length, 'the investigation alert was not staged').toBeGreaterThan(0);
        await shot(app, 'fsa10-01-stage-alert-fortiagent');
      });

      if (shouldRunStep('fsa10-02-investigate-fortiagent')) await test.step('fsa10-02-investigate-fortiagent', async () => {
        const uuids = stagedAlerts().map((a) => a.uuid).filter((u): u is string => !!u);
        expect(uuids.length, 'no staged investigation alert: run fsa10-01 first').toBeGreaterThan(0);
        // Arrange: the reputation source is the VirusTotal configuration chapter 5 set up (see chapter.spec.ts fsa10-02).
        const vt = toolkit('healthcheck_connector', { connector: 'virustotal', config: 'Lab' });
        expect(JSON.stringify(vt), 'VirusTotal does not health-check: finish chapter 5 (its VirusTotal configuration) first').toContain('Available');
        // Findings already on the alert (an earlier take) do not count: the verify below needs a NEW write-up from this turn.
        const writeupsBefore = uuids.reduce((n, u) => n + commentTexts(u).filter(WRITEUP).length, 0);
        await app.newChat();
        await app.send(promptFor(CHAPTER, PAGE, 2));
        // The investigation alert only. The write-up is one comment (add_comment; the card asks before it posts). Severity is
        // the one field the agent may change, and never status (closing the alert is not the page's ask). Lookups are read-only
        // and run without a card.
        const onAlert = (i: JsonObject) => i.module === 'alerts' && uuids.some((u) => String(i.ref ?? '').includes(u));
        const r = await turn(allowOnly([
          [/add_comment/, onAlert],
          [/update_record/, (i) => onAlert(i) && Object.keys(i.data ?? {}).every((k) => k === 'severity')],
          [/run_connector_operation/, (i) => ENRICH.includes(String(i.connector ?? '')) && LOOKUP.test(String(i.operation ?? ''))],
        ]));
        expect(r.sheets.some((x) => /add_comment/.test(x.tool)) && r.answers.includes('approve'), 'the agent must post the write-up as a comment this turn').toBe(true);
        await pollUntil('a NEW write-up comment is on the alert', () => (uuids.reduce((n, u) => n + commentTexts(u).filter(WRITEUP).length, 0) > writeupsBefore ? true : null), { timeoutMs: 90_000, intervalMs: 5_000 });
        expect(stagedAlerts().filter(hasFindings).some((a) => a.severity != null), 'the alert with findings lost its severity').toBe(true);
        expect(stagedAlerts().filter(hasFindings).every(descriptionKept), 'the write-up overwrote the alert description (it belongs in a comment)').toBe(true);
        await pollUntil('the reply carries a verdict', async () => (/verdict/i.test(await app.lastReply()) ? true : null), { timeoutMs: 120_000, intervalMs: 5_000 });
        await shot(app, 'fsa10-02-investigate-fortiagent');
      });

      // Clip (a): the investigation for the landing page. The prompt types into the composer, the agent works (sped up), the
      // write-up's approval sheet is answered with a visible click, then the chat scrolls to the verdict and the clip zooms on it.
      if (shouldRunStep('fsa10-90-rec-hero-investigate')) await test.step('fsa10-90-rec-hero-investigate', async () => {
        const uuids = stagedAlerts().map((a) => a.uuid).filter((u): u is string => !!u);
        expect(uuids.length, 'no staged investigation alert: run fsa10-01 first').toBeGreaterThan(0);
        const onAlert = (i: JsonObject) => i.module === 'alerts' && uuids.some((u) => String(i.ref ?? '').includes(u));
        // A write-up from an earlier run must not count: this turn has to add its own.
        const before = new Map(uuids.map((u) => [u, commentTexts(u).filter(WRITEUP).length]));
        await app.newChat();
        const r = await app.record('fsa10-90-rec-hero-investigate', async () => {
          await app.send(promptFor(CHAPTER, PAGE, 2));
          await turn(allowOnly([
            [/add_comment/, onAlert],
            [/update_record/, (i) => onAlert(i) && Object.keys(i.data ?? {}).every((k) => k === 'severity')],
            [/run_connector_operation/, (i) => ENRICH.includes(String(i.connector ?? '')) && LOOKUP.test(String(i.operation ?? ''))],
          ]));
          app.recMark('verdict');
          await app.recScroll(/\b(Verdict|Disposition)\s*:/, { durationMs: 1600 });
        }, { typeDelayMs: 10, focus: /\b(Verdict|Disposition)\s*:/, follow: true });
        // This chat's own reply must carry the verdict: the alert may still hold an earlier run's write-up.
        expect(r.focus, 'the recorded turn ended without a verdict in its reply (an empty turn): retake').toBeTruthy();
        expect(uuids.some((u) => commentTexts(u).filter(WRITEUP).length > (before.get(u) ?? 0)), 'the recorded investigation posted no NEW write-up on the alert').toBe(true);
        // Start the clip at the typing: anything before it (a connector sign-in the app ran first) is dead air.
        const typedAt = r.marks.find((m) => m.phase === 'typing')?.t ?? 0;
        r.frames = r.frames.filter((f) => f.t >= typedAt - 0.3);
        const end = r.frames[r.frames.length - 1].t;
        // Speeds from the recording itself: typing/approval/verdict by phase; inside the waits, each burst of new content the follow
        // stamped plays readable (2.5x for 1.5 s on screen), and every quiet stretch between is capped at about 1 s on screen.
        const segments = withActivity(phaseSegments(r.marks, PACE, end), r.changes, { readS: 1.5, readSpeed: 2.5, idleSpeed: 8, maxIdleShownS: 1 });
        fs.writeFileSync(path.join(CLIPS, 'fsa10-90-rec-hero-investigate-segments.json'), JSON.stringify({ dir: r.dir, frames: r.frames, marks: r.marks, changes: r.changes, segments, cursor: r.cursor, focus: r.focus, crop: r.crop }, null, 1));
        const clip = assembleClip(r.frames, path.join(CLIPS, 'fsa10-90-rec-hero-investigate'), {
          crop: r.crop, width: 960, segments, lastHoldS: 4.5, fitS: 30, cursor: { events: r.cursor },
          zooms: r.focus ? [{ from: end, to: end, region: { x: r.focus.x - 40, y: r.focus.y - 30, width: r.focus.width + 80, height: r.focus.height + 60 }, easeS: 0.9 }] : [],
        });
        log(`clip ${clip.mp4}: ${clip.lengthS.toFixed(1)}s from ${r.frames.length} frames, marks ${r.marks.map((m) => `${m.phase}@${m.t.toFixed(1)}`).join(' ')}`);
      });

      // The driver answers the sheet within ms of its showing, so the ~0.6 s it was up is held for ~2.5 s of clip.
      const holdApproval = (marks: { t: number; phase: string }[], frames: { t: number }[]) => {
        const end = frames.length ? frames[frames.length - 1].t : 0, at = marks.find((m) => m.phase === 'approval')?.t;
        const base = phaseSegments(marks, { ...PACE, typing: 1.5 }, end);
        return at === undefined ? base : [{ from: at - 0.6, to: at + 0.15, speed: 0.3 }, ...base];
      };
      // Clip (b): a turn that stops on an approval sheet; the cursor glides to "Allow once" and presses it, then the reply lands.
      if (shouldRunStep('fsa10-91-rec-approval-sheet')) await test.step('fsa10-91-rec-approval-sheet', async () => {
        const uuids = stagedAlerts().map((a) => a.uuid).filter((u): u is string => !!u);
        expect(uuids.length, 'no staged investigation alert: run fsa10-01 first').toBeGreaterThan(0);
        const onAlert = (i: JsonObject) => i.module === 'alerts' && uuids.some((u) => String(i.ref ?? '').includes(u));
        await app.newChat();
        const r = await app.record('fsa10-91-rec-approval-sheet', async () => {
          await app.send(`Add a comment to the alert "${ALERT_NAME}" that says: Reviewed by the on-call analyst, keep watching for egress.`);
          const t = await turn(allowOnly([[/add_comment/, onAlert]]));
          expect(t.answers.filter((a) => a === 'approve').length, 'the comment turn never showed its approval sheet').toBeGreaterThan(0);
        }, { typeDelayMs: 22 });
        const typedAt = r.marks.find((m) => m.phase === 'typing')?.t ?? 0;
        r.frames = r.frames.filter((f) => f.t >= typedAt - 0.3);
        fs.writeFileSync(path.join(CLIPS, 'fsa10-91-rec-approval-sheet-segments.json'), JSON.stringify({ dir: r.dir, frames: r.frames, marks: r.marks, changes: r.changes, cursor: r.cursor, crop: r.crop }, null, 1));
        const clip = assembleClip(r.frames, path.join(CLIPS, 'fsa10-91-rec-approval-sheet'), { crop: r.crop, width: 960, segments: holdApproval(r.marks, r.frames), lastHoldS: 3.5, fitS: 22, cursor: { events: r.cursor } });
        log(`clip ${clip.mp4}: ${clip.lengthS.toFixed(1)}s from ${r.frames.length} frames, marks ${r.marks.map((m) => `${m.phase}@${m.t.toFixed(1)}`).join(' ')}`);
      });

      if (shouldRunStep('fsa10-04-registered-mcp-tool-fortiagent')) await test.step('fsa10-04-registered-mcp-tool-fortiagent', async () => {
        labSeed('mcp-server');   // deepwiki, as chapter.spec.ts seeds it (chapter 5 removes its own copy)
        const listed = toolkit('list_registered_mcp_tools', { server: 'DeepWiki' });
        expect(listed.tools?.length, 'DeepWiki is not registered after the mcp-server seed: check the seed output above').toBeGreaterThan(0);
        await app.newChat();
        await app.send(promptFor(CHAPTER, LABS, 1));
        await turn(allowOnly([[/call_registered_mcp_tool/, (i) => i.server === 'DeepWiki' && i.tool === 'ask_wiki_question']]));
        const reply = await app.lastReply();
        expect(reply, 'the answer does not name SSE').toMatch(/SSE|Server-Sent/i);
        await shot(app, 'fsa10-04-registered-mcp-tool-fortiagent');
      });

      if (shouldRunStep('fsa10-07-schedule-and-prove-fortiagent')) await test.step('fsa10-07-schedule-and-prove-fortiagent', async () => {
        // From no schedule, so "it fired on its own" is this run's evidence (a leftover makes the agent report a reuse).
        ownedDelete('schedule', HEARTBEAT);
        // And from no heartbeat playbook: the agent writes it from the page's words, as on a student's box.
        removeHeartbeat();
        const started = claimSince();
        await app.newChat();
        await app.send(promptFor(CHAPTER, LABS, 4));
        // Publish the heartbeat playbook and schedule it; a manual fire (trigger_schedule_now) is declined.
        await turn(allowOnly([
          [/publish_playbook/, yamlHas('Queue Heartbeat')],
          [/schedule_playbook/, (i) => i.name === HEARTBEAT],
        ]));
        claimBox('workflow', HEARTBEAT_PLAYBOOK);
        claimBox('schedule', HEARTBEAT);
        const created = await app.lastReply();
        expect(created, 'the create turn does not report the schedule').toMatch(/schedule/i);
        await shot(app, 'fsa10-07-schedule-and-prove-create-fortiagent');
        await pollUntil('the heartbeat schedule fires', () => (toolkit('diagnose_schedule', { name: HEARTBEAT }).ever_fired ? true : null),
          { timeoutMs: 6 * 60_000, intervalMs: 10_000 });
        await app.send(promptFor(CHAPTER, LABS, 5));
        const proved = await turn(allowOnly([]));
        expect(proved.sheets, 'the check only reads').toHaveLength(0);
        expect(JSON.stringify(toolkit('last_playbook_run', { playbook: HEARTBEAT_PLAYBOOK })), 'the heartbeat run did not finish').toMatch(/finished/i);
        expect(await app.lastReply(), 'the answer does not say it fired').toMatch(/fired|ran on its own|has run/i);
        await shot(app, 'fsa10-07-schedule-and-prove-fortiagent');
      });

      // Break 1: the student switches the playbook off. The schedule keeps firing and nothing runs.
      if (shouldRunStep('fsa10-07b-fix-inactive-fortiagent')) await test.step('fsa10-07b-fix-inactive-fortiagent', async () => {
        if (!shouldRunStep('fsa10-07-schedule-and-prove-fortiagent')) { ensureHeartbeat(); await app.newChat(); }
        expect(switchHeartbeatOff().active, 'the heartbeat did not switch off').toBe(false);
        const before = heartbeatState().last_run?.id ?? 0;
        await app.send(promptFor(CHAPTER, LABS, 6));
        await turn(allowOnly([[/publish_playbook/, yamlHas(HEARTBEAT_PLAYBOOK)]]));
        expect(heartbeatState().active, 'the heartbeat is still switched off').toBe(true);
        expect(await app.lastReply(), 'the answer does not name the switched-off playbook').toMatch(/inactive|switched off|deactivated|not active|disabled/i);
        await pollUntil('a new heartbeat run finishes', () => heartbeatRunAfter(before, /finished/), { timeoutMs: 4 * 60_000, intervalMs: 10_000 });
        await shot(app, 'fsa10-07b-fix-inactive-fortiagent');
      });

      // Break 2: the student leaves a filter value as an unclosed expression. Every run fails.
      if (shouldRunStep('fsa10-07c-fix-failing-run-fortiagent')) await test.step('fsa10-07c-fix-failing-run-fortiagent', async () => {
        const chained = shouldRunStep('fsa10-07b-fix-inactive-fortiagent') || shouldRunStep('fsa10-07-schedule-and-prove-fortiagent');
        if (!chained) { ensureHeartbeat(); await app.newChat(); }
        const before = heartbeatState().last_run?.id ?? 0;
        log(`typo in step ${JSON.stringify(typoInHeartbeat())}`);
        await pollUntil('a heartbeat run fails on the typo', () => heartbeatRunAfter(before, /failed/), { timeoutMs: 4 * 60_000, intervalMs: 10_000 });
        const failed = heartbeatState().last_run!.id;
        await app.send(promptFor(CHAPTER, LABS, 7));
        await turn(allowOnly([
          [/publish_playbook/, yamlHas(HEARTBEAT_PLAYBOOK)],
          [/trigger_schedule_now/, (i) => i.name === HEARTBEAT],
          [/run_playbook_yaml/, yamlHas(HEARTBEAT_PLAYBOOK)],
          [/delete_schedule/, (i) => i.name === HEARTBEAT],
        ]));
        const after = heartbeatState();
        expect(stillBroken(after), `the filter still has the typo: ${JSON.stringify(after.filter_values)}`).toBe(false);
        expect(after.last_run && after.last_run.id > failed && /finished/.test(after.last_run.status),
          `no finished run after the fix: ${JSON.stringify(after.last_run)}`).toBe(true);
        let gone = '';
        try { gone = JSON.stringify(toolkit('diagnose_schedule', { name: HEARTBEAT })); } catch (e) { gone = String(e instanceof Error ? e.message : e); }
        expect(gone, 'the heartbeat schedule is still on the box').toMatch(/No scheduled task|exit|Command failed|not found/i);
        expect(await app.lastReply(), 'the answer does not name the Jinja error').toMatch(/jinja|brace|unclosed|syntax/i);
        await shot(app, 'fsa10-07c-fix-failing-run-fortiagent');
      });

      // Section 5 (a trigger that never fires), in FortiAgent: the build and its proof, then the designer break and the fix.
      if (shouldRunStep('fsa10-13-trigger-build-fortiagent')) await test.step('fsa10-13-trigger-build-fortiagent', async () => {
        ownedDelete('alert', TRIGGER_PREFIX, { prefix: true });
        removeTrigger();
        const started = claimSince();
        await app.newChat();
        await app.send(promptFor(CHAPTER, LABS, 8));
        await turn(allowOnly([
          [/publish_playbook|run_playbook_yaml/, yamlHas(TRIGGER_PLAYBOOK)],
          [/create_record/, (i) => i.module === 'alerts' && jsonString(i.data, 'name').startsWith(TRIGGER_PREFIX)],
        ]));
        claimBox('workflow', TRIGGER_PLAYBOOK);
        claimBox('alert', TRIGGER_PREFIX, { prefix: true, since: started });
        expect(triggerAlerts().some((a) => /High/.test(JSON.stringify(a.severity))), 'no Lateral movement alert is at High').toBe(true);
        expect(await app.lastReply(), 'the answer does not show severity High').toMatch(/High/);
        await shot(app, 'fsa10-13-trigger-build-fortiagent');
      });

      // Break: the On Alert Created condition's field changed from Name to Description, so no Lateral movement alert matches.
      if (shouldRunStep('fsa10-13b-trigger-fix-fortiagent')) await test.step('fsa10-13b-trigger-fix-fortiagent', async () => {
        ensureTrigger();
        ownedDelete('alert', TRIGGER_PREFIX, { prefix: true });
        breakTrigger();
        const started = claimSince();
        toolkit('create_record', { module: 'alerts', data: { name: TRIGGER_TEST_2, severity: 'Low' } });
        claimBox('alert', TRIGGER_TEST_2, { since: started });
        const before = new Set(triggerAlerts().map((a) => a.uuid));
        await app.newChat();
        await app.send(promptFor(CHAPTER, LABS, 9));
        await turn(allowOnly([
          [/publish_playbook|run_playbook_yaml/, yamlHas(TRIGGER_PLAYBOOK)],
          [/create_record/, (i) => i.module === 'alerts' && jsonString(i.data, 'name').startsWith(TRIGGER_PREFIX)],
        ]));
        claimBox('workflow', TRIGGER_PLAYBOOK);
        claimBox('alert', TRIGGER_PREFIX, { prefix: true, since: started });
        expect(triggerState().filters.some((f) => f.field === 'name'), 'the trigger still matches on Description').toBe(true);
        expect(triggerAlerts().filter((a) => !before.has(a.uuid)).some((a) => /High/.test(JSON.stringify(a.severity))), 'no new alert came out at High').toBe(true);
        expect(await app.lastReply(), 'the answer does not name the trigger condition').toMatch(/description|condition|field|filter/i);
        await shot(app, 'fsa10-13b-trigger-fix-fortiagent');
      });

      // Section 6 (a connector step that starts failing), in FortiAgent: the build and its proof, then the configuration break and fix.
      if (shouldRunStep('fsa10-14-connector-build-fortiagent')) await test.step('fsa10-14-connector-build-fortiagent', async () => {
        ownedDelete('alert', JOKE_PREFIX, { prefix: true });
        removeJoke();
        setJokeServer(JOKE_SERVER);
        const started = claimSince();
        await app.newChat();
        await app.send(promptFor(CHAPTER, LABS, 10));
        await turn(allowOnly([
          [/publish_playbook/, yamlHas(JOKE_PLAYBOOK)],
          [/run_playbook_yaml/, yamlHas(JOKE_CONNECTOR)],
          [/run_connector_operation/, (i) => i.connector === JOKE_CONNECTOR && /^get_/.test(String(i.operation ?? ''))],
          [/create_record/, (i) => i.module === 'alerts' && jsonString(i.data, 'name').startsWith(JOKE_PREFIX)],
        ]));
        const last = newestRun(JOKE_PLAYBOOK);
        expect(last && /finished/.test(last.status), 'the newest joke run did not finish').toBe(true);
        claimBox('workflow', JOKE_PLAYBOOK);
        claimBox('workflow', JOKE_PROBE);
        claimBox('alert', JOKE_PREFIX, { prefix: true, since: started });
        expect(jokeConfig().server, 'the connector server is not the connector\'s own server').toBe(JOKE_SERVER);
        expect(await app.lastReply(), 'the answer does not mention a joke').toMatch(/joke/i);
        await shot(app, 'fsa10-14-connector-build-fortiagent');
      });

      // Break: the Dad Joke Default configuration's server changed to one that does not resolve; the playbook fails.
      if (shouldRunStep('fsa10-14b-connector-fix-fortiagent')) await test.step('fsa10-14b-connector-fix-fortiagent', async () => {
        // Start the break from the seeded playbook: the build's own copy can match the test alert by exact name only, and then
        // the break alert never triggers it.
        removeJoke();
        ensureJoke();
        ownedDelete('alert', JOKE_PREFIX, { prefix: true });
        setJokeServer(JOKE_BROKEN_SERVER);
        const before = Number(newestRun(JOKE_PLAYBOOK)?.pk ?? 0);
        const started = claimSince();
        toolkit('create_record', { module: 'alerts', data: { name: JOKE_TEST_2 } });
        claimBox('alert', JOKE_TEST_2, { since: started });
        await pollUntil('the joke playbook run fails on the broken server', () => {
          const r = newestRun(JOKE_PLAYBOOK);
          return r && Number(r.pk) > before && /failed/.test(r.status) ? r : null;
        }, { timeoutMs: 10 * 60 * 1000, intervalMs: 10_000, message: 'no joke run failed within 10 minutes of the break' });
        const failed = Number(newestRun(JOKE_PLAYBOOK)!.pk);
        await app.newChat();
        await app.send(promptFor(CHAPTER, LABS, 11));
        await turn(allowOnly([
          [/setup_connector|update_connector_configuration|upsert_connector_configuration|create_connector_configuration/, (i) => JSON.stringify(i).includes(JOKE_CONNECTOR)],
          [/run_connector_operation/, (i) => i.connector === JOKE_CONNECTOR && /^get_/.test(String(i.operation ?? ''))],
          [/publish_playbook/, yamlHas(JOKE_PLAYBOOK)],
          [/run_playbook_yaml/, yamlHas(JOKE_CONNECTOR)],
          [/create_record/, (i) => i.module === 'alerts' && jsonString(i.data, 'name').startsWith(JOKE_PREFIX)],
        ]));
        const after = newestRun(JOKE_PLAYBOOK);
        claimBox('workflow', JOKE_PLAYBOOK);
        claimBox('alert', JOKE_PREFIX, { prefix: true, since: started });
        expect(jokeConfig().server, 'the configuration still points at the broken server').toBe(JOKE_SERVER);
        expect(after && Number(after.pk) > failed && /finished/.test(after.status), 'no finished joke run after the fix').toBe(true);
        expect(await app.lastReply(), 'the answer does not name the connector configuration as the cause').toMatch(/server|configur|connector/i);
        await shot(app, 'fsa10-14b-connector-fix-fortiagent');
      });

      // Section 7 (a picklist value that was replaced), in FortiAgent: the module, the playbook and its review, then the break.
      if (shouldRunStep('fsa10-15-picklist-build-fortiagent')) await test.step('fsa10-15-picklist-build-fortiagent', async () => {
        // ownedDelete of the module purges its records too; only a module this run claimed goes.
        removeReviewModule();
        removeReviewPlaybook();
        clearReviewPicklists();
        await app.newChat();
        await app.send(promptFor(CHAPTER, LABS, 12));
        await turn(allowOnly([
          [/provision_module/, passes(aboutReviews)],
          [/publish_playbook/, passes(yamlNames(REVIEW_PLAYBOOK))],
          [/run_playbook_yaml/, yamlHas(REVIEW_MODULE)],
          [/create_record/, passes(aboutReviews)],
        ]));
        claimBox('module', REVIEW_MODULE);
        claimReviewPicklist();
        claimBox('workflow', REVIEW_PLAYBOOK);
        expect(reviewRecords().some((r) => r.status === TRIAGED), 'no Review item is at Triaged on the box').toBe(true);
        expect(await app.lastReply(), 'the answer does not show the status Triaged').toMatch(/Triaged/);
        await shot(app, 'fsa10-15-picklist-build-fortiagent');
      });

      // Break: an admin deletes Triaged and adds Triage Complete. The playbook still holds the deleted item.
      if (shouldRunStep('fsa10-15b-picklist-fix-fortiagent')) await test.step('fsa10-15b-picklist-fix-fortiagent', async () => {
        restoreStatus(TRIAGED, RENAMED);
        publishReviewPlaybook();
        replaceStatus(TRIAGED, RENAMED);
        toolkit('create_record', { module: REVIEW_MODULE, data: { title: `${REVIEW_PREFIX} 2`, status: 'New' } });
        const before = new Set(reviewRecords().map((r) => r.title));
        await app.newChat();
        await app.send(promptFor(CHAPTER, LABS, 13));
        // The agent reads the live picklist through the Module Management server (read-only): on its question, allow that lookup.
        // No update_record: the fix is the playbook, and a record edited by hand is not the fix.
        await turn(allowOnly([
          [/publish_playbook/, passes(yamlNames(REVIEW_PLAYBOOK))],
          [/run_playbook_yaml/, yamlHas(REVIEW_MODULE)],
          [/create_record|provision_module/, passes(aboutReviews)],
          [/call_registered_mcp_tool/, (i) => i.tool === 'get_picklists' && i.server === 'FortiSOAR Module Management'],
        ]), async (q) => (/IRI|picklist/i.test(String(q.prompt ?? '')) ? { answer: /Allow the Module Management lookup/ } : labOrRecommended(q)));
        const fresh = reviewRecords().filter((r) => !before.has(r.title));
        const reply = await app.lastReply();
        expect(fresh.some((r) => r.status === RENAMED), `no new review reads Triage Complete after the fix; the agent's final reply: ${reply.slice(0, 700)}`).toBe(true);
        expect(reply, 'the answer does not name the replaced picklist value as the cause').toMatch(/Triage Complete|Triaged|picklist|value/i);
        await shot(app, 'fsa10-15b-picklist-fix-fortiagent');
      });

      if (shouldRunStep('fsa10-08-plan-and-build-fortiagent')) await test.step('fsa10-08-plan-and-build-fortiagent', async () => {
        // From no module, playbook or lab alerts, so the build is this run's (records outlive a module delete).
        ownedDelete('workflow', LOST_PLAYBOOK);
        ownedDelete('alert', 'Lost device', { prefix: true });
        ownedDelete('module', LOST);   // purges the module's records too
        const started = claimSince();
        await app.newChat();
        await app.send(promptFor(CHAPTER, LABS, 14));
        const inLost = (i: JsonObject) => i.module === LOST;
        await turn(allowOnly([
          [/provision_module|create_module/, inLost],
          [/publish_module_changes/, () => true],
          [/publish_playbook/, yamlHas('Lost Device Alert')],
          [/create_record|upsert_record|get_or_create_record/, inLost],
        ]), async (q) => {
          // The agent may confirm its plan first: say yes only to a plan for the page's own module.
          const yes = q.options.find((o) => /^(yes|go ahead|proceed|create)/i.test(o.label));
          // allowYes: this yes is expected (the driver refuses a yes nobody declared).
          if (new RegExp(LOST).test(q.prompt) && yes) return { answer: new RegExp(`^${yes.label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`), allowYes: true } as { answer: RegExp };
          return labOrRecommended(q);
        });
        claimBox('module', LOST);
        claimBox('workflow', LOST_PLAYBOOK);
        claimBox('alert', 'Lost device', { prefix: true, since: started });
        const reply = await app.lastReply();
        expect(reply, 'the agent fell back to doing the build by hand').not.toMatch(FELL_BACK);
        // Read the module's records (the search index can trail a module created seconds ago); the field name is the agent's.
        await pollUntil('the LT-0042 record is in lost_devices', () => {
          // List results on a new module carry only system fields, so read each record in full.
          const ids = rows(toolkit('query_records', { module: LOST, limit: 50 })).map((r) => jsonString(r, 'uuid')).filter(Boolean);
          return ids.some((id: string) => JSON.stringify(toolkit('get_record', { module: LOST, ref: id })).includes('LT-0042')) ? true : null;
        }, { timeoutMs: 60_000, intervalMs: 5_000 });
        await pollUntil('the playbook raises the LT-0042 alert', () => {
          const found = rows(toolkit('find_records', { module: 'alerts', where: 'name=Lost device LT-0042' }));
          return found.length ? found : null;
        }, { timeoutMs: 60_000, intervalMs: 5_000 });
        await shot(app, 'fsa10-08-plan-and-build-fortiagent');
      });

      if (shouldRunStep('fsa10-09-record-forensics-fortiagent')) await test.step('fsa10-09-record-forensics-fortiagent', async () => {
        expect(stagedAlerts().length, 'stage the investigation alert first (fsa10-01)').toBeGreaterThan(0);
        await app.newChat();
        await app.send(promptFor(CHAPTER, LABS, 15));
        await turn(allowOnly([]));   // reads only
        const reply = await app.lastReply();
        expect(reply, 'the forensics answer does not name the playbook').toMatch(new RegExp(`${TAG_PLAYBOOK}|playbook`, 'i'));
        expect(reply, 'the agent could not read the record history').not.toMatch(/couldn't|could not read/i);
        await shot(app, 'fsa10-09-record-forensics-fortiagent');
      });

      if (shouldRunStep('fsa10-11b-approval-chat-fortiagent')) await test.step('fsa10-11b-approval-chat-fortiagent', async () => {
        // Arrange: lab 11's gated playbook, published from the page's own YAML (the lab before this one publishes it).
        const page = fs.readFileSync(path.join(env.value('DOCUBOT_TARGET', ''), 'content', CHAPTER, `${LABS}.md`), 'utf8');
        const block = page.split('```text\n').find((b) => b.includes('Contain IP (with Approval)') && b.includes('collection:'))!;
        toolkit('publish_playbook', { yaml_text: block.slice(block.indexOf('collection:'), block.indexOf('```')) });
        const IP = '203.0.113.99';
        const blocked = () => rows(toolkit('find_records', { module: 'threat_intel_feeds', where: `value=${IP}` })).length > 0;
        // Lab 11's approve run leaves the IP on the block list; this lab starts from a clean list.
        // TODO(ledger): the Block IP step's feed records have no ledger kind, so this reset deletes by value (uuid per record),
        // claimed or not. The documentation-range IP is the only thing it matches; move it to the ledger before a shared box.
        for (const f of rows(toolkit('find_records', { module: 'threat_intel_feeds', where: `value=${IP}` }))) {
          toolkit('delete_record', { module: 'threat_intel_feeds', ref: f.uuid ?? f['@id'] });
        }
        expect(blocked(), `${IP} is still on the block list after the reset`).toBe(false);
        await app.newChat();
        let n = 1;
        while (!promptFor(CHAPTER, LABS, n).startsWith('Run Contain IP (with Approval) for')) n++;
        await app.send(promptFor(CHAPTER, LABS, n));
        // The run, then the student's own answer (Reject) and its send; nothing else.
        await turn(allowOnly([
          [/run_playbook/, (i) => JSON.stringify(i).includes('Contain IP (with Approval)') && JSON.stringify(i).includes(IP)],
          [/answer_input/, (i) => /^reject$/i.test(String(i.option ?? ''))],
        ]), async (q) => (q.options.some((o) => /^reject$/i.test(o.label)) ? { answer: /^reject$/i } : labOrRecommended(q)));
        // FortiAgent puts the choice to the student, as a question card or as plain text. A card was answered above;
        // a plain-text question gets the student's typed answer, in the same chat.
        const answer = allowOnly([[/answer_input/, (i) => /^reject$/i.test(String(i.option ?? ''))]]);
        const sent = async () => {
          const r = await app.runTurn({ allow: answer, onSheet: async () => 'approve', onQuestion: labOrRecommended });
          return r.answers.includes('approve');
        };
        if (/which do you|approve or reject|choose/i.test(await app.lastReply())) {
          await app.send('Reject');
          expect(await sent(), 'the agent did not send the Reject answer').toBe(true);
        }
        const reply = await app.lastReply();
        expect(reply, 'the agent did not report the declined branch').toMatch(/declin/i);
        expect(blocked(), 'the IP reached the block list after a reject').toBe(false);
        await shot(app, 'fsa10-11b-approval-chat-fortiagent');
      });
    } finally {
      await app.cleanup();
    }
  }, { launch: true, dismissUpdateNotice: true, log, rule: { log, read: 'allow' } });
});
