---
title: Run a Playbook in One Call
linkTitle: Run in One Call
weight: 40
tags: ["copilot"]
description: "Check, publish, run and read back a playbook with a single tool, and read the failure modes it reports."
---

Pages 1 to 3 used one tool call per step: compile, publish, trigger, wait, and read the result. run_playbook_yaml does all of these in one call. You give it the playbook YAML. It checks the playbook, publishes it, runs it, waits for the run, and returns each step's result.

{{% notice tip %}}
Use a workflow when the toolkit has one. Chaining the separate tools by hand is how a playbook gets published without being checked. Tell your agent this at the start.
{{% /notice %}}

## 1. Ask the agent

Sometimes you only want to know whether a playbook works, without keeping it. This one only sets a variable and touches no records. Give your agent this prompt:

```text
Try this playbook once on the box, then remove the playbook and collection that this run made, so nothing is left behind.

collection: Probe Playbook
visible: true
playbooks:
  - name: Probe Playbook
    steps:
      - name: Start
        type: start
        next: Capture
      - name: Capture
        type: set_variable
        vars:
          probe_marker: "agent-lab-ok"
        next: Done
      - name: Done
        type: end

Tell me how it went, what each step did, and whether anything is left on the box.
```

<!-- step: fsa08-05-run-in-one-call -->

{{% tabs groupid="agent" %}}
{{% tab title="FortiAgent" %}}
FortiAgent asks once, for the run_playbook_yaml call. Click **Allow once**.

<!-- step: fsa08-05-run-in-one-call-fortiagent -->
<!-- capture: fsa08-05-run-in-one-call-fortiagent -->
![fsa08-05-run-in-one-call-fortiagent](fsa08-05-run-in-one-call-fortiagent.png?height=600px)

{{% /tab %}}
{{% tab title="Claude Code" %}}
<!-- capture: fsa08-05-run-in-one-call -->
![fsa08-05-run-in-one-call](fsa08-05-run-in-one-call.png?height=600px)

{{% /tab %}}
{{% tab title="Copilot" %}}
Copilot asks once, for the run_playbook_yaml call. Check that it carries the probe YAML, then choose **1. Yes**.

<!-- step: fsa08-05-run-in-one-call-copilot -->
<!-- capture: fsa08-05-run-in-one-call-copilot -->
![fsa08-05-run-in-one-call-copilot](fsa08-05-run-in-one-call-copilot.png?height=600px)

{{% /tab %}}
{{% /tabs %}}

**You are done when:**

- **status: answered**.
- Each stage shows a finding: the check passed, the playbook was published, the run completed, and cleanup removed what the call created.
- All three steps are listed with a status and a duration, and **probe_marker** appears in the Capture step's result.

**Check it in FortiSOAR:** open **Playbooks**. The "Probe Playbook" collection is gone, because `cleanup=true` deleted the playbook and collection that the call created.

## 2. Read the result

The result has findings, unknowns and next. The status summarizes them.

| Status | Meaning | What you do |
|---|---|---|
| **answered** | Every stage ran and nothing is unresolved | Done. Read the step results. |
| **partial** | It ran, but something needs you: a timeout, a failed run, or a green run that did nothing | Read unknowns and take the first next |
| **blocked** | It stopped before running anything | Fix what the findings name and call again |

**Treat partial as not done.**

## 3. Optional: try the failure cases

The tool reports these failures and says what to do about each one.

| You give it | What comes back | What to do |
|---|---|---|
| YAML that does not parse | **blocked**, with the parser's message and line. Nothing was published. | Fix the YAML and call again |
| A step type or connector that does not exist | **blocked**, with the step path and a suggested name | Use the suggested name, or an installed connector |
| A manual_input or approval step | **partial** after the timeout. The playbook is kept. | Call again with `answers={"<prompt title>": "<button label>"}` |
| A run that fails | **partial**, with the failing step, the error and a ready repair_playbook call | Apply the repair, then call again |

Try two of these on purpose:

- Ask the agent to try the same playbook again with the Capture step's type changed to teleport. Nothing reaches the box.
- Ask the agent to add a step that waits for a person to approve, and to try it with a 15 second timeout. The result names the prompt, and the playbook stays on the box so you can answer it.

## 4. Standing rules for your agent

Put these in your agent's standing instructions so they hold across sessions:

1. Test-run each new playbook with run_playbook_yaml before you wire its real trigger.
2. Read unknowns before you report done. An empty list is the signal, not a green status alone.
3. Do not set overwrite_changed without asking. It discards steps that someone edited in the UI.
4. Use `cleanup=true` for probes only, never for a real playbook.

## Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| The agent chains compile_playbook_yaml, publish_playbook and wait_for_playbook_run anyway | It did not use the workflow | Name run_playbook_yaml in the prompt, and check it appears in the tool list |
| run_playbook_yaml is not in the tool list | The MCP server predates the tool | Update fsr-agentic-toolkit where the MCP server runs, then restart the agent |
| **partial**: no terminal state within the timeout | A manual_input or approval step is waiting, or the playbook is slow | Read the named prompt and pass answers, or raise timeout |
