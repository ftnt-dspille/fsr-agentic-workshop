// Shared pieces for the chapters whose agent writes to the box (08-playbook,
// 09-connectors, 10-agent-led): the declared-call checks two chapters state for
// the same shapes, the screen regex for an agent that fell back to doing the
// work by hand, and the standard laptop agent session.
import { startAgent } from './agentlab';
import type { Allowed } from './approve';
import type { GovernedAllow } from 'docubot/agents';
import { toolkit } from 'docubot/products/fortisoar';

/** The standard laptop agent session the workshop's TUI shots run in. */
export const laptopAgent = (local: Parameters<typeof startAgent>[0]) =>
  startAgent(local, 'laptop', { cols: 100, rows: 40 });

/**
 * A `publish_playbook` call must carry THIS playbook's YAML: the tool acts on the
 * box the server is configured for and takes no target argument, so the playbook
 * it names is only visible in the call's `yaml_text`.
 */
export const yamlNames = (playbook: string): NonNullable<Allowed['check']> =>
  (a) => (String(a.yaml_text ?? '').includes(playbook) ? undefined : `the YAML is not the "${playbook}" playbook`);

/** A `create_record` call must name the test alert with `prefix` — nothing else on the box gets written. */
export const alertNamed = (prefix: string): GovernedAllow => ({
  tool: 'create_record', args: { module: 'alerts' },
  check: (a) => (String((a.data as { name?: unknown } | undefined)?.name ?? '').startsWith(prefix) ? undefined : `a test alert must be named starting with "${prefix}"`),
});

/** The screen text of an agent that gave up and tells the student to do the work by hand. */
export const FELL_BACK_TO_HANDS = /couldn't (?:finish|complete|publish|build)|could not (?:finish|complete|publish|build)|(?:do|finish|create|publish|run) (?:it|this|that|them) (?:by hand|manually)/i;

/** The lab's alerts whose name starts with `prefix`: uuid, name, severity and description, as the box reads them. */
export function alertsNamed(prefix: string): Array<{ uuid: string; name: string; severity: unknown; description: unknown }> {
  const out = toolkit('search_records', { module: 'alerts', term: prefix, fields: ['uuid', 'name', 'severity', 'description'], summary: false });
  const found: Array<{ uuid: string; name: string; severity: unknown; description: unknown }> = [];
  const walk = (v: any) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') {
      if (typeof v.name === 'string' && v.name.startsWith(prefix)) found.push({ uuid: String(v.uuid ?? ''), name: v.name, severity: v.severity, description: v.description });
      else Object.values(v).forEach(walk);
    }
  };
  walk(out);
  return found;
}

/** The check for a connector write that must name the Dad Joke connector (the lab's one connector in this section). */
export const onConnector = (connector: string): NonNullable<Allowed['check']> =>
  (a) => (String(a.connector ?? '') === connector ? undefined : `the call is not on the ${connector} connector`);
