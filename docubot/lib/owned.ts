// The ownership ledger, TypeScript side: which objects on a box a workshop run created. Cleanup deletes only claimed
// objects, by id, never by name alone. A same-named object nobody claimed is someone else's: the run refuses it.
//
// One file, two writers: this module (chapter 10's dashboards, through toolkit calls) and tools/owned_ledger.py (the
// objects the other chapters make; lab_setup.py claim / adopt / owned-delete / claim-record / owned-delete-records / owned-records). Both keep the same JSON:
//   { "<box host>": { "<kind>": [ { "id": "<uuid or module name>", "name": "<name>", "claimed": "<ISO>" } ] } }
// The file is <repo>/.docubot/owned.json (gitignored with the rest of .docubot/). The chapter 10 file from before this
// ledger, .docubot/owned-dashboards.json, is imported on first read so an earlier run's dashboards stay claimed.
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { env } from 'docubot';
import { labSeed, pyfsrEnv } from 'docubot/products/fortisoar';

export type OwnedKind = 'alert' | 'workflow' | 'collection' | 'schedule' | 'module' | 'dashboard'
  | 'user' | 'connector' | 'picklist' | 'picklist_value' | 'record';
/** The kinds the box-side verbs claim and delete (dashboards are chapter 10's, by uuid; records need a module). */
export type BoxKind = Exclude<OwnedKind, 'dashboard' | 'record'>;
export interface Owned { id: string; name: string; claimed: string; module?: string }
type Ledger = Record<string, Partial<Record<OwnedKind, Owned[]>>>;

const ROOT = path.resolve(__dirname, '..', '..');
// One ledger per machine, shared by every checkout and worktree (keyed by box inside): see tools/owned_ledger.py.
export const LEDGER_DIR = process.env.DOCUBOT_LEDGER_DIR || path.join(os.homedir(), '.docubot', 'ledgers', 'fsr-agentic-workshop');
const LEDGER = process.env.OWNED_LEDGER || path.join(LEDGER_DIR, 'owned.json');
const LEGACY_DASHBOARDS = path.join(LEDGER_DIR, 'owned-dashboards.json');

const hostOf = (base: string): string => {
  try { return new URL(base).host; } catch { return base.replace(/\/+$/, ''); }
};

/** The ledger key for the box: the FSR_BASE_URL host (the key tools/owned_ledger.py derives the same way).
 * Read from the lab env file the toolkit calls use (pyfsrEnv), as soc-widgets.ts does: a spec's own environment may not
 * carry FSR_BASE_URL, and a key of 'default' hides every object lab_setup.py adopted under the box's host. */
export const boxKey = (): string => {
  const base = (pyfsrEnv().FSR_BASE_URL || env.value('FSR_BASE_URL', '')).trim();
  return base ? hostOf(base) : 'default';
};

function write(led: Ledger): void {
  fs.mkdirSync(path.dirname(LEDGER), { recursive: true });
  fs.writeFileSync(LEDGER, JSON.stringify(led, null, 1));
}

function read(): Ledger {
  let led: Ledger = {};
  try { led = JSON.parse(fs.readFileSync(LEDGER, 'utf8')) as Ledger; } catch { /* none yet */ }
  // Fold the chapter 10 file into this ledger: its uuids are dashboards an earlier run created (that file kept no names).
  // It is read, never removed: chapter 10's own dashboard ledger (soc-widgets.ts) still reads and writes it.
  if (fs.existsSync(LEGACY_DASHBOARDS)) {
    try {
      const old = JSON.parse(fs.readFileSync(LEGACY_DASHBOARDS, 'utf8')) as Record<string, string[]>;
      let changed = false;
      for (const [key, uuids] of Object.entries(old)) {
        const rows = ((led[key === 'default' ? 'default' : hostOf(key)] ??= {}).dashboard ??= []);
        for (const id of uuids) {
          if (rows.some((r) => r.id === id)) continue;
          rows.push({ id, name: '', claimed: 'imported' });
          changed = true;
        }
      }
      if (changed) write(led);
    } catch { /* unreadable legacy file: ignore it */ }
  }
  return led;
}

/** The objects of a kind this run claimed on this box. */
export function owned(kind: OwnedKind): Owned[] {
  return [...(read()[boxKey()]?.[kind] ?? [])];
}

/** Record an object as created by a run (idempotent). */
export function claim(kind: OwnedKind, id: string, name: string, module?: string): void {
  const led = read();
  const rows = ((led[boxKey()] ??= {})[kind] ??= []);
  if (rows.some((r) => r.id === id)) return;
  rows.push({ id, name, ...(module ? { module } : {}), claimed: new Date().toISOString() });
  write(led);
}

/** Drop an object from the ledger (after it is deleted). */
export function forget(kind: OwnedKind, id: string): void {
  const led = read();
  const rows = led[boxKey()]?.[kind];
  if (!rows) return;
  led[boxKey()]![kind] = rows.filter((r) => r.id !== id);
  write(led);
}

// ---- box side: the verbs tools/owned_ledger.py implements, run through lab_setup.py (the one place the box's objects are
// listed and deleted). A refusal or a failed delete makes labSeed throw, so the step stops with the verb's own message.

export interface ClaimOpts { prefix?: boolean; since?: Date }
/** Claim the objects of `kind` named `name` (or prefixed by it, with `prefix`) that this step made, read back from the box. */
export function claimBox(kind: BoxKind, name: string, o: ClaimOpts = {}): void {
  labSeed('claim', kind, name, ...(o.prefix ? ['--prefix'] : []), ...(o.since ? ['--since', o.since.toISOString()] : []));
}
/** Delete the claimed objects named `name` (or prefixed). An unclaimed match throws and nothing is deleted. */
export function ownedDelete(kind: BoxKind, name: string, o: { prefix?: boolean } = {}): void {
  labSeed('owned-delete', kind, name, ...(o.prefix ? ['--prefix'] : []));
}
/** Claim the records of `module` whose `field` equals `value` (or starts with it, with `prefix`) that this step made. */
export function claimRecords(module: string, field: string, value: string, o: { prefix?: boolean } = {}): void {
  labSeed('claim-record', module, field, value, ...(o.prefix ? ['--prefix'] : []));
}
/** Delete the claimed records of `module` matching `field`/`value`. An unclaimed match throws and nothing is deleted. */
export function ownedDeleteRecords(module: string, field: string, value: string, o: { prefix?: boolean } = {}): void {
  labSeed('owned-delete-records', module, field, value, ...(o.prefix ? ['--prefix'] : []));
}
/** Delete the records of a module a run claimed where `field` equals `value`. */
export function ownedRecords(module: string, field: string, value: string): void {
  labSeed('owned-records', module, field, value);
}
