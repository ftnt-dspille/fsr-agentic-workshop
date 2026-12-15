---
title: Prepare Your Box
linkTitle: Prepare Your Box
weight: 20
description: "Two steps put the lab settings and alerts on your FortiSOAR box before you start."
---

The labs work on settings and alerts that you do not build yourself. A script puts the settings on your box (a configured code-snippet connector, custom code execution, and the autonomy policy). Your own agent creates the nine lab alerts from a prompt on this page. Do both once, before chapter 2. Run every command on this page on your own computer (the one your coding agent runs on), not on the FortiSOAR box: the scripts reach the box over its API. Your computer needs Python 3.11 or later, and you need an administrator login to your box.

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

3. Set up the lab settings:

   ```bash
   python3 tools/lab_setup.py --instance lab prepare
   ```

   It is safe to run again: it skips anything that already exists. It ends with a check, which shows the alerts still missing at this point.

4. Create the lab alerts. Open your agent (FortiAgent, Claude or opencode) with your box connected, paste the prompt below as one message, and let it finish. It skips any alert that is already on the box, so it is safe to run again.

<!-- step: fsa01-02-alerts-prompt -->
```text
Create the lab alerts on my FortiSOAR box. Connect with the pyfsr instance named lab, or with the FortiSOAR tools you have connected to that box. Never print, copy or log my credentials.

Work in the alerts module. For each alert below, first search for an alert with exactly that name. If one exists, skip it and leave it exactly as it is. If none exists, create it with exactly the fields listed, and leave the status at its default, Open. Use the picklist values as written. If a picklist value is missing on the box, stop and tell me which one. Do not invent a value.

Create these nine alerts:

1. name: Suspicious PowerShell download cradle on FIN-WRKSTN-07
   type: Phishing
   severity: High
   source: EDR
   sourceIp: 203.0.113.24
   description: Encoded PowerShell spawned by a macro-enabled document reached out to a newly registered domain and staged a second-stage binary. Endpoint isolated pending triage.
2. name: Impossible-travel sign-in for j.okafor
   type: Concurrent Login
   severity: High
   source: Identity Provider
   sourceIp: 203.0.113.58
   description: Two successful sign-ins 40 minutes apart from cities 4,000 km apart. MFA satisfied on both. Session tokens not yet revoked.
3. name: Beaconing from web-server-01
   type: Malware
   severity: High
   source: Firewall
   sourceIp: 203.0.113.99
   description: Hourly HTTPS beacons from web-server-01 to 203.0.113.99 since 02:00 UTC. Regular interval, low data volume, destination in a feed-flagged command-and-control range.
4. name: Outbound beacon to known C2 range from 10-net host
   type: Malware
   severity: Medium
   source: Firewall
   sourceIp: 203.0.113.102
   description: Regular 60-second outbound connections to an address in a feed-flagged command-and-control range. Low data volume, consistent interval.
5. name: Mass file rename burst on the finance share
   type: Malware
   severity: Critical
   source: File Server
   sourceIp: 203.0.113.17
   description: Several thousand files on a single share renamed with a uniform extension inside two minutes, by one account. Possible ransomware staging.
6. name: Credential-stuffing spray against the VPN portal
   type: Brute Force Attempts
   severity: Low
   source: VPN
   sourceIp: 203.0.113.200
   description: High rate of failed logins across many usernames from a small set of addresses, no successes yet. Rate limiting engaged.
7. name: nightly backup push to backup-01
   type: Data Exfiltration
   severity: Low
   source: Firewall
   sourceIp: 203.0.113.80
   description: Scheduled outbound transfer from file-srv-02 to backup-01 at 01:30 UTC. Large volume, same destination as the last 30 nights.
   sourcedata: {"alert_type": "Data Exfiltration", "source_ip": "203.0.113.80", "destination_ip": "203.0.113.81", "destination_domain": "backup-01.corp.example", "bytes_transferred": 48318382080, "protocol": "HTTPS", "schedule": "daily 01:30 UTC", "change_ticket": "CHG-2041"}
8. name: C2 callback from dev-laptop-12
   type: Malware
   severity: High
   source: EDR
   sourceIp: 203.0.113.120
   description: Repeated outbound HTTPS connections to an address in a feed-flagged range, from a developer laptop.
   sourcedata: {"alert_type": "Malware", "source_ip": "203.0.113.120", "destination_ip": "203.0.113.121", "process_name": "updater.exe", "interval_seconds": 60, "bytes_per_session": 512}
9. name: C2 callback from dev-laptop-13
   type: Malware
   severity: High
   source: EDR
   sourceIp: 203.0.113.122
   description: Repeated outbound HTTPS connections to an address in a feed-flagged range, from a developer laptop. No raw event attached.

When you are done, list each alert name with "created" or "skipped". Then read back every alert you created and confirm its fields match the list. Do not change any alert that already existed.
```

5. Check the box:

   ```bash
   python3 tools/lab_setup.py --instance lab check
   ```

**You are done when** the check prints **demo alerts: 6/6 present**, **chapter 3 alerts: 3/3 present**, **custom code execution: on** and **code-snippet configuration: present**.

To start over later, `python3 tools/reset_lab.py --instance lab` removes everything the labs create (it asks you to type `RESET`). Then run `prepare` again and paste the prompt in step 4.
