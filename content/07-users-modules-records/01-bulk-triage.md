---
title: Work the Alert Queue
linkTitle: Alert Queue
weight: 10
tags: ["copilot"]
description: "Have the agent pick up the alerts that matter and close a false positive, the way you would at the start of a shift."
---

It is the start of your shift and the queue is full. In the FortiSOAR UI you would open each alert, change it, and save it. Here you tell the agent what you want in plain words. It finds the right alerts and makes the changes, and you check the result in FortiSOAR.

The alerts come from the alerts prompt on [Prepare Your Box](../01-intro/02-prepare-your-box.html). If **Incidents** > **Alerts** shows none when you search for `beacon`, paste that prompt into your agent again. It creates only the alerts that are missing.

## 1. Take the malware alerts

Two of the open alerts say a host is calling home to a command-and-control (C2) server. That is the kind of alert to take first. Give your agent this prompt:

```text
Two open alerts say a host is beaconing to a command-and-control range:
"Beaconing from web-server-01" and "Outbound beacon to known C2 range from
10-net host". Mark both Investigating so the team knows we have them, leave
every other alert alone, and tell me what you changed.
```

<!-- step: fsa07-01-bulk-triage -->

{{% tabs groupid="agent" %}}
{{% tab title="FortiAgent" %}}
FortiAgent finds the two alerts, then shows one approval card for the change. Check that it names the two alerts and **Investigating**, then click **Allow once**.

<!-- step: fsa07-01-bulk-triage-fortiagent -->
<!-- capture: fsa07-01-bulk-triage-fortiagent -->
![fsa07-01-bulk-triage-fortiagent](fsa07-01-bulk-triage-fortiagent.png?height=600px)

{{% /tab %}}
{{% tab title="Claude Code" %}}
<!-- capture: fsa07-01-bulk-triage -->
![fsa07-01-bulk-triage](fsa07-01-bulk-triage.png?height=600px)

{{% /tab %}}
{{% tab title="Copilot" %}}
Copilot asks before each tool, reads included. Approve the searches with **1. Yes**. Before you approve each update, check that it names one of the two alerts and **Investigating**.

<!-- step: fsa07-01-bulk-triage-copilot -->
<!-- capture: fsa07-01-bulk-triage-copilot -->
![fsa07-01-bulk-triage-copilot](fsa07-01-bulk-triage-copilot.png?height=600px)

{{% /tab %}}
{{% /tabs %}}

The agent searches the alerts for beacons and command-and-control, picks the two you described and changes only their status. Your box may hold other beaconing alerts. A good agent names them and says why it left them alone.

**Check it in FortiSOAR:** open **Incidents** > **Alerts** and search for `beacon`. The two alerts now show **Investigating**. The other alerts are unchanged.

<!-- capture: fsa07-01-bulk-triage-grid -->
![fsa07-01-bulk-triage-grid](fsa07-01-bulk-triage-grid.png?height=600px)

## 2. Close a false positive

The impossible-travel alert for j.okafor fired because of a trip, not an attack. Closing it with a reason saves the next shift from looking at it again. Give your agent this prompt:

```text
The impossible-travel sign-in alert for j.okafor is a false positive:
j.okafor is at a conference in Lisbon this week and signed in from the
hotel. Close that alert and add a comment that says why, so the next shift
knows.
```

<!-- step: fsa07-01b-close-false-positive -->

{{% tabs groupid="agent" %}}
{{% tab title="FortiAgent" %}}
FortiAgent asks once to close the alert and once to add the comment. Allow each once.

<!-- step: fsa07-01b-close-false-positive-fortiagent -->
<!-- capture: fsa07-01b-close-false-positive-fortiagent -->
![fsa07-01b-close-false-positive-fortiagent](fsa07-01b-close-false-positive-fortiagent.png?height=600px)

{{% /tab %}}
{{% tab title="Claude Code" %}}
<!-- capture: fsa07-01b-close-false-positive -->
![fsa07-01b-close-false-positive](fsa07-01b-close-false-positive.png?height=600px)

{{% /tab %}}
{{% /tabs %}}

The agent closes the alert as a false positive with your reason in the closure notes, and adds the comment. It may also tell you something you did not know, such as an earlier note on the alert that disagrees. That is worth reading before you hand over.

**Check it in FortiSOAR:** open the alert. Its status is **Closed**, and the comment is in the alert's comments.

<!-- capture: fsa07-01b-close-false-positive-alert -->
![fsa07-01b-close-false-positive-alert](fsa07-01b-close-false-positive-alert.png?height=600px)

## 3. You are done when

- The two beaconing alerts show **Investigating**, and no other alert changed.
- The j.okafor alert is **Closed** and carries a comment that says why.
- Give the first prompt again. The agent changes nothing, because both alerts are already Investigating. Prompts like this are safe to repeat.

## Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| **ToolDisabled: read-only mode** | `FSR_MCP_READONLY=1` is set in the agent's MCP config | Remove it from the env block, then restart the agent |
| The agent found no beaconing alerts | The lab alerts are missing or no longer Open | Paste the alerts prompt from [Prepare Your Box](../01-intro/02-prepare-your-box.html) again for any that are missing. For an alert that is no longer Open, open it and set **Status** to **Open**. |
| The agent asks which alerts you mean | Your box has more alerts that match | Answer it: name the two hosts again. Asking is the right behaviour |
