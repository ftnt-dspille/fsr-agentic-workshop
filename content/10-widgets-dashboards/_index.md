---
title: Widgets and Dashboards
linkTitle: 10. Widgets and Dashboards
weight: 95
description: "Have the agent build a custom FortiSOAR widget, install it, put it on a dashboard and check it on the real page."
---

The built-in widgets cover most dashboards. When a SOC manager wants a number they cannot give, the agent builds one: it writes the widget, tests it, installs it, places it on a dashboard and opens the page to check the number it shows.

{{% children %}}

## Built with AI

These widgets were built in the widget devkit, the repo where Claude Code writes, tests and packages FortiSOAR widgets. Each one is on soarshelf, where you can install it.

### Chart widget for dashboards and record views

Charts for any module: bar, donut, line, stacked, gauge and calendar views, each set up from the widget settings.

![A dashboard of six alert charts built with the chart widget](built-ai-c3-charts-gallery.png?height=500px)

[Chart widget on soarshelf](https://soarshelf.cse-fortisoar.com/items/chart-widget-for-dashboards-and-record-views)

### ZTPF template map

A map of ZTPF profiles, actions, templates and data sources, with run counts and health for each step.

![The ZTPF template map with profiles, actions, templates and data sources in columns](built-ai-ztpf-template-map.png?height=500px)

[ZTPF template map on soarshelf](https://soarshelf.cse-fortisoar.com/items/ztpf-template-map)

### Agentic Assistant Monitor

Approvals, usage and cost, sessions and the audit trail for the Agentic Assistant, on one page.

![The Agentic Assistant Monitor showing handled cases, agent turns, tokens and cost over time](built-ai-agentic-assistant-monitor.png?height=500px)

[Agentic Assistant Monitor on soarshelf](https://soarshelf.cse-fortisoar.com/items/agentic-assistant-monitor)

### Multi-module count

One tile that counts open records across several modules, with a total and a line for each module.

![A tile titled Open records showing a total of 12, with 4 alerts, 1 incident and 7 indicators](built-ai-multi-module-count.png)

[Multi-module count on soarshelf](https://soarshelf.cse-fortisoar.com/items/multi-module-count)

### ZTPF automation step graph

The steps of one ZTPF run as a row of nodes, each marked queued, running, done or failed as the run moves on.

![The ZTPF automation step graph for one running device, with six steps from extract to firmware confirmation](built-ai-ztpf-automation-graph.png)

[ZTPF automation step graph on soarshelf](https://soarshelf.cse-fortisoar.com/items/ztpf-automation-graph)

### ZTPF run report

A report of ZTPF automation runs: totals for run groups, steps and failures, a time-scale filter and the run list.

![The ZTPF automation run report with run group and step totals and a list of runs](built-ai-ztpf-run-report.png)

[ZTPF run report on soarshelf](https://soarshelf.cse-fortisoar.com/items/ztpf-run-report)

### FortiEDR command timeline

The commands behind an EDR event, in order, with the signals on each step and a graph view.

[FortiEDR command timeline on soarshelf](https://soarshelf.cse-fortisoar.com/items/fortiedr-command-timeline)

### Soarshelf updates

A table of the soarshelf items installed on the box, with the latest version of each and an update button where one is due.

![The Soarshelf Updates table listing installed items, their installed and latest versions, and status](built-ai-soarshelf-updater.png?height=500px)

[Soarshelf Updates on soarshelf](https://soarshelf.cse-fortisoar.com/items/soarshelf-updater)

### Agentic Assistant

The assistant drawer on a playbook. Ask it to explain, change or add a step, and it writes the playbook YAML beside the chat.

![The Agentic Assistant drawer editing the Action - Asset Mitigation playbook, with its YAML beside the chat](built-ai-agentic-assistant.png?height=500px)

[Agentic Assistant on soarshelf](https://soarshelf.cse-fortisoar.com/items/agentic-assistant)
