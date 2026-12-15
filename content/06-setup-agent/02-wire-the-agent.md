---
title: Wire the Agent to FortiSOAR
linkTitle: Wire the Agent
weight: 20
tags: ["copilot"]
description: "Install the FortiSOAR toolkit, add it to your agent as an MCP server, and check that the agent can reach FortiSOAR."
---

Your agent connects to FortiSOAR through the fsr-agentic-toolkit MCP server. The server signs in with the box you registered with `pyfsr instances add lab` in chapter 1, so no agent config on this page holds a URL, a login or a key.

## 1. Install the toolkit

<!-- step: fsa06-02-install-tooling manual: installs tooling on the learner workstation, not on the box -->

You need Python 3.11 or later. If you did chapter 1 on this machine, the toolkit is already in the workshop's `.venv`: activate it (`source .venv/bin/activate`) and go to section 2. Otherwise make a virtual environment first, because many systems refuse a `pip install` outside one:

```bash
python3 -m venv .venv && source .venv/bin/activate
pip install "fsr-agentic-toolkit==0.4.41" "pyfsr>=0.38.12"
```

## 2. Check the box registration

Check that pyfsr still reaches the box you registered in chapter 1:

```bash
pyfsr instances check lab
```

<!-- step: fsa06-02-instances-check -->
<!-- capture: fsa06-02-instances-check -->
![fsa06-02-instances-check](fsa06-02-instances-check.png)

The **status** column should read **ok**, with your box version. If you skipped chapter 1, or this is another machine, register the box first with `pyfsr instances add lab` (see [Prepare Your Box](../01-intro/02-prepare-your-box.html)). The first box you add is the default, and the MCP server signs in to the default box.

## 3. Add the toolkit and the skills to your agent

From the lab folder, with the toolkit's virtual environment active, run:

```bash
fsr-agentic-toolkit install
```

<!-- step: fsa06-05-install -->
<!-- capture: fsa06-05-install -->
![fsa06-05-install](fsa06-05-install.png)

It finds every supported agent on this machine. For each one, it adds FortiSOAR to that agent's own settings and installs the toolkit's skills ([the full list](../13-reference/03-tools-and-skills.html)): short guides that steer the agent through the right tools in the right order. There's nothing to copy or edit. No URL, login or key goes into any agent's settings, because the toolkit reads your box from pyfsr. Settings you already have are kept, and a file it changes is first copied to `<file>.bak`.

To set up just one agent, name it, for example `fsr-agentic-toolkit install --client copilot`. Run the command again after a toolkit upgrade: anything already right is reported as **unchanged**.

Then check that your agent sees the server:

{{% tabs groupid="agent" %}}
{{% tab title="FortiAgent" %}}
Have FortiAgent running when you run `install`: it adds the **fortisoar** server and the skills to the app. Open a **New chat**. In **Settings > MCP servers**, the `fortisoar` row shows a green dot when it is connected; hover over a dot that is not green for the reason. **Skills** in the sidebar lists the skills.

<!-- step: fsa06-16-fortiagent-mcp-list -->
<!-- capture: fsa06-16-fortiagent-mcp-list -->
![fsa06-16-fortiagent-mcp-list](fsa06-16-fortiagent-mcp-list.png?height=600px)

If there is no `fortisoar` row (FortiAgent was closed when you ran `install`), add it by hand: in **Settings > MCP servers**, click **Add server**, name it `fortisoar`, set the command to the `fsr-agentic-toolkit` program in your virtual environment (`which fsr-agentic-toolkit` prints its path) and the argument to `mcp`.

<!-- step: fsa06-15-fortiagent-add-mcp-form -->
<!-- capture: fsa06-15-fortiagent-add-mcp-form -->
![fsa06-15-fortiagent-add-mcp-form](fsa06-15-fortiagent-add-mcp-form.png?height=600px)

Then click **Skills** in the sidebar and search for `FortiSOAR`. The toolkit's skills are listed, such as **playbook-authoring** and **debug-and-repair**. FortiAgent uses them by itself when a task fits.

<!-- step: fsa06-16b-fortiagent-skills -->
<!-- capture: fsa06-16b-fortiagent-skills -->
![fsa06-16b-fortiagent-skills](fsa06-16b-fortiagent-skills.png?height=600px)

For the status dots and reloading, see the **MCP Servers** chapter of the FortiAgent workshop.
{{% /tab %}}
{{% tab title="Claude Code" %}}
`install` writes `.mcp.json` and `.claude/skills` in the lab folder.

1. Run `claude mcp list`. **fortisoar** shows as **Pending approval** until you approve it.

   <!-- step: fsa06-03-claude-mcp-list -->
   <!-- capture: fsa06-03-claude-mcp-list -->
   ![fsa06-03-claude-mcp-list](fsa06-03-claude-mcp-list.png)

2. Start `claude` in the lab folder and approve the **fortisoar** server when asked.
3. Type `/mcp`. **fortisoar** shows as connected, with its tools.

<!-- step: fsa06-03-agent-init -->
<!-- capture: fsa06-03-agent-init -->
![fsa06-03-agent-init](fsa06-03-agent-init.png)

{{% /tab %}}
{{% tab title="Codex" %}}
`install` adds the server to `~/.codex/config.toml`, and the skills to `.agents/skills` with a pointer in `AGENTS.md`.

1. Run `codex mcp list`. The **fortisoar** row reads **enabled**.

<!-- step: fsa06-12-codex-mcp-list -->
<!-- capture: fsa06-12-codex-mcp-list -->
![fsa06-12-codex-mcp-list](fsa06-12-codex-mcp-list.png)

2. Start `codex` in the lab folder. If it shows an update prompt, press **Esc**; Enter there means "Update now".
3. Type `/mcp` and wait for **fortisoar: connected (N tools)**. Then type `/new`: Codex gives a chat the server's tools only when that chat starts.

   <!-- step: fsa06-12b-codex-mcp-connected -->
   <!-- capture: fsa06-12b-codex-mcp-connected -->
   ![fsa06-12b-codex-mcp-connected](fsa06-12b-codex-mcp-connected.png)

{{% /tab %}}
{{% tab title="Copilot" %}}
`install` adds the server to `~/.copilot/mcp-config.json`, and the skills to `.agents/skills` with a pointer in `AGENTS.md`.

Start `copilot` in the lab folder and type `/mcp`. **fortisoar** is listed next to the GitHub server Copilot ships with. Press **Esc** to close the list. `copilot skill list` shows the skills under **Project skills**.

<!-- step: fsa06-20-copilot-mcp-list -->
<!-- capture: fsa06-20-copilot-mcp-list -->
![fsa06-20-copilot-mcp-list](fsa06-20-copilot-mcp-list.png)

{{% /tab %}}
{{% tab title="OpenCode" %}}
`install` adds the server to `opencode.json` in the lab folder, and the skills to `.agents/skills` with a pointer in `AGENTS.md`.

Restart OpenCode in the lab folder and run `opencode mcp list`: **fortisoar** reads **connected**.
{{% /tab %}}
{{% /tabs %}}

## 4. First contact

<!-- step: fsa06-04-whoami-claude -->

Give your agent this prompt:

```text
In one short paragraph: who am I on this FortiSOAR box, and what can you help
me do here?
```

The agent calls whoami. It answers with your login id and the box version. whoami only reads, so nothing on the box changes. Every write that you allow later runs under this login, and the audit log records it under this login.

<!-- capture: fsa06-04-whoami-claude -->
![fsa06-04-whoami-claude](fsa06-04-whoami-claude.png)

Codex answers the same way. It shows the whoami call as it runs, then the answer:

<!-- step: fsa06-13-codex-whoami -->
<!-- capture: fsa06-13-codex-whoami -->
![fsa06-13-codex-whoami](fsa06-13-codex-whoami.png?height=600px)

In Copilot, every FortiSOAR tool asks first, reads included. whoami asks **Do you want to use this tool?** Choose **1. Yes**. Copilot then answers with your login:

<!-- step: fsa06-21-copilot-whoami -->
<!-- capture: fsa06-21-copilot-whoami -->
![fsa06-21-copilot-whoami](fsa06-21-copilot-whoami.png?height=600px)

In FortiAgent, open a **New chat** and ask in plain words:

```text
Who am I logged in as on FortiSOAR, and what version is the box?
```

FortiAgent picks the whoami tool on its own and answers with your login id and the box version. A tool that only reads runs with no approval card.

<!-- step: fsa06-17-fortiagent-whoami -->
<!-- capture: fsa06-17-fortiagent-whoami -->
![fsa06-17-fortiagent-whoami](fsa06-17-fortiagent-whoami.png?height=600px)

OpenCode works the same way:

<!-- step: fsa06-08-opencode-setup manual: runs a read-only whoami turn in OpenCode; spends tokens -->
<!-- capture: fsa06-08-opencode-setup -->
![fsa06-08-opencode-setup](fsa06-08-opencode-setup.png?height=600px)

Now give it real work. Give your agent this prompt:

```text
What came in overnight? Show me the newest few alerts, with one line on
what stands out about each.
```

The agent calls list_modules, reads the newest alerts, and gives a short summary. The agent now reads the box, and nothing has changed.

## Troubleshooting

| Symptom | Fix |
|---|---|
| The agent says it has no fortisoar tools | Run `fsr-agentic-toolkit install --client <your agent>` from the lab folder, then start the agent in that same folder. Run `/mcp` to check. |
| Tools are listed, but every call fails to connect | Your workstation cannot reach the box. Run `curl -k https://fortisoar.example.com` from the same machine. |
| whoami answers with a different box or login | The server signs in to the default pyfsr box. Run `pyfsr instances list`: the default is marked `*`. If `FSR_BASE_URL` is set in the shell that starts your agent, it wins over pyfsr, so unset it. |
| Copilot answers without calling any fortisoar tool | The server is not loaded. Run `/mcp` in Copilot: if **fortisoar** is missing, run `fsr-agentic-toolkit install --client copilot` and restart `copilot`. |
| Codex says the fortisoar tools are not available | Codex started the chat before the server connected. Type `/mcp` and wait for **fortisoar: connected**. Then type `/new` and ask again. |
