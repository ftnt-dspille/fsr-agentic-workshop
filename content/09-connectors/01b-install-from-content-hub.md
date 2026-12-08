---
title: Install from the Content Hub
linkTitle: Install from Hub
weight: 15
description: "Have the agent pull a connector it does not yet have from the Content Hub, configure it, and prove it is healthy."
---

The last page ran a connector the box already had. Often the connector you need is in the **Content Hub** but not installed yet. In this page the agent installs it, configures it and runs a health check.

This page uses whois-rdap. It looks up domain and IP registration, and it needs no credentials. You can use any Content Hub connector the same way. Change the name in the prompts.

{{% notice info %}}
The lab image ships with whois-rdap already installed. The agent sees this and reports that the connector is already there instead of installing it. That is the expected result; go on to step 2. To watch a real install, pick a Content Hub connector the box does not have yet and change the name in the prompts.
{{% /notice %}}

{{% notice note %}}
Installing a connector puts executable code on the appliance. Your coding agent's approval prompt asks you before the install runs, and again before the configuration is saved. Read each prompt, then approve. Run this page in the lab working folder from chapter 6, and turn off the read-only guard first (the read-only row in chapter 7's troubleshooting table shows how).
{{% /notice %}}

{{% notice info %}}
**On FortiSOC:** the agent cannot install from the Content Hub. An install hands the caller's session to FortiSOC's
integration service, and the agent signs in with an API key, which has no session to hand over; the toolkit refuses
the call and says so. Install the connector yourself in the FortiSOC UI: open **Content Hub** > **Discover**, search for
`whois`, open **Whois RDAP** and click **Install** (a tick on its card means it is already installed). Then give the
agent the prompt in step 2: configuring and health-checking work with the API key.
{{% /notice %}}

<!-- step: fsa09-30-fsoc-hub-search -->
<!-- capture: fsa09-30-fsoc-hub-search -->
![fsa09-30-fsoc-hub-search](fsa09-30-fsoc-hub-search.png?height=600px)

## 1. Install

Give your agent this prompt:

```text
We want to look up who owns the domains in our phishing alerts. Install
the whois-rdap connector from the Content Hub. Tell me which version you are
about to install first, then install it and tell me whether it worked.
```

<!-- step: fsa09-06-install-from-hub -->

{{% tabs groupid="agent" %}}
{{% tab title="FortiAgent" %}}
FortiAgent says what it will install, then asks with an approval card before install_connector. Click **Allow once**, never **Always**.

<!-- step: fsa09-06-install-from-hub-fortiagent -->
<!-- capture: fsa09-06-install-from-hub-fortiagent -->
![fsa09-06-install-from-hub-fortiagent](fsa09-06-install-from-hub-fortiagent.png?height=600px)

{{% /tab %}}
{{% tab title="Claude Code" %}}
<!-- capture: fsa09-06-install-from-hub -->
![fsa09-06-install-from-hub](fsa09-06-install-from-hub.png?height=600px)

{{% /tab %}}
{{% /tabs %}}

The agent passes the connector's name, not a file path. The toolkit finds the name in the Content Hub and installs the latest version.

## 2. Configure and health-check

Give your agent this prompt:

```text
Set it up with a configuration named default and check that it works. If
it needs a login or key I have not given you, stop and tell me what it needs
instead of guessing.
```

<!-- step: fsa09-07-configure-and-health -->

{{% tabs groupid="agent" %}}
{{% tab title="FortiAgent" %}}
Send the second prompt in the same FortiAgent chat. FortiAgent asks before it saves the configuration. Click **Allow once**.

<!-- step: fsa09-07-configure-and-health-fortiagent -->
<!-- capture: fsa09-07-configure-and-health-fortiagent -->
![fsa09-07-configure-and-health-fortiagent](fsa09-07-configure-and-health-fortiagent.png?height=600px)

{{% /tab %}}
{{% tab title="Claude Code" %}}
<!-- capture: fsa09-07-configure-and-health -->
![fsa09-07-configure-and-health](fsa09-07-configure-and-health.png?height=600px)

{{% /tab %}}
{{% /tabs %}}

The agent reads the expected configuration, saves a default configuration, and runs the health check. A connector that needs credentials reports unhealthy until you give it valid ones. That is the correct result, not an agent failure.

**You are done when:** the agent names the connector and version it installed, shows the configuration fields, and reports the health result. The result is **Available**, or a list of the credentials it still needs.

**Check it in FortiSOAR:** open **Connectors**. The connector shows as installed, with its default configuration and health state.

<!-- capture: fsa09-07b-whois-configured -->
![fsa09-07b-whois-configured](fsa09-07b-whois-configured.png?height=600px)

## What the agent did

On a box where the connector is not yet installed, the agent's calls look like this. Your calls will differ, but the shape should match.

**Install.** It called install_connector by name, listed the connectors, then repeated the install with confirm set to true and listed them again.

```text
> install_connector {"name": "whois-rdap"}
> list_connectors {}
> install_connector {"name": "whois-rdap", "confirm": true}
> list_connectors {}
```


**Configure and health-check.** It read the expected configuration, which is empty because the connector takes no credentials. It saved an empty default configuration and ran the health check, which reported the connector as available.

```text
> default_connector_config {"connector": "whois-rdap"}
> upsert_connector_configuration {"connector": "whois-rdap", "name": "default", "config": {}, "default": true}
> healthcheck_connector {"connector": "whois-rdap"}
```


## Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| Install fails: connector not found | The name does not match a Content Hub entry | Ask the agent to list the Content Hub, or check the exact name in the UI |
| Install fails: already installed | The connector is already on the box | Skip to the configure step |
| Health check is unhealthy | The connector needs valid credentials or a reachable service | Give it valid configuration. A connector to an external API cannot be healthy without one |
| 403 on install | The login's role cannot manage connectors | Add the Application Administrator role to the login the agent uses (chapter 6) |
