---
title: "Schedule a FortiAnalyzer sweep with alert dedupe"
linkTitle: Scheduled FortiAnalyzer sweep
weight: 70
description: "Have the agent schedule a playbook that sweeps FortiAnalyzer for denied traffic, raises one alert per source and hour, and proves that a second run creates nothing."
tags: ["fabric"]
ch11_07_sweep:
  - image: ch11-07-sweep-part1.png
    caption: "Part 1 of 2"
  - image: ch11-07-sweep-part2.png
    caption: "Part 2 of 2"
---

A one-off enrichment answers a question once. A sweep runs on its own, so it has to be safe to run again. In this lab the agent schedules a playbook that looks in FortiAnalyzer for denied traffic from the port-scan source, raises one alert for it, and marks that alert with a key built from the source and the hour. A second run in the same hour finds the key already there and creates nothing.

The schedule and the test alerts are the only things the lab changes. You remove both at the end.

## 1. Build and schedule the sweep

Give your agent this prompt:

```text
Schedule a playbook named "FortiAnalyzer Sweep" to run every 15 minutes, and name the schedule exactly "FortiAnalyzer Sweep" too. It searches FortiAnalyzer, on the faz-branch configuration (the ADOM named branch, all FortiGates, the last 30 days), for traffic logs from the source of the port scan alert from the red-team host (the one named "Internal port scanning"). For each source it finds, it creates one alert whose name is "Sweep hit from" followed by that source IP, with a sourceId made from the source and the hour, and it creates nothing when an alert with that sourceId already exists. Before you publish or schedule anything, describe the finished playbook to me in a short list of its steps (no YAML), and wait for my yes. Do not run the schedule yet.
```

The agent builds the playbook and lists its steps. Read the list, then approve the publish and the schedule. Nothing runs yet.

{{% tabs groupid="agent" %}}
{{% tab title="Claude Code" %}}
<!-- step: ch11-07-sweep -->
<!-- capture: ch11-07-sweep-part1 -->
<!-- capture: ch11-07-sweep-part2 -->
{{< carousel name="ch11_07_sweep" autoplay="false" height="600px" >}}
{{% /tab %}}
{{% /tabs %}}

**You are done when:** the playbook **FortiAnalyzer Sweep** is published, its schedule is on the box (created disabled, so nothing fires on its own), and no **Sweep hit** alert exists yet.

## 2. Run the schedule twice

Give your agent this prompt:

```text
Run the FortiAnalyzer Sweep schedule now once, run it again straight after, and tell me how many "Sweep hit" alerts each run created.
```

The agent fires the schedule twice, one run after the other. Approve each run.

<!-- step: ch11-07-runs -->
<!-- capture: ch11-07-runs -->
![ch11-07-runs](ch11-07-runs.png?height=600px)

**You are done when:** the first run created **one** **Sweep hit** alert, and the second run created **zero**.

## 3. Remove the schedule and the alerts

Give your agent this prompt:

```text
Delete the schedule named "FortiAnalyzer Sweep", remove the FortiAnalyzer Sweep playbook, and delete the alerts this lab's runs made (the "Sweep hit" alerts you listed). Read each back and tell me what is left. Leave the port-scan alert alone.
```

<!-- step: ch11-07-teardown -->
<!-- capture: ch11-07-teardown -->
![ch11-07-teardown](ch11-07-teardown.png?height=600px)

**You are done when:** the agent reports that no schedule, no **FortiAnalyzer Sweep** playbook and no **Sweep hit** alert is left, and the port-scan alert is unchanged.
