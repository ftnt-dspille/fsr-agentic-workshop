---
title: Create a Login
linkTitle: Login
weight: 10
description: "Create the FortiSOAR user login that your agent signs in with."
---

The agent signs in to FortiSOAR with its own user login. Its actions then show in the audit log under that login. You can also disable the login without touching your own account.

{{% tabs groupid="box" %}}
{{% tab title="FortiSOAR" %}}
### 1. Create the user

<!-- step: fsa06-01-create-user manual: creates a user in the UI -->

1. Log in to your FortiSOAR instance at `https://fortisoar.example.com`.
2. Open **System** > **Identity & Access Management** > **Users**.
3. Click **Add**. Enter a login id, such as `agentlab`, and a password.
4. Assign the **Full App Permissions** role and the three roles in section 2. Click **Save**. Write down the login id and password.

   <!-- step: fsa06-01b-user-roles -->
   <!-- capture: fsa06-01b-user-roles -->
   ![fsa06-01b-user-roles](fsa06-01b-user-roles.png?height=600px)

<!-- capture: fsa06-01-create-user -->
![fsa06-01-create-user](fsa06-01-create-user.png?height=600px)

{{% notice warning %}}
Treat the password like any credential. It goes into your agent's MCP configuration and nowhere else: not into a git repo, not into a prompt, and not into a chat that you might share.
{{% /notice %}}

### 2. Add the administrator roles

Chapter 7 creates a module, chapter 8 publishes a playbook, and chapter 9 installs a connector. **Full App Permissions** does not cover these on its own. Add these three roles as well:

| Role | Needed for |
|---|---|
| Application Administrator | Module schema and connectors |
| Security Administrator | Roles and access |
| Playbook Administrator | Playbook publish |

Or use any role that can manage modules, connectors and playbooks. In production, give the login only the rights it needs.

The login now appears in the **Users** list with its roles.
{{% /tab %}}
{{% tab title="FortiSOC" %}}
FortiSOC users sign in through FortiCloud, so there is no local user with a password to create. The agent signs in
with an API key of its own instead. Its actions show in the audit log under the key's name, and you can revoke the key
without touching your own access.

1. Create the key the same way as in [Prepare Your Box](../../01-intro/02-prepare-your-box/): **Settings** >
   **Security Management** > **Access Keys** > **API Key** > **Add**.
2. Name it `agentlab`. Under **Teams**, check **SOC Team**. Under **Roles**, check **Full Admin**: FortiSOC has no
   separate Application, Security or Playbook Administrator roles, and the later chapters change modules, playbooks
   and connectors. Click **Save**, then **Copy API Key**. FortiSOC never shows the key again.

   <!-- step: fsa06-30-fsoc-api-key -->
   <!-- capture: fsa06-30-fsoc-api-key -->
   ![fsa06-30-fsoc-api-key](fsa06-30-fsoc-api-key.png?height=600px)

3. Register the key with pyfsr as the box your agent signs in to:

   ```bash
   pyfsr instances add agentlab --auth api-key --default
   ```

   It asks for your FortiSOC URL and the key, checks that the key works, and only then saves it. `--default` makes
   it the box the MCP server signs in to on the next page. The `lab` entry from chapter 1 stays, for the lab scripts.

{{% notice warning %}}
Treat the key like a password. It lives in pyfsr's own file, readable only by you, and nowhere else: not in a git repo,
not in a prompt, and not in a chat that you might share.
{{% /notice %}}
{{% /tab %}}
{{% /tabs %}}
