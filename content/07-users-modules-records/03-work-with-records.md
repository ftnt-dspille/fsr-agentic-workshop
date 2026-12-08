---
title: Fill and Use the Asset List
linkTitle: Asset List
weight: 30
tags: ["copilot"]
description: "Add servers and network devices to the asset list, record a handover from the network team, and ask who changed what."
---

The asset list is live. Now you fill it, keep it up to date when the network team changes something, and ask who changed a record. These are three everyday jobs: one for the SOC, one for the NOC, and one for an audit.

## 1. Add the servers and network devices

Give your agent this prompt:

```text
Add these to the Agent Lab Assets list. Some may already be there: do not
add anything twice.
- db-server-01, 203.0.113.10, owned by dba-team, Critical
- web-server-01, 203.0.113.20, owned by web-team, Medium
- jump-host-01, 203.0.113.30, owned by secops, High
- core-switch-01, 203.0.113.1, owned by network-team, Critical
- branch2-firewall, 203.0.113.2, owned by network-team, High
Then show me which assets are Critical or High, as a table.
```

<!-- step: fsa07-03-seed-records -->

{{% tabs groupid="agent" %}}
{{% tab title="FortiAgent" %}}
FortiAgent checks which assets are already there, asks before each one it adds, and answers with the Critical and High assets.

<!-- step: fsa07-03-seed-records-fortiagent -->
<!-- capture: fsa07-03-seed-records-fortiagent -->
![fsa07-03-seed-records-fortiagent](fsa07-03-seed-records-fortiagent.png?height=600px)

{{% /tab %}}
{{% tab title="Claude Code" %}}
<!-- capture: fsa07-03-seed-records -->
![fsa07-03-seed-records](fsa07-03-seed-records.png?height=600px)

{{% /tab %}}
{{% /tabs %}}

The agent looks each asset up by its hostname before it adds it, so a second run adds nothing. The addresses are documentation examples, not real hosts.

**Check it in FortiSOAR:** open **Agent Lab Assets**. The grid lists every asset with its owner and criticality.

<!-- capture: fsa07-03-seed-records-grid -->
![fsa07-03-seed-records-grid](fsa07-03-seed-records-grid.png?height=600px)

## 2. Record a handover from the network team

Last night the network operations team took over the core switch. Keep the list right, so the next alert on that switch goes to the right people. Give your agent this prompt:

```text
The network operations team (net-ops) took over core-switch-01 last night.
Change its owner in Agent Lab Assets to net-ops, and add a note that the
handover happened in last night's change window.
```

<!-- step: fsa07-03b-handover -->

{{% tabs groupid="agent" %}}
{{% tab title="FortiAgent" %}}
FortiAgent asks once before it changes the record. Allow it once.

<!-- step: fsa07-03b-handover-fortiagent -->
<!-- capture: fsa07-03b-handover-fortiagent -->
![fsa07-03b-handover-fortiagent](fsa07-03b-handover-fortiagent.png?height=600px)

{{% /tab %}}
{{% tab title="Claude Code" %}}
<!-- capture: fsa07-03b-handover -->
![fsa07-03b-handover](fsa07-03b-handover.png?height=600px)

{{% /tab %}}
{{% /tabs %}}

The agent changes the owner, writes the note with the real date instead of "last night", and reads the record back to check that both saved. If the record already has a note, it adds the new one below it rather than replacing it.

**Check it in FortiSOAR:** open core-switch-01. The owner is **net-ops** and the note is there.

<!-- capture: fsa07-03b-handover-record -->
![fsa07-03b-handover-record](fsa07-03b-handover-record.png?height=600px)

## 3. Ask who changed it

An auditor, or the next shift, wants to know who touched a record and when. Give your agent this prompt:

```text
Who has changed core-switch-01 in Agent Lab Assets, and when?
```

<!-- step: fsa07-04-record-lifecycle -->

{{% tabs groupid="agent" %}}
{{% tab title="FortiAgent" %}}
This only reads, so FortiAgent shows no approval card. It answers from the record's audit log.

<!-- step: fsa07-04-record-lifecycle-fortiagent -->
<!-- capture: fsa07-04-record-lifecycle-fortiagent -->
![fsa07-04-record-lifecycle-fortiagent](fsa07-04-record-lifecycle-fortiagent.png?height=600px)

{{% /tab %}}
{{% tab title="Claude Code" %}}
<!-- capture: fsa07-04-record-lifecycle -->
![fsa07-04-record-lifecycle](fsa07-04-record-lifecycle.png?height=600px)

{{% /tab %}}
{{% tab title="Copilot" %}}
Every call here only reads, but Copilot still asks before each one. Approve them with **1. Yes**.

<!-- step: fsa07-04-record-lifecycle-copilot -->
<!-- capture: fsa07-04-record-lifecycle-copilot -->
![fsa07-04-record-lifecycle-copilot](fsa07-04-record-lifecycle-copilot.png?height=600px)

{{% /tab %}}
{{% /tabs %}}

The agent lists each change: when it happened, who made it, and what changed. Your agent's own changes from step 2 are in the list, made by the login the agent uses.

**Check it in FortiSOAR:** a custom module's record page shows only its last change (**Last Modified** under the title, as in the picture in step 2). The full list is in **Settings** > **Log Management** > **Audit Log**: set **Record Type** to **Agent Lab Assets**, and the same changes are listed there.

## 4. You are done when

- The list has the five assets once each, and the agent's table shows the four Critical and High ones.
- core-switch-01 is owned by **net-ops** and carries the handover note.
- The agent's list of changes matches the **Audit Log** in FortiSOAR.

## Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| The agent looks in the **Assets** module and finds nothing | It took "asset list" to mean FortiSOAR's own Assets module | Say "Agent Lab Assets", as the prompts do |
| Picklist error that lists valid values | The value has the wrong case, such as `critical` | The agent should retry with a value from the error |
| An asset appears twice | The agent added it without looking it up first | Ask it to remove the extra copy. Then give the first prompt again: it adds nothing |
| The agent says a value saved differently than it sent | FortiSOAR kept the old value without an error | Change it in the record form, and tell your instructor |
