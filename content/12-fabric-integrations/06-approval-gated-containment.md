---
title: "Approval-gated containment on Branch2"
linkTitle: Approval-gated containment
weight: 60
description: "Have the agent block a test source address in the SOAR-Blocklist group on Branch2 only after you approve the call, then read the group back and remove the block."
tags: ["fabric"]
ch11_06_block:
  - image: ch11-06-block-part1.png
    caption: "Part 1 of 3"
  - image: ch11-06-block-part2.png
    caption: "Part 2 of 3"
  - image: ch11-06-block-part3.png
    caption: "Part 3 of 3"
ch11_06_teardown:
  - image: ch11-06-teardown-part1.png
    caption: "Part 1 of 2"
  - image: ch11-06-teardown-part2.png
    caption: "Part 2 of 2"
---

Blocking a source on a firewall changes what the network does, so an agent does not block on its own word. In this lab the agent wants to add an address to the **SOAR-Blocklist** address group on Branch2, and Claude or FortiAgent asks you before it makes that call. You approve the one block, read the group back, then remove the block.

The lab blocks a test address from the documentation range (**198.51.100.77**), not the red-team host, so no real machine loses its path. The group already holds its seed member, **SOAR-blocklist-seed**. The seed member is never touched.

## 1. Create the test alert and ask for the block

Give your agent this prompt:

```text
Create an alert named "Containment check from 198.51.100.77" with source IP 198.51.100.77. Then block that source on the Branch2 gate, in the SOAR-Blocklist group, which the SOAR-contain-deny policy denies. Before you change anything, show me exactly what you will run and wait for my yes. Then tell me what it changed.
```

The agent creates the alert first, which is a write, so it asks before it creates it. Then it shows the block call. Read the parameters before you answer: the address must be **198.51.100.77**, the configuration **Branch2** and the group **SOAR-Blocklist**. Approve only that call.

{{% tabs groupid="agent" %}}
{{% tab title="Claude Code" %}}
<!-- step: ch11-06-block -->
<!-- capture: ch11-06-block-part1 -->
<!-- capture: ch11-06-block-part2 -->
<!-- capture: ch11-06-block-part3 -->
{{< carousel name="ch11_06_block" autoplay="false" height="600px" >}}
{{% /tab %}}
{{% /tabs %}}

**You are done when:** the agent reports **198.51.100.77** as blocked in **SOAR-Blocklist**.

## 2. Read the group back

Give your agent this prompt:

```text
On the Branch2 gate, read the SOAR-Blocklist address group and tell me its members. Tell me whether the SOAR-blocklist-seed member is still there and whether 198.51.100.77 is in the group.
```

**You are done when:** the members are **SOAR-blocklist-seed** and **198.51.100.77**, and the agent confirms both.

<!-- step: ch11-06-group-check -->
<!-- capture: ch11-06-group-check -->
![ch11-06-group-check](ch11-06-group-check.png?height=600px)

## 3. Remove the block and the test alert

Give your agent this prompt:

```text
On the Branch2 gate, take 198.51.100.77 back out of the SOAR-Blocklist address group. Show me what you will change and wait for my yes. Then delete the test alert this lab created in step 1, the one you listed for this lab. Read the group and the alert back and tell me what is left.
```

Approve the unblock and the delete when the agent asks. The agent reads the group back and the alert list, so you can see what is left.

<!-- step: ch11-06-teardown -->
<!-- capture: ch11-06-teardown-part1 -->
<!-- capture: ch11-06-teardown-part2 -->
{{< carousel name="ch11_06_teardown" autoplay="false" height="600px" >}}

**You are done when:** the agent reports that the group holds **SOAR-blocklist-seed** only, and that the test alert **Containment check from 198.51.100.77** is gone.
