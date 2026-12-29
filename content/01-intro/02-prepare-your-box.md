---
title: Prepare Your Box
linkTitle: Prepare Your Box
weight: 30
description: "One command puts the lab settings and alerts on your FortiSOAR box before you start."
---

The labs work on settings and alerts that you do not build yourself. One script puts them on your box. On FortiSOAR, do [Install the Agentic Assistant](../03-install-the-assistant/) first. Run every command on this page on your own computer, not on the FortiSOAR box. Your computer needs Python 3.11 or later, and you need an administrator login to your box.

1. Get the workshop files and install the toolkit (it brings the pyfsr library the script uses):

   ```bash
   git clone https://github.com/ftnt-dspille/fsr-agentic-workshop.git
   cd fsr-agentic-workshop
   python3 -m venv .venv && source .venv/bin/activate
   pip install "fsr-agentic-toolkit==0.4.41" "pyfsr>=0.38.12"
   ```

2. Register your box with pyfsr. It asks for the URL and how you sign in, checks that the login works, and only then saves it under the name `lab`:

   ```bash
   pyfsr instances add lab
   ```

The questions differ by box:

{{% tabs groupid="box" %}}
{{% tab title="FortiSOAR" %}}
Answer the questions with your box URL and an administrator login: answer **n** to the API-key question, then give your login id and password. Answer **n** to the certificate question only if your box uses a self-signed certificate.

<!-- step: fsa01-02-instances-add -->
<!-- capture: fsa01-02-instances-add -->
![The pyfsr instances add lab prompts: the box URL, the API-key answer n, the login id, the password typed without echo, the certificate answer, and the saved result](fsa01-02-instances-add.png?height=600px)
{{% /tab %}}
{{% tab title="FortiSOC" %}}
FortiSOC signs in with an API key. Create one first:

1. In FortiSOC, click the **Settings** (gear) icon. Under **Security Management**, open **Access Keys**, then the **API Key** tab, and click **Add**.

   ![FortiSOC Access Keys page, API Key tab, Add button](fsoc-api-key-list.png?width=518px)

2. Give the key a **Name** and a **Valid Till** in days. Under **Teams**, check **SOC Team**. Under **Roles**, check **Full Admin**, because the lab setup changes box settings. Click **Save**.

   ![New API Key form with SOC Team and Full Admin checked](fsoc-api-key-form.png?width=700px)

3. Click **Copy API Key** in the popup. FortiSOC never shows the key again.

   ![API Key popup with the Copy API Key button](fsoc-api-key-popup.png?width=612px)

Then run `pyfsr instances add lab`, give your FortiSOC URL, answer **y** to the API-key question, and paste the key.
{{% /tab %}}
{{% /tabs %}}

The password or key is typed without echo and is not stored in your shell history. pyfsr keeps it in `~/.pyfsr/lab.env`, readable only by you, and every later chapter uses the name `lab`. If the login fails, nothing is saved: run the command again.

3. Set up the lab settings and alerts:

   ```bash
   python3 tools/lab_setup.py --instance lab prepare
   ```

   It is safe to run again: it skips anything that already exists.

**You are done when** it prints **demo alerts: 6/6 present**, **chapter 3 alerts: 3/3 present**, **custom code execution: on** and **code-snippet configuration: present**.

To start over later, `python3 tools/reset_lab.py --instance lab` removes everything the labs create (it asks you to type `RESET`). Then run `prepare` again.
