---
title: Toolkit Tools and Skills
linkTitle: Tools and Skills
weight: 30
description: "Every tool the fsr-agentic-toolkit gives your agent, and every skill it installs."
---

Your agent never needs this list: it reads the tools from the toolkit and picks one by itself. Use it to understand what you see in an agent's answer, or to know what to ask for.

## Skills

A skill is a short guide the toolkit installs into your agent (Claude Code, Codex, GitHub Copilot CLI, OpenCode or FortiAgent). The agent loads one by itself when a task fits, for example **debug-and-repair** when a playbook fails.

| Skill | When the agent uses it |
|---|---|
| **box-onboarding** | Map an unfamiliar FortiSOAR box, explain a record's history, or compare two boxes. Use for "what is this box", "who changed this record", and "what differs between staging and production". |
| **connector-building** | Build, fix, or review a FortiSOAR ConnectorsV2 connector (info.json + operations.py + connector.py). Use when creating a new integration from scratch, adding or repairing an operation, resolving why a connector won't import or an action fails, or checking a connector against FortiSOAR's conventions before deploying it. |
| **connector-secrets** | Configure a FortiSOAR connector so its API key, password or token never enters the chat, a log or a tool argument. Use when a connector needs a credential, when a configuration is saved or healthchecked, or when a key was pasted into the conversation. |
| **debug-and-repair** | Find why a FortiSOAR playbook failed or stopped running and fix it with the toolkit's own repair, then prove the fix with a new run. Use when a playbook run failed, finished with an error, did not have its effect, or a playbook or schedule "stopped doing anything" -- including a playbook someone changed in the designer. |
| **investigation** | Investigate a FortiSOAR alert or case (incident) the way a SOC analyst does under NIST SP 800-61: triage whether it is real, scope it, enrich its indicators with the lookups this box has, correlate, map behaviour to MITRE ATT&CK, and write back a disposition with evidence kept apart from inference. Use when asked to investigate, triage, assess or explain an alert or case, to decide true or false positive, or to compare with FortiAI's verdict. |
| **module-building** | Create or change a FortiSOAR custom module (its fields, picklists, role grants) and prove the people who need it can read and write records. Use when asked to add a module, add or change fields on one, or when a module rejects record writes. |
| **playbook-authoring** | Write, check and publish a FortiSOAR playbook with the fsr-agentic-toolkit. Use when asked to build a playbook from a goal, change one, or automate a task on records (on-create/on-update triggers, scheduled or manual runs, Python code steps, sweeps over many records). |
| **prove-the-work** | Decide what evidence ends a FortiSOAR task and report only claims a tool result backs. Use for every task that changes the box or answers a question about it, before you say a task is done. |
| **use-case-building** | Turn a plain-language FortiSOAR use case ("track lost laptops and raise an alert", "reconcile assets against the CMDB") into a working, proven build: plan, module, connectors, playbook, and tests on positive and negative records. Use when asked to stand up, automate or build a use case end to end. |
| **widget-building** | Build, test, and validate a custom FortiSOAR widget (view and edit controllers, info.json, a dashboard or view-panel tile). Use when someone needs a visualization or tile the built-in dashboard builder cannot give them (for example a count across several modules), when creating or changing a widget, or when checking that a widget really works on a box before calling it done. |

## Tools

A tool is one action the agent can take on FortiSOAR. **Reads** never change anything. Every tool that changes the box goes through your agent's approval prompt; the ones marked *asks for confirm* also need an explicit confirm in the call.

The toolkit has 63 tools. The first few are workflows: one call that does a whole job and proves it.

| Tool | What it does | Effect |
|---|---|---|
| `debug_playbook_run` | Explain why a playbook did or did not do what it should, with evidence, in one call | Reads |
| `verify_write` | Read the box back after a write and report what actually changed | Reads |
| `survey_box` | What this box has for a goal, in one call | Reads |
| `provision_module` | Create a usable custom module in ONE call | Changes the box |
| `repair_playbook` | Fix a playbook from a debug_playbook_run diagnosis | Reads |
| `investigate_alert` | Gather an alert's evidence | Reads |
| `build_playbook` | Orient on the modules a playbook touches, then check the playbook YAML with verify_playbook and hand back the next calls (publish, then verify_write on a test record) | Reads |
| `build_connector` | Statically validate a FortiSOAR connector directory and say what to fix next | Reads |
| `run_playbook_yaml` | Run a playbook from its YAML in ONE call | Changes the box |
| `setup_connector` | Configure a connector in ONE call | Changes the box |
| `list_modules` | List every module on the FortiSOAR appliance as {type[, label][, plural]} (label/plural shown only when they differ from type) | Reads |
| `describe_module` | Describe one module's fields | Reads |
| `get_record` | Fetch a single record by reference | Reads |
| `search_records` | Free-text search a module | Reads |
| `find_records` | Query a module with a terse predicate instead of filter JSON | Reads |
| `bulk_update_records` | Update MANY records in one call, instead of one update_record per record | Changes the box |
| `create_record` | Create a record in a module | Changes the box |
| `update_record` | Update an existing record by reference | Changes the box |
| `delete_record` | Delete a single record by reference | Changes the box; asks for confirm |
| `list_related_records` | List the records related to a record through a relationship field (e.g | Reads |
| `link_records` | Relate one or more records to a record through its relationship field (e.g | Changes the box |
| `unlink_records` | Remove one or more related records from a record's relationship field | Changes the box |
| `add_comment` | Add a comment to a record -- the analyst annotation trail | Changes the box |
| `search_content_hub` | Find connectors the box's Content Hub offers, installed or not, with the version each would install | Reads |
| `list_connectors` | List installed + configured connectors with their versions and configurations | Reads |
| `healthcheck_connector` | Live-check whether a connector configuration is reachable | Reads |
| `republish_connector` | Recycle the integrations workers onto a connector's installed code | Changes the box |
| `run_connector_operation` | Execute one connector operation | Changes the box |
| `find_pyfsr_method` | Find the pyfsr method for a FortiSOAR task in plain words (e.g | Reads |
| `lookup_connector_operation` | Run one READ-ONLY connector lookup (an enrichment or query operation such as get_reputation_ip or search_events) | Reads |
| `list_agent_sessions` | List recent FortiAI Agentic Assistant chat sessions (session_id, title, entries, timestamps), newest first | Reads |
| `get_agent_session` | Fetch a full FortiAI Agentic Assistant chat transcript by session_id | Reads |
| `list_playbook_runs` | List recent playbook runs (live + historical, newest first) | Reads |
| `get_playbook_run` | Fetch one playbook run by its pk (the trailing id of a run's @id) | Reads |
| `run_fortiai_investigation` | Trigger FortiSOAR's native FortiAI agentic investigation of an alert (normalize → hypothesize → plan → gather evidence over MCP → verdict) | Changes the box |
| `get_investigation_result` | Fetch the status and result/verdict of a FortiAI investigation by the investigation_task_id run_fortiai_investigation returned (not any other job id) | Reads |
| `list_ai_config` | Report the FortiAI configuration | Reads |
| `list_registered_mcp_tools` | List the tools an MCP server registered in FortiSOAR advertises, by opening a real MCP tools/list against it with the url and authentication stored in its registration | Reads |
| `call_registered_mcp_tool` | Run one tool on an MCP server registered in FortiSOAR (external or built-in), resolving its url and authentication from the registration, so you reach the same server and credential FortiSOAR's own agents use | Changes the box |
| `delete_module` | Delete a module -- the only operation that actually removes one | Changes the box; asks for confirm |
| `get_execution_context` | Cross-reference a playbook run against concurrent record changes | Reads |
| `upsert_record` | Insert a record or update an existing one | Changes the box |
| `schedule_playbook` | Create a periodic task that runs a playbook on a cron schedule (daily/weekly/etc) | Changes the box |
| `trigger_schedule_now` | Fire a scheduled task immediately, out-of-band of its cron | Changes the box |
| `delete_schedule` | Delete a scheduled periodic task entirely by name | Changes the box; asks for confirm |
| `plan_use_case` | Classify a free-text operational use case to a FortiSOAR archetype and fill its parameter slots | Reads |
| `whoami` | Identify the calling user and appliance | Reads |
| `create_user` | Idempotently create a FortiSOAR user (looked up by email | Changes the box |
| `list_connector_operations` | List a connector's operations LIVE from the appliance | Reads |
| `install_connector` | Install a connector | Changes the box |
| `get_playbook_yaml` | Read a published playbook back as editable YAML, by name -- including one built or changed in the FortiSOAR designer | Reads |
| `compile_playbook_yaml` | Check a playbook's YAML OFFLINE (no appliance I/O) | Reads |
| `publish_playbook` | Compile playbook YAML and deploy it to the appliance as a named, visible collection (create-or-update in place, uuid-ownership pre-flight) | Changes the box |
| `playbook_yaml_reference` | The playbook YAML authoring reference | Reads |
| `run_playbook` | Run an already-published playbook by name, and return its run pk and status | Changes the box |
| `list_pending_inputs` | List the playbook inputs and approvals waiting for a person (manual input and approval steps), with the run, the input id, the assignee and the options | Reads |
| `terminate_playbook_run` | Cancel a playbook run that is awaiting a person (or running) and will never resume, for example one whose playbook was deleted | Changes the box; asks for confirm |
| `answer_input` | Answer a waiting manual input or approval by its input id and an option (its label or its index), which resumes the playbook | Changes the box |
| `picklists` | Picklists on the box | Reads |
| `record_timeline` | A record's trail in one tool | Reads |
| `validate_connector` | [low-level building block] Run the domain static gates on a connector DIRECTORY (no box) | Reads |
| `scan_connector_code` | [low-level building block] Scan a connector's operations.py for security and robustness problems (missing error handling, disabled TLS verification, and the like), reading the code only -- no box and nothing is executed | Reads |
| `scaffold_connector` | Start a new connector | Writes files on your machine |

To see the same list on your laptop, with each tool's arguments, run `fsr-agentic-toolkit tools`. `fsr-agentic-toolkit skills` lists the skills.
