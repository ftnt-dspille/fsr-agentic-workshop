// The toolkit a proof run uses must be the one the pages tell a student to install.
//
// The runs used to take the toolkit from the operator's own dev checkout (DOCUBOT_PYTHON / FSR_PYTHON
// pointed at its venv), so every chapter proved unreleased code while students installed what the page
// pins. A page pinned a toolkit that was never published, and another version whose server-side approval
// form refused writes, and every run still passed. This guard runs once per process, at import: it reads
// the pages' own requirement list (tools/lint-pins.py --print) and the versions installed beside
// DOCUBOT_PYTHON, and refuses the run when they differ. Build the matching venv with `make page-venv`.
// DEV_TOOLKIT=1 runs against a dev checkout on purpose, and says so in the log.
import { execFileSync } from 'child_process';
import * as path from 'path';

const REPO = path.resolve(__dirname, '..', '..');

type Req = { name: string; op: '==' | '>='; version: string };

function vkey(v: string): number[] {
  return v.split(/[.\-]/).map((p) => (/^\d+$/.test(p) ? Number(p) : 0));
}

function atLeast(have: string, want: string): boolean {
  const a = vkey(have), b = vkey(want);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d !== 0) return d > 0;
  }
  return true;
}

/** The pages' own requirement list, one `name==X` / `name>=X` per entry. */
export function pageRequirements(): Req[] {
  const out = execFileSync('python3', [path.join(REPO, 'tools', 'lint-pins.py'), '--print'], { encoding: 'utf-8' });
  return out.split('\n').filter(Boolean).map((line) => {
    const m = /^([A-Za-z0-9_.\-]+)(==|>=)(.+)$/.exec(line.trim());
    if (!m) throw new Error(`lint-pins.py --print gave an unreadable requirement: ${line}`);
    return { name: m[1].toLowerCase(), op: m[2] as Req['op'], version: m[3] };
  });
}

/** What does not match, as one line per requirement (empty = the venv is the page's). */
export function mismatches(installed: Record<string, string | null>, reqs: Req[]): string[] {
  const bad: string[] = [];
  for (const r of reqs) {
    const have = installed[r.name];
    if (!have) bad.push(`${r.name}: not installed (page: ${r.op}${r.version})`);
    else if (r.op === '==' && have !== r.version) bad.push(`${r.name} ${have} (page pins ==${r.version})`);
    else if (r.op === '>=' && !atLeast(have, r.version)) bad.push(`${r.name} ${have} (page needs >=${r.version})`);
  }
  return bad;
}

function installedVersions(python: string, names: string[]): Record<string, string | null> {
  const code = 'import importlib.metadata as m, json, sys\n' +
    'def v(n):\n  try: return m.version(n)\n  except Exception: return None\n' +
    'print(json.dumps({n: v(n) for n in sys.argv[1:]}))';
  return JSON.parse(execFileSync(python, ['-c', code, ...names], { encoding: 'utf-8' }));
}

let checked = false;

/** Refuse the run when DOCUBOT_PYTHON is not the pages' install. Once per process. */
export function assertPageToolkit(): void {
  if (checked) return;
  checked = true;
  const python = process.env.DOCUBOT_PYTHON || process.env.FSR_PYTHON;
  if (process.env.DEV_TOOLKIT === '1') {
    console.warn(`[page-toolkit] DEV_TOOLKIT=1: running against ${python ?? 'python3'}, NOT the pages' pinned install`);
    return;
  }
  if (!python) return;  // a run with no toolkit python (GUI-only steps); a step that needs one fails on its own
  const reqs = pageRequirements();
  const bad = mismatches(installedVersions(python, reqs.map((r) => r.name)), reqs);
  if (bad.length) {
    throw new Error(`[page-toolkit] DOCUBOT_PYTHON (${python}) is not what the pages tell a student to install: ` +
      `${bad.join('; ')}. Run \`make page-venv\` and set DOCUBOT_PYTHON=${path.join(REPO, '.page-venv/bin/python')}, ` +
      'or DEV_TOOLKIT=1 to prove a dev checkout on purpose.');
  }
  console.log(`[page-toolkit] ${python}: ${reqs.map((r) => `${r.name}${r.op}${r.version}`).join(' ')} (matches the pages)`);
}

assertPageToolkit();
