---
title: Assemble a SOC Dashboard
linkTitle: Assemble a Dashboard
weight: 30
description: "The agent puts the two widgets you built on one SOC overview dashboard, lays them out, and you check the dashboard in the FortiSOAR UI. Works with FortiAgent and Claude Code."
---

A SOC overview is several widgets on one page, read in one glance. In this page the agent takes the two widgets you already built, **Agent Lab Open Work** (page 1) and **Severity 24h** (page 2), and assembles them into one dashboard. Then you open the dashboard in FortiSOAR and check it yourself.

This page needs both earlier widgets installed. The agent checks for them first. If one is missing, it says which one and stops; go back to that page.

Give your agent this prompt:

```text
Put my two SOC widgets on one dashboard called "Agent Lab SOC Overview": the
open-work number from "Agent Lab Open Work" on the left, and the severity bars
from "Severity 24h" on the right. Open work means open alerts (status not Closed)
plus open incidents (status not Resolved and not Inactive). If one of the two
widgets is not installed on this box, tell me which one and stop. Otherwise build
the dashboard, open it, and tell me what each tile shows and where it gets its
numbers.
```

<!-- step: fsa10-30-assemble-dashboard -->

{{% tabs groupid="agent" %}}
{{% tab title="FortiAgent" %}}
FortiAgent asks before it places each widget and before it creates the dashboard. Click **Allow once** for each one, and read the dashboard name on the card before you approve it.

<!-- step: fsa10-30-assemble-dashboard-fortiagent -->
<!-- capture: fsa10-30-assemble-dashboard-fortiagent -->
![fsa10-30-assemble-dashboard-fortiagent](fsa10-30-assemble-dashboard-fortiagent.png?height=600px)

{{% /tab %}}
{{% tab title="Claude Code" %}}
<!-- capture: fsa10-30-assemble-dashboard -->
![fsa10-30-assemble-dashboard](fsa10-30-assemble-dashboard.png?height=600px)

{{% /tab %}}
{{% /tabs %}}

The agent first lists the installed widgets to find the two it needs, then places each one on the new dashboard. It does not copy either widget's code and does not change its version. A widget placed on a dashboard keeps its own settings, so the open-work number and the severity bars each count their own data.

The dashboard, in FortiSOAR:

<!-- capture: fsa10-30-assemble-dashboard-dashboard -->
![fsa10-30-assemble-dashboard-dashboard](fsa10-30-assemble-dashboard-dashboard.png?height=600px)

## Check it in the FortiSOAR UI

Do these checks yourself, in the browser, not in the agent's answer:

1. Open **Dashboards**, then **Agent Lab SOC Overview**. Both tiles load, with no error text on either.
2. Compare the open-work number with the **Agent Lab Open Work** dashboard from page 1. They match.
3. Compare the severity bars with the **Agent Lab SOC Severity** dashboard from page 2. They match, bar for bar.
4. Open the dashboard menu, then **Edit Dashboard**. Drag the severity tile to the top. Save, reload the page, and check the tile is still where you put it. Then discard the change.

Step 4 is the one agents miss: a layout that looks right in the builder can reset on reload. If it resets, ask the agent to place the tile again and confirm the placement after a reload.

**You are done when:** the **Agent Lab SOC Overview** dashboard shows both tiles with numbers, the numbers match the two source dashboards, and the layout survives a reload.

## What can vary between runs

| You see | Why |
|---|---|
| The agent builds the dashboard with the first tile already on it, then adds the second | Both ways end with the same dashboard. FortiAgent asks before either one. |
| The tiles sit one above the other, not side by side | The layout is a row per tile unless the agent puts two tiles in one row. Either is correct; ask for side by side if you want it. |
| The agent stops and names a missing widget | One of the earlier widgets is not installed on this box. Go back to the page that builds it. |
| The open-work number differs from the source dashboard by a few | Alerts arrive while you check. Refresh both dashboards and compare again. |

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| A tile shows a blank box with an error | The widget is not installed at the version the tile names | Ask the agent to place the widget again at its current version and remove the old tile. |
| The layout reverts after a reload | The change was made in edit mode but never saved | Repeat step 4 and click **Save** before you reload. |
