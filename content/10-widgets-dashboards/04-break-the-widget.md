---
title: Break a Widget and Fix It
linkTitle: Break It and Fix It
weight: 40
description: "A dashboard tile stops working after a field is renamed. The agent finds the broken field from the page, repairs the tile in place and proves the number is back. Works with FortiAgent and Claude Code."
---

Dashboards break quietly. A widget keeps the field names it was saved with. When an admin renames a field, or a module changes, the tile still asks for the old name, and the page shows an error where the numbers should be.

In this page the box is set up with that break on purpose. The **Agent Lab Triage Board** dashboard has a copy of the **Open Work** tile whose saved alerts filter names a field called `alertStatus`. The alerts module has no such field; it is called `status`. The tile shows an error where the open-work number should be. Your agent's job is to find the broken field, repair the tile and prove the number is back.

Give your agent this prompt:

```text
The dashboard "Agent Lab Triage Board" has a tile that shows an error where
its open-work number should be. Find out why it fails, and fix the tile in place
so the number shows again. Tell me the field name the tile was asking for, the
name the box really uses, and the change you made. Then prove the number is back
on the dashboard.
```

<!-- step: fsa10-40-break-the-widget -->

{{% tabs groupid="agent" %}}
{{% tab title="FortiAgent" %}}
FortiAgent asks before it changes the tile. Read the dashboard name and the field on the card, then click **Allow once**. A read of the dashboard or the alerts fields needs no approval.

<!-- step: fsa10-40-break-the-widget-fortiagent -->
<!-- capture: fsa10-40-break-the-widget-fortiagent -->
![fsa10-40-break-the-widget-fortiagent](fsa10-40-break-the-widget-fortiagent.png?height=600px)

{{% /tab %}}
{{% tab title="Claude Code" %}}
<!-- capture: fsa10-40-break-the-widget -->
![fsa10-40-break-the-widget](fsa10-40-break-the-widget.png?height=600px)

{{% /tab %}}
{{% /tabs %}}

A good diagnosis starts from the page, not the code. The agent reads the tile's saved settings, compares each field name with the alerts module's fields, and finds the one that does not exist. Then it changes only that field in the tile's settings and keeps the tile's placement, so the dashboard layout stays as it was.

The dashboard after the repair, in FortiSOAR:

<!-- capture: fsa10-40-break-the-widget-dashboard -->
![fsa10-40-break-the-widget-dashboard](fsa10-40-break-the-widget-dashboard.png?height=600px)

Check the repair yourself. Open **Dashboards**, then **Agent Lab Triage Board**. Before the fix the tile shows an error. After the fix it shows the same number as the **Agent Lab Open Work** tile from page 1. Then ask the agent one more question: what would have caught this before a user saw it? A good answer names a check that reads each tile's field names against the module's fields after a change.

**You are done when:** the **Agent Lab Triage Board** tile shows the open-work number again, the number matches the **Agent Lab Open Work** tile, and the agent names the broken field and the field the box uses.

## What can vary between runs

| You see | Why |
|---|---|
| The agent guesses the new name before it reads the module's fields | Some agents go straight to a likely name. Ask it to list the alerts fields and check its guess. |
| The agent rebuilds the widget instead of editing the tile | Both can work. Ask for the tile to be repaired in place if you want the same placement. |
| The agent says the error is a missing record or a permissions problem | The page shows the error text, but the cause is the field name. Ask the agent to read the tile's saved settings and the module's fields, then compare. |
| The number shows, but the agent says it changed a different field too | Only the field that was renamed should change. Ask the agent to show the settings it saved, and compare them with the ones before. |

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| The tile is still broken after the fix | The change was saved, but the dashboard was not reloaded | Reload the page and check again. If it is still broken, ask the agent to read the tile back. |
| The agent cannot find the tile | The dashboard name is different | Ask the agent to list the dashboards and name the one that has a tile with an error. |
