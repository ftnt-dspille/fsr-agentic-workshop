---
title: Build Playbooks From a Sentence
linkTitle: Playbook Gallery
weight: 50
description: "Four everyday playbooks for SOC and NOC teams, each described in one plain sentence, built and tested for you."
---

A playbook is a list of steps FortiSOAR runs for you, usually when something happens, such as a new alert arriving. You don't need to know how playbooks are put together to make one. On this page you describe a job the way you'd describe it to a colleague. Your agent builds the playbook, turns it on, and tests it with a sample alert.

There are four examples: two from a security operations center (SOC) and two from a network operations center (NOC). Try the ones closest to your own work.

Before your agent changes anything on FortiSOAR, such as saving the playbook or creating a sample alert, it asks you first. Read each request, then allow it.

Each example only touches alerts whose names start with its own words (for example "Critical ransomware"), so the examples never get in each other's way. Every sample alert starts with its example's words ("Critical ransomware", "Phishing link", "Core switch down" or "Port sweep"), and the lab reset removes them.

## SOC: start work on critical alerts right away

A critical alert shouldn't sit in the queue waiting for someone to notice it. This playbook marks it as being worked the moment it arrives.

Give your agent this prompt:

```text
Make a playbook called "Escalate Critical Alerts" in the "SOC Automation"
collection. Whenever a new alert arrives whose name starts with
"Critical ransomware" and whose severity is Critical, set its status to
Investigating. Leave alerts of any other severity alone. Test it with one
Critical and one Low sample alert, and tell me what happened to each.
Name the Critical one "Critical ransomware on file-srv-03". Start the name of
every sample alert with "Critical ransomware".
```

<!-- step: fsa08-06-escalate-critical -->

{{% tabs groupid="agent" %}}
{{% tab title="FortiAgent" %}}
FortiAgent asks before it saves the playbook and before each sample alert. Allow each one once.

<!-- step: fsa08-06-escalate-critical-fortiagent -->
<!-- capture: fsa08-06-escalate-critical-fortiagent -->
![fsa08-06-escalate-critical-fortiagent](fsa08-06-escalate-critical-fortiagent.png?height=600px)

{{% /tab %}}
{{% tab title="Claude Code" %}}
<!-- capture: fsa08-06-escalate-critical -->
![fsa08-06-escalate-critical](fsa08-06-escalate-critical.png?height=600px)

{{% /tab %}}
{{% /tabs %}}

**You are done when:** the Critical sample alert is Investigating and the Low one is still Open.

## SOC: copy the IP address out of the description

Alerts often mention an address only in their description text. This playbook copies it into the alert's own IP field, where searches and other playbooks can use it.

Give your agent this prompt:

```text
Make a playbook called "Extract IOCs" in the "SOC Automation" collection.
Whenever a new alert arrives whose name starts with "Phishing link", find the
first IP address in its description and put it in the alert's Source IP
field. If there is no address, leave the field empty. Test it with a sample
alert named "Phishing link on mail-gw-02" whose description is
"Beacon to 198.51.100.23 every hour". Start the name of every sample alert
with "Phishing link".
```

<!-- step: fsa08-07-ioc-extract -->

{{% tabs groupid="agent" %}}
{{% tab title="FortiAgent" %}}
FortiAgent asks before it saves the playbook and before the sample alert. Allow each one once.

<!-- step: fsa08-07-ioc-extract-fortiagent -->
<!-- capture: fsa08-07-ioc-extract-fortiagent -->
![fsa08-07-ioc-extract-fortiagent](fsa08-07-ioc-extract-fortiagent.png?height=600px)

{{% /tab %}}
{{% tab title="Claude Code" %}}
<!-- capture: fsa08-07-ioc-extract -->
![fsa08-07-ioc-extract](fsa08-07-ioc-extract.png?height=600px)

{{% /tab %}}
{{% /tabs %}}

**You are done when:** the sample alert's **Host IP Address** reads **198.51.100.23**.

## NOC: add first checks to a device-down alert

When monitoring reports a device down, the first few checks are always the same. This playbook writes them on the alert as a comment, so whoever picks it up starts with a plan.

Give your agent this prompt:

```text
Make a playbook called "Device Down Check" in the "SOC Automation"
collection. Whenever a new alert arrives whose name starts with
"Core switch down", add a comment to it listing the first checks: ping the
device, check its power and uplink port, and look for a planned change.
Test it with a sample alert named "Core switch down on noc-01" and show
me the comment. Start the name of every sample alert with "Core switch down".
```

<!-- step: fsa08-09-noc-checklist -->

{{% tabs groupid="agent" %}}
{{% tab title="FortiAgent" %}}
FortiAgent asks before it saves the playbook and before the sample alert. Allow each one once.

<!-- step: fsa08-09-noc-checklist-fortiagent -->
<!-- capture: fsa08-09-noc-checklist-fortiagent -->
![fsa08-09-noc-checklist-fortiagent](fsa08-09-noc-checklist-fortiagent.png?height=600px)

{{% /tab %}}
{{% tab title="Claude Code" %}}
<!-- capture: fsa08-09-noc-checklist -->
![fsa08-09-noc-checklist](fsa08-09-noc-checklist.png?height=600px)

{{% /tab %}}
{{% /tabs %}}

**You are done when:** the sample alert has a comment that lists the checks.

## NOC: close alerts after planned maintenance

Planned work sets off alerts that nobody needs to look at. This playbook closes them in one go, and is run once rather than left switched on.

Give your agent this prompt:

```text
We just finished planned maintenance on three routers. Create three Low
alerts named "Port sweep router 1" to "Port sweep router 3" to
stand in for the alerts it raised. Then write a playbook "Close Port Sweep Alerts"
that closes every open alert whose name starts with "Port sweep". Run
it once, and don't leave the playbook or a schedule behind afterwards. Show
me the three alerts' statuses before and after.
```

<!-- step: fsa08-08-sweep -->

{{% tabs groupid="agent" %}}
{{% tab title="FortiAgent" %}}
FortiAgent asks before each sample alert and before the run. Allow each one once.

<!-- step: fsa08-08-sweep-fortiagent -->
<!-- capture: fsa08-08-sweep-fortiagent -->
![fsa08-08-sweep-fortiagent](fsa08-08-sweep-fortiagent.png?height=600px)

{{% /tab %}}
{{% tab title="Claude Code" %}}
<!-- capture: fsa08-08-sweep-part1 -->
![fsa08-08-sweep-part1](fsa08-08-sweep-part1.png?height=600px)

<!-- capture: fsa08-08-sweep-part2 -->
![fsa08-08-sweep-part2](fsa08-08-sweep-part2.png?height=600px)

{{% /tab %}}
{{% /tabs %}}

**You are done when:** all three router alerts went from Open to Closed, and no "Close Port Sweep Alerts" playbook is left on the box.

## If something doesn't work

| What you see | What to ask your agent |
|---|---|
| The Critical alert stays Open | "The Critical alert didn't change. Check how the playbook matches the Critical severity, fix it and test again." |
| The IP field stays empty | "The IP field is still empty. Look at the last run of the playbook, find out why and fix it." |
| No comment appears on the device-down alert | "No comment was added. Check whether the playbook ran for that alert, fix it and test again." |
| The router alerts are still Open | "The alerts didn't close. Look at the run, fix the playbook and run it again." |
