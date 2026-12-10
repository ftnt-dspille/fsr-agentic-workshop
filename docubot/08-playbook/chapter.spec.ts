// Chapter 8 - playbook: author and publish, trigger and verify, diagnose a failed
// run, run a playbook in one call. Every documented step is automated.
//
// Part 2 chapter: an external coding agent drives the box. Layers:
//   * ALWAYS ON: toolkit(...) effect-checks (the same tools the agent calls)
//     prove the real box effect - the playbook compiled, is published and
//     active, the trigger produced a finished run that changed the alert, the
//     broken run is diagnosed to the right step, the one-call run answered.
//     Browser shots (playbook canvas, run history) are free and always on.
//   * PRIMARY CAPTURE (SPEND_AI=1): the student's prompts, read straight from
//     the pages with promptFor, are driven in a real Claude Code TUI and
//     captured with capture.agent (a real terminal). These spend model credits. With the flag
//     set the agent does the work and the spec only verifies the effect (it
//     does not republish the page YAML, which would collide with the agent's
//     copy). Without it the TUI shots are skipped, not faked.
//   * DOCUBOT_SEED=1: CONFIGURE step seeds the page-1 playbook from the shipped
//     artifact (static/examples/playbooks) when the agent is NOT building it.
//
// Live-only (needs the box; agent steps also need DOCUBOT_MCP_CONFIG). Verify
// one spec at a time through Playwright (never `docubot run`, which starts
// every spec):
//   DOCUBOT_TARGET=<repo> SPEND_AI=1 FSR_ENV_FILE=<repo>/.env.lab \
//   FSR_PYTHON=<python with the toolkit> DOCUBOT_MCP_CONFIG=<repo>/.agent-lab/.mcp.json \
//   PATH=<claude 2.1.321 pin dir>:$PATH ENABLE_TOOL_SEARCH=false \
//   DOCUBOT_CLAUDE_ALLOW="mcp__fortisoar-lab__*" \
//   node_modules/.bin/playwright test --config=<kit>/playwright.config.ts \
//   --tsconfig=<kit>/tsconfig.json <repo>/docubot/08-playbook/chapter.spec.ts
// With SPEND_AI=1 the agent builds the playbook, so DOCUBOT_SEED is not needed
// (it only seeds page 1 when the agent is NOT building it). fsa08-01 and
// fsa08-02 share one agent session (02's prompt says "you just compiled") --
// run both ids together via DOCUBOT_ONLY_STEPS; 03/04/05 each start fresh.
import { env, expect, skipStep, test, SCRUB } from 'docubot';
import { openPlaybookLogs, openRecord, waitCanvasStep, playbookLogsSideNav } from 'docubot/products/fortisoar';
import { openPlaybookInCollection } from '../lib/playbook-open';
import { laptopAgentReal } from '../lib/agentlab';
import { governedTurnOnce } from '../lib/approve';
import type { GovernedAllow } from 'docubot/agents';
import { alertNamed, FELL_BACK_TO_HANDS, yamlNames } from '../lib/fsr-lab';
import { claimBox, ownedDelete } from '../lib/owned';
import { queryRows, rows, toolkit } from 'docubot/products/fortisoar';
import { anyStepSelected, pollUntil, shouldRunStep } from 'docubot';
import { pageYaml as pageYamlOf, promptFor, promptYaml as promptYamlOf } from 'docubot';

// Mask only truly sensitive values; the scrub backstop still refuses a real lab
// IP, hostname, key or sensitive term. Designer/run-history pages show dates and
// record/run UUIDs (read as key-like tokens but not secrets, and no real key
// renders here), so those categories are skipped for these shots.
const SKIP_RECORD = SCRUB.record;

test.describe.configure({ mode: 'serial' });

const CHAPTER = '08-playbook';
const AGENT = env.flag('SPEND_AI');

// One constant per object. The alert families are unique on the box (no other chapter uses them).
const COLLECTION = 'SOC Automation';
const TAG_PLAYBOOK = 'Tag New Alerts';
const TAG_TEXT = 'Triaged automatically by the Tag New Alerts playbook';
const LOGIN_FAMILY = 'Suspicious login';
const KEEP_TEXT = 'Repeated failed logins followed by a success.';
const PRACTICE_PLAYBOOK = 'Diagnose Practice';
const BURST_FAMILY = 'Failed login burst';
const PROBE_PLAYBOOK = 'Probe Playbook';
const PROBE_COLLECTION = 'Probe Playbook';

const pageYaml = (page: string) => pageYamlOf(CHAPTER, page);
const promptYaml = (page: string, start: string, end: string) => promptYamlOf(CHAPTER, page, start, end);

const query = (module: string, filters: unknown[]): any[] => queryRows(module, filters);
const playbookRows = (name: string) => query('workflows', [{ field: 'name', operator: 'eq', value: name }]);
// query_records returns a projection that omits isActive, so read the active
// state from the full record (get_record returns it).
function wfActive(uuid: string): boolean {
  const r: any = toolkit('get_record', { module: 'workflows', ref: uuid });
  const rec = r?.record ?? r;
  return rec?.isActive === true || rec?.active === true;
}

/** Publish the page-1 playbook only if the box does not already have it; a copy we publish is claimed. */
function ensureTagPlaybook(): void {
  if (playbookRows(TAG_PLAYBOOK).length === 0) {
    expect(toolkit('publish_playbook', { yaml_text: pageYaml('01-author-and-publish') }).published).toBe(true);
    claimBox('workflow', TAG_PLAYBOOK);
  }
}

test('chapter 8 - playbook', async ({ gui, capture, page }) => {
  test.setTimeout(45 * 60 * 1000);
  // Skip the whole test (and its setup) when --only selects none of its steps.
  if (!anyStepSelected([
    'fsa08-01-compile-yaml',
    'fsa08-02-publish-playbook',
    'fsa08-03-trigger-and-verify',
    'fsa08-04-diagnose-run',
    'fsa08-05-run-in-one-call',
    'fsa08-06-escalate-critical',
    'fsa08-07-ioc-extract',
    'fsa08-08-sweep',
    'fsa08-09-noc-checklist',
  ])) return;
  const soar = await gui('soar');

  // CONFIGURE: seed prerequisites (read-only run without the flag). When the agent
  // builds the playbook (SPEND_AI=1) nothing is pre-seeded, so its publish is the
  // real first publish; otherwise the shipped page-1 playbook is installed.
  if (env.flag('DOCUBOT_SEED')) await test.step('configure: seed prerequisites', async () => {
    if (!AGENT) ensureTagPlaybook(); // publishes the page-1 playbook from its YAML (lab_setup.py has no playbooks subcommand)
  });

  // One agent session carries pages 1's two prompts (the second says "you just
  // compiled"); every other step starts fresh because its prompt is self-contained.
  // The session lives in a REAL terminal now: picture it with capture.agent(id, agent.real),
  // and kill it when its last consumer step is done (a run that stops earlier is swept
  // by the kit's process-exit hooks).
  let agent: Awaited<ReturnType<typeof laptopAgentReal>> | undefined;
  const freshAgent = () => laptopAgentReal(null, { cols: 100, rows: 90 });

  if (shouldRunStep('fsa08-01-compile-yaml')) await test.step('fsa08-01-compile-yaml', async () => {
    if (AGENT) {
      // Arrange: no earlier copy on the box, or the agent offers to keep it and page 1 never publishes its own.
      ownedDelete('workflow', TAG_PLAYBOOK);
      // Page 1's two prompts share this session and its picture (the playbook YAML is long): start it tall enough.
      agent = await laptopAgentReal(null, { cols: 100, rows: 200 });
      const screen = await agent.turn(promptFor(CHAPTER, '01-author-and-publish', 1));
      await capture.agent('fsa08-01-compile-yaml', agent.real);   // carried into fsa08-02 (its "you just compiled" prompt)
    }
    // Effect: the page's YAML compiles offline (nothing touches the box).
    const out = toolkit('compile_playbook_yaml', { yaml_text: pageYaml('01-author-and-publish') });
    expect(out.ok).toBe(true);
    expect(out.playbooks).toEqual([TAG_PLAYBOOK]);
  });

  if (shouldRunStep('fsa08-02-publish-playbook')) await test.step('fsa08-02-publish-playbook', async () => {
    if (AGENT) {
      ownedDelete('workflow', TAG_PLAYBOOK);
      agent = agent ?? (await freshAgent());
      // Publish + read-back to a live box legitimately runs longer than the
      // default 5 min turn budget; give it the same headroom as the diagnose turn.
      try {
        const screen = await agent.turn(promptFor(CHAPTER, '01-author-and-publish', 2), { timeoutMs: 10 * 60 * 1000 });
        await capture.agent('fsa08-02-publish-playbook', agent.real);
      } finally {
        agent.kill();   // this session's last consumer step
        claimBox('workflow', TAG_PLAYBOOK);
      }
    } else {
      ensureTagPlaybook();
    }
    // Effect: read the playbook back from the box; it exists and is active.
    const wf = playbookRows(TAG_PLAYBOOK)[0];
    expect(wf, `${TAG_PLAYBOOK} not found on the box`).toBeTruthy();
    expect(wfActive(wf.uuid)).toBe(true);

    // UI: open the playbook's designer canvas in-app (collection -> playbook); a
    // direct /playbooks/<uuid> deep-link does not load the designer on 8.0.
    await openPlaybookInCollection(soar, COLLECTION, TAG_PLAYBOOK);   // through the collection page, not the virtualized tree
    // The open waits for the canvas; this waits for the step itself.
    // The student does not name the steps, so wait for the update step the agent named.
    const yamlText = String(toolkit('get_playbook_yaml', { playbook: TAG_PLAYBOOK, collection: COLLECTION }).yaml_text ?? '');
    const updateStep = /- type: update_record\n\s+name: (.+)/.exec(yamlText)?.[1]?.trim().replace(/^'|'$/g, '');
    expect(updateStep, 'the published playbook has no update step').toBeTruthy();
    await waitCanvasStep(soar, updateStep!);
    await capture.shot(soar, 'fsa08-02-publish-playbook-canvas', SKIP_RECORD);
  });

  if (shouldRunStep('fsa08-03-trigger-and-verify')) await test.step('fsa08-03-trigger-and-verify', async () => {
    ensureTagPlaybook();
    ownedDelete('alert', LOGIN_FAMILY, { prefix: true });
    const started = new Date();
    const since = started.toISOString();
    let alertUuid: string;
    if (AGENT) {
      const a = await freshAgent();
      try {
        const screen = await a.turn(promptFor(CHAPTER, '02-trigger-and-verify', 1));
        await capture.agent('fsa08-03-trigger-and-verify', a.real);
      } finally {
        a.kill();
        claimBox('alert', LOGIN_FAMILY, { prefix: true, since: started });
      }
      // The agent created the alert; find the newest one it made.
      const found = query('alerts', [{ field: 'name', operator: 'like', value: `${LOGIN_FAMILY}%` }])
        .sort((x, y) => String(y.createDate).localeCompare(String(x.createDate)));
      expect(found.length, `the agent did not create the "${LOGIN_FAMILY}" alert`).toBeGreaterThan(0);
      alertUuid = found[0].uuid;
    } else {
      const created = toolkit('create_record', {
        module: 'alerts',
        data: {
          name: `${LOGIN_FAMILY} on jump-host-01 (${Date.now()})`,
          severity: 'High',
          source: 'EDR',
          description: KEEP_TEXT,
        },
      });
      claimBox('alert', LOGIN_FAMILY, { prefix: true, since: started });
      alertUuid = created.uuid;
      const run = toolkit('wait_for_playbook_run', { playbook: TAG_PLAYBOOK, since, timeout: 120 });
      expect(JSON.stringify(run)).toContain('finished');
    }
    // Effect: the read-back is the proof, not the run status.
    const alert = toolkit('get_record', { module: 'alerts', ref: alertUuid });
    expect(JSON.stringify(alert)).toContain(TAG_TEXT);
    // The playbook appends; it must not wipe the alert's own description.
    if (!AGENT) expect(JSON.stringify(alert), 'the playbook replaced the description').toContain(KEEP_TEXT);

    // UI: the alert's Executed Playbook Logs (historical) draw the run's step graph.
    // The alert's description carries the playbook's appended text (page 02 s2);
    // pin Alert Details when the record opens (openRecord settles after the switch).
    await openRecord(soar, 'alerts', alertUuid, { tab: 'Alert Details' });
    await expect(soar.getByText(TAG_TEXT).first(), 'the alert description does not show the playbook text').toBeVisible({ timeout: 30_000 });
    await capture.shot(soar, 'fsa08-03-trigger-and-verify-alert', SKIP_RECORD);
    // A run that just finished is listed under Recent Playbook Logs, not the
    // Historical table (which only holds aged/persisted runs), so read Recent.
    await openPlaybookLogs(soar, { select: TAG_PLAYBOOK });
    await capture.shot(soar, 'fsa08-03-trigger-and-verify-run-history', {
      target: playbookLogsSideNav(soar),
      ...SKIP_RECORD,
    });
  });

  if (shouldRunStep('fsa08-04-diagnose-run')) await test.step('fsa08-04-diagnose-run', async () => {
    const lead = `collection: ${COLLECTION}\nvisible: true\nplaybooks:\n  - name: ${PRACTICE_PLAYBOOK}`;
    const practice = promptYaml('03-diagnose-a-failed-run', `collection: ${COLLECTION}\nvisible: true`, '\n```');
    expect(practice.startsWith(lead)).toBe(true);
    const fixedRef = "{{ vars.input.records[0]['@id'] }}";
    const brokenRef = '/api/3/alerts/00000000-0000-0000-0000-000000000000';
    expect(practice).toContain(brokenRef);

    ownedDelete('workflow', PRACTICE_PLAYBOOK);
    ownedDelete('alert', BURST_FAMILY, { prefix: true });
    const started = new Date();

    if (AGENT) {
      // Arrange (the page's first prompt, done here directly): the colleague's broken playbook on the box. A fresh agent then
      // gets only the job prompt, so it has to find the fault from the failed run, not from YAML it was shown.
      expect(toolkit('publish_playbook', { yaml_text: practice }).published).toBe(true);
      claimBox('workflow', PRACTICE_PLAYBOOK);
      const a = await freshAgent();
      let screen = '';
      try {
        screen = await a.turn(promptFor(CHAPTER, '03-diagnose-a-failed-run', 2), { timeoutMs: 15 * 60 * 1000 });
        await capture.agent('fsa08-04-diagnose-run', a.real);
      } finally {
        a.kill();
        claimBox('alert', BURST_FAMILY, { prefix: true, since: started });
        claimBox('workflow', PRACTICE_PLAYBOOK);
      }
      // Effect: the agent named the failing step, and the practice playbook is
      // published and active again (the fix landed). The failed run it diagnosed
      // is the agent's own, so the seeded diagnosis below is skipped here.
      expect(screen).toMatch(/Tag Alert/);
      const wf = playbookRows(PRACTICE_PLAYBOOK)[0];
      // The fix landed: the published playbook no longer points at the missing record.
      const fixedYaml = String(toolkit('get_playbook_yaml', { playbook: PRACTICE_PLAYBOOK, collection: COLLECTION }).yaml_text ?? '');
      expect(fixedYaml, 'the published playbook still updates the missing record').not.toContain('00000000-0000-0000-0000-000000000000');
      expect(wf, `${PRACTICE_PLAYBOOK} not found on the box`).toBeTruthy();
      expect(wfActive(wf.uuid)).toBe(true);
      return;
    }

    // Seeded loop: publish broken, trigger, wait for failed, diagnose, publish fixed.
    expect(toolkit('publish_playbook', { yaml_text: practice }).published).toBe(true);
    claimBox('workflow', PRACTICE_PLAYBOOK);
    const since = new Date().toISOString();
    toolkit('create_record', { module: 'alerts', data: { name: `${BURST_FAMILY} on mail-gw-01 (${Date.now()})`, status: 'Open' } });
    claimBox('alert', BURST_FAMILY, { prefix: true, since: started });
    const run = toolkit('wait_for_playbook_run', { playbook: PRACTICE_PLAYBOOK, since, timeout: 120 });
    expect(run.status).toBe('failed');
    const diag = toolkit('diagnose_run', { playbook: PRACTICE_PLAYBOOK, run: String(run.pk) });
    expect(diag.verdict).toBe('failed');
    expect(diag.failing_step).toBe('Tag Alert');
    expect(diag.error_message).toMatch(/404|Not Found/i);
    expect(toolkit('publish_playbook', { yaml_text: practice.replace(brokenRef, fixedRef) }).published).toBe(true);
    claimBox('workflow', PRACTICE_PLAYBOOK);
  });

  if (shouldRunStep('fsa08-05-run-in-one-call')) await test.step('fsa08-05-run-in-one-call', async () => {
    // Start without a probe playbook or collection (the agent's turn below may leave its own), so the check proves
    // this call's cleanup, not an earlier run's. Only what a run claimed is removed; an unclaimed one throws here.
    ownedDelete('workflow', PROBE_PLAYBOOK);
    ownedDelete('collection', PROBE_COLLECTION);
    try {
      if (AGENT) {
        // This turn's transcript needs about 48 rows: start the session tall enough that the picture never stretches the window.
        const a = await laptopAgentReal(null, { cols: 100, rows: 90 });
        try {
          const screen = await a.turn(promptFor(CHAPTER, '04-run-a-playbook-in-one-call', 1));
          await capture.agent('fsa08-05-run-in-one-call', a.real);
        } finally {
          a.kill();
          claimBox('workflow', PROBE_PLAYBOOK);
          claimBox('collection', PROBE_COLLECTION);
        }
      }
      // Effect: the one-call workflow answers, shows the step result, and cleans up.
      const probe = promptYaml('04-run-a-playbook-in-one-call', `collection: ${PROBE_COLLECTION}`, '\n\nTell me how it went');
      // The marker the probe's Capture step sets is read off the page: the page's wording is the one the reader sees
      // (it was renamed probe-ok -> agent-lab-ok, and this check stayed on the old word: fsa08-05 failed on it).
      const marker = /probe_marker:\s*"([^"]+)"/.exec(probe)?.[1] ?? '';
      expect(marker, 'the page names the probe_marker its Capture step sets').toBeTruthy();
      const out = toolkit('run_playbook_yaml', { yaml_text: probe, cleanup: true });
      // The call's own cleanup removed what it made; a leftover it could not remove is claimed here and deleted below.
      claimBox('workflow', PROBE_PLAYBOOK);
      claimBox('collection', PROBE_COLLECTION);
      const text = JSON.stringify(out);
      expect(text).toContain('answered');
      expect(text).toContain(marker);
      expect(playbookRows(PROBE_PLAYBOOK), `cleanup=true left the probe playbook on the box. Toolkit said: ${text.slice(0, 1500)}`).toHaveLength(0);
    } finally {
      ownedDelete('workflow', PROBE_PLAYBOOK);
      ownedDelete('collection', PROBE_COLLECTION);
    }
  });

  // Page 05: playbooks the agent designs from a sentence. Agent-only (no YAML on
  // the page to fall back on), so these run under SPEND_AI=1 and skip otherwise.
  const GALLERY = '05-playbook-gallery';
  const val = (v: any) => (v && typeof v === 'object' ? v.itemValue ?? v['@id'] : v);
  const alertsLike = (prefix: string): any[] =>
    rows(toolkit('search_records', {
      module: 'alerts', term: prefix, fields: ['name', 'status', 'severity', 'sourceIp', 'uuid'], summary: false, limit: 50,
    })).filter((r: any) => String(r?.name ?? '').startsWith(prefix));
  const fresh = (prefix: string, playbook: string) => {
    ownedDelete('alert', prefix, { prefix: true });
    ownedDelete('workflow', playbook);
  };
  // What each gallery page lets the agent write: the playbook it builds and the test alerts it names with its family prefix.
  // Claude's own prompt asks before each one; the hook denies any other write. The YAML and alert-name checks are the shared ones
  // (lib/fsr-lab.ts): publish_playbook and run_playbook_yaml have no target argument (they act on the box the server is
  // configured for), so their check reads the playbook's name from the YAML.
  // Each call site wraps this in a literal test.step(id) so lint can see the step.
  const gallery = async (id: string, n: number, prefix: string, playbook: string, allowed: GovernedAllow[], check: () => void) => {
      if (!AGENT) {
        skipStep(id, 'the agent designs this playbook; set SPEND_AI=1');
        return;
      }
      fresh(prefix, playbook);
      const started = new Date();
      try {
        const prompt = promptFor(CHAPTER, GALLERY, n);
        // Exact tool names the agent may poke without failing the turn (the deny message teaches it the right call).
        const { held, plain } = await governedTurnOnce(page, prompt, allowed, {
          nudge: 'Yes, go ahead.', timeoutMs: 15 * 60 * 1000,
          tolerateDeny: [
            { tool: 'Bash', reason: 'the agent sometimes reaches for a shell while it works; the deny message teaches it, and the declared calls are what the step judges' },
            { tool: 'Monitor', reason: 'the agent sometimes waits on a run with a monitor; the effect checks read the box, not the wait' },
          ],
        });
        expect(plain).not.toMatch(FELL_BACK_TO_HANDS);
        // Triggers run server-side after the agent's last call: give them a moment.
        // pollUntil retries until check() stops throwing; the deadline fails loudly.
        await pollUntil('the gallery effect check', () => { check(); return true; }, { timeoutMs: 60_000, intervalMs: 5_000 });
        // Checked before the picture is saved: a failed run never lands a PNG in content/.
        await capture.agent(id, held);
      } finally {
        // Claim what the agent made, whether or not the checks passed, so the next run's clean start can remove it.
        claimBox('alert', prefix, { prefix: true, since: started });
        claimBox('workflow', playbook);
      }
  };

  if (shouldRunStep('fsa08-06-escalate-critical')) await test.step('fsa08-06-escalate-critical', () => gallery('fsa08-06-escalate-critical', 1, 'Critical ransomware', 'Escalate Critical Alerts', [{ tool: 'publish_playbook', anyTarget: true, required: true, check: yamlNames('Escalate Critical Alerts') }, alertNamed('Critical ransomware')], () => {
    const rows = alertsLike('Critical ransomware');
    const crit = rows.filter((r) => /critical/i.test(String(val(r.severity))));
    const low = rows.filter((r) => /low/i.test(String(val(r.severity))));
    expect(crit.length && low.length, `want a Critical and a Low test alert, got ${JSON.stringify(rows)}`).toBeTruthy();
    // A first failed attempt may leave an earlier Critical Open; the agent reports that on screen.
    expect(crit.some((r) => val(r.status) === 'Investigating'), JSON.stringify(rows)).toBe(true);
    expect(low.every((r) => val(r.status) === 'Open')).toBe(true);
  }));

  if (shouldRunStep('fsa08-07-ioc-extract')) await test.step('fsa08-07-ioc-extract', () => gallery('fsa08-07-ioc-extract', 2, 'Phishing link', 'Extract IOCs', [{ tool: 'publish_playbook', anyTarget: true, required: true, check: yamlNames('Extract IOCs') }, { tool: 'run_playbook_yaml', anyTarget: true, required: false, check: yamlNames('Extract IOCs') }, alertNamed('Phishing link')], () => {
    const rows = alertsLike('Phishing link');
    expect(rows.some((r) => r.sourceIp === '198.51.100.23'), `no 'Phishing link' alert carries the IP (${JSON.stringify(rows)}); an empty list means the alert is gone, not unparsed`).toBe(true);
  }));

  // The device-down checklist lands as a comment on the sample alert.
  const hasChecklist = (prefix: string) => {
    const r = alertsLike(prefix);
    expect(r.length, `no '${prefix}' sample alert`).toBeGreaterThan(0);
    const notes = r.map((x: any) => JSON.stringify(toolkit('record_timeline', { ref: x.uuid, module: 'alerts', source: 'comments' })));
    expect(notes.some((n) => /ping/i.test(n)), `no checklist comment on ${JSON.stringify(r)}: ${notes.join(' | ').slice(0, 1500)}`).toBe(true);
  };

  if (shouldRunStep('fsa08-09-noc-checklist')) await test.step('fsa08-09-noc-checklist', () => gallery('fsa08-09-noc-checklist', 3, 'Core switch down', 'Device Down Check', [{ tool: 'publish_playbook', anyTarget: true, required: true, check: yamlNames('Device Down Check') }, alertNamed('Core switch down')], () => hasChecklist('Core switch down')));

  if (shouldRunStep('fsa08-08-sweep')) await test.step('fsa08-08-sweep', () => gallery('fsa08-08-sweep', 4, 'Port sweep', 'Close Port Sweep Alerts', [alertNamed('Port sweep'), { tool: 'run_playbook_yaml', anyTarget: true, required: true, check: yamlNames('Close Port Sweep Alerts') }], () => {
    const rows = alertsLike('Port sweep');
    expect(rows.length).toBe(3);
    expect(rows.every((r) => val(r.status) === 'Closed'), JSON.stringify(rows)).toBe(true);
    expect(playbookRows('Close Port Sweep Alerts'), 'run_playbook_yaml left the sweep playbook behind').toHaveLength(0);
  }));
});
