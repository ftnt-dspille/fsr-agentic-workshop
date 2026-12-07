---
title: Build a SOC Severity Widget
linkTitle: Severity Widget
weight: 20
description: "The agent builds a widget that splits the last 24 hours of alerts by severity, places it on a dashboard and checks every bar against the box. Works with FortiAgent and Claude Code."
fsa10_20_severity_widget:
  - image: fsa10-20-severity-widget-part1.png
    caption: "Part 1 of 15"
  - image: fsa10-20-severity-widget-part2.png
    caption: "Part 2 of 15"
  - image: fsa10-20-severity-widget-part3.png
    caption: "Part 3 of 15"
  - image: fsa10-20-severity-widget-part4.png
    caption: "Part 4 of 15"
  - image: fsa10-20-severity-widget-part5.png
    caption: "Part 5 of 15"
  - image: fsa10-20-severity-widget-part6.png
    caption: "Part 6 of 15"
  - image: fsa10-20-severity-widget-part7.png
    caption: "Part 7 of 15"
  - image: fsa10-20-severity-widget-part8.png
    caption: "Part 8 of 15"
  - image: fsa10-20-severity-widget-part9.png
    caption: "Part 9 of 15"
  - image: fsa10-20-severity-widget-part10.png
    caption: "Part 10 of 15"
  - image: fsa10-20-severity-widget-part11.png
    caption: "Part 11 of 15"
  - image: fsa10-20-severity-widget-part12.png
    caption: "Part 12 of 15"
  - image: fsa10-20-severity-widget-part13.png
    caption: "Part 13 of 15"
  - image: fsa10-20-severity-widget-part14.png
    caption: "Part 14 of 15"
  - image: fsa10-20-severity-widget-part15.png
    caption: "Part 15 of 15"
---

The first question on a SOC shift is how many alerts came in, and how serious they are. A built-in card gives one total. This widget gives one bar per severity for the last 24 hours, read from the alerts module on the box.

The agent builds it the same way as the last page: it checks the data first, writes the widget, tests it, installs it, puts it on a new dashboard and reads the numbers back on the real page.

Give your agent this prompt:

```text
I want a SOC widget: how many alerts came in during the last 24 hours, one bar
per severity, from Critical down to Low. Build me a custom widget that draws those
bars, install it on the box, and put it on a new dashboard called "Agent Lab SOC
Severity". Then show me it working: each bar's count on the page, and proof that
the bars add up to every alert from the last 24 hours.
```

<!-- step: fsa10-20-severity-widget -->

{{% tabs groupid="agent" %}}
{{% tab title="FortiAgent" %}}
FortiAgent asks before each step that writes: creating the widget's files, running shell commands in its folder (making the folder, running the widget's tests), installing the widget and creating the dashboard. Read what each one changes, then click **Allow once**. Never click **Always**.

<!-- step: fsa10-20-severity-widget-fortiagent -->
<!-- capture: fsa10-20-severity-widget-fortiagent -->
![fsa10-20-severity-widget-fortiagent](fsa10-20-severity-widget-fortiagent.png?height=600px)

{{% /tab %}}
{{% tab title="Claude Code" %}}
<!-- capture: fsa10-20-severity-widget-part1 -->
<!-- capture: fsa10-20-severity-widget-part2 -->
<!-- capture: fsa10-20-severity-widget-part3 -->
<!-- capture: fsa10-20-severity-widget-part4 -->
<!-- capture: fsa10-20-severity-widget-part5 -->
<!-- capture: fsa10-20-severity-widget-part6 -->
<!-- capture: fsa10-20-severity-widget-part7 -->
<!-- capture: fsa10-20-severity-widget-part8 -->
<!-- capture: fsa10-20-severity-widget-part9 -->
<!-- capture: fsa10-20-severity-widget-part10 -->
<!-- capture: fsa10-20-severity-widget-part11 -->
<!-- capture: fsa10-20-severity-widget-part12 -->
<!-- capture: fsa10-20-severity-widget-part13 -->
<!-- capture: fsa10-20-severity-widget-part14 -->
<!-- capture: fsa10-20-severity-widget-part15 -->
{{< carousel name="fsa10_20_severity_widget" autoplay="false" height="600px" >}}

{{% /tab %}}
{{% /tabs %}}

Before it writes any code, the agent groups the alerts by severity through the API, over the last 24 hours. That gives it the numbers the widget must show. The agent then uses a group-by query, not one query per severity. A group-by returns its groups in one answer, and the widget reads the same data the agent counted.

The dashboard the agent built, in FortiSOAR:

<!-- capture: fsa10-20-severity-widget-dashboard -->
![fsa10-20-severity-widget-dashboard](fsa10-20-severity-widget-dashboard.png?height=600px)

Check it yourself. Each bar shows a severity and its count, and the bars together must equal the alerts created in the last 24 hours. Open **Alerts** in the left navigation, filter the created date to the last day, and group by severity. The group counts match the bars on the dashboard.

Why the page check matters: the widget can pass its unit tests and the API count and still show nothing on the real page, because the saved filter did not survive a reload. Ask the agent what the page check caught.

**You are done when:** the **Agent Lab SOC Severity** dashboard shows one bar per severity, each bar's count equals the alerts of that severity created in the last 24 hours, and the bars sum to the total of those alerts.

## What can vary between runs

| You see | Why |
|---|---|
| The bars come in a different order, or Critical is missing | Severities with no alerts in the window may be left out. The agent says which it chose, and it sorts the rest by severity, not by count. |
| An extra bar for alerts with no severity | An empty severity is counted on its own. Ask the agent how it counted those alerts. |
| The total moves between the agent's count and the page | The lab raises alerts on its own, so the count changes during the step. The agent recounts and reports both numbers. |
| The agent asks which date field means "came in" | Alerts have a created date. Pick the first choice; the widget filters on that field. |

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| The chart is empty and the page shows an error | The date filter was sent as a number, not as an ISO UTC string | Ask the agent to change the date to an ISO string and render again. |
| One bar is missing | The group-by was cut at the first 30 groups | Ask the agent to read the query with the full limit; a severity list has few groups, so this is rare. |
| The page check says the widget needs the render extra | The toolkit was installed without the extra, or Chromium is missing | Run the two commands in the note on the first page of this chapter, then restart your agent. |
