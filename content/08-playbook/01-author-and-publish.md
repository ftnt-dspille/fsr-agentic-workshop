---
title: Author and Publish a Playbook
linkTitle: Author + Publish
weight: 10
description: "The agent writes playbook YAML, compiles it offline, and publishes it to the box."
fsa08_02_publish_playbook:
  - image: fsa08-02-publish-playbook-part1.png
    caption: "Part 1 of 2"
  - image: fsa08-02-publish-playbook-part2.png
    caption: "Part 2 of 2"
---

A playbook is automation that runs on its own, every time, without you or an agent. Here you describe one in plain words: every new suspicious-login alert gets a note added to its description. The agent writes the playbook, checks it for mistakes on your laptop, and only then puts it on the box.

You do not need to know the playbook format. The toolkit carries it, and the agent reads it when it needs to.

## 1. Ask the agent

Give your agent this prompt:

```text
I want every new alert whose name starts with "Suspicious login" to get a line
added to the end of its description: "Triaged automatically by the Tag New
Alerts playbook". Keep the text that is already there. Make it a playbook
called "Tag New Alerts" in a collection called "SOC Automation". Show me what
you will build and check it for mistakes, but do not put it on the box yet.
```

<!-- step: fsa08-01-compile-yaml -->

{{% tabs groupid="agent" %}}
{{% tab title="FortiAgent" %}}
Send the same prompt in FortiAgent. Compiling runs on your laptop and changes nothing on the box.

<!-- step: fsa08-01-compile-yaml-fortiagent -->
<!-- capture: fsa08-01-compile-yaml-fortiagent -->
![fsa08-01-compile-yaml-fortiagent](fsa08-01-compile-yaml-fortiagent.png?height=600px)

{{% /tab %}}
{{% tab title="Claude Code" %}}
<!-- capture: fsa08-01-compile-yaml-part1 -->
![fsa08-01-compile-yaml-part1](fsa08-01-compile-yaml-part1.png?height=600px)

<!-- capture: fsa08-01-compile-yaml-part2 -->
![fsa08-01-compile-yaml-part2](fsa08-01-compile-yaml-part2.png?height=600px)

{{% /tab %}}
{{% /tabs %}}

The agent shows you the playbook it wrote: a trigger that fires when an alert is created, a step that updates the alert, and an end. It checks it with the toolkit's compiler, which runs on your laptop and changes nothing on the box.

{{% expand "What the playbook looks like (you do not type this)" %}}
```yaml
collection: SOC Automation
visible: true
playbooks:
  - name: Tag New Alerts
    steps:
      - name: On Alert Created
        type: start_on_create
        module: alerts
        when:
          logic: AND
          filters:
            - field: name
              op: like
              value: "Suspicious login%"
        next: Tag Alert
      - name: Tag Alert
        type: update_record
        module: alerts
        record: "{{ vars.input.records[0]['@id'] }}"
        fields:
          description: "{{ vars.input.records[0].description | default('', true) }} Triaged automatically by the Tag New Alerts playbook"
        next: Done
      - name: Done
        type: end
```

Your agent's step names may differ. That is fine: the names are labels on the canvas.
{{% /expand %}}

**You are done when:** the agent says the check passed and shows you the playbook. Nothing on the box changed yet. If the check finds mistakes, the agent fixes them and checks again by itself.

## 2. Publish

Give your agent this prompt:

```text
That looks right. Put it on the box and check that it is switched on.
```

<!-- step: fsa08-02-publish-playbook -->

{{% tabs groupid="agent" %}}
{{% tab title="FortiAgent" %}}
Send the second prompt in the same FortiAgent chat. FortiAgent asks with an approval card before it publishes. Click **Allow once**, never **Always**.

<!-- step: fsa08-02-publish-playbook-fortiagent -->
<!-- capture: fsa08-02-publish-playbook-fortiagent -->
![fsa08-02-publish-playbook-fortiagent](fsa08-02-publish-playbook-fortiagent.png?height=600px)

{{% /tab %}}
{{% tab title="Claude Code" %}}
<!-- capture: fsa08-02-publish-playbook-part1 -->
![fsa08-02-publish-playbook-part1](fsa08-02-publish-playbook-part1.png?height=600px)

<!-- capture: fsa08-02-publish-playbook-part2 -->
![fsa08-02-publish-playbook-part2](fsa08-02-publish-playbook-part2.png)

{{< carousel name="fsa08_02_publish_playbook" autoplay="false" height="600px" >}}
{{% /tab %}}
{{% /tabs %}}

**Check it in FortiSOAR:** open **Playbooks** in the left navigation. Open the "SOC Automation" collection, then "Tag New Alerts". The canvas shows three steps, starting with the on-create trigger.

<!-- capture: fsa08-02-publish-playbook-canvas -->
![fsa08-02-publish-playbook-canvas](fsa08-02-publish-playbook-canvas.png?height=600px)

This page built the playbook with your coding agent, writing YAML outside
FortiSOAR. The **Agentic Assistant** builds from the inside: on the Playbook
Designer, the same launcher you met in chapter 3 compiles a plain-English
request into steps, shows you the plan, and puts it on your canvas -- you
still click **Apply** and publish it yourself. That flow is page 6, "Build
With the Assistant".

## Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| Agent guesses the YAML shape or reaches for outside docs | It skipped the toolkit's own reference | Tell it to read the playbook_yaml_reference tool first |
| Compile error **no_trigger** | The playbook has no start_on_create step | The YAML needs exactly one trigger step per playbook |
| Compile or publish reports a missing Python package | The toolkit is not fully installed where the MCP server runs | Reinstall `fsr-agentic-toolkit==0.4.27` there, then restart the agent |
| Playbook exists but shows inactive | Publish did not activate it | Ask the agent to check it and activate it |
