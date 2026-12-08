---
title: Build a Dashboard Widget
linkTitle: Dashboard Widget
weight: 10
aliases: [/11-agent-led-investigation/04-dashboard-widget/]
description: "The agent builds a custom FortiSOAR widget, installs it, puts it on a new dashboard and checks the number on the real page. Works with FortiAgent and Claude Code."
fsa10_13_dashboard_widget:
  - image: fsa10-13-dashboard-widget-part1.png
    caption: "Part 1 of 13"
  - image: fsa10-13-dashboard-widget-part2.png
    caption: "Part 2 of 13"
  - image: fsa10-13-dashboard-widget-part3.png
    caption: "Part 3 of 13"
  - image: fsa10-13-dashboard-widget-part4.png
    caption: "Part 4 of 13"
  - image: fsa10-13-dashboard-widget-part5.png
    caption: "Part 5 of 13"
  - image: fsa10-13-dashboard-widget-part6.png
    caption: "Part 6 of 13"
  - image: fsa10-13-dashboard-widget-part7.png
    caption: "Part 7 of 13"
  - image: fsa10-13-dashboard-widget-part8.png
    caption: "Part 8 of 13"
  - image: fsa10-13-dashboard-widget-part9.png
    caption: "Part 9 of 13"
  - image: fsa10-13-dashboard-widget-part10.png
    caption: "Part 10 of 13"
  - image: fsa10-13-dashboard-widget-part11.png
    caption: "Part 11 of 13"
  - image: fsa10-13-dashboard-widget-part12.png
    caption: "Part 12 of 13"
  - image: fsa10-13-dashboard-widget-part13.png
    caption: "Part 13 of 13"
---

A SOC manager asks for a number the built-in widgets cannot give: open work across more than one module, added together. The agent builds a custom widget, installs it, puts it on a new dashboard and checks it in the real page, not only in its tests.

{{% notice note %}}
This lab uses the toolkit's page check, which opens the dashboard in a headless browser. Install its extra once, where the MCP server runs:

```bash
pip install "fsr-agentic-toolkit[render]==0.4.16"
playwright install chromium
```

Widgets and dashboards are off in the toolkit until you turn them on. In the `fortisoar` server entry of your agent's MCP config, add an `env` block with this line, then restart the agent:

```json
"env": { "FSR_MCP_TOOL_GROUPS": "widgets,dashboards" }
```
{{% /notice %}}

Give your agent this prompt:

```text
I want one number on a dashboard: how many alerts and incidents are still open,
added together. For alerts, open means the status is not Closed. For incidents, open
means the status is not Resolved and not Inactive, because incidents have no Closed
status. Make it a widget where I can choose the modules and add my own filters for
each one. Put it on a new dashboard called "Open Work", then show me it working: the number on the page, its settings, and
proof that the number is right.
```

<!-- step: fsa10-13-dashboard-widget -->

{{% tabs groupid="agent" %}}
{{% tab title="FortiAgent" %}}
FortiAgent asks before each step that runs or writes something: creating the widget's files, running shell commands in its folder (making the folder, listing it, running the widget's tests), installing the widget, and creating the dashboard. Read what each one changes, then click **Allow once**.

The prompt says what "open" means for incidents, because incidents have no **Closed** status (open is not Resolved and not Inactive), so the agent builds that filter without asking.

<!-- step: fsa10-13-dashboard-widget-fortiagent -->
<!-- capture: fsa10-13-dashboard-widget-fortiagent -->
![fsa10-13-dashboard-widget-fortiagent](fsa10-13-dashboard-widget-fortiagent.png?height=600px)

{{% /tab %}}
{{% tab title="Claude Code" %}}
<!-- capture: fsa10-13-dashboard-widget-part1 -->
<!-- capture: fsa10-13-dashboard-widget-part2 -->
<!-- capture: fsa10-13-dashboard-widget-part3 -->
<!-- capture: fsa10-13-dashboard-widget-part4 -->
<!-- capture: fsa10-13-dashboard-widget-part5 -->
<!-- capture: fsa10-13-dashboard-widget-part6 -->
<!-- capture: fsa10-13-dashboard-widget-part7 -->
<!-- capture: fsa10-13-dashboard-widget-part8 -->
<!-- capture: fsa10-13-dashboard-widget-part9 -->
<!-- capture: fsa10-13-dashboard-widget-part10 -->
<!-- capture: fsa10-13-dashboard-widget-part11 -->
<!-- capture: fsa10-13-dashboard-widget-part12 -->
<!-- capture: fsa10-13-dashboard-widget-part13 -->
{{< carousel name="fsa10_13_dashboard_widget" autoplay="false" height="600px" >}}

{{% /tab %}}
{{% /tabs %}}

The agent counts the open alerts and incidents through the API before it writes any code, so it knows the number the widget must show. It then builds the widget, runs its tests, installs it and places it on the dashboard. If the box already has a widget that does the job (a module chooser with its own filter per module), the agent may use that one instead and say so; that is a right answer too. Last, it opens the dashboard in a browser and reads back the number on the tile, the widget's settings form, and any error the widget caused on the page.

The dashboard the agent built, in FortiSOAR:

<!-- capture: fsa10-13-dashboard-widget-dashboard -->
![fsa10-13-dashboard-widget-dashboard](fsa10-13-dashboard-widget-dashboard.png?height=600px)

Open the widget's settings (the dashboard menu, then **Edit Dashboard**, then the widget's edit button). You can add a module, remove one, or give each module its own filter:

<!-- capture: fsa10-13-dashboard-widget-settings -->
![fsa10-13-dashboard-widget-settings](fsa10-13-dashboard-widget-settings.png?height=600px)

Why the page check matters: a widget can pass its tests and an API count and still break in the real page. Ask the agent what it would have missed without opening the dashboard.

**You are done when:** the **Open Work** dashboard shows one number, that number equals the open alerts plus the open incidents, as the agent counted them, and the widget's settings list both modules.

## What can vary between runs

The same prompt does not always produce the same build. These differences are normal:

| You see | Why |
|---|---|
| The widget's version is 1.0.1 or 1.0.2, not 1.0.0 | The agent looked at the page, fixed something it did not like, and redeployed. The toolkit raises the version by itself. |
| The agent creates the dashboard with the widget already on it, instead of creating it and then adding the widget | Both ways end with the same dashboard. FortiAgent asks before either one. |
| The number counts alerts with no status as not closed, or leaves them out | An alert with an empty status is not closed, so most agents count it. Ask the agent which rule it used; it answers from the filters it saved. |
| An **Inactive** or **Resolved** incident counts as open | Incidents have no **Closed** status. The prompt says open means not **Resolved** and not **Inactive**; a filter that only checks for **Closed** counts both. Ask the agent for the filter it saved. |
| The agent asks to create test records | Your box has no incidents, so the agent wants something to count. Decline, or create an incident yourself, then ask it to continue. |

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| The agent reports that the page check needs the render extra | The toolkit was installed without the extra, or Chromium is missing | Run the two commands in the note at the top of this page, then restart your agent so the MCP server reloads. |
| The agent re-runs the widget lint many times on the same error | A known toolkit issue: the error can point at the wrong line | Ask the agent to show you the object the error names, and check that it has `logic` next to `filters`. |
| The tile shows **0** | A filter condition in the settings has no value picked | Open the settings and either pick a value or remove the condition. |
| The tile counts a different number than the agent reported | The data changed between the count and the page check, or the agent counted with a different rule than the one it saved | Ask the agent to recount with the filters the widget saved, and compare. |
