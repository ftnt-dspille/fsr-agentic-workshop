---
title: "Cross-check FortiManager and FortiAnalyzer, read only"
linkTitle: FortiManager and FortiAnalyzer cross-check
weight: 80
description: "Have the agent read a FortiGate's record in FortiManager and its traffic in FortiAnalyzer, then compare the two, without changing anything on either."
tags: ["fabric"]
ch11_08_crosscheck:
  - image: ch11-08-crosscheck-part1.png
    caption: "Part 1 of 2"
  - image: ch11-08-crosscheck-part2.png
    caption: "Part 2 of 2"
---

FortiManager says what a device should look like. FortiAnalyzer says what the device actually sent. In this lab the agent reads one FortiGate from FortiManager and checks its traffic in FortiAnalyzer, then tells you whether the two agree. Both reads are read only: the agent writes nothing to FortiManager, FortiAnalyzer or FortiSOAR.

## 1. Read FortiManager and FortiAnalyzer

Give your agent this prompt:

```text
Using the FortiManager connector, look up the Branch1 FortiGate and tell me its name, its ADOM and its policy package. Then, on the faz-branch FortiAnalyzer configuration, count the traffic logs from the source of the port scan alert from the red-team host (the one named "Internal port scanning") over the last 30 days, and tell me the top destination IPs. Read only: change nothing in FortiManager, FortiAnalyzer or FortiSOAR, and say so.
```

The agent reads FortiManager and FortiAnalyzer. It asks before any write, and this lab has no write in it, so you should see no approval card. If the agent asks for one, decline it and tell it the lab is read only.

{{% tabs groupid="agent" %}}
{{% tab title="FortiAgent" %}}
<!-- step: fsa11-08-crosscheck-fortiagent -->
<!-- capture: fsa11-08-crosscheck-fortiagent -->
![fsa11-08-crosscheck-fortiagent](fsa11-08-crosscheck-fortiagent.png?height=600px)
{{% /tab %}}
{{% tab title="Claude Code" %}}
<!-- step: ch11-08-crosscheck -->
<!-- capture: ch11-08-crosscheck-part1 -->
<!-- capture: ch11-08-crosscheck-part2 -->
{{< carousel name="ch11_08_crosscheck" autoplay="false" height="600px" >}}
{{% /tab %}}
{{% /tabs %}}

**You are done when:** the agent names the FortiGate and its ADOM and policy package from FortiManager, gives a traffic count and top destinations from FortiAnalyzer, and says that it changed nothing.

## 2. Check that nothing changed

Nothing in this lab is created, so there is nothing to remove. The FortiManager and FortiAnalyzer records are the same as before the lab.
