---
title: Ask Your First Question
linkTitle: Map the Box
weight: 40
description: "Ask the agent to describe the box without changing anything, then check its answer against the box."
fsa06_11_map_the_box:
  - image: fsa06-11-map-the-box-part1.png
    caption: "Part 1 of 2"
  - image: fsa06-11-map-the-box-part2.png
    caption: "Part 2 of 2"
---

A good first question changes nothing and shows that the agent can see the box. Ask the agent to map the box.

## 1. Ask

Give your agent this prompt:

```text
I just joined this team. Without changing anything, tell me what our
FortiSOAR has and what I can use today: the version, whether the AI features
are on, which integrations are set up and working, and anything that looks
broken. End with one line: the version, whether FortiAI is on, and how many
MCP servers are registered.
```

<!-- step: fsa06-11-map-the-box -->

<!-- capture: fsa06-11-map-the-box-part1 -->
![fsa06-11-map-the-box-part1](fsa06-11-map-the-box-part1.png?height=600px)

<!-- capture: fsa06-11-map-the-box-part2 -->
![fsa06-11-map-the-box-part2](fsa06-11-map-the-box-part2.png)

{{< carousel name="fsa06_11_map_the_box" autoplay="false" height="600px" >}}

The agent calls survey_box first. That one call returns the version, the FortiAI state, the MCP servers and the configured connectors. The agent then checks each connector's health and lists the modules. Every claim in the answer should point to one of those results.

## 2. You are done when

- The version and the FortiAI state match **Settings** > **System** on the box.
- Each "looks wrong" item names the tool result behind it, such as a health check that returned **Disconnected**.
- The agent asked for no approvals. Nothing on the box changed.
