import { spawnSync } from 'child_process';
// The Device Inventory module (device_inventory) that chapter 7 builds, as an arrange for a step run alone. The chapter's
// own steps build it through the agent; this file lets a copilot or single-step rerun (ONLY=<id>) put the same state on
// the box without them: the module with its fields, the seed records, and core-switch-01 handed over to net-ops.
import { queryRows, toolkit } from 'docubot/products/fortisoar';
import { claimBox } from './owned';

export const DEVICE_MODULE = 'device_inventory';

/** The five seed records the page's step 03 writes (documentation addresses only). */
export const DEVICE_SEEDS = [
  { hostname: 'db-server-01', ip_address: '203.0.113.10', owner: 'dba-team', criticality: 'Critical' },
  { hostname: 'web-server-01', ip_address: '203.0.113.20', owner: 'web-team', criticality: 'Medium' },
  { hostname: 'jump-host-01', ip_address: '203.0.113.30', owner: 'secops', criticality: 'High' },
  { hostname: 'core-switch-01', ip_address: '203.0.113.1', owner: 'network-team', criticality: 'Critical' },
  { hostname: 'branch2-firewall', ip_address: '203.0.113.2', owner: 'network-team', criticality: 'High' },
];

const DEVICE_FIELDS = [
  { name: 'hostname', type: 'text', required: true },
  { name: 'ip_address', type: 'text' },
  { name: 'owner', type: 'text' },
  { name: 'criticality', type: 'picklist', picklist: 'Severity' },
  { name: 'notes', type: 'richtext' },
];

/**
 * Make the module usable by the box's roles. provision_module is idempotent: a live module is not created again or
 * published again, and only the role grants it lacks are made (read, create, update, delete for the default role,
 * Full App Permissions). So it runs every time, not only when the module is missing: a module an earlier run created
 * with no grant  (the lab box: device_inventory had no role permission at all, so every role got "read
 * denied") is repaired here, not left to fail the next read.
 */
export function grantModuleAccess(): void {
  toolkit('provision_module', { module: DEVICE_MODULE, label: 'Device Inventory', fields: DEVICE_FIELDS });
  // A module just provisioned (or re-granted) answers "read denied" for a while: the box's role permissions settle
  // after the publish. Wait until this user's read works, so the next call does not fail on a race.
  const until = Date.now() + 120_000;
  for (;;) {
    const chk = toolkit('provision_module', { module: DEVICE_MODULE, check_only: true });
    if ((chk?.data ?? chk)?.access === 'ok') return;
    if (Date.now() > until) throw new Error(`${DEVICE_MODULE}: still not readable 120 s after provisioning: ${JSON.stringify(chk?.findings ?? chk).slice(0, 300)}`);
    spawnSync('sleep', ['3']); // deliberate: poll the box's permission settle (condition-gated, bounded)
  }
}

/**
 * Put the module, its seed records and the step 03b handover on the box, through the toolkit (no agent turn).
 * The module's grants are checked on every run (see grantModuleAccess). Claimed so teardown can remove it. Every write is idempotent.
 */
export function ensureDeviceInventory(o: { handover?: boolean } = {}): void {
  grantModuleAccess();
  claimBox('module', DEVICE_MODULE);
  for (const data of DEVICE_SEEDS) toolkit('get_or_create_record', { module: DEVICE_MODULE, data, key: 'hostname' });
  if (o.handover) {
    const row = queryRows(DEVICE_MODULE, [{ field: 'hostname', operator: 'eq', value: 'core-switch-01' }])[0] as any;
    const uuid = String(row?.uuid || String(row?.['@id'] ?? '').split('/').pop() || '');
    const owner = String(row?.owner?.name ?? row?.owner ?? '');
    if (uuid && owner !== 'net-ops') {
      toolkit('update_record', { module: DEVICE_MODULE, ref: uuid, data: { owner: 'net-ops', notes: 'Handed over to net-ops in the change window.' } });
    }
  }
}
