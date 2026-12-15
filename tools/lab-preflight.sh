#!/bin/sh
# Lab pre-flight before a chapter capture run. LIVE, seconds; read-only except
# one idempotent ensure (step 6).
#
# The drift classes that each cost a full capture attempt on 2026-12-01, checked
# here in seconds instead of an attempt plus trace archaeology:
#   - pyfsr missing from the agent's PATH (the deploy agent improvised an
#     installer for it, which the deploy step's policy rightly denies)
#   - the box not answering / the lab MCP config missing
#   - the fsr_playbooks box catalog gone stale after a connector install
#     (playbook compilation then fails until `fsrpb warm --full` re-warms it)
#   - the chapter-10 approval-gate playbook absent (its 2026-11-08 deploy was
#     live-only on a different box; fsa10-11 then died in its first second on
#     "playbook not found") -- deployed from the repo's own source when missing
set -e
cd "$(dirname "$0")/.."   # the workshop repo root

fail() { echo "PREFLIGHT FAIL: $1" >&2; exit 1; }

# 1. pyfsr on the PATH the agent's terminal inherits. The lab fiction has the
#    student install it in chapter 6 (`uv tool install pyfsr` -> ~/.local/bin);
#    without it the agent improvises setup the book never asks for.
command -v pyfsr >/dev/null 2>&1 || \
  fail "pyfsr is not on PATH -- the agent's shell will not find it (chapter 6 installs it with: uv tool install pyfsr)"

# 2. the lab MCP config the agent launches with.
[ -f .agent-lab/.mcp.json ] || fail ".agent-lab/.mcp.json is missing -- regenerate it from the box env (tools/write_agent_mcp.py)"

# 3. the toolkit venv is where the lab MCP server and the effect checks expect it.
PY="${FSR_PYTHON:-/tmp/fsa-venv/bin/python}"
[ -x "$PY" ] || fail "no toolkit venv interpreter at $PY (set FSR_PYTHON)"
[ -x "$(dirname "$PY")/fsr-agentic-toolkit" ] || fail "no fsr-agentic-toolkit CLI beside $PY"

# 4. the box answers an authenticated read through the same client the effect
#    checks use.
#    A stale FSR_VERIFY_SSL=1/true fails that read on every pod: the pod's Fabric
#    Studio certificate is self-signed. make_lab_env now forces false on a pod
#    run (override: --set FSR_VERIFY_SSL=true); warn when an old .env.lab has it on.
if grep -Eiq "^FSR_VERIFY_SSL=['\"]?(1|true|yes)" .env.lab 2>/dev/null; then
  echo "preflight WARNING: FSR_VERIFY_SSL is on in .env.lab, but the pod's certificate is self-signed -- the read below will fail. Regenerate .env.lab with tools/make_lab_env.py (or --set FSR_VERIFY_SSL=false)."
fi
"$PY" - <<'EOF' || fail "the box did not answer an authenticated read -- check .env.lab and the box"
from pyfsr import FortiSOAR
c = FortiSOAR.from_env_file('.env.lab')
c.connectors.list_configurations()
print('preflight: box answered')
EOF

# 5. warm the fsr_playbooks box catalog (non-fatal: only playbook-compiling
#    chapters need it, and a failed warm should not block a connector chapter).
FSRPB="$(dirname "$PY")/fsrpb"
if [ -x "$FSRPB" ]; then
  FSR_ENV_FILE="$(pwd)/.env.lab" "$FSRPB" warm --full >/dev/null 2>&1 && echo "preflight: catalog warm" || echo "preflight: fsrpb warm failed (non-fatal; playbook steps may need: fsrpb warm --full)"
fi

# 6. the chapter-10 approval-gate playbook exists (fsa10-11 triggers it by name;
#    its source ships at static/examples/playbooks/contain_ip_with_approval.yaml).
#    Deploy after any SOAR reset is the documented follow-up -- done here, once,
#    through the toolkit's publish path (soft-deleted uuids, visible collection).
CLI="$(dirname "$PY")/fsr-agentic-toolkit"
set -a; . ./.env.lab; set +a
"$PY" - "$CLI" <<'EOF' || fail "the fsa10-11 gate playbook is missing and its deploy failed (source: static/examples/playbooks/contain_ip_with_approval.yaml)"
import json, os, subprocess, sys
from pyfsr import FortiSOAR, Query

c = FortiSOAR.from_env_file('.env.lab')
res = c.records('workflows').filter(Query().eq('name', 'Contain IP (with Approval)'), fields=['name'], summary=False)
mem = res.get('members', []) if isinstance(res, dict) else getattr(res, 'members', [])
if mem:
    print('preflight: gate playbook present')
    sys.exit(0)
yaml_text = open('static/examples/playbooks/contain_ip_with_approval.yaml').read()
out = subprocess.run([sys.argv[1], 'call', '--json', 'publish_playbook', json.dumps({'yaml_text': yaml_text})],
                     capture_output=True, text=True, timeout=300,
                     env={**os.environ, 'FSR_SUPPRESS_INSECURE_WARNINGS': '1', 'FSR_MCP_OUTPUT_CAP': '0'})
report = json.loads(out.stdout) if out.returncode == 0 and out.stdout.strip() else {}
if not report.get('published'):
    print((out.stdout + out.stderr)[-500:]); sys.exit(1)
print('preflight: gate playbook deployed:', ', '.join(report.get('playbooks') or []))
EOF

echo "preflight OK"
