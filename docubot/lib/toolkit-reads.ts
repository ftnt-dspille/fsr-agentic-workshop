// The toolkit tools that change nothing, read from the pinned toolkit's own MCP annotations (readOnlyHint), so a step's
// approval policy never needs a hand-kept list of reads. A read is always approved; a step lists only the writes it allows.
import { spawnSync } from 'child_process';

let cached: Set<string> | undefined;

export function toolkitReadTools(): Set<string> {
  if (cached) return cached;
  const py = process.env.DOCUBOT_PYTHON || 'python3';
  const r = spawnSync(py, ['-c', [
    'from fsr_agentic_toolkit.verbs.hints import tool_hints',
    'from fsr_agentic_toolkit.verbs.tools import REGISTRY',
    "print('\\n'.join(n for n in [*REGISTRY, 'list_instances'] if tool_hints(n).get('read_only_hint')))",
  ].join('\n')], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`toolkitReadTools: could not read the toolkit's annotations with ${py}: ${(r.stderr || '').slice(-400)}`);
  cached = new Set(r.stdout.split('\n').map((s) => s.trim()).filter(Boolean));
  if (cached.size < 10) throw new Error(`toolkitReadTools: only ${cached.size} read tools found; the toolkit annotations look wrong`);
  return cached;
}
