---
title: Connectors
linkTitle: 9. Connectors
weight: 90
description: "Part 2: use connectors so the agent and playbooks can reach external products from FortiSOAR."
---

This chapter shows how the agent finds, installs, configures and builds connectors. Connectors give the agent and your playbooks a way into external products.

{{% children %}}

## Built with AI

These connectors were built with AI. Each one is on soarshelf, where you can install it.

### ThreatLocker

Search computers and the action log, decide elevation and permit approvals, and manage maintenance windows and agent versions. Authenticates with a static API token or OAuth 2.0. The package also ships an ingestion chain that turns action-log rows into findings.

[ThreatLocker on soarshelf](https://soarshelf.cse-fortisoar.com/items/threatlocker)

### CrowdStrike Falcon Guardian

Query the AI agent inventory, per-invocation activity and agentic graph of Falcon Guardian, and ingest its detections as alerts on a schedule.

[CrowdStrike Falcon Guardian on soarshelf](https://soarshelf.cse-fortisoar.com/items/crowdstrike-guardian)

### Fortinet FortiEDR v2

A rebuilt FortiEDR connector. Its ingestion counts events before it fetches them, so windows are never missed or duplicated, and it adds the full collector lifecycle: isolate, release, move, delete and uninstall.

[Fortinet FortiEDR v2 on soarshelf](https://soarshelf.cse-fortisoar.com/items/fortinet-fortiedr-v2)
