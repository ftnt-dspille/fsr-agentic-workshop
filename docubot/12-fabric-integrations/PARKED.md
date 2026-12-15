# Chapter 11 spec: what is left

## The scan alert (ch11-01): the IPS alert, not the Recon handler

- ch11-01 relies on the FortiAnalyzer IPS alert "Internal intrusion Port.Scanning detected by IPS" (High), not the Recon
  handler's port-scan event. Act 1's policy 905 (BR2-RedTeam-Branch1) accepts the red-team scan, so the scan reaches the
  target and the Recon rule (which needs denied or timed-out probes) does not fire. Policy 905 is kept on purpose.
- The FortiSOAR faz-branch ingest only pulled medium alerts (its Configuration step, open_query severity='medium'). The
  IPS alert is High, so fabric-ext/files/soar_branch_faz.py `ensure_alert_severity` sets the filter to
  "severity=medium or severity=high" after the wizard (read, compare, write on drift). Revert: FAZ_BRANCH_OPEN_QUERY.
- The IPS event stays open on the FortiAnalyzer and each fire is added to it. The SOAR alert is therefore updated in
  place (same uuid, modifyDate moves), not replaced. ch11-01 reads the modifyDate change, not a new id. The FortiAnalyzer
  event status can only be Acknowledged from the GUI (POST /faz-webapp/p/alert/monitor/acknowledge/), which does not
  close the event, so no per-run reset exists.
- Fresh student pod: the first fire creates the FortiAnalyzer event and the SOAR alert. Docubot reruns land on the open
  event, which is why the check is an update check.
- The built-in Recon handler was restored to its stock rule set (its rule 12 window was changed by an earlier save and put back).
- pyfsr gap (data_ingest_wizard has no filter argument, no step-argument setter): fortisoar/scratch/pyfsr-gaps.md.

Every step passes live. Two chapter 02 pictures are not on the pages yet:

- `ch11-02-faz-evidence` (page 02, section 2) and `ch11-02-investigate` (section 3).

**Why:** the picture for section 2 has to show policy 905 letting the scan through before the block. FortiAnalyzer keeps
one event per scan source and device and keeps adding to it, and FortiSOAR raises one alert per event. The first scan of a
day, fired while the containment group is clean, makes the alert whose logs start with policy 905. Any block earlier in that
event's life puts policy 20 denies at the start of the same event, and the agent then (correctly) answers that no policy let
the scan through. The `faz-evidence` verify requires the answer to name 905 and fails otherwise.

**To capture them:** from a lab where the open Branch2 port-scan alert comes from a scan fired with the group clean, run
`make chapter T=<this repo> CH=12-fabric-integrations FROM=ch11-02-find-alert`. The three chapter 02 steps
share one chat, so they run together, starting at find-alert. Then copy the two pictures next to the page and add their
embeds back to `02-investigate-the-alert.md`.

**Other facts the next run should know:**

- Steps that need the block in place (`group-check`, `refire`, `denies`, `undo`) arrange it themselves, so they run alone.
- The agent reads the gate before it blocks, through either FortiGate connector. The steps allow any `get_`/`list_` read.
  A declined call used to hang the step for the full call budget; the helper now gives up on a decline after 20 seconds.
- Observe mode (`DOCUBOT_OBSERVE=1`) writes its breadcrumbs to `.docubot/last-run.log`, not to the terminal.
