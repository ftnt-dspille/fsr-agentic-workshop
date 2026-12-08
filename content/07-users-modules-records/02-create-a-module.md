---
title: Create a Custom Module
linkTitle: Custom Module
weight: 20
description: "Have the agent design and publish a custom module with fields, a picklist and permissions."
---

When an alert names a host, the first questions are: whose is it, and how much does it matter? FortiSOAR can hold that list for you as a **custom module**, a new kind of record with the fields you choose. Here the agent builds a list of servers and network devices called **Device Inventory**. Later chapters check alerts against it.

A new module changes the box for everyone, so your agent asks you before it publishes it. It also gives your login permission to use the module and checks that it can add a record.

{{% notice info %}}
**On FortiSOC:** publishing a module restarts the tenant's application for everyone signed in to it, for a few minutes. On a shared tenant, agree a time first, or skip this page and page 3, which adds records to the module this page creates. Page 1 works without it.
{{% /notice %}}

{{% notice note %}}
Read the approval prompt before you approve it. It names the tool, provision_module, and the module it will publish. If the publish runs without a prompt, stop the agent and check your approval settings from chapter 6.
{{% /notice %}}

## 1. Ask the agent

Give your agent this prompt:

```text
I want to keep a list of our servers and network devices in FortiSOAR, so
we can check alerts against it. Make a new module called "Device Inventory"
(device_inventory) with these fields: hostname (required), ip_address, owner,
criticality (Critical, High, Medium or Low, from the Severity picklist) and
notes. Then add build-server-01 with criticality High, so I can see it works.
```

<!-- step: fsa07-02-create-module -->

{{% tabs groupid="agent" %}}
{{% tab title="FortiAgent" %}}
FortiAgent loads its **module-building** skill, shows you the plan, then asks with an approval card before provision_module publishes. Click **Allow once**, never **Always**. The same happens for the build-server-01 test record.

<!-- step: fsa07-02-create-module-fortiagent -->
<!-- capture: fsa07-02-create-module-fortiagent -->
![fsa07-02-create-module-fortiagent](fsa07-02-create-module-fortiagent.png?height=600px)

{{% /tab %}}
{{% tab title="Claude Code" %}}
<!-- capture: fsa07-02-create-module -->
![fsa07-02-create-module](fsa07-02-create-module.png?height=600px)

{{% /tab %}}
{{% /tabs %}}

The agent makes one workflow call, provision_module. The first call has no confirm, returns **confirmation_required** and changes nothing. The agent then shows you what will change. It calls again with `confirm: true`, and that call is the one your coding agent's approval prompt asks you about. Approve it. The workflow then does these steps in order:

1. **Create** the module with its fields. The module lands in staging.
2. **Check staging.** The workflow publishes only when your change is the only one staged. If other changes are staged, it stops and tells you.
3. **Publish** and wait for the migration to finish. For a few seconds after a publish, the box can reject record writes. The workflow retries, so you do not need to wait.
4. **Grant** the **Full App Permissions** role read, create, update and delete on **device_inventory**.
5. **Verify** that the login can read the module and create a record. The test record comes back in the result.

The agent can then call describe_module to show the five fields.

{{% notice warning %}}
The publish ships all staged schema changes on the box, not only yours. On a shared box, check with the other users before you say yes.
{{% /notice %}}

## 2. You are done when

- The workflow reports that the publish finished, and lists each step it checked.
- describe_module lists the five fields with the right types. The test record has hostname **build-server-01** and criticality **High**.
- The login can read device_inventory after the role grant.

**Check it in FortiSOAR:** the new module appears in the left navigation. Open it. The test record is there.

<!-- capture: fsa07-02-create-module-ui -->
![fsa07-02-create-module-ui](fsa07-02-create-module-ui.png?height=600px)

## Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| Record create returns 403 after publish | The role grant did not apply | Ask the agent to rerun the workflow and name the role. Or grant it in the UI: **Identity & Access Management** > **Roles** > **Full App Permissions**, with read, create, update and delete on the module. |
| Module is not visible after publish | The workflow stopped because other changes were staged | Read its report. Agree with the other users on the staged changes, then rerun it. |
| criticality arrives as plain text | The field was created as text, not as a picklist | Name the Severity picklist in the field spec. For a field that already exists, fix it in the UI under **Settings** > **Application Editor** > **Modules**. |
| Module not in the left nav | Browser cache | Hard-reload the FortiSOAR UI |
