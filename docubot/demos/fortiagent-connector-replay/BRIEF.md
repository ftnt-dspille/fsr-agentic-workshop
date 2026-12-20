# Demo brief: fortiagent-connector-replay

Request: record a demo of fortiagent-connector-replay from /Users/dylanspille/PycharmProjects/TEC/fsr-agentic-workshop/docubot/09-connectors/fortiagent-chat-proof.spec.ts on device none. Spec: ../fsr-agentic-workshop/docubot/demos/fortiagent-connector-replay/fortiagent-connector-replay.demo.ts.
Target: a polished MP4 on preview.lab in about 30-45 minutes, with no fix rounds, inside the length the request asks for
(`targetS` in the spec, for example [60, 90]).
Kit: docubot (`~/PycharmProjects/TEC/docubot`). Rules: `skills/RULES.md`. Demo how-to: `skills/docubot-demo/SKILL.md`.

Follow the steps in order. Do not skip the preflight: a missing page or pack found after recording costs a full run.

## 1. Turn the source into features

Scaffold first if it does not exist yet: `make demo-new ...` (SKILL step 1) writes the spec skeleton and this brief. Then fill in
the spec's steps from FEATURES. A demo that is scaffolded after mapping the pages has to re-check its preflight.

Read SOURCE (a URL or a file). Write FEATURES as a numbered list: one line per feature the demo will show, each with the
page it lives on and the screen that proves it. Keep 5 to 9 features, and enough that the MP4 lands inside `targetS` (a step
runs about 8 to 12 s, so 60-90 s is 6-9 steps). Do not invent a feature the source does not state.

## 1b. Storyboard, then the critic (before any recording)

`make demo-storyboard DEMO=../fsr-agentic-workshop/docubot/demos/fortiagent-connector-replay/fortiagent-connector-replay.demo.ts` writes `.docubot/demo/fortiagent-connector-replay/storyboard.md` from the spec and this brief. Spawn a reviewer
subagent with `templates/demo/critic.md` and the paths of the storyboard, the spec, this brief and the source. It returns
`VERDICT: pass|fail` with its changes. Apply the changes to the spec, regenerate, and get a pass:
`make demo-storyboard DEMO=../fsr-agentic-workshop/docubot/demos/fortiagent-connector-replay/fortiagent-connector-replay.demo.ts VERDICT=pass NOTES="..."`. Recording (make demo, make demo-step) refuses without that pass.
A fail with changes is a fix to the spec, never a reason to record anyway. Do not skip the critic for a short demo.
Review integrity: after a verdict, any edit to this brief (narrowing a feature, dropping a known gap, cutting a claim) or to a caption
or claim makes the run UNREVIEWED. Narrowing an item after a critic verdict needs a new critic round before the next publish.

## 2. Preflight on the device, before any spec

For each feature, check on the live device (read only, nothing changes):
- The page is reachable: `docubot_snapshot` or `docubot_session_look` on the device (`docubot_devices` lists the device's known pages).
- The required pack, module, connector or feature is installed and enabled (a page that says "not installed" is a miss).
- The data the page needs is present: the records, tags, cases or assets the steps will open (name the ids you will use).

Device lookup: `docubot_devices` and `docubot_driver_methods` return very large lists (tens of thousands of characters). Save the
output and grep it for the device or method name instead of reading it whole. A doc set is named by its alias in the alias list
or by its path (for example `tours/fortisoar`); `docubot_doctor` says "not an alias" for anything else. A doctor "Clearing Cache"
503 on a box is transient: wait and rerun the doctor once before calling the device down.

Collect every miss into ONE question with AskUserQuestion: each missing item as an option with the recommended choice first
(for example "Install the pack now / Use a record that exists / Drop this feature"). Ask once. Do not ask about passed checks.
Do not install, create, enable or change anything on the device yourself unless the user asked for that exact change.

## 3. Map each page once

Use the session tools (`docubot_session_open`, `_look`, `_go`, `_act`, `_call`) to reach each page. Write down the call
that reaches it and the text that proves it rendered. Where the product driver cannot reach a page, add a driver method
(the driver's own file under src/products/<product>/, ending on a visible condition). A spec never touches a selector.

## 4. Write the spec with the polish defaults

Start from the skeleton (`../fsr-agentic-workshop/docubot/demos/fortiagent-connector-replay/fortiagent-connector-replay.demo.ts`). Fill it in:
- One step per feature. Caption: one sentence, at most 90 characters, true on the settled screen.
- `run` calls a driver method; `until` is text shown, text gone, or a driver ready wait; `claims` lists what the caption asserts.
- Transitions: leave the default `fade`. Use `transition: 'live'` only for a scroll or a drawer where the motion is the point.
- Annotations: `show.box` on one small element (a label, a value, a badge). Never a row or a panel: the gate refuses over 25% of the frame.
- Set `spinners` (or the driver's `spinners`) to the product's loading overlay selectors so a settling step cannot keep a spinner.
- Intro and outro: one line each, no hosts, addresses, dates or secrets.
- Run `make demo DEMO=../fsr-agentic-workshop/docubot/demos/fortiagent-connector-replay/fortiagent-connector-replay.demo.ts LINT=1` until it is clean.

## 5. Record, then gate

1. `make demo DEMO=../fsr-agentic-workshop/docubot/demos/fortiagent-connector-replay/fortiagent-connector-replay.demo.ts`: records every step, assembles, runs the QA gates (a hard jump, a blank or spinner hold, an oversized
   annotation, a hold shorter than the reading time, a claim not on screen). The run prints each step's status (run.json).
2. A step that fails is retaken alone: `make demo DEMO=../fsr-agentic-workshop/docubot/demos/fortiagent-connector-replay/fortiagent-connector-replay.demo.ts ONLY=<step>`. Never rerun the whole demo to fix one step.
   A transient failure (a timeout) is already retaken once by the run itself; a second failure is a real fault: read its error.txt
   under `.docubot/demo/<id>/_failed/`, fix the cause on the live page, and retake only that step (plus any later step that never ran).
3. A QA finding names the step, the time and the fix. Apply the fix, then `make demo ... ASSEMBLE=1` for a caption change, or retake
   the step for a picture change. Then `make demo-qa OUT=<bundle dir>` must print QA pass.
4. Length: a short MP4 is refused (QA gate f: the seconds to add, and the proposal to deepen existing steps first). Every feature gets a beat beyond opening it (a scroll, a tab, an expand); deepen before adding a feature. Record only
   those (`ONLY=`), re-assemble, and check the length again. Never stretch a caption or a hold to fill time.
5. Use the step studio for a failing step: `make demo-step DEMO=../fsr-agentic-workshop/docubot/demos/fortiagent-connector-replay/fortiagent-connector-replay.demo.ts STEP=<id>` records that step alone on the kept window, in
   seconds, and writes `.docubot/demo/fortiagent-connector-replay/<id>/review.png`. Read that one picture, fix the cause, run it again. A step that
   is still refused after its retake budget (3) is DROPPED: the run goes on with the others and run.json says why. Put the
   dropped step's fix into the report; retake it with `ONLY=<id>`.
6. Look at two or three frames (the poster and the settled frame of the slowest step). A picture that is wrong is a fault, not a
   wording problem: retake.

## 6. Publish once

1. Copy the bundle folder to svc-01 (the Mac copies to the host it reads from; no relay through the Mac between servers).
2. `ssh lab publish-preview docubot <bundle dir> --task "Voiceless demo: fortiagent-connector-replay" --status pass --goal "Each caption is true on screen" --check "what=<id>.mp4,<id>-poster.png"`
   `--status partial` needs at least one `--unverified "..."` (for example a runtime short of the 60-90 s target, or a feature dropped).
   Run it on the Mac with the wrapper if this session is on the Mac: `publish-preview docubot <bundle dir> --task ... --status pass`.
3. Report once: the review URL, the MP4 first, the run's step statuses, and the timing (preflight to publish). Nothing else.

## Done means

- Every feature in FEATURES is a step, or was dropped with the user's answer.
- `make demo` ends with G5 pass and `make demo-qa` prints QA pass.
- The MP4 is on preview.lab with its URL reported.
- The MP4 length is inside `targetS` (no LENGTH warning in the QA report).
- Tracked files carry placeholders only (no tenant URL, address or secret).
