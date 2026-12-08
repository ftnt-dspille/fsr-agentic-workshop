---
title: Build Your Own Connector
linkTitle: Build One
weight: 20
description: "Hand the agent a goal and it builds a working FortiSOAR connector: build, implement, install, run."
fsa09_03_scaffold_connector:
  - image: fsa09-03-scaffold-connector-part1.png
    caption: "Part 1 of 4"
  - image: fsa09-03-scaffold-connector-part2.png
    caption: "Part 2 of 4"
  - image: fsa09-03-scaffold-connector-part3.png
    caption: "Part 3 of 4"
  - image: fsa09-03-scaffold-connector-part4.png
    caption: "Part 4 of 4"
fsa09_05_run_own_connector_fortiagent:
  - image: fsa09-05-run-own-connector-fortiagent-part1.png
    caption: "Part 1 of 2"
  - image: fsa09-05-run-own-connector-fortiagent-part2.png
    caption: "Part 2 of 2"
fsa09_05_run_own_connector_joke:
  - image: fsa09-05-run-own-connector-joke-part1.png
    caption: "Part 1 of 4"
  - image: fsa09-05-run-own-connector-joke-part2.png
    caption: "Part 2 of 4"
  - image: fsa09-05-run-own-connector-joke-part3.png
    caption: "Part 3 of 4"
  - image: fsa09-05-run-own-connector-joke-part4.png
    caption: "Part 4 of 4"
---

You do not write the connector. You describe what it should do, and the agent builds it. The agent builds the connector folder with the toolkit, writes the operation code, installs the folder on the box in one call, and runs the new operation to prove it works.

The example is a connector that fetches a random dad joke. The same prompt pattern works for any API you can describe.

{{% notice note %}}
This lab writes code on your machine and installs it on the box. Run it in the lab working folder from chapter 6. Connector development at production depth (ingestion, output schemas, Content Hub publishing) is covered in the separate FortiSOAR Connectors workshop.
{{% /notice %}}

## 1. Scaffold and implement

Give your agent this prompt:

```text
Build me a small FortiSOAR connector called dad-joke that fetches a
random dad joke from icanhazdadjoke.com (ask the site for JSON). Give it a
get_joke action, and a setting named server for the site's address that both
the health check and get_joke use. Show me what you changed.
```

<!-- step: fsa09-03-scaffold-connector -->

{{% tabs groupid="agent" %}}
{{% tab title="FortiAgent" %}}
Send the prompt in a new FortiAgent chat, and send the next two prompts in the same chat. FortiAgent builds the connector in the chat's own scratch folder, and a new chat starts with an empty folder. Each shell command is its own approval card: approve the `pyfsr` commands and the writes inside `dad-joke`, and decline anything outside it.

<!-- step: fsa09-03-scaffold-connector-fortiagent -->
<!-- capture: fsa09-03-scaffold-connector-fortiagent -->
![fsa09-03-scaffold-connector-fortiagent](fsa09-03-scaffold-connector-fortiagent.png?height=600px)
{{% /tab %}}
{{% tab title="Claude Code" %}}
<!-- capture: fsa09-03-scaffold-connector-part1 -->
<!-- capture: fsa09-03-scaffold-connector-part2 -->
<!-- capture: fsa09-03-scaffold-connector-part3 -->
<!-- capture: fsa09-03-scaffold-connector-part4 -->
{{< carousel name="fsa09_03_scaffold_connector" autoplay="false" height="600px" >}}
{{% /tab %}}
{{% /tabs %}}

The scaffold is a working starting point with one server configuration field, one operation and a health check. The agent edits it instead of writing everything from scratch.

Review the diff. The operation name in `info.json` must match the one in `operations.py`.

## 2. Package and deploy

{{% notice info %}}
**On FortiSOC:** the agent signs in with an API key, and it uploads the connector the same way the UI's
**Upload Connector** button does, so the step works as written. A Content Hub install by name still needs a user
session. If you'd rather upload the file yourself, ask the agent to package only and tell you where the .tgz is,
then in the FortiSOC UI go to **Content Hub** > **Manage** > **Upload** > **Upload Connector**, click **Browse File**
and pick the .tgz.
{{% /notice %}}

<!-- step: fsa09-31-fsoc-upload -->
<!-- capture: fsa09-31-fsoc-upload -->
![fsa09-31-fsoc-upload](fsa09-31-fsoc-upload.png?height=600px)

Give your agent this prompt:

```text
Put it on the box, set the server to https://icanhazdadjoke.com, and check
that it is healthy. If an older copy is already installed, replace it.
```

<!-- step: fsa09-04-deploy-connector -->

{{% tabs groupid="agent" %}}
{{% tab title="FortiAgent" %}}
Send the prompt in the same FortiAgent chat. FortiAgent asks before the install and before it saves the configuration.

<!-- step: fsa09-04-deploy-connector-fortiagent -->
<!-- capture: fsa09-04-deploy-connector-fortiagent -->
![fsa09-04-deploy-connector-fortiagent](fsa09-04-deploy-connector-fortiagent.png?height=600px)
{{% /tab %}}
{{% tab title="Claude Code" %}}
<!-- capture: fsa09-04-deploy-connector -->
![fsa09-04-deploy-connector](fsa09-04-deploy-connector.png?height=600px)
{{% /tab %}}
{{% /tabs %}}

Installing a connector puts executable code on the appliance, so the call needs `confirm: true` and your coding agent's approval prompt asks you before it runs. Read the path in the prompt, then approve. The prompt appears again for each configuration the agent saves. The health check after the install shows whether the connector works.

## 3. Run it

Give your agent this prompt:

```text
Run the get_joke operation of dad-joke and show me the joke it
returned.
```

<!-- step: fsa09-05-run-own-connector -->

{{% tabs groupid="agent" %}}
{{% tab title="FortiAgent" %}}
Send the prompt in the same FortiAgent chat. Running an operation is a change card: approve it.

<!-- step: fsa09-05-run-own-connector-fortiagent -->
<!-- capture: fsa09-05-run-own-connector-fortiagent-part1 -->
<!-- capture: fsa09-05-run-own-connector-fortiagent-part2 -->
{{< carousel name="fsa09_05_run_own_connector_fortiagent" autoplay="false" height="600px" >}}
{{% /tab %}}
{{% tab title="Claude Code" %}}
<!-- capture: fsa09-05-run-own-connector-joke-part1 -->
<!-- capture: fsa09-05-run-own-connector-joke-part2 -->
<!-- capture: fsa09-05-run-own-connector-joke-part3 -->
<!-- capture: fsa09-05-run-own-connector-joke-part4 -->
{{< carousel name="fsa09_05_run_own_connector_joke" autoplay="false" height="600px" >}}
{{% /tab %}}
{{% /tabs %}}

**You are done when:** a joke comes back. The joke comes from code the agent wrote, which called a live external API from FortiSOAR's connector runtime.

**Check it in FortiSOAR:** open **Connectors**. Dad Joke v1.0.0 is listed as installed.

<!-- capture: fsa09-05-run-own-connector -->
![fsa09-05-run-own-connector](fsa09-05-run-own-connector.png?height=600px)

## What the agent did

These are the calls from a recorded run of the prompts above. Your agent's calls will differ, but the shape should match.

**Build and check.** It built a clean connector folder with `build_connector`, changed `info.json` and `operations.py` with its own edit tool, and ran `build_connector` again until it reported no problems.

```text
> build_connector {"directory": "dad-joke", "scaffold": {"ops": [{"operation": "get_joke"}]}}
> Edit dad-joke/info.json
> Edit dad-joke/operations.py
> build_connector {"directory": "dad-joke"}
```

**Install and configure.** It installed the folder in one call (the toolkit packs it), saved a configuration with the server address, and ran the health check. The health check reported **Available**.

```text
> install_connector {"path": "dad-joke", "confirm": true}
> setup_connector {"connector": "dad-joke", "fields": {"server": "https://icanhazdadjoke.com"}, "make_default": true}
> healthcheck_connector {"connector": "dad-joke"}
```


**Run it.** It called get_joke, and the operation returned a joke with status **Success**.

```text
> run_connector_operation {"connector": "dad-joke", "operation": "get_joke"}
```


## Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| **pyfsr: command not found** | The CLI is in a virtual environment the agent's shell does not see | `pip install "fsr-agentic-toolkit==0.4.21" "pyfsr>=0.38.6"` into the active environment |
| Package fails: missing required file | A core file was renamed or deleted | `info.json`, `connector.py`, `operations.py` and `requirements.txt` must all exist |
| Install succeeds, operation unknown | `info.json` and `operations.py` disagree | The operation name must match in both. Fix it and ask the agent to install the folder again |
| get_joke or the health check still runs the old code after a reinstall | The appliance's connector workers still serve the previous version | Wait a few minutes and run it again. The workers pick up the new code on their own |
| Healthcheck or get_joke times out | The box cannot reach icanhazdadjoke.com | The connector runs on the appliance, which needs outbound HTTPS to the API. On an air-gapped box, point the connector at a service the box can reach |
