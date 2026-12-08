// Chapter 8, FortiAgent tabs: the page prompts chapter.spec.ts drives in Claude Code, driven in the FortiAgent desktop app
// (docubot's FortiagentApp over CDP), with the same effect checks on the box. Each picture is the FortiAgent tab beside
// the Claude Code one. The designer canvas and run-history pictures stay chapter.spec.ts's (they are the FortiSOAR UI).
//
// Setup (skills, the pinned toolkit's server, masks) is lib/fortiagent-page.ts. Writes run under withFortiagentApp:
// Change forced to Ask and Auto mode off, restored after. A card is approved only when it is the step's own write
// (allowOnly); "Always" is never pressed. Spends FortiAI turns: SPEND_AI=1.
//
// Cleanup is ledger-backed (lib/owned.ts): a step deletes only what a run claimed, and an unclaimed object with the same
// name makes the step throw.
//
// Run one step at a time while building (never `docubot run`):
//   DOCUBOT_TARGET=<repo> SPEND_AI=1 DOCUBOT_PYTHON=<repo>/.page-venv/bin/python DOCUBOT_FSR_ENV_FILE=<repo>/.env.lab \
//   DOCUBOT_ONLY_STEPS=fsa08-01-compile-yaml-fortiagent node_modules/.bin/playwright test --config=<kit>/playwright.config.ts \
//   <repo>/docubot/08-playbook/fortiagent.spec.ts
import { env, expect, test, shouldRunStep, promptFor, promptYaml, pollUntil, pageYaml as pageYamlOf } from 'docubot';
import { FortiagentApp, withFortiagentApp, waitForFortiagentLock } from 'docubot/agents';
import { queryRows, rows, toolkit } from 'docubot/products/fortisoar';
import { allowOnly, fortiagentShot, prepareFortiagent, recommended, stamp, text, finishFortiagent } from '../lib/fortiagent-page';
import { FELL_BACK_TO_HANDS } from '../lib/fsr-lab';
import { claimBox, ownedDelete } from '../lib/owned';

const CHAPTER = '08-playbook';
const GALLERY = '05-playbook-gallery';
// One constant per object; the alert families are unique on the box.
const COLLECTION = 'SOC Automation';
const TAG_PLAYBOOK = 'Tag New Alerts';
const TAG_TEXT = 'Triaged automatically by the Tag New Alerts playbook';
const LOGIN_FAMILY = 'Suspicious login';
const PRACTICE_PLAYBOOK = 'Diagnose Practice';
const BURST_FAMILY = 'Failed login burst';
const PROBE_PLAYBOOK = 'Probe Playbook';
const PROBE_COLLECTION = 'Probe Playbook';
const CHAPTER_PLAYBOOKS = [TAG_PLAYBOOK, PRACTICE_PLAYBOOK, 'Escalate Critical Alerts', 'Extract IOCs', 'Device Down Check', 'Close Port Sweep Alerts'];
const IDS = ['fsa08-01-compile-yaml-fortiagent', 'fsa08-02-publish-playbook-fortiagent', 'fsa08-03-trigger-and-verify-fortiagent',
  'fsa08-04-diagnose-run-fortiagent', 'fsa08-05-run-in-one-call-fortiagent', 'fsa08-06-escalate-critical-fortiagent',
  'fsa08-07-ioc-extract-fortiagent', 'fsa08-08-sweep-fortiagent', 'fsa08-09-noc-checklist-fortiagent'];
const log = stamp('fsa08-fortiagent');

const playbookRows = (name: string) => queryRows('workflows', [{ field: 'name', operator: 'eq', value: name }]);
const chapterPlaybookCount = () => CHAPTER_PLAYBOOKS.reduce((n, name) => n + playbookRows(name).length, 0);
function wfActive(uuid: string): boolean {
  const r: any = toolkit('get_record', { module: 'workflows', ref: uuid });
  const rec = r?.record ?? r;
  return rec?.isActive === true || rec?.active === true;
}
const yamlIs = (name: string) => (i: Record<string, any>) => String(i.yaml_text ?? i.yaml ?? '').includes(name);
// An alert create that names a test alert of this family (the gallery's own prefix), and nothing else.
const newAlert = (family: string) => (i: Record<string, any>) => i.module === 'alerts' && String(i.data?.name ?? '').startsWith(family);
const val = (v: any) => (v && typeof v === 'object' ? v.itemValue ?? v['@id'] : v);
const alertsLike = (prefix: string): any[] =>
  rows(toolkit('search_records', { module: 'alerts', term: prefix, fields: ['name', 'status', 'severity', 'sourceIp', 'uuid'], summary: false, limit: 50 }))
    .filter((r: any) => String(r?.name ?? '').startsWith(prefix));

test.describe.configure({ mode: 'serial' });

test('chapter 8 - fortiagent', async ({ capture }) => {
  test.skip(!env.flag('SPEND_AI'), 'FortiAgent turns: set SPEND_AI=1');
  test.skip(!IDS.some((id) => shouldRunStep(id)), 'no FortiAgent step selected');
  test.setTimeout(90 * 60_000);
  const shot = fortiagentShot(capture);
  const server = prepareFortiagent(log);

  await waitForFortiagentLock(() => withFortiagentApp(server, 'prompt', async (app, proof) => {
    const turn = async (allow: ReturnType<typeof allowOnly>) => {
      const r = await app.runTurn({ allow, onSheet: async () => 'approve', onQuestion: recommended });
      log(`cards ${r.sheets.length}, approved ${r.answers.filter((a) => a === 'approve').length}`);
      return r;
    };
    try {
      await proof.assertManual();

      // Page 1's two prompts share one chat: the second says "you just compiled".
      if (shouldRunStep('fsa08-01-compile-yaml-fortiagent')) await test.step('fsa08-01-compile-yaml-fortiagent', async () => {
        // No earlier copy on the box: seeing one, FortiAgent offers to keep it and page 1 never publishes its own.
        ownedDelete('workflow', TAG_PLAYBOOK);
        await app.newChat();
        await app.send(promptFor(CHAPTER, '01-author-and-publish', 1));
        await turn(allowOnly([[/compile_playbook_yaml/, yamlIs(TAG_PLAYBOOK)]]));
        expect(await app.lastReply()).toMatch(new RegExp(TAG_PLAYBOOK));
        const out = toolkit('compile_playbook_yaml', { yaml_text: pageYamlOf(CHAPTER, '01-author-and-publish') });
        expect(out.ok).toBe(true);
        await shot(app, 'fsa08-01-compile-yaml-fortiagent');
      });

      if (shouldRunStep('fsa08-02-publish-playbook-fortiagent')) await test.step('fsa08-02-publish-playbook-fortiagent', async () => {
        if (!shouldRunStep('fsa08-01-compile-yaml-fortiagent')) {
          ownedDelete('workflow', TAG_PLAYBOOK);
          await app.newChat();
          await app.send(promptFor(CHAPTER, '01-author-and-publish', 1));
          await turn(allowOnly([[/compile_playbook_yaml/, yamlIs(TAG_PLAYBOOK)]]));
        }
        ownedDelete('workflow', TAG_PLAYBOOK);
        try {
          await app.send(promptFor(CHAPTER, '01-author-and-publish', 2));
          await turn(allowOnly([[/publish_playbook|build_playbook/, yamlIs(TAG_PLAYBOOK)]]));
        } finally {
          claimBox('workflow', TAG_PLAYBOOK);
        }
        const wf = playbookRows(TAG_PLAYBOOK)[0];
        expect(wf, `${TAG_PLAYBOOK} not found on the box`).toBeTruthy();
        expect(wfActive(wf.uuid), `${TAG_PLAYBOOK} published inactive`).toBe(true);
        await shot(app, 'fsa08-02-publish-playbook-fortiagent');
      });

      if (shouldRunStep('fsa08-03-trigger-and-verify-fortiagent')) await test.step('fsa08-03-trigger-and-verify-fortiagent', async () => {
        if (playbookRows(TAG_PLAYBOOK).length === 0) {
          expect(toolkit('publish_playbook', { yaml_text: pageYamlOf(CHAPTER, '01-author-and-publish') }).published).toBe(true);
          claimBox('workflow', TAG_PLAYBOOK);
        }
        ownedDelete('alert', LOGIN_FAMILY, { prefix: true });
        const started = new Date();
        const lookup = () => queryRows('alerts', [{ field: 'name', operator: 'like', value: `${LOGIN_FAMILY}%` }]);
        await app.newChat();
        try {
          await app.send(promptFor(CHAPTER, '02-trigger-and-verify', 1));
          await turn(allowOnly([[/create_record/, newAlert(LOGIN_FAMILY)]]));
        } finally {
          claimBox('alert', LOGIN_FAMILY, { prefix: true, since: started });
        }
        const found = lookup();
        expect(found.length, `the agent did not create the "${LOGIN_FAMILY}" alert`).toBeGreaterThan(0);
        // The playbook runs server-side after the create: poll the read-back.
        await pollUntil('the playbook tagged the new alert', () =>
          text(toolkit('get_record', { module: 'alerts', ref: found[0].uuid })).includes(TAG_TEXT), { timeoutMs: 120_000, intervalMs: 5_000 });
        await shot(app, 'fsa08-03-trigger-and-verify-fortiagent');
      });

      if (shouldRunStep('fsa08-04-diagnose-run-fortiagent')) await test.step('fsa08-04-diagnose-run-fortiagent', async () => {
        // Arrange: the colleague's broken playbook (the page's first prompt), published directly; the chat gets only the job.
        ownedDelete('workflow', PRACTICE_PLAYBOOK);
        ownedDelete('alert', BURST_FAMILY, { prefix: true });
        const started = new Date();
        const practice = promptYaml(CHAPTER, '03-diagnose-a-failed-run', `collection: ${COLLECTION}\nvisible: true`, '\n```');
        expect(toolkit('publish_playbook', { yaml_text: practice }).published).toBe(true);
        claimBox('workflow', PRACTICE_PLAYBOOK);
        await app.newChat();
        try {
          await app.send(promptFor(CHAPTER, '03-diagnose-a-failed-run', 2));
          await turn(allowOnly([
            [/publish_playbook|repair_playbook|run_playbook_yaml/, (i) => yamlIs(PRACTICE_PLAYBOOK)(i) || !!i.result_id || !!i.diagnosis_id],
            [/create_record/, newAlert(BURST_FAMILY)],
          ]));
        } finally {
          claimBox('alert', BURST_FAMILY, { prefix: true, since: started });
          claimBox('workflow', PRACTICE_PLAYBOOK);
        }
        expect(await app.lastReply()).toMatch(/Tag Alert/);
        const wf = playbookRows(PRACTICE_PLAYBOOK)[0];
        expect(wf, `${PRACTICE_PLAYBOOK} not found on the box`).toBeTruthy();
        expect(wfActive(wf.uuid)).toBe(true);
        const fixed = text(toolkit('get_playbook_yaml', { playbook: PRACTICE_PLAYBOOK, collection: COLLECTION }));
        expect(fixed, 'the published playbook still updates the missing record').not.toContain('00000000-0000-0000-0000-000000000000');
        await shot(app, 'fsa08-04-diagnose-run-fortiagent');
      });

      if (shouldRunStep('fsa08-05-run-in-one-call-fortiagent')) await test.step('fsa08-05-run-in-one-call-fortiagent', async () => {
        ownedDelete('workflow', PROBE_PLAYBOOK);
        ownedDelete('collection', PROBE_COLLECTION);
        await app.newChat();
        const othersBefore = chapterPlaybookCount();
        try {
          await app.send(promptFor(CHAPTER, '04-run-a-playbook-in-one-call', 1));
          // "Try it once, then remove it": the one-call run, and deleting what that run made. The checks below prove nothing else went.
          await turn(allowOnly([
            [/run_playbook_yaml/, yamlIs(PROBE_PLAYBOOK)],
            [/delete_record/, (i) => i.module === 'workflows' || i.module === 'workflow_collections'],
          ]));
          expect(await app.lastReply()).toMatch(/probe-ok|succe|finished|complete/i);
          expect(playbookRows(PROBE_PLAYBOOK), 'the probe playbook was left behind').toHaveLength(0);
          expect(chapterPlaybookCount(), 'a chapter playbook other than the probe was deleted').toBe(othersBefore);
          expect(queryRows('workflow_collections', [{ field: 'name', operator: 'eq', value: COLLECTION }]), `the ${COLLECTION} collection was deleted`).toHaveLength(1);
          await shot(app, 'fsa08-05-run-in-one-call-fortiagent');
        } finally {
          claimBox('workflow', PROBE_PLAYBOOK);
          claimBox('collection', PROBE_COLLECTION);
          ownedDelete('workflow', PROBE_PLAYBOOK);
          ownedDelete('collection', PROBE_COLLECTION);
        }
      });

      // Page 5: playbooks the agent designs from a sentence. Each may write only its own playbook and its own test alerts.
      const gallery = async (id: string, n: number, prefix: string, playbook: string, check: () => void) => {
        ownedDelete('alert', prefix, { prefix: true });
        ownedDelete('workflow', playbook);
        await app.newChat();
        const started = new Date();
        try {
          await app.send(promptFor(CHAPTER, GALLERY, n));
          // A published playbook may also be run by name and then deleted (the sweep asks for no leftovers): only this step's own one.
          const own = (i: Record<string, any>) => playbookRows(playbook).some((r: any) => [r.uuid, r['@id'], r.name].includes(String(i.ref ?? i.uuid ?? i.id ?? i.playbook ?? '')) || String(i.ref ?? '').endsWith(String(r.uuid)));
          await turn(allowOnly([[/publish_playbook|run_playbook_yaml|build_playbook/, yamlIs(playbook)], [/create_record/, newAlert(prefix)],
            [/run_playbook$/, (i) => i.playbook === playbook], [/delete_record$/, (i) => i.module === 'workflows' && own(i)]]));
          expect(await app.lastReply()).not.toMatch(FELL_BACK_TO_HANDS);
          await pollUntil('the gallery effect check', () => { check(); return true; }, { timeoutMs: 60_000, intervalMs: 5_000 });
          await shot(app, id);
        } finally {
          // Claim what the agent made, whether or not the checks passed, so the next run's clean start can remove it.
          claimBox('alert', prefix, { prefix: true, since: started });
          claimBox('workflow', playbook);
        }
      };

      if (shouldRunStep('fsa08-06-escalate-critical-fortiagent')) await test.step('fsa08-06-escalate-critical-fortiagent', () =>
        gallery('fsa08-06-escalate-critical-fortiagent', 1, 'Critical ransomware', 'Escalate Critical Alerts', () => {
          const r = alertsLike('Critical ransomware');
          const crit = r.filter((x) => /critical/i.test(String(val(x.severity))));
          const low = r.filter((x) => /low/i.test(String(val(x.severity))));
          expect(crit.length && low.length, `want a Critical and a Low test alert, got ${text(r)}`).toBeTruthy();
          expect(crit.some((x) => val(x.status) === 'Investigating'), text(r)).toBe(true);
          expect(low.every((x) => val(x.status) === 'Open')).toBe(true);
        }));

      if (shouldRunStep('fsa08-07-ioc-extract-fortiagent')) await test.step('fsa08-07-ioc-extract-fortiagent', () =>
        gallery('fsa08-07-ioc-extract-fortiagent', 2, 'Phishing link', 'Extract IOCs', () => {
          const r = alertsLike('Phishing link');
          expect(r.some((x) => x.sourceIp === '198.51.100.23'), text(r)).toBe(true);
        }));

      if (shouldRunStep('fsa08-09-noc-checklist-fortiagent')) await test.step('fsa08-09-noc-checklist-fortiagent', () =>
        gallery('fsa08-09-noc-checklist-fortiagent', 3, 'Core switch down', 'Device Down Check', () => {
          const r = alertsLike('Core switch down');
          expect(r.length, 'no sample alert').toBeGreaterThan(0);
          const notes = r.map((x: any) => text(toolkit('record_timeline', { ref: x.uuid, module: 'alerts', source: 'comments' })));
          expect(notes.some((n) => /ping/i.test(n)), notes.join(' | ').slice(0, 1500)).toBe(true);
        }));

      if (shouldRunStep('fsa08-08-sweep-fortiagent')) await test.step('fsa08-08-sweep-fortiagent', () =>
        gallery('fsa08-08-sweep-fortiagent', 4, 'Port sweep', 'Close Port Sweep Alerts', () => {
          const r = alertsLike('Port sweep');
          expect(r.length).toBe(3);
          expect(r.every((x) => val(x.status) === 'Closed'), text(r)).toBe(true);
          expect(playbookRows('Close Port Sweep Alerts'), 'the sweep playbook was left behind').toHaveLength(0);
        }));
    } finally {
      await app.cleanup();
    }
  }, { launch: true, dismissUpdateNotice: true, log, rule: { log, read: 'allow' } }), { log });
  await finishFortiagent();
});
