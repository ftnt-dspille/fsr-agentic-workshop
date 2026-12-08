---
title: Diagnose a Failed Run
linkTitle: Diagnose a Failure
weight: 30
description: "Break the playbook on purpose, then have the agent find the failing step and fix it."
---

Playbooks break: a field gets renamed, a connector changes, someone edits a step. When one fails, you need to know which step failed and why, then fix it and prove the fix. Here you hand your agent a colleague's playbook that fails on every alert, and let it find out why. You do not tell it what is wrong.

The broken playbook has its own name. The "Tag New Alerts" playbook from page 1 is not changed.

## 1. Put the broken playbook on the box

Your colleague's playbook is below. Give your agent this prompt to put a copy on your box:

```text
Put this playbook on the box exactly as it is. It is a copy of a colleague's
playbook that has started failing, and I want to find out why.

collection: SOC Automation
visible: true
playbooks:
  - name: Diagnose Practice
    steps:
      - name: On Alert Created
        type: start_on_create
        module: alerts
        when:
          logic: AND
          filters:
            - field: name
              op: like
              value: "Failed login burst%"
        next: Tag Alert
      - name: Tag Alert
        type: update_record
        module: alerts
        record: "/api/3/alerts/00000000-0000-0000-0000-000000000000"
        fields:
          description: "{{ vars.input.records[0].description | default('', true) }} Triaged automatically by the Diagnose Practice playbook"
        next: Done
      - name: Done
        type: end
```

The agent publishes it without changing it. Approve the publish once.

## 2. Find out why it fails, and fix it

Now the real job. Give your agent this prompt:

```text
The "Diagnose Practice" playbook fails on every new "Failed login burst"
alert. Find out why, fix it, and prove the fix with a new alert named
"Failed login burst on mail-gw-01".
```

<!-- step: fsa08-04-diagnose-run -->

{{% tabs groupid="agent" %}}
{{% tab title="FortiAgent" %}}
FortiAgent asks before each write: the publish of the practice playbook, the test alert and the fixed publish. Allow each one once.

<!-- step: fsa08-04-diagnose-run-fortiagent -->
<!-- capture: fsa08-04-diagnose-run-fortiagent -->
![fsa08-04-diagnose-run-fortiagent](fsa08-04-diagnose-run-fortiagent.png?height=600px)

{{% /tab %}}
{{% tab title="Claude Code" %}}
<!-- capture: fsa08-04-diagnose-run -->
![fsa08-04-diagnose-run](fsa08-04-diagnose-run.png?height=600px)

{{% /tab %}}
{{% /tabs %}}

Your agent triggers the playbook with a test alert, reads the failed run, finds the broken step, fixes it, publishes the fix and proves it with a second alert. Watch the order: it diagnoses from the failed run before it changes anything.

## 3. What the agent found

Look for these three things in the diagnosis:

- **failing_step**: Tag Alert, the step that failed.
- **error_message**: **404 Not Found**. The update step tried to write to a record that does not exist.
- **Step statuses**: On Alert Created finished, Tag Alert failed, and Done never ran.

The error message names the record the step tried to write. That is the detail you need to fix the step.

## 4. Ask the assistant on the box

Your terminal agent is not the only way to diagnose a run. The lab box also has the Agentic Assistant on the record page, and it reaches the same diagnosis tools. Open the **Failed login burst on mail-gw-01** alert from section 2 and click the **Agentic Assistant** launcher on the right edge of the record. Click **New** to start a fresh conversation and ask:

`Diagnose the latest failed run of Diagnose Practice. Which step failed, and what is the error verbatim?`

<!-- step: fsa08-04b-diagnose-assistant -->

<!-- capture: fsa08-04b-diagnose-assistant -->
![fsa08-04b-diagnose-assistant](fsa08-04b-diagnose-assistant.png?height=600px)

The assistant names the failing step and quotes the same 404 error your agent found in section 1. The diagnosis runs on the box itself, so the answer comes from the failed run, not from a guess.

## Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| wait_for_playbook_run never returns **failed** | The broken playbook is not active | Ask the agent to confirm the practice playbook is active, then create a new "Failed login burst" alert |
| diagnose_playbook_run says the run was not found | The run is still going, or the agent diagnosed an older run | Wait for the run to finish, then diagnose the newest run of the practice playbook |
| The fix did not take | The restored YAML still has the broken record reference | The Tag Alert record must be `{{ vars.input.records[0]['@id'] }}`, not the all-zeros placeholder |
