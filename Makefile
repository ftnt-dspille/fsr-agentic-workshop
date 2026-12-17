# FortiSOAR Agentic Operations Workshop: common targets. Run from the repo root.

HUGO ?= hugo
PYTHON ?= python3

.PHONY: check-pages fa-restore help serve build lint lint-strict e2e e2e-install workshop-proof workshop-proof-report agent-drive agent-drive-plan agent-drive-test audit-pictures picture-review reset-lab reset-lab-check page-venv

help:
	@echo "serve            preview the site with drafts (hugo server -D)"
	@echo "build            build the site into public/"
	@echo "lint             proof-harness gate, plus the borrowed lint scripts if present"
	@echo "audit-pictures   provenance audit of every content picture (docubot capture / unattested) and drift checks"
	@echo "picture-review   build the contact-sheet gallery (.docubot/picture-review/index.html) to review every picture"
	@echo "e2e              run the browser specs on a live box (needs FSR_ENV_FILE=...)"
	@echo "agent-drive      LIVE + credits: run the pages' prompts through claude -p (MODEL=, default claude-sonnet-5-5)"
	@echo "agent-drive-plan show what agent-drive would run and why, and what is skipped (no calls)"
	@echo "agent-drive-test fake-run tests of selection, behavior checks and preflight (no credits)"
	@echo "reset-lab        LIVE + DESTRUCTIVE: remove agentlab_ objects (user runs it, types RESET)"
	@echo "reset-lab-check  LIVE, read-only: report what reset-lab would remove"
	@echo "page-venv        build .page-venv from the pages' own pip install line (chapter runs: DOCUBOT_PYTHON=.page-venv/bin/python)"
	@echo "lint-strict      lint-steps --strict: also fails on pending captures"
	@echo "e2e-install      install the browser proof harness (tools/e2e) dependencies"
	@echo "workshop-proof   LIVE: reset-lab check, chapter specs, strict lint, hugo; writes tools/proof-report.md"
	@echo "                 optional CHAPTER=07 (one chapter)"
	@echo "workshop-proof-report  rebuild tools/proof-report.md from the last run (no box)"

# Selection: default runs prompts with no pass recorded for this text and box.
# CHAPTER=<dir>, PROMPT=<id>, FORCE=1 select explicitly. FSR_ENV_FILE=<env> is required.
agent-mcp-config:
	@if [ -z "$(FSR_ENV_FILE)" ]; then echo "needs a box env file: FSR_ENV_FILE=.env.<box> make agent-mcp-config"; exit 2; fi
	$(PYTHON) tools/write_agent_mcp.py --env-file "$(FSR_ENV_FILE)" --out "$(if $(MCP_OUT),$(MCP_OUT),.agent-lab/.mcp.json)"

agent-drive:
	@if [ -z "$(FSR_ENV_FILE)" ]; then echo "needs a live box: FSR_ENV_FILE=... make agent-drive"; exit 2; fi
	$(PYTHON) tools/agent-drive/run.py --env-file "$(FSR_ENV_FILE)" $(if $(CHAPTER),--chapter $(CHAPTER)) $(if $(PROMPT),--prompt $(PROMPT)) $(if $(FORCE),--force) $(if $(MODEL),--model $(MODEL))

agent-drive-plan:
	$(PYTHON) tools/agent-drive/run.py --plan $(if $(FSR_ENV_FILE),--env-file "$(FSR_ENV_FILE)") $(if $(CHAPTER),--chapter $(CHAPTER)) $(if $(PROMPT),--prompt $(PROMPT)) $(if $(FORCE),--force) $(if $(MODEL),--model $(MODEL))

agent-drive-test:
	$(PYTHON) -m unittest tools/agent-drive/test_run.py

audit-pictures:
	$(PYTHON) tools/audit-pictures.py

picture-review:
	$(PYTHON) tools/audit-pictures.py --gallery
	@echo "open .docubot/picture-review/index.html in a browser"

serve:
	$(HUGO) server -D

build:
	$(HUGO)

hooks: ## Link .githooks/pre-push (make lint + hugo build) into this clone's hooks
	$(PYTHON) tools/install_hooks.py

check-pages: ## fail on any image, stylesheet or link that would 404 on GitHub Pages (builds like CI)
	$(PYTHON) tools/check-site-links.py

lint:
	$(PYTHON) tools/lint-steps.py
	$(PYTHON) tools/lint-pins.py
	@if [ -f scripts/lint-docs-contract.py ]; then $(PYTHON) scripts/lint-docs-contract.py; fi
	@if [ -f scripts/lint-code-snippets.py ]; then $(PYTHON) scripts/lint-code-snippets.py; fi
	@$(PYTHON) tools/spec-load.py

spec-load: ## Every docubot spec must load (a syntax or import error otherwise shows only when a live run starts)
	$(PYTHON) tools/spec-load.py

# The toolkit a proof run uses must be what the pages tell a student to install (tools/lint-pins.py --print),
# not the operator's dev checkout: docubot/lib/agentlab.ts refuses any other DOCUBOT_PYTHON unless DEV_TOOLKIT=1.
page-venv:
	uv venv -q --allow-existing .page-venv
	uv pip install -q -p .page-venv --reinstall --refresh $$($(PYTHON) tools/lint-pins.py --print)
	@.page-venv/bin/python -m playwright install chromium chromium-headless-shell >/dev/null
	@.page-venv/bin/python -c "import importlib.metadata as m; print('page-venv:', ', '.join(p + ' ' + m.version(p) for p in ('fsr-agentic-toolkit', 'pyfsr', 'fsr-playbooks', 'mcp')))"
	@echo "run chapters with DOCUBOT_PYTHON=$(CURDIR)/.page-venv/bin/python"

lint-strict:
	$(PYTHON) tools/lint-steps.py --strict

e2e-install:
	cd tools/e2e && pnpm install
	@if [ -n "$(SOAR_KIT_DIR)" ]; then \
	  ln -sfn "$$(cd "$(SOAR_KIT_DIR)/node_modules/@playwright/test" && pwd -P)" tools/e2e/node_modules/@playwright/test; \
	  echo "linked @playwright/test to the UI kit's install (one module instance; see tools/e2e/README.md)"; \
	else echo "set SOAR_KIT_DIR to the UI kit's repro/js to link its @playwright/test"; fi

workshop-proof:
	@if [ -z "$(FSR_ENV_FILE)" ]; then echo "needs a live box: FSR_ENV_FILE=... make workshop-proof"; exit 2; fi
	$(PYTHON) tools/workshop_proof.py $(if $(CHAPTER),--chapter $(CHAPTER))

workshop-proof-report:
	$(PYTHON) tools/workshop_proof.py --report-only $(if $(CHAPTER),--chapter $(CHAPTER))

e2e:
	@if [ -z "$(FSR_ENV_FILE)" ]; then echo "needs a live box: FSR_ENV_FILE=... npx playwright test"; exit 2; fi
	cd tools/e2e && FSR_ENV_FILE="$(realpath $(FSR_ENV_FILE))" SOAR_KIT_DIR="$${SOAR_KIT_DIR}" npx playwright test $(SPEC)

reset-lab:
	$(PYTHON) tools/reset_lab.py

reset-lab-check:
	$(PYTHON) tools/reset_lab.py --check-only

fa-restore: ## Turn back on the FortiAgent MCP servers the FortiAgent tabs turned off for a wave (~/.docubot/fa-quieted.json)
	@python3 -c "import json,os,subprocess,sys; f=os.path.expanduser('~/.docubot/fa-quieted.json'); \
	ids=json.load(open(f)).get('ids',[]) if os.path.exists(f) else []; \
	[subprocess.run(['fortiagent','mcp','enable',i],check=True,stdout=subprocess.DEVNULL) for i in ids]; \
	os.path.exists(f) and os.remove(f); print('fa-restore: turned', ', '.join(ids) or 'nothing', 'back on')"
