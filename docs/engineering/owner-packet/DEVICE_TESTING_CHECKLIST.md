# KineLab device testing checklist (owner packet)

**Status: NOT RUN.** This is a procedure for checks people do by hand, prepared on 2026-12-12 on branch
`completion/kinelab-final`. No row below has been executed. Report a device or check you could not do as **NOT RUN**,
never as PASS (`docs/kinelab-anatomy/FORMAL-QUALIFICATION-PLAN.md:3`).

**T36 stays HOLD.** Passing every check here does not release anything. Release still needs the other open gates and
a dated written go/no-go from the owner (`docs/engineering/RELEASE_GATES.md:16`, `:34`;
`docs/kinelab-anatomy/IMPLEMENTATION-EXECUTION-LEDGER.md:118`).

Who this is for: the tester (DPT student) and the owner. No coding is needed. Each check gives numbered steps, what
counts as PASS or FAIL, and the evidence to save.

---

## 1. Why these checks exist

| Gate or task | What the repository says is still open | Source |
| --- | --- | --- |
| G5 (skeleton/muscle visualization in a real browser) | "Physical-device qualification and real admitted assets remain unqualified." | `docs/engineering/RELEASE_GATES.md:27` |
| G6 (camera, tracking, recording, replay) | "Still gated: live replay, physical-device qualification and formal record/seek/export qualification." | `docs/engineering/RELEASE_GATES.md:28` |
| G4–G6 summary | End-to-end qualification "with physical participants/devices and assistive technology remain open". Local synthetic evidence is not a release sign-off. | `docs/engineering/RELEASE_GATES.md:14` |
| G12 (owner go/no-go) | Open. Needs a dated written decision naming the artifact, cohort, window, rollback operator and abort criteria. | `docs/engineering/RELEASE_GATES.md:34` |
| H11 | "Physical-device and assistive-technology qualification", owned by devices and AT testers, for G5, G6 and T34. | `docs/engineering/COMPLETION_CHECKLIST.md:51` |
| T03 | Real SDK, models, device and network egress are not qualified. | `IMPLEMENTATION-EXECUTION-LEDGER.md:85`, `:128`; `docs/kinelab-anatomy/EXTERNAL-BLOCKERS.md:7` |
| T22 | Physical timings and device cleanup remain open. | `IMPLEMENTATION-EXECUTION-LEDGER.md:104`, `:147` |
| T33 | Combined inference/render and device gates remain open; combined beta stays disabled. | `IMPLEMENTATION-EXECUTION-LEDGER.md:115`, `:158` |
| T34 | No real browser/device or AT qualification yet. Acceptance: "No release if required device is untested or blocking regressions remain." | `IMPLEMENTATION-EXECUTION-LEDGER.md:116`, `:159` |

What already exists, so you are not repeating it:

- The T34 browser summary is **synthetic only**: fake camera tracks in Chrome `Chrome/158.0.8127.108` and Edge
  `Edg/158.0.4370.61`, with `formal_status` `OPEN` and scope "no actual camera, SDK, live-device or AT qualification"
  (`docs/kinelab-anatomy/t34-browser-summary.json:10`, `:38`, `:46`–`:48`). Those version strings are records from
  that synthetic run, not device results.
- `tools/kinelab-anatomy-offline/L09-browser/camera-lifecycle-witness.test.mjs` checks denial, flip and stop logic with
  fake tracks in Node (tests at `:206`, `:310`, `:322`, `:465`). It uses no browser, camera or device.
- `tools/kinelab-anatomy-offline/L04-budget/` holds software witnesses only. The stock parity CLI "establishes no
  latency, render FPS, heap, network/egress, or camera teardown result" (`L04-budget/stock-output-parity.md`, last
  paragraph). The paired timing comparator "does not ... run the paired device campaign"
  (`L04-budget/paired-metrics/README.md:17`). There is **no** physical-device workload receipt in the repository.
- The T01 desktop baseline has its own separately authorized procedure
  (`docs/kinelab-anatomy/t01-desktop.md:9`–`:22`). This checklist does not replace it.

---

## 2. Privacy rules (read before every session)

1. Use only **synthetic material or yourself / another consenting adult** in front of the camera. No patients, no
   patient data, no minors, no bystanders in frame.
2. **Never upload** a recording, export file, screenshot showing a face, or screen video to any website, chat, cloud
   drive or email. Hand evidence to the owner on the agreed local medium only.
3. Camera processing stays on the device. The Privacy tab says frames are not uploaded, and also that "The MediaPipe
   library does send anonymous performance and usage metrics to Google" (`apps/kinelab-motion/index.html:637`).
   Reviewing that network traffic is the T03 egress reviewer's job (`docs/engineering/COMPLETION_CHECKLIST.md:47`),
   not yours. *2026-12-25:* the Render app now blocks that usage log, although the Privacy tab in `6928309` says it is sent (corrected on `main` since).
   The Cloudflare app does not block it.
4. Screenshots: while the camera is live, crop to the controls and telemetry panel, or point the camera at a blank
   wall when the check does not need a body. No faces in evidence (`docs/engineering/RELEASE_GATES.md:54`).
5. Use a **separate test browser profile** (or a freshly reset test phone). Do not test in a browser profile that holds
   anyone's real KineLab recordings: recordings live only in that profile and origin
   (`apps/kinelab-motion/export.html:35`–`:54`), and **Clear All Data** removes them
   (`apps/kinelab-motion/src/app.mjs:2047`). The real-recording export pilot is the owner's job alone
   (`docs/engineering/COMPLETION_CHECKLIST.md:41`).
6. Delete test sessions at the end (check D20).

---

## 3. Before you start (once per device)

1. **Addresses under test.** Do not change them.
   - Canonical app: `https://kinelab-anatomy-preview.pages.dev`
   - Motion origin export page: `https://kinelab-motion-preview.pages.dev/export.html`
2. **Build identity.** Ask the owner for the deployment ID that is live on the day. The ledger last records canonical
   `5043898d…` and Motion export `09b452f0…` (`docs/engineering/RELEASE_GATES.md:15`;
   `docs/engineering/DEPLOYMENT_LEDGER.md:10`). Results from an older artifact do not transfer to a newer one
   (`RELEASE_GATES.md:9`). Deployment ID on test day: **OWNER TO SUPPLY**. Do not guess it from the `?v=` in the page
   source (`tools/kinelab-anatomy-offline/L04-budget/paired-metrics/README.md:5`).
3. **Version strings.** Screenshot each one and type it into the evidence table:
   - Chrome: open `chrome://version`. Edge: `edge://version`. Firefox: `about:support`. Safari on a Mac: Safari menu,
     About Safari. Android Chrome: `chrome://version`.
   - Android version: Settings, About phone. iPhone or iPad: Settings, General, About (Safari's version follows iOS).
   - Device model and RAM, as shown in the same About screen.
4. **Evidence folder.** Create a local folder `KineLab-device-evidence/<YYYY-MM-DD>/`. Name every file
   `<YYYYMMDD>_<DeviceID>_<browser>_<CheckID>[_n].<ext>`, for example `20261214_AND-MID-1_chrome_D04_2.png`. The owner
   decides what, if anything, is later committed under `docs/engineering/evidence/` (the existing folders use
   `docs/engineering/evidence/<date>-<topic>/`).
5. **Clock.** Note the start time of each session in local time **and** UTC.
6. **Subject.** Write down who is on camera (yourself or a named consenting adult) and that consent was given. Do not
   put their name in file names.
7. **Space.** For movement checks, stand 2–3 m from a level camera at hip height, whole body in frame
   (`apps/kinelab-motion/index.html:82`, `:492`).

---

## 4. Device matrix

The gates themselves do not list devices. The device list comes from the formal qualification plan. "REQUIRED" below
means the plan names it; "Recommended" means no gate text requires it.

| Device ID | Platform | Browser | Camera variant | Tier | Status | Basis |
| --- | --- | --- | --- | --- | --- | --- |
| DSK-WIN-CHR | Windows desktop/laptop | Chrome | Built-in webcam | Mid | **REQUIRED** | `FORMAL-QUALIFICATION-PLAN.md:8` ("Desktop Chrome/Edge") |
| DSK-T01-CHR | Desktop | Standalone Chrome | Standalone physical camera | — | **REQUIRED for T01, separately authorized** | `FORMAL-QUALIFICATION-PLAN.md:7`; `t01-desktop.md:9`–`:22`. Not run under this checklist. |
| DSK-WIN-EDG | Windows desktop/laptop | Edge | Built-in webcam | Mid | **REQUIRED** | `FORMAL-QUALIFICATION-PLAN.md:8` |
| DSK-WIN-FFX | Windows desktop/laptop | Firefox | Built-in webcam | Mid | **REQUIRED** (paired with NVDA) | `FORMAL-QUALIFICATION-PLAN.md:8` ("Firefox + NVDA") |
| DSK-MAC-SAF | Mac | Safari | Built-in webcam | Mid | **REQUIRED** | `FORMAL-QUALIFICATION-PLAN.md:9` ("macOS Safari + VoiceOver") |
| IOS-SAF | iPhone | Safari | Front and rear | Mid | **REQUIRED where supported** | `FORMAL-QUALIFICATION-PLAN.md:9` ("iOS Safari + VoiceOver where supported") |
| AND-MID-1 | Target Android phone | Chrome | Front and rear | Mid | **REQUIRED** | `FORMAL-QUALIFICATION-PLAN.md:10` ("Target Android Chrome + TalkBack") |
| DSK-USB-CHR | Desktop | Chrome | External USB webcam | Mid | Recommended | Camera variant; no gate text |
| DSK-MAC-CHR | Mac | Chrome | Built-in webcam | Mid | Recommended | No gate text |
| AND-LOW-1 | Low-end Android phone | Chrome | Front and rear | Low | Recommended | No gate text. The app offers a Lite model for "Low-end devices" (`index.html:440`); With default settings Auto starts phones on Full. |
| IOS-OLD | Older iPhone | Safari | Front and rear | Low | Recommended | No gate text |
| TAB-IPAD | iPad | Safari | Front and rear | Mid | Recommended | No gate text |

- Exact model of the "Target Android" phone: **OWNER TO SUPPLY**.
- Which iPhone and iOS version count as "supported": **OWNER TO SUPPLY**.
- Model lists defining "low-end" and "mid": **OWNER TO SUPPLY**.
- Earlier records show only synthetic browser versions (section 1). Every version in your table must come from your own
  screenshot.

---

## 5. Checks to run on every device

Run them in order. Status is one of **PASS**, **FAIL**, **NOT RUN** (could not do it) or **N/A** (does not apply to
this device). Write the reason for every NOT RUN or N/A. Run the required paired AT passes in [the accessibility procedure](ACCESSIBILITY_QUALIFICATION.md#6-screen-reader-passes); D01–D20 alone do not qualify AT.

### D01 · Page loads, identity recorded

1. In the test profile, open the canonical address.
2. Screenshot the whole window with the address bar visible.
3. Screenshot the browser version page (section 3, step 3).

- PASS: the page title is "KineLab Motion 2.0 — Motion Intelligence Studio" (`index.html:9`) and the page shows the
  **Start camera** button.
- FAIL: blank page, error page or redirect to a different address.
- Evidence: `D01_1.png` (page), `D01_2.png` (version).

### D02 · Normal start: camera off until you ask

1. After loading, do not click anything for 10 seconds.
2. Look at the label next to "Live canvas". It should read **OFFLINE** (`index.html:65`; `src/app.mjs:1013`).
3. Check the operating system's camera light or indicator. It must be **off**.
4. If an "Anatomy development preview" panel is shown, check that **Show body reference** is unticked
   (`src/anatomy/dev-preview.mjs:66`–`:69`).

- PASS: OFFLINE, no camera light, no permission prompt, body reference unticked.
- FAIL: a permission prompt or camera light appears before you press Start; or the body reference starts ticked.
- Evidence: `D02.png`.
- Basis: "Normal OFF startup and no optional runtime/assets; explicit opt-in" (`FORMAL-QUALIFICATION-PLAN.md:8`).

### D03 · Permission prompt, allow

1. Point the camera at a blank wall.
2. Press **Start camera**. The status line should say "Requesting camera permission…" (`src/app.mjs:1127`).
3. Screenshot the browser's prompt. Choose **Allow** (on iOS, "Allow"; on Android, "While using the app" or
   "Allow").
4. Wait up to 60 s for the model to load.

- PASS: the label changes to **LIVE**, the picture moves, the camera light is on, and **Stop**, **Flip** and **Record**
  become usable.
- FAIL: stuck on STARTING for more than 60 s, or an error message. Copy the exact message text.
- Evidence: `D03_1.png` (prompt), `D03_2.png` (LIVE, cropped, no face).

### D04 · Deny, then re-grant

1. Press **Stop**. Reset the site permission so the prompt will show again:
   - Chrome/Edge desktop: the icon left of the address, Site settings, Camera, "Ask (default)".
   - Firefox: the camera icon left of the address, clear the permission.
   - Safari Mac: Safari, Settings, Websites, Camera, set this site to "Ask".
   - iOS Safari: the **aA** button in the address bar, Website Settings, Camera, "Ask".
   - Android Chrome: the icon left of the address, Permissions, Camera, reset.
2. Reload. Press **Start camera** and choose **Block / Don't Allow**.
3. Read the status line. Screenshot it.
4. Re-grant: change the site's camera setting to **Allow**, reload, press **Start camera**.

- PASS (step 3): the message reads "Camera permission denied. Enable camera access in browser settings and retry."
  (`src/app.mjs:1201`–`:1203`); the label returns to **OFFLINE**, not stuck on STARTING (the synthetic run expected
  `OFFLINE`, `t34-browser-summary.json:28`); **Start camera** can be pressed again; no camera light.
- PASS (step 4): LIVE again, as in D03.
- FAIL: no message, a different message, stuck on STARTING, the camera light stays on after denial, or re-grant
  does not work.
- Evidence: `D04_1.png` (denied message), `D04_2.png` (re-granted LIVE).

### D05 · Live Motion session

1. Stand in frame as in section 3, step 7. Exercise module: **Squat**. Tracker model: **Auto**.
2. Watch the small status under the buttons. With your whole body in view it should say "Body visible · Tracking
   stable"; partly out of frame, "Partial body · Angles may be missing"; fully out of frame, "Move into frame · Full
   body needed" (`src/app.mjs:451`–`:453`).
3. Walk out of frame for 5 s and back.
4. Check that joint angle numbers appear in the "Joint angles" panel and change as you move.

- PASS: the skeleton lines stay on your body, the status follows steps 2–3, and angle values update.
- FAIL: the skeleton is clearly misplaced (for example mirrored to the wrong side or offset), the status never
  changes, or values freeze while you move.
- Evidence: `D05.png` (telemetry panel only), plus a note of what the status said in each position.

### D06 · Rep count against a scripted movement

The stock squat counter needs at least 350 ms in the bottom position and two consecutive standing readings
(`tools/kinelab-anatomy-offline/L04-budget/stock-output-parity.md:16`). The script below is slow enough for that.

1. Side-on to the camera, press **Reset count ↺** (`index.html:206`).
2. A second person (or you, aloud) counts. Do **5** squats: about 2 s down, hold about 1 s at the bottom, about 2 s
   up, stand still about 2 s.
3. Read the number under "REPETITIONS" (`index.html:195`).
4. Repeat facing the camera (front view).

- PASS: the app shows **05** each time, matching the human count. A tolerance other than an exact match:
  **OWNER TO SUPPLY**.
- FAIL: any other number. Write both numbers.
- Evidence: `D06_side.png`, `D06_front.png` (telemetry panel only).
- This is an observation of the live counter, not an accuracy validation. Experimental angles are "not a clinical
  assessment" (`index.html:674`).

### D07 · Camera variants and Flip

1. Phones and tablets: with the camera LIVE, press **Flip** (`index.html:108`). Do it 3 times.
2. Settings, Camera tab, try **Mirroring** Auto, Always On and Off (`index.html:409`–`:413`). Raise your right arm
   each time.
3. Desktop with an external USB camera (DSK-USB-CHR only): select it in the browser's camera chooser and repeat D03.

- PASS: each flip switches camera without an error and ends LIVE; with Mirroring Auto, the front camera looks like a
  mirror and the rear one does not; the skeleton stays on the body in each mode.
- FAIL: an error, a stuck STARTING state, two cameras on at once, or a skeleton that does not line up after a flip.
- N/A: Flip on a desktop with one camera.
- Evidence: `D07_<variant>.png`.
- Basis: "camera denial, late acquisition, restart and flip" (`FORMAL-QUALIFICATION-PLAN.md:8`); "Portrait and
  landscape; orientation/mirroring and crop" (`:10`).

### D08 · Rotation (phones and tablets)

1. With the camera LIVE and your body in frame, rotate the device portrait, landscape, then back to portrait.
2. Wait 5 s after each turn.

- PASS: the picture is the right way up, the skeleton lines up with the body, nothing important is cut off, and the
  app is still LIVE or shows a clear message.
- FAIL: a sideways picture, a misaligned skeleton, a frozen picture while LIVE, or a blank stage.
- N/A: desktops.
- Evidence: `D08_portrait.png`, `D08_landscape.png`.
- Basis: "rotate and background" (`FORMAL-QUALIFICATION-PLAN.md:9`); portrait and landscape (`:10`).

### D09 · Background and return

1. With the camera LIVE, switch to another app or tab for 30 s, then come back.
2. Lock the phone screen for 30 s, unlock, and return to the browser.
3. While in the background, check whether the system camera indicator is on.

- PASS: on return the app tells the truth: either LIVE with a moving picture, or OFFLINE with a message such as
  "Camera disconnected. Start it manually to resume live Motion." (`src/app.mjs:1035`). Press **Start camera** to resume
  when needed.
- FAIL: LIVE shown over a frozen picture, an error that cannot be cleared without reloading, or a crash.
- Record (no pass/fail): whether the camera indicator stayed on in the background.
- Evidence: `D09_return.png`, plus notes.
- Basis: "loss/gap behavior" (`FORMAL-QUALIFICATION-PLAN.md:9`); the app stops the camera when the page is hidden for
  navigation (`src/app.mjs:2050`).

### D10 · Recording on and off

1. With the camera LIVE and you in frame, press **Record**. A red **REC** timer should appear
   (`index.html:64`), and the status should say "Session recording started. Video and joint telemetry storing locally."
   (`src/app.mjs:1260`).
2. Do 3 slow squats, then press **Record** again to stop.
3. Read the status line.
4. Press **Record** and stop again within 1 s.

- PASS: step 3 shows "Session recorded: N frames, R reps saved." (`src/app.mjs:1297`) with N > 0, and the **SESSIONS**
  count goes up by 1 (`index.html:34`). REC disappears when stopped. Step 4 either saves a session or says "Recording
  stopped. No frames were captured, so nothing was saved." (`src/app.mjs:1281`).
- FAIL: REC stays on after stop, no message, the count does not change, or "browser storage is full"
  (`src/app.mjs:1290`) on a device with free space.
- Evidence: `D10_rec.png`, `D10_saved.png`.

### D11 · Replay and seek

1. Open **SESSIONS** and choose the session from D10.
2. Press **▶ Play** (`index.html:293`). Then try speeds 0.5x and 2x (`:299`–`:301`).
3. Drag the timeline slider to about the middle (`:297`). Then press **‹** and **›** a few times (`:294`–`:295`).
4. Change the joint chart to "Left Knee" and "Right Knee" (`:310`–`:313`).

- PASS: video (or "Telemetry Replay (No camera video stream recorded)", `index.html:287`) plays; the skeleton stays
  on the body in replay; the time display (`:296`) moves with each seek and step; the REPETITIONS result matches the
  "reps saved" number from D10.
- FAIL: replay does not start, seeking shows a picture from the wrong time, the skeleton and video drift apart, or the
  rep total differs from D10.
- Evidence: `D11_play.png`, `D11_seek.png`.
- Basis: G6 "live replay ... formal record/seek/export qualification" (`RELEASE_GATES.md:28`); T31 "Record/seek/export
  legacy and new sessions; identical angle and rep values" (`IMPLEMENTATION-EXECUTION-LEDGER.md:156`).

### D12 · Export JSON and CSV

1. In the open session, press **Export JSON**, **Export CSV** and **Export reps CSV** (`index.html:328`–`:330`).
2. Find the downloads. Open the CSV in a spreadsheet app and the JSON in a text viewer. Do not share them.

- PASS: three files download; each is larger than 0 bytes and opens; the CSV has a header row and data rows. If the
  session had no well-tracked reps, the status may say "No repetitions with enough tracking data to export for this
  session." (`src/app.mjs:1726`): write that down and mark PASS for that button.
- FAIL: nothing downloads, a 0-byte file, a file that will not open, or a browser error.
- Evidence: `D12_files.png` (a screenshot of the downloads list showing file names and sizes, no file contents).

### D13 · Back up and restore (import)

1. In the analytics drawer, untick **Include videos (zip)** (`index.html:356`) and press **Export all** (`:355`).
   Write the session count shown on **SESSIONS**.
2. In the same test profile, delete the test sessions one by one with **Delete Session** (`:333`). Do not use
   **Clear All Data** in any profile that holds real recordings.
3. Press **Import backup…** (`:357`) and choose the file from step 1. Leave **Also restore settings** as it is
   (`:359`).
4. Read the status line under the buttons (`:361`) and the SESSIONS count.
5. Motion origin: in the same test profile open `https://kinelab-motion-preview.pages.dev/export.html`.

- PASS (steps 1–4): the SESSIONS count returns to the step 1 number and a restored session replays as in D11.
- PASS (step 5): the address bar still shows `kinelab-motion-preview.pages.dev/export.html` (the page itself says "If
  you are redirected, stop", `export.html:50`–`:54`); the heading is "Export your KineLab sessions" (`:34`); the line
  "Checking this browser for saved sessions…" (`:40`) changes to a result. In a fresh test profile there is nothing to
  export; record what it says.
- FAIL: a different count after import, an import error, sessions duplicated, or a redirect away from the Motion
  origin.
- Evidence: `D13_export.png`, `D13_import.png`, `D13_motion-origin.png`.
- The owner alone runs the real-recording export/import pilot (`COMPLETION_CHECKLIST.md:41`).

### D14 · No network (airplane mode)

The app downloads its tracking library and models from the internet when the camera starts
(`apps/kinelab-motion/src/tracking/mediapipe-runner.mjs:8`–`:14`). The repository has no offline cache, so the plan
requires a clear failure, not offline use: "interrupted loads ... visible reasons for unavailable capabilities"
(`FORMAL-QUALIFICATION-PLAN.md:11`).

1. Load the page with the network on. Turn on airplane mode (or turn off Wi-Fi and data).
2. Press **Start camera** and allow it.
3. Turn the network back on, wait 10 s, and press **Start camera** again.
4. Optional observation: start LIVE with the network on, then go offline for 60 s.

- PASS (step 2): within 60 s you see a message, for example "Unable to start. Verify camera connection, network access
  for model, then retry." (`src/app.mjs:1206`), the label is OFFLINE and the camera light goes off. It may load if the
  browser already cached the files: write that down; it is not a failure.
- PASS (step 3): LIVE as in D03.
- FAIL: stuck on STARTING with no message, the camera light stays on, or a restart is impossible without reloading.
- Record (step 4, no pass/fail): whether tracking kept running. The repository records no expected result.
- Evidence: `D14_offline.png`, `D14_recovered.png`.

### D15 · Camera-free Study with camera denied

Run only if the canonical page shows **Open Study** (`src/anatomy/dev-preview.mjs:97`).

1. Set the site's camera permission to Block (as in D04).
2. Press **Open Study**. Use it: pick an item, then close it with **Close Study** (`dev-preview.mjs:108`).
3. Check the camera light throughout.

- PASS: Study opens and works with the camera blocked, and the camera light stays off. The page states "Study does not
  use the camera." (`dev-preview.mjs:99`).
- FAIL: Study asks for the camera, will not open while the camera is blocked, or the camera light comes on.
- N/A: no Open Study button on this build. Write that down.
- Evidence: `D15.png`.
- Basis: T27 "Works with camera denied, on desktop and phone" (`IMPLEMENTATION-EXECUTION-LEDGER.md:152`);
  "Study with permission denied" (`FORMAL-QUALIFICATION-PLAN.md:10`).

### D16 · Performance reading and 10-minute soak

Read section 6 first.

1. Settings, Tracking: leave **Adaptive Performance Fallback** on (`index.html:449`). Camera resolution 720p
   (`:422`).
2. With you in frame, after 30 s, screenshot the top-right strip of the video (`index.html:87`–`:94`). Hover or
   long-press the **E2E** value for its tooltip and copy it.
3. Keep the session LIVE for **10 minutes** (`FORMAL-QUALIFICATION-PLAN.md:14`). Every 2 minutes, write the FPS,
   ms, E2E, RENDER and DROPPED values.
4. Note any status message, especially the model fallback (the setting says it switches "to Full model if latency
   exceeds 110ms", `index.html:447`) or "Inference stopped due to an error. Select Full model and restart."
   (`src/app.mjs:954`).

- PASS for the soak: still LIVE at 10:00, no error message, no reload or crash, the page still responds.
- FAIL for the soak: a crash, reload, error message or frozen picture.
- Budget: write the numbers only. A pass/fail verdict on the numbers needs owner-approved budgets: **OWNER TO
  SUPPLY** (budgets are still a proposal step, `docs/superpowers/plans/2026-12-12-kinelab-unified-mission-master-plan.md:64`).
- Evidence: `D16_t00.png` to `D16_t10.png` (HUD strip only), and the table of values.

### D17 · 20 start/stop/flip cycles

1. Point the camera at a wall. Do 20 rounds of: **Start camera**, wait for LIVE, **Flip** (phones only), **Stop**.
2. After each Stop, glance at the camera light.

- PASS: every round ends OFFLINE with the light off; no error; the last round is as fast as the first.
- FAIL: any error, the light stays on, or a round never reaches LIVE.
- NOT RUN (tester): "no growing resource count" (`FORMAL-QUALIFICATION-PLAN.md:14`) needs an engineer's tools. Who
  measures it: **OWNER TO SUPPLY**.
- Evidence: a tally sheet `D17_tally.txt` and a final screenshot `D17_end.png`.

### D18 · Low battery and heat (phones and laptops on battery)

1. Run once with the battery above 50% and once below 20% with any battery-saver mode on.
2. During D16, note whether the device gets uncomfortably warm and whether the OS shows a heat warning.

- PASS: the app keeps working or tells you why it stopped.
- FAIL: a silent freeze or a LIVE label over a frozen picture.
- Record: battery % at start and end of D16, battery saver on or off, warmth (cool / warm / hot). Heat or battery
  limits: **OWNER TO SUPPLY**.
- N/A: desktops on mains power.
- Evidence: `D18_notes.txt`.

### D19 · Stop and cleanup

1. With the camera LIVE, press **Stop**.
2. Read the status line and the label. Watch the camera light for 5 s.

- PASS: "Camera stopped. Frames and tracks cleared from memory." (`src/app.mjs:1591`), label OFFLINE, and the camera
  light goes off. Check the light separately from the app; the app's words are not proof
  (`docs/kinelab-anatomy/t01-desktop.md:19`).
- FAIL: the light stays on after 5 s, or the label stays LIVE.
- Evidence: `D19.png`.

### D20 · Remove test data

1. Delete each test session with **Delete Session** (`index.html:333`). The status should read "Session deleted from
   local storage." (`src/app.mjs:1871`).
2. In a **dedicated test profile only**, you may instead use Settings, Privacy, **Clear All Data** (`index.html:647`).
3. Delete the downloaded export files from the device.

- PASS: SESSIONS shows 0 and the export files are gone.
- Evidence: `D20.png`.

---

## 6. How to read the performance numbers

The strip at the top right of the video shows, in order (`apps/kinelab-motion/index.html:87`–`:94`):

| Shown | Meaning | Caution |
| --- | --- | --- |
| `NN FPS` | How many pose estimates per second the tracker produced. | This is not the screen's frame rate. "Render callbacks are not displayed FPS" (`t01-desktop.md:20`; `FORMAL-QUALIFICATION-PLAN.md:13`). |
| `HEAVY` / `FULL` / `LITE` | The model in use. | A change mid-session means the fallback switched model. |
| `NNms` | Time for the last pose estimate. | One sample, not an average. |
| `NNms E2E` | Typical (median, p50) time from camera frame to drawn overlay. The tooltip gives p50, p95 and the clock used, and says it "Excludes sensor exposure and display scan-out." (`src/app.mjs:849`–`:853`). | Not true camera-to-screen time. |
| `NN RENDER` | How often the drawing loop ran. | "A render callback is not a displayed frame" (`L04-budget/paired-metrics/README.md:6`). |
| `N DROPPED` | Frames the app skipped. | |

The plan's targets are "30 FPS mobile, 60 FPS capable desktop, 10-minute soak, 20 start/stop/flip cycles"
(`FORMAL-QUALIFICATION-PLAN.md:14`). The app asks the camera for about 30 frames per second, at most 60
(`src/app.mjs:1143`). The HUD alone cannot prove those targets, so the tester records numbers and the owner or an
engineer judges them. The "Development timing" panel, if it appears, gives a local JSON sample. Its own note says
"Results stay in this tab and do not qualify a device." (`src/anatomy/dev-preview.mjs:95`), and its README describes it as a loopback development tool
(`L04-budget/paired-metrics/README.md:3`). Do not use it as evidence unless the owner asks.

---

## 7. Evidence table template

Copy one table per device. One row per check.

**Device header**

| Field | Value |
| --- | --- |
| Device ID (from section 4) | |
| Make and model | |
| RAM | |
| OS and exact version | |
| Browser and exact version (from the version page) | |
| Camera(s) used | |
| Canonical deployment ID (from owner) | |
| Motion export deployment ID (from owner) | |
| Date; start time local and UTC | |
| Tester | |
| On camera (self or consenting adult; consent confirmed Y/N) | |
| Network (Wi-Fi / cellular) | |
| Battery % at start / battery saver | |

**Results**

| Check | Status (PASS / FAIL / NOT RUN / N/A) | Observed result (exact message text, numbers) | Evidence file name(s) | Notes |
| --- | --- | --- | --- | --- |
| D01 Load and identity | | | | |
| D02 Camera off at start | | | | |
| D03 Permission allow | | | | |
| D04 Deny and re-grant | | | | |
| D05 Live session | | | | |
| D06 Rep count (side / front: app vs human) | | | | |
| D07 Camera variants and Flip | | | | |
| D08 Rotation | | | | |
| D09 Background and return | | | | |
| D10 Recording on/off | | | | |
| D11 Replay and seek | | | | |
| D12 Export JSON/CSV/reps CSV | | | | |
| D13 Backup, import, Motion origin export page | | | | |
| D14 No network | | | | |
| D15 Study with camera denied | | | | |
| D16 Performance and 10-minute soak | | | | |
| D17 20 cycles | | | | |
| D18 Battery and heat | | | | |
| D19 Stop and cleanup | | | | |
| D20 Test data removed | | | | |

**D16 readings**

| Minute | FPS | ms | E2E (p50 / p95 from tooltip) | RENDER | DROPPED | Model | Messages |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 0:30 | | | | | | | |
| 2 | | | | | | | |
| 4 | | | | | | | |
| 6 | | | | | | | |
| 8 | | | | | | | |
| 10 | | | | | | | |

---

## 8. Stop criteria

Stop the session at once, write down what happened, and tell the owner if:

1. The camera light stays on after **Stop**, after denial, or after leaving the page. This is a privacy failure.
2. Anything appears to upload or share a recording, or the browser offers to send a file anywhere.
3. A person who has not consented, or any patient, would appear on camera.
4. The device becomes too hot to hold, or the OS shows a heat or battery shutdown warning.
5. The app shows a different address than the two under test, or you are redirected while on the Motion export page.
6. The same check fails twice in a row on the same device. Record both attempts, then move to the next check. Do not
   retry a third time.
7. A check would need you to change code, settings outside the app and browser (except airplane mode in D14 and battery saver in D18 as directed), or any deployment.

At the end of a device run, the **device result** is:

- **FAIL** if any check failed.
- **INCOMPLETE** if any required check is NOT RUN.
- **PASS (observations)** only if every applicable check passed. Even then the HUD numbers wait for owner budgets, the
  resource-count part of D17 waits for an engineer, and nothing is released (`RELEASE_GATES.md:16`).

---

## 9. OWNER TO SUPPLY

1. Canonical and Motion export deployment IDs live on each test day.
2. Exact target Android phone model(s) for AND-MID-1.
3. Which iPhone model(s) and iOS version(s) count as "supported" for IOS-SAF.
4. Model lists that define "low-end" and "mid" tiers.
5. Rep-count tolerance, if anything other than an exact match is acceptable (D06).
6. Approved performance budgets for judging the D16 numbers.
7. Who measures "no growing resource count" across 20 cycles (D17), and with which tool.
8. Battery and heat limits (D18).
9. Where evidence is stored, who keeps it, how long, and what may be committed to the repository.
10. The named person who reviews completed evidence tables.
11. The consented operator, camera and reviewer for the separate T01 desktop baseline (`COMPLETION_CHECKLIST.md:45`).
12. The SDK/network egress reviewer for T03 (`COMPLETION_CHECKLIST.md:47`).
