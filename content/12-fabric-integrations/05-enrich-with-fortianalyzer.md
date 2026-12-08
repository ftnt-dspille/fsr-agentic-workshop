---
title: "Enrich an alert with FortiAnalyzer logs"
linkTitle: Enrich with FortiAnalyzer
weight: 50
description: "Have the agent build a playbook that pulls the FortiAnalyzer traffic logs for an alert's source IP and writes a summary back to the alert as a comment."
tags: ["fabric"]
ch11_05_enrich_faz:
  - image: ch11-05-enrich-faz-part1.png
    caption: "Part 1 of 2"
  - image: ch11-05-enrich-faz-part2.png
    caption: "Part 2 of 2"
---

An alert tells you what FortiSOAR saw. The FortiAnalyzer logs tell you what that source did. In this lab the agent builds a playbook that runs when an alert is created, pulls the traffic logs for the alert's source IP from FortiAnalyzer, and writes a short summary onto the alert as a comment.

The playbook writes only to the alert it runs on. It does not change the shared port-scan alert, and you remove the playbook and the test alert at the end of the lab.

## 1. Build the enrichment playbook

Give your agent this prompt:

```text
Build a playbook named "FortiAnalyzer Enrichment" in the "SOC Automation" collection. When an alert whose name starts with "Outbound traffic" is created, take the alert's source IP and search the FortiAnalyzer traffic logs for that IP, in the ADOM named branch for the last 30 days, using the FortiAnalyzer connection we already have. Count the log lines only after the search has returned its full result. Post the findings as a comment on the alert: how many log lines there were, the top destination IPs and the actions seen. Only add the comment; do not change the alert itself. Publish the playbook. Then create an alert named "Outbound traffic from 198.51.100.77" whose source IP is the source of the port scan alert from the red-team host (the one named "Internal port scanning"). Once the playbook has run on it, show me the comment it added and the run's result. Use only the playbook described here: do not build, publish or run any other playbook to test the connection or the data. If the search fails, tell me what the error says and stop.
```

The agent reads the port-scan alert, builds the playbook, publishes it and creates the test alert. Publishing and creating the alert are writes, so your agent asks before each one. Approve both.

{{% tabs groupid="agent" %}}
{{% tab title="Claude Code" %}}
<!-- step: ch11-05-enrich-faz -->
<!-- capture: ch11-05-enrich-faz-part1 -->
<!-- capture: ch11-05-enrich-faz-part2 -->
{{< carousel name="ch11_05_enrich_faz" autoplay="false" height="600px" >}}
{{% /tab %}}
{{% /tabs %}}

**You are done when:** the run of **FortiAnalyzer Enrichment** on the test alert is **finished**, and the alert has a comment with a log-line count and the top destination IPs. The count and the destinations come from the FortiAnalyzer logs, not from the agent's memory.

## 2. Check the comment on the alert

Open the **Outbound traffic from 198.51.100.77** alert in FortiSOAR and read its comments. The comment reads like this:

**FortiAnalyzer traffic logs for the source (faz-branch, ADOM branch, last 30 days):** the line count, then the top destinations and the action counts.

A search returns at most 1,000 log lines, so the counts are the first 1,000 lines the search found. For a busy source, the totals can be low. A count of 0 on a source that has traffic means the playbook read the results before the search had finished: the comment must come after the search completes.

## 3. Remove what the lab created

Give your agent this prompt:

```text
Remove the FortiAnalyzer Enrichment playbook and delete the alerts this lab's run made (the ones you listed, including the test alert from step 1). Read each back and tell me what is left. Leave the port-scan alert alone.
```

The agent removes the playbook and the test alert, then reads both back. Approve the removals, and nothing else.

**You are done when:** the agent reports that no **FortiAnalyzer Enrichment** playbook and no **Outbound traffic from 198.51.100.77** alert is left, and the port-scan alert is unchanged.
