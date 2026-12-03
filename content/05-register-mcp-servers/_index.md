---
title: Register MCP Servers
linkTitle: 5. Register MCP Servers
weight: 50
description: "Part 1: register external MCP servers with FortiSOAR so its agents can call out to them through a standard interface."
---

{{% notice info %}}
**On FortiSOC:** this Part 1 chapter needs FortiSOAR 8.0.1, and FortiSOC tenants do not run it yet. Go on to [chapter 6](../06-setup-agent/), which works on FortiSOC.
{{% /notice %}}

Here FortiSOAR is the caller. You register an outside MCP server (a public docs server, or one you run yourself) so FortiSOAR's own agents can discover its tools and call out to them, under the same safety rules as every other tool. This is the opposite direction from Part 2, where your laptop agent calls into FortiSOAR.

{{% children %}}
