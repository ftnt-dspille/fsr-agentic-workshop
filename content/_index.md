---
title: FortiSOC/FortiSOAR Agentic Operations Workshop
linkTitle: Agentic SOC Workshop
weight: 10
description: "Hands-on workshop on running FortiSOC and FortiSOAR with AI agents: how agents and MCP servers fit together, how to investigate alerts with an agent, and how to bottle a proven investigation into a playbook."
whatyoubuild:
  - image: 08-playbook/fsa08-02-publish-playbook-canvas.png
    caption: "Chapter 8: the agent writes and publishes a playbook"
  - image: 09-connectors/fsa09-07b-whois-configured.png
    caption: "Chapter 9: the agent installs and configures a connector, healthcheck Available"
  - image: 10-widgets-dashboards/fsa10-30-assemble-dashboard-dashboard.png
    caption: "Chapter 10: the agent builds and places dashboard widgets"
  - image: 06-setup-agent/fsa06-05-claude-approval.png
    caption: "Chapter 6: nothing is written until you approve it"
---

{{< home-hero >}}

## Workshop Overview

This workshop shows you how to put an AI agent to work on FortiSOC, Fortinet's SOC-as-a-service platform, and on
FortiSOAR, the platform it runs on. Everything you build here, from alert triage to playbooks, connectors and
dashboards, works the same on a FortiSOC tenant and on a FortiSOAR appliance.

## FortiSOC or FortiSOAR: what changes

| | On a FortiSOC tenant | On a FortiSOAR appliance |
|---|---|---|
| **Part 2 (your own coding agent)** | Fully supported | Fully supported |
| **How the agent signs in** | An API key you create in FortiSOC | A dedicated FortiSOAR user, or an API key |
| **Content Hub installs and connector uploads** | Done in the FortiSOC UI; each page says where | The agent does them |
| **Part 1 (built-in agentic AI, 8.0.1)** | Not yet: FortiSOC tenants do not run 8.0.1 | Supported on 8.0.1 or later |

Wherever a step differs on FortiSOC, the page says so in an **On FortiSOC:** note.

## How it works

The workshop puts an AI agent to work two ways: the agentic features that ship inside the product, and an external coding agent that drives FortiSOAR through the fsr-agentic-toolkit. Along the way an agent will investigate real alerts with cited verdicts, and you will turn the investigations that work into playbooks that run on their own.

![You give your coding agent a goal in plain English; it calls the fsr-agentic-toolkit MCP server, which works in FortiSOC or FortiSOAR over the REST API; you approve every write, and the evidence and verdicts come back to you](diagram-home-how-it-fits.png)

## What you will build

{{< carousel name="whatyoubuild" height="520px" >}}

## Two Tracks

The workshop has two parts that share one idea: an agent is only as useful as the guardrails and verification around it.

- **Part 1 - Out of the box (chapters 2-5):** the agentic AI capabilities that ship with FortiSOAR 8.0.1, driven from the FortiSOAR UI: the built-in investigation and insight agents, building your own FortiAI agent, and registering external MCP servers.
- **Part 2 - Do it yourself with the agentic toolkit (chapters 6-11):** point an external coding agent (Claude Code is the primary path; Codex and OpenCode also work) at FortiSOAR and have it automate real SOC work. The agent reaches the platform through the fsr-agentic-toolkit, whose ready-made workflows make a general coding agent competent on FortiSOAR (chapter 1 lists them). You will update alerts, create a module and its records, author and publish a playbook, explore and build connectors, have the agent build a dashboard widget, and run a full investigation that writes its findings back.

**Do chapter 1 first.** Then:
- **Part 1 is optional** and its chapters stand alone: take the ones that interest you.
- **Part 2 chapters are sequential** (6 then 7 then 8 then 9 then 11). Chapter 10 (widgets and dashboards) stands alone after chapter 6. Chapter 11 builds on the module from chapter 7, the playbook from chapter 8, and the connector from chapter 9, so do them in order.

## Before you start

**Duration:** 6-8 hours. **Difficulty:** intermediate. You do not need any prior experience with AI agents or MCP; chapter 1 teaches those. You do need to be comfortable moving around the FortiSOAR UI.

For **Part 1** (in the FortiSOAR UI):

- A FortiSOAR instance, **version 8.0.1 or later**, with an account that can create users, modules and playbooks. Use 8.0.1 rather than 8.0.0: it adds investigation traceability and improved agentic features that several labs rely on.
- AI features enabled on the instance and an LLM configured. Chapter 2 shows you how to confirm it.

For **Part 2** (on your own workstation), check each of these before chapter 6:

- A FortiSOC tenant, or a FortiSOAR instance (8.0.1 or later), reachable over the network from your workstation, and a FortiSOAR user login for the agent (you create a dedicated one in chapter 6).
- **Python 3.11 or later.** Check: `python3 --version`.
- **A coding agent.** Claude Code is the primary path: install it and sign in with an Anthropic account that has credits or a subscription (Part 2 makes real model calls). Check: `claude --version`. Codex or OpenCode also work if you prefer.
- **On FortiSOC?** You need a FortiSOC tenant and an account that can create API keys (Settings, Security Management,
  Access Keys). The table above lists what changes.
- Basic familiarity with FortiSOAR alerts, records and playbooks. New to these? The glossary in chapter 13 defines every term this workshop uses.

{{% children %}}
