# KineLab accessibility qualification (owner packet)

**Status: NOT RUN.** This is a by-hand procedure prepared on 2026-12-12 on branch `completion/kinelab-final`. No
screen-reader, keyboard, zoom or contrast pass below has been carried out. Record anything you could not do as
**NOT RUN**, never PASS (`docs/kinelab-anatomy/FORMAL-QUALIFICATION-PLAN.md:3`).

**T36 stays HOLD.** A clean result here does not release anything
(`docs/kinelab-anatomy/IMPLEMENTATION-EXECUTION-LEDGER.md:118`; `docs/engineering/RELEASE_GATES.md:16`, `:34`). No
WCAG conformance claim exists today: "Accessibility was audited for layout, not audited to a standard."
(`docs/engineering/FINAL-RELEASE-REPORT.md:169`).

Who this is for: the tester (DPT student) and the owner. Each pass has numbered steps, a PASS/FAIL rule and the
evidence to save. Use `DEVICE_TESTING_CHECKLIST.md` in this folder for the device set-up, version strings and privacy
rules. Both documents use the same evidence folder and naming.

---

## 1. Scope

### 1.1 Target and gate

| Item | What the repository says | Source |
| --- | --- | --- |
| Conformance target | "Formal a11y audit plan (WCAG 2.2 AA, keyboard/AT) against canonical preview" | `docs/superpowers/plans/2026-12-12-kinelab-unified-mission-master-plan.md:65` |
| Gate | G4–G6: qualification "with physical participants/devices and assistive technology remain open" | `docs/engineering/RELEASE_GATES.md:14` |
| G6 row | Camera, tracking, recording and replay workflows; physical-device and formal record/seek/export qualification still gated | `docs/engineering/RELEASE_GATES.md:28` |
| Human dependency | H11 "Physical-device and assistive-technology qualification", for G5, G6, T34 | `docs/engineering/COMPLETION_CHECKLIST.md:51` |
| Plan | Keyboard-only sequences and screen-reader task flows for setup, Study selection and quiz feedback, consent and deletion, and errors; focus restore, names, status and motion at 200%/400% zoom, high contrast and reduced motion | `docs/kinelab-anatomy/FORMAL-QUALIFICATION-PLAN.md:15` |
| Task acceptance | T21 "Manual keyboard/touch, mobile portrait/landscape and error-state smoke"; T27 "Works with camera denied, on desktop and phone"; T28 "accessible alternatives, keyboard/touch completion"; T35 "No P0/P1 issues" | `IMPLEMENTATION-EXECUTION-LEDGER.md:146`, `:152`, `:153`, `:160` |

The G6 row names camera, tracking, recording and replay; assistive technology appears in the G4–G6 summary line
(`RELEASE_GATES.md:14`) and in H11. The gate table names no WCAG level. WCAG 2.2 AA comes from the master plan; the
owner confirms it as the binding target: **OWNER TO SUPPLY**.

### 1.2 Surfaces in scope

| Surface | Address | Source |
| --- | --- | --- |
| Motion studio (header, live canvas, controls, telemetry, rep monitor, footer) | `https://kinelab-anatomy-preview.pages.dev` | `apps/kinelab-motion/index.html:19`–`:221`, `:669`–`:675` |
| Studio Settings dialog (Camera, Tracking, Overlays, Exercise, Privacy tabs) | same | `index.html:372`–`:667` |
| Movement Replay & Analytics drawer (replay, seek, chart, export, compare, backup/import) | same | `index.html:224`–`:369` |
| Anatomy development preview panel and camera-free Study dialog, if shown | same | `apps/kinelab-motion/src/anatomy/dev-preview.mjs:57`–`:110` |
| Motion origin export page | `https://kinelab-motion-preview.pages.dev/export.html` | `apps/kinelab-motion/export.html:30`–`:57` |

Whether the Anatomy panel and Study are in the release cohort's scope: **OWNER TO SUPPLY**. Test them if they appear.

---

## 2. Privacy rules

Follow section 2 of `DEVICE_TESTING_CHECKLIST.md`. In short: only yourself or a consenting adult on camera, no
patients, never upload recordings or exports, no faces in screenshots, a separate test browser profile, and delete
test sessions at the end. Screen-reader speech logs may contain session names and times; keep them local too.

---

## 3. What is already automated, and the gaps

All automated runs below use headless Chromium only (CI installs Chromium, `.github/workflows/ci.yml:94`, and runs
the accessibility suite at `:113`). None uses a screen reader, a real camera, Safari, Firefox, a phone or a contrast
checker. The repository has no automated contrast or rule-based accessibility scan.

| Automated check | Source | What it does not cover (needs a human) |
| --- | --- | --- |
| REC badge is hidden when idle and visible with "REC" and "00:00" when shown | `apps/kinelab-motion/tests/test_accessibility_basics_browser.py:89`–`:105` | It sets the badge state directly, not through a real recording (`:95`). Whether a screen reader learns that recording started. |
| No horizontal page scroll, header controls and both main panels fit, at 8 viewports from 320×640 to 1920×1080 | `test_accessibility_basics_browser.py:20`–`:21`, `:107`–`:136` | Browser zoom (200%, 400%), text spacing, the analytics drawer, Study dialog, Anatomy panel and Motion export page; live-camera states. |
| Settings opens from the keyboard (Tab, Enter), each of the 5 tabs opens with Enter, every enabled control in each tab is reachable with Tab, has a visible focus outline and is on screen; checkboxes toggle with Space; selects change with arrow keys; Escape closes the dialog and focus returns to the opener | `test_accessibility_basics_browser.py:22`, `:138`–`:151`, `:164`–`:214` | Arrow-key movement between tabs; what a screen reader announces; focus visibility outside Settings. Destructive buttons are reached but deliberately not pressed (`:193`). |
| Tracking select fits at 320 px with larger native text | `test_accessibility_basics_browser.py:153`–`:162` | Real platform fonts on Mac, iOS and Android. |
| Runs with camera permission denied and outbound requests blocked; asserts no unexpected requests or page errors | `test_accessibility_basics_browser.py:30`, `:56`–`:78` | Anything after the camera starts: live status, rep count, recording, replay. |
| Study: open with Enter, keyboard selection (`aria-pressed`), search box, quiz feedback receives focus, focus returns to **Open Study** on close, unsupported-scene text recovery | `apps/kinelab-motion/tests/test_anatomy_study_release_browser.py:144`–`:197`, `:266`–`:270`, `:435`–`:452` | Screen-reader announcements, touch screen readers, zoom, contrast. Uses synthetic injected content. |
| Focus style rule for buttons, selects, inputs and links: 2 px outline `#88f5df`, offset 3 px | `apps/kinelab-motion/styles.css:14`–`:16` (a style rule, not a test) | Whether it is visible against every background and never hidden behind other content. |
| Reduced-motion style rule turns off CSS animations and transitions | `styles.css:499`–`:504` (a style rule, not a test) | Whether it works with the OS setting on each platform, and canvas movement (skeleton, trails). |

---

## 4. Set-up

1. Follow section 3 of `DEVICE_TESTING_CHECKLIST.md` (addresses, deployment ID from the owner, version strings,
   evidence folder, clock).
2. Record the assistive technology version as well:
   - NVDA: NVDA menu, Help, About. JAWS: Help, About. Narrator: the Windows version (run `winver`).
   - VoiceOver on a Mac: the macOS version (Apple menu, About This Mac). VoiceOver on iPhone: the iOS version.
   - TalkBack: Settings, Apps, "Android Accessibility Suite", version.
3. Turn on a speech log so you can save what was said:
   - NVDA: NVDA menu, Tools, **Speech Viewer**. Copy its text into `<...>_speech.txt`.
   - JAWS: Insert+Space, then H, opens Speech History.
   - VoiceOver on a Mac: the caption panel is shown while VoiceOver runs; take screenshots.
   - VoiceOver on iPhone: Settings, Accessibility, VoiceOver, **Caption Panel** on; take screenshots.
   - TalkBack: TalkBack settings, Advanced settings, Developer settings, **Display speech output**; take screenshots.
   - Narrator: no simple log; write down what you heard.
4. Evidence file names: `<YYYYMMDD>_<DeviceID>_<browser>_<AT>_<TaskID>[_n].<ext>`, for example
   `20261214_DSK-WIN-FFX_firefox_NVDA_A05_speech.txt`.

---

## 5. The task script (run in every screen-reader pass)

Use the same tasks for every screen reader. "Announced" means you heard it without moving to it, unless the step says
to browse.

| Task | What to do | PASS | FAIL |
| --- | --- | --- | --- |
| A01 Orientation | Load the page. List headings and landmarks with the screen reader's list feature (NVDA: Insert+F7 then Headings/Landmarks; JAWS: H for headings, R for regions; VoiceOver: rotor; TalkBack: reading controls). | You find the heading "Make movement visible." (`index.html:46`), "Live canvas" (`:60`), "Joint angles." (`:155`) and "Squat monitor" (`:191`), and the navigation "KineLab modules" (`:26`) and main region. Page title is read (`:9`). | Headings missing, unlabeled regions, or the title is not read. |
| A02 Buttons and fields | Move through the controls under the video. | Each has a clear name and role: "Start camera", "Stop", "Flip", "Record" buttons (`index.html:106`–`:109`); "Exercise module" and "Tracker model" combo boxes (`:117`–`:130`); "Angle badges" and "Angle arcs" checkboxes (`:138`–`:143`). Stop, Flip and Record are announced as unavailable (dimmed/disabled) before the camera starts. | A control with no name, a wrong role, or a disabled control that is not announced as such. |
| A03 Settings | Open **SETTINGS**, go through all 5 tabs, change one select and one checkbox, then close with Escape (on touch, use the **Close settings** button, `:379`). | The dialog is announced as "Studio Settings" (`:372`, `:377`); each tab says its name, "tab", and selected or not; each setting reads its name; focus goes back to SETTINGS on close. | Focus escapes behind the dialog, a tab or setting has no name, or focus is lost on close. |
| A04 Camera denied | Block the camera for the site (`DEVICE_TESTING_CHECKLIST.md` D04), then activate **Start camera**. | "Camera permission denied. Enable camera access in browser settings and retry." is **announced** automatically (status region `index.html:147`; message `src/app.mjs:1201`–`:1203`), without focus being moved. | Nothing is announced, or the message is only visible. |
| A05 Camera allowed, live status | Allow the camera. Stand in and out of frame. | "Requesting camera permission…" is announced (`src/app.mjs:1127`). You can find out by browsing whether you are fully in frame (status text, `src/app.mjs:451`–`:453`; shown at `index.html:111`) and read the joint-angle values. Record whether tracking changes are **announced** or only found by browsing. | You cannot find out by any means that tracking started, stopped, or that you are out of frame. |
| A06 Rep count | Reset the count (**Reset count ↺**, `index.html:206`), do 3 slow squats. | You can find the current count (`index.html:195`–`:196`) by browsing. Record whether each completed rep is **announced**. | The count is unreachable or read wrongly. |
| A07 Record and stop | Activate **Record**, wait 5 s, activate it again. | "Session recording started…" (`src/app.mjs:1260`) and "Session recorded: N frames, R reps saved." (`:1297`) are announced. The button tells you its current state. | Starting or saving a recording is not announced, or you cannot tell whether recording is on. |
| A08 Replay and seek | Open **SESSIONS**, choose the session in "Select session to inspect" (`index.html:234`), play it, then seek with the "Session timeline scrubber" slider (`:297`) using arrow keys, and with the previous/next frame buttons (`:294`–`:295`). Change speed (`:299`–`:301`). | Play/pause, the slider and the frame buttons have understandable names; the time (`:296`) can be read after each seek; the selected speed can be identified. | You cannot seek without a mouse, a button is read only as a symbol (for example "‹"), or the active speed cannot be identified. |
| A09 Results and chart | Browse the session results (`index.html:244`–`:279`) and the "JOINT ANGLE OVER TIME" chart (`:305`–`:323`). | Every result is read with its label. Record whether the chart has any text alternative. | Results are read without labels or in a confusing order. |
| A10 Export and import | Activate **Export JSON**, **Export CSV**, **Export reps CSV** (`index.html:328`–`:330`); untick "Include videos (zip)" and **Export all** (`:355`–`:356`); then **Import backup…** (`:357`) and pick the file. | Each action can be reached and activated; the file chooser opens; the result in "continuity-status" (`:361`) is announced or readable. | A control cannot be reached, or you cannot learn whether the import worked. |
| A11 Delete | Activate **Delete Session** on a test session (`index.html:333`). | "Session deleted from local storage." (`src/app.mjs:1871`) is announced; focus lands somewhere sensible, not at the top of an empty page. Do **not** use Clear All Data in a profile holding real data. | Deletion is silent or focus is lost. |
| A12 Camera-free Study (if shown) | With the camera blocked, activate **Open Study** (`dev-preview.mjs:97`), select an item, answer one practical question, close with **Close Study**. | The dialog is announced as "Camera-free Anatomy Study" (`dev-preview.mjs:106`); "Study does not use the camera." is reachable (`:99`); quiz feedback is announced; focus returns to Open Study. | Any of these is missing. |
| A13 Anatomy panel (if shown) | Browse the "Anatomy development preview" panel. | The note "Illustrative reference only, not patient anatomy…" (`dev-preview.mjs:62`) is read; the checkboxes, "Reference opacity" slider and "Reference detail" select (`:66`–`:82`) have names; status changes (`:83`, `:145`) are announced. | Unnamed controls or silent status. |
| A14 Motion origin export page | Open `https://kinelab-motion-preview.pages.dev/export.html`. | The heading "Export your KineLab sessions" (`export.html:34`), the checkbox "Include session videos (larger zip file)" (`:42`–`:43`) and **Export all** (`:45`) are read; the result in the status (`:46`) is announced. | Unnamed control, or no announcement of the result. |

---

## 6. Screen-reader passes

The plan names NVDA with Firefox, VoiceOver with macOS Safari and iOS Safari, and TalkBack with Android Chrome
(`FORMAL-QUALIFICATION-PLAN.md:8`–`:10`). The other pairings were asked for in this packet's brief; no gate requires
them.

| Pass | Device ID (device checklist) | Status | Basis | How to start / key moves |
| --- | --- | --- | --- | --- |
| SR-1 NVDA + Firefox | DSK-WIN-FFX | **REQUIRED** | `FORMAL-QUALIFICATION-PLAN.md:8` | Ctrl+Alt+N starts NVDA (if set up). H = next heading, D = next landmark, Tab = next control, Insert+Space switches browse/focus mode, Insert+F7 lists elements. |
| SR-2 NVDA + Chrome | DSK-WIN-CHR | Recommended | Packet brief; plan lists "Desktop Chrome/Edge" without naming a screen reader (`:8`) | As SR-1. |
| SR-3 Narrator + Edge, or JAWS + Edge | DSK-WIN-EDG | Recommended | Packet brief | Narrator: Ctrl+Win+Enter; Caps Lock+Space toggles scan mode. JAWS: Insert+F6 headings list, Insert+F7 links list. JAWS needs a licence: **OWNER TO SUPPLY** whether one is available. |
| SR-4 VoiceOver + macOS Safari | DSK-MAC-SAF | **REQUIRED** | `FORMAL-QUALIFICATION-PLAN.md:9` | Cmd+F5 toggles VoiceOver. VO = Ctrl+Option. VO+Right Arrow = next item, VO+U = rotor, VO+Space = activate. Turn on Safari, Settings, Advanced, "Press Tab to highlight each item on a webpage" for section 7. |
| SR-5 VoiceOver + iOS Safari | IOS-SAF | **REQUIRED where supported** | `FORMAL-QUALIFICATION-PLAN.md:9` | Settings, Accessibility, VoiceOver. Swipe right/left = next/previous, double-tap = activate, two-finger twist = rotor. |
| SR-6 TalkBack + Android Chrome | AND-MID-1 | **REQUIRED** | `FORMAL-QUALIFICATION-PLAN.md:10` | Settings, Accessibility, TalkBack. Swipe right/left = next/previous, double-tap = activate. |

For each pass:

1. Fill in the evidence header (section 14) with device, OS, browser and AT versions.
2. Run A01–A14. Save the speech log or caption screenshots after each task.
3. Mark each task PASS, FAIL, NOT RUN or N/A. A12–A13 are N/A if the panel is not shown; write that down.
4. Log every FAIL, and every "record whether" observation you think hurts use, in the findings table (section 13).

The pass result is **PASS** only if every applicable task passed; **FAIL** if any failed; **INCOMPLETE** if any
applicable task was NOT RUN.

---

## 7. Keyboard only (desktop; no mouse or trackpad)

Run on DSK-WIN-CHR and DSK-MAC-SAF at least. Unplug or ignore the mouse.

| Task | Steps | PASS | FAIL | WCAG |
| --- | --- | --- | --- | --- |
| K01 Tab order | From the address bar, press Tab through the whole page, then Shift+Tab back. | Every enabled control in A02 (then repeat with LIVE to reach Stop, Flip and Record), the header buttons (`index.html:33`–`:38`) and the telemetry toggle (`:158`) are reached in a sensible order; nothing hidden or off screen takes focus. | A control is skipped, focus disappears, or a hidden item takes focus. | 2.1.1, 2.4.3 |
| K02 Activate | Use Enter/Space to start the camera, record, stop, and change the exercise with arrow keys. | All work from the keyboard. | Any needs a mouse. | 2.1.1 |
| K03 No trap | Open and close Settings, the analytics drawer (**Close analytics drawer**, `index.html:238`), Study, and the file picker from Import backup. | You can always leave with Escape, a Close button or Tab. | Focus is stuck. | 2.1.2 |
| K04 Settings tabs | In Settings, on the tab strip press Left/Right arrows. | Record what happens. Enter on a tab is already tested automatically (section 3); arrow keys are not. | Tabs can only be reached by a long Tab sequence and that is confusing; log as a finding. | 2.1.1, 4.1.2 |
| K05 Replay | Do A08 with the keyboard only. | Play, pause, seek and speed all work. | Seek needs dragging. | 2.1.1, 2.5.7 |
| K06 Focus visible | During K01–K05, look at the focused item every time. | A clear outline is always visible (rule at `styles.css:14`–`:16`) and is not hidden under a header, HUD or dialog. | No visible focus, or focus covered. | 2.4.7, 2.4.11 |
| K07 Shortcuts | Press single letter keys on the page. | Nothing unexpected happens. (No page keyboard shortcuts were found in `src/app.mjs`.) | A single key triggers an action. | 2.1.4 |

---

## 8. Zoom, reflow and text spacing

| Task | Steps | PASS | FAIL | WCAG |
| --- | --- | --- | --- | --- |
| Z01 200% | Desktop browser, window about 1280 px wide, zoom 200% (Ctrl/Cmd and +). Do A02, A03, A08, A10. | All text readable, nothing cut off or overlapping, all controls usable. | Clipped or overlapping text or controls. | 1.4.4 |
| Z02 400% at 1280 px (= 320 CSS px) | Same window, zoom 400%. Visit the main page, Settings, analytics drawer, Study, and the Motion export page. | Content reads in one column with **no sideways scrolling** for text, except the HUD strip over the video, the chart and the video itself, which may need two-way scrolling. The automated 320 px check (section 3) covers only the main page and Settings at 100% zoom. | Sideways scrolling to read text or reach controls; content lost. | 1.4.10 |
| Z03 Text spacing | Ask the owner or an engineer to apply the standard WCAG text-spacing test style (line height 1.5, paragraph spacing 2, letter spacing 0.12, word spacing 0.16 times font size), then view the main page and Settings. | No text is cut off or overlaps. | Clipped text. | 1.4.12 |
| Z04 Orientation | On the phone, use the page in portrait and landscape. | Both work. | One orientation is blocked or broken. | 1.3.4 |
| Z05 Phone text size | Phone system text size to the largest setting (Android: Font size; iOS: Larger Text). | Text grows and stays readable. | Text does not grow, or is clipped. | 1.4.4 |

---

## 9. Contrast

Use a contrast checker the owner approves (for example the colour picker in browser developer tools, which shows a
contrast ratio, or a free contrast analyser app). Tool choice: **OWNER TO SUPPLY**.

1. Measure normal text: at least **4.5:1** (large text: 3:1) (1.4.3).
2. Measure focus outlines, control borders and meaningful graphics such as skeleton lines and angle arcs: at least
   **3:1** against what is next to them (1.4.11).
3. Measure these spots first, because the source sets small or dim text:
   - `.subtle-text` colour `#6d7b91` at 11 px (`styles.css:70`), used for "/ Camera 01", session and compare status.
   - 8–9 px labels: field labels (`styles.css:161`), the experiment tag (`:206`), rep unit (`:210`), dynamic labels
     (`:214`), chart title and joint select (`:367`–`:368`).
   - HUD text over live video, 8.5 px at narrow widths (`styles.css:481`). Video behind it changes; test against a
     bright scene and a dark scene.
   - The footer at 9.5 px at narrow widths (`styles.css:495`).
   - The disabled Anatomy button at 45% opacity (`styles.css:512`). Disabled controls are exempt from 1.4.3; record it
     anyway if the label is unreadable.
   - Focus outline `#88f5df` (`styles.css:15`) against each panel background.
4. Windows only: turn on a Contrast theme (Settings, Accessibility, Contrast themes) and check that controls, focus and
   text remain visible.

- PASS: every measured value meets its threshold.
- FAIL: log each failing pair with both colours and the ratio.
- Evidence: a screenshot of the tool showing the ratio for each spot, `C_<spot>.png`.

---

## 10. Reduced motion and moving content

1. Turn on the OS reduce-motion setting (Windows: Settings, Accessibility, Visual effects, Animation effects off;
   macOS: System Settings, Accessibility, Display, Reduce motion; iOS: Settings, Accessibility, Motion, Reduce Motion;
   Android: Settings, Accessibility, Remove animations).
2. Reload the page. Watch the background, the REC pulse and button transitions.

- PASS: decorative animations stop (CSS rule `styles.css:499`–`:504`). The skeleton keeps tracking the body; that is
  live data, not decoration.
- FAIL: decorative movement continues.
- Also check (2.2.2): any decoration that moves for more than 5 seconds with reduce motion **off** can be paused,
  stopped or hidden. Motion Trails are off by default (`index.html:545`). Predictive Overlay is on by default
  (`src/settings/settings-schema.mjs:44`; corrected 2026-12-25).
- Record: whether anything flashes more than 3 times a second (2.3.1). Stop at once if you feel unwell.

---

## 11. Media alternatives and the camera-off path

**Captions.** The camera is opened with audio off (`src/app.mjs:1139`) and the replay video is muted
(`index.html:284`). No recorded speech or audio content was found, so captions (1.2.2, 1.2.4) are **N/A** unless the
tester finds audio. Record it if you do.

**Sound-only cues.** Audio Cues are on by default and Voice Coach is optional (`index.html:606`–`:620`). With the
device muted, check that the same information is on screen: the rep count (`:195`) and form feedback (`:204`).
Supplemental usability check: pass if the essential feedback is also available visually.

**Non-text content (1.1.1).** Check what each screen reader says for:

- the live video, labelled "Live camera preview" (`index.html:71`);
- the pose canvas, labelled "Body pose skeleton with measured angles" (`:73`). The same angle values are in the
  "Joint angles" list (`:170`);
- the replay canvas (`:285`) and the analytics chart canvas (`:322`), which have no label in the markup. Record whether
  the same information is available as text elsewhere.

**Camera-off path.** A person who cannot or will not use the camera must still be able to:

1. Learn why the camera is unavailable (A04).
2. Use camera-free Study (A12; T27 "Works with camera denied", `IMPLEMENTATION-EXECUTION-LEDGER.md:152`).
3. Import a backup and review, replay and export saved sessions (A08–A10).

PASS if all three work with the camera blocked, on desktop and phone.

---

## 12. Items to inspect first

These come from reading the source. They are **not** confirmed failures. Test each and log a finding only if it fails
for a real user.

| # | Observation in source | Lines | Possible WCAG SC |
| --- | --- | --- | --- |
| 1 | Settings tabs have `role="tab"` but no `aria-controls`; the panels have no accessible name. | `index.html:382`–`:392`, `:430`, `:507`, `:593`, `:632` | 1.3.1, 4.1.2 |
| 2 | The angle-source toggle shows its state (AUTO / 3D / 2D) only by a CSS class; no pressed or selected state in markup. | `index.html:158`–`:164` | 4.1.2 |
| 3 | Replay speed buttons show the current speed only by a CSS class. | `index.html:299`–`:301` | 4.1.2, 1.3.1 |
| 4 | Previous/next frame buttons have the visible text "‹" and "›"; the words are in `title` only. | `index.html:294`–`:295` | 4.1.2, 2.5.3 |
| 5 | The rep count is not in a live region; the rep log is live but starts hidden. | `index.html:195`, `:198` | 4.1.3 |
| 6 | The tracking status line has no status role; only the main message area does. | `index.html:111`, `:147` | 4.1.3 |
| 7 | Decorative symbols are inside some button names: "●" in SESSIONS and Record, "👻" in Set as Ghost Overlay, "⚙" in the Settings dialog heading area. | `index.html:34`, `:109`, `:327`, `:376` | 1.1.1, 2.4.6 |
| 8 | Replay and chart canvases have no text alternative. | `index.html:285`, `:322` | 1.1.1 |
| 9 | The footer sits inside `<main>`, so it is not a page footer landmark. | `index.html:669`–`:675` | 1.3.1 |
| 10 | Settings rows wrap the description inside the label, so each control's name may include long description text. | for example `index.html:393`–`:401` | 2.4.6 |
| 11 | The timeline slider can be dragged; frame-step buttons give a non-drag alternative. | `index.html:294`–`:297` | 2.5.7 |
| 12 | Small buttons at narrow widths (meta buttons at 9 px text, `styles.css:473`). Measure that targets are at least 24×24 CSS px or well spaced. | `styles.css:473` | 2.5.8 |

---

## 13. Findings template

One row per problem. Severity scale (T35 requires no P0/P1 issues, `IMPLEMENTATION-EXECUTION-LEDGER.md:160`):

- **P0 Blocker**: a keyboard or screen-reader user cannot complete a core task (A04–A11), or the app gives wrong
  privacy or safety information.
- **P1 Serious**: a WCAG 2.2 A/AA failure on a core task, finishable only with a hard workaround.
- **P2 Moderate**: a WCAG failure on a secondary task, or a core task that is slow or confusing.
- **P3 Minor**: polish; no WCAG failure.

The owner confirms this scale: **OWNER TO SUPPLY**.

| ID | Date | Tester | Device ID / OS / browser + version / AT + version | Surface and task (e.g. A08) | WCAG 2.2 SC | Severity | Steps to reproduce (numbered) | Expected | Actual (exact speech or text) | Evidence file(s) | Status (open / fixed / won't fix, with who decided) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| F-001 | | | | | | | 1. … 2. … | | | | open |

---

## 14. Evidence log per pass

| Field | Value |
| --- | --- |
| Pass (SR-1 … SR-6, K, Z, C, RM) | |
| Device ID, make/model | |
| OS and exact version | |
| Browser and exact version | |
| Assistive technology and exact version | |
| Canonical deployment ID (from owner) | |
| Motion export deployment ID (from owner) | |
| Date; start time local and UTC | |
| Tester; AT user (if different) | |
| On camera (self / consenting adult; consent Y/N) | |

| Task | Status (PASS / FAIL / NOT RUN / N/A) | Observed (exact announcement or text) | Evidence file(s) | Finding ID |
| --- | --- | --- | --- | --- |
| A01 | | | | |
| A02 | | | | |
| A03 | | | | |
| A04 | | | | |
| A05 | | | | |
| A06 | | | | |
| A07 | | | | |
| A08 | | | | |
| A09 | | | | |
| A10 | | | | |
| A11 | | | | |
| A12 | | | | |
| A13 | | | | |
| A14 | | | | |

---

## 15. Stop criteria

Stop, note what happened, and tell the owner if:

1. The camera light stays on after Stop or after denial, or anything appears to upload a recording.
2. A person who has not consented, or any patient, would appear on camera.
3. A flashing effect or motion makes you or the AT user feel unwell.
4. The screen reader or browser crashes twice on the same task. Record both, then move on.
5. A task would need code changes, browser flags, or a deployment change.

---

## 16. Sign-off

Signing records what was tested. It is not a release decision. The owner's written go/no-go is a separate gate
(`RELEASE_GATES.md:34`), and T36 remains HOLD.

| Role | Name | Passes covered | Open P0 | Open P1 | Date | Signature |
| --- | --- | --- | --- | --- | --- | --- |
| Tester | | | | | | |
| Assistive-technology user / tester | | | | | | |
| Independent accessibility reviewer (T35) | | | | | | |
| Owner (acknowledges results; not a go decision) | | | | | | |

Artifact tested (deployment IDs): ______________________ Evidence folder: ______________________

Statement: "These results apply only to the deployment IDs above. Required passes not run: ______. No WCAG
conformance is claimed unless every required pass is PASS with no open P0/P1 findings and the owner has accepted the
target in section 1.1."

---

## 17. OWNER TO SUPPLY

1. Confirmation that WCAG 2.2 AA is the binding target (master plan `:65`; no gate names a level).
2. Whether the Anatomy preview panel and Study are in the release scope.
3. Deployment IDs live on each test day (canonical and Motion export).
4. Who performs each screen-reader pass, and whether a daily screen-reader user takes part.
5. Whether a JAWS licence is available for SR-3.
6. Approved contrast-checking tool.
7. Who applies the text-spacing test style (Z03).
8. Confirmation of the P0–P3 severity scale and which severities block.
9. The independent accessibility reviewer for T35.
10. Evidence storage, retention and what may be committed to the repository.
