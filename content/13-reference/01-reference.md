---
title: Reference
linkTitle: Reference
weight: 10
description: "Prompt library, safety knobs, cleanup, and credits."
---

## Prompt library

These prompt patterns worked throughout the workshop. Adapt them to your own goals.

| Goal | Prompt pattern |
|---|---|
| Safe start on any box | "List the modules and show me the newest alerts before doing anything else." |
| Idempotent writes | "Create X, skipping anything that already exists (match on <field>)." |
| Honest enrichment | "Only claim what a tool result shows; state gaps explicitly." |
| Effect verification | "After the write, read it back and show me the proof." |
| Failure analysis | "Diagnose the run: which defined steps ran, which failed, and why?" |
| Guardrail hygiene | "Before any confirm-gated call, tell me exactly what will change and wait for my go-ahead." |

## Safety knobs

Set these as environment variables on the MCP server entry from chapter 6, in the env block that chapter 9 shows (or FortiAgent's **Environment variables** field). Restart the agent after you change them:

| Variable | Effect |
|---|---|
| `FSR_MCP_READONLY=1` | Mutating tools are hidden and refused |
| `FSR_MCP_ALLOW_TOOLS` | Only matching tools (names or globs) are exposed |
| `FSR_MCP_DENY_TOOLS` | Matching tools are hidden |
| `FSR_MCP_OUTPUT_CAP` | Max characters per tool result (default 4000) |

These calls ask for confirmation no matter what the settings are: delete_record, delete_schedule, publish, create_user, install_connector.

## Cleaning up a lab box

Each run of the workshop keeps a record of what it created on your box: the alerts, playbooks, collection, schedules and modules. To remove those, either ask your agent (each delete asks for confirmation), or run the repo's reset tool yourself:

```bash
python3 tools/reset_lab.py --instance lab --check-only
```

`--check-only` lists what exists and changes nothing. Without it, the tool prints the same list and asks you to type `RESET` before it deletes anything. The tool removes only the objects that such a record names. An object you made by hand, or one an earlier run made before the record existed, stays where it is, and the tool lists it as left alone.

- modules a run created, with their records
- alerts a run created, the demo alerts included
- playbook collections and schedules a run created
- the connectors a run installed
- the dashboards a run created (chapter 10)

It also deactivates the workshop users a run claimed. A workshop user that no run claimed is listed and left alone. Run the tool yourself, not through the agent.

## Where to go next

- **fsr-agentic-toolkit (MCP server) and pyfsr SDK:** `pip install "fsr-agentic-toolkit==0.4.41" "pyfsr>=0.38.12"`. This also installs pyfsr and fsr-playbooks (0.14.8 or newer). pyfsr is at https://github.com/ftnt-dspille/pyfsr. Its AGENTS.md is the operating guide this workshop follows.
- **Playbook YAML authoring:** the fsr_playbooks package documentation (step types, triggers, Jinja).
- **Connector development in depth:** the FortiSOAR Connectors workshop.
- **Part 1 features in depth:** the FortiSOAR 8.0 product documentation on Agentic AI.

## Credits

Part 1's topic map draws on the FortiSOAR Agentic AI Demo workshop by Mahdi Naili, the original agentic workshop for FortiSOAR. The **Invoke AI Agent** operation that chapter 4 uses comes from Mahdi Naili and Priyank Mankad's build of the Remote FortiSOAR connector. This workshop's text, exercises and screenshots are original.
