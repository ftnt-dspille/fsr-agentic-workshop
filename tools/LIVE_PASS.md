# Live verification pass (user-run)

Everything local is green (lint, hugo, JS syntax, terminal shots).

ALREADY LIVE-VERIFIED on an 8.0.0 box (via the pyfsr tool registry, the same
code path the specs' pyfsrTool helper uses): the whole Part 2 write path -
create_user (confirm + idempotent), create_module with the pages' field specs
+ publish + records + filtered query + lifecycle, compile/publish_playbook
landing in a visible "Agent Lab" collection, the on-create trigger with
description read-back, and the full ch09 connector scaffold/package/install/
configure/greet loop. The box holds the resulting agentlab objects; run
reset-lab before a clean class run.

Still needing a live box and, for the agent tier, a Claude Code login:
the Playwright specs as specs (npm install, then step 2), the agent-drive
prompt proof, the UI captures, and every Part 1 NLV item. Run from the repo
root in this order.

## 0. Environment

```bash
export FSR_BASE_URL=<box>            # the lab box
export FSR_API_KEY=<key>             # Full App Permissions key
export FSR_USERNAME=<ui-user>        # for UI captures (soarKit logs in via the UI)
export FSR_PASSWORD=<ui-pass>
export SOAR_KIT_DIR=~/PycharmProjects/Miscellaneous/fortisoar/repro/js
make page-venv                                   # the pages' own pip install line, into .page-venv
export FSR_PYTHON=$PWD/.page-venv/bin/python     # the toolkit a student installs
```

`FSR_PYTHON` (or `DOCUBOT_PYTHON`) must be the venv `make page-venv` builds from the pages' own
`pip install` line. The docubot specs refuse any other venv (`docubot/lib/pageToolkit.ts`), so a run
proves what a student installs, not a dev checkout. `DEV_TOOLKIT=1` proves a dev checkout on purpose.
Its
bin directory holds the `fsr-agentic-toolkit` CLI that the specs' effect checks and
the pyfsr CLI steps call. Without it the effect checks fail with a "toolkit not
found" message (the harness falls back to `uvx` only if that is installed). Agent
runs still start via `uvx`, so a missing `FSR_PYTHON` shows up only as a failing
effect check, not a failing agent run.

For published screenshots, alias the box in /etc/hosts as
`fortisoar.example.com` and set FSR_BASE_URL to that name so URL bars need no
blurring.

## 1. Baseline

```bash
make reset-lab-check        # see what agentlab leftovers exist
make reset-lab              # clean them (destructive, prompts RESET)
```

## 2. API-level proof (specs, in chapter order)

```bash
cd tools/e2e && npm install && npx playwright install chromium && cd ../..
make e2e FSR_ENV_FILE=<env file with the vars above>
```

Chapter 7's module publish takes minutes. Specs marked "unrun until the live
pass" in their headers: expect first-run fixes; each failure names the step id
from the page it proves.

## 3. Prompt proof (agent-drive; consumes Claude credits)

```bash
make agent-drive-plan       # review the 15 prompts first
make agent-drive            # or CHAPTER=07-users-modules-records per chapter
make e2e ...                # re-assert box effects after the agent ran
```

Re-grade without spending credits (re-grade, not re-drive): the runner stores every
transcript under `tools/agent-drive/.transcripts/`. To re-check behavior and box
effect for the stored runs after a grading change or a box state change, point
`--regrade` at that folder - it runs no agent, only the behavior parse and the live
effect steps:

```bash
python3 tools/agent-drive/run.py --regrade tools/agent-drive/.transcripts --env-file <env>
```

Prompts flagged `workaround:Bash`/`workaround:Skill` mean the agent reached outside
the toolkit (local docs, a Skill, shell) to get the job done; those transcripts
should be regenerated from an improved prompt, not shipped, because a learner's
agent will not have the author's local setup.

## 4. Screenshots

- UI captures: the `ui-captures` spec writes two; the rest of
  `tools/pending-captures.txt` are taken by hand (or extend the spec with the
  navigation proven in step 2) and dropped into the chapter folders, then
  their pending entries removed.
- Part 1 chapters: every step is `manual` and each page ends with an
  `<!-- NLV: ... -->` list; verify those claims on the box as you capture.

## 5. Close out

```bash
make lint && make build
```

Then commit the captures and any page corrections, and decide the vendored
theme commit (customer-guard false positives; see the repo status).
