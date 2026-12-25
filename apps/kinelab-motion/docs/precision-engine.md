# Precision engine and Anatomy capability split

What was added to the single-camera pipeline, what was measured, and what was not.
Nothing here is a clinical accuracy claim. All accuracy figures below come from a
**synthetic** body model, not from people filmed against a reference system.

## What runs in the app

| Stage | Module | What it does |
|---|---|---|
| Camera | `src/tracking/camera-acquisition.mjs` | Requests the chosen size, falls back down a ladder only if the camera rejects the request, applies continuous focus/exposure/white balance where the camera offers them, reports the size and frame rate actually delivered. |
| Lighting | `src/precision/image-quality.mjs` | Twice a second, judges a private 320 px copy of the frame: under/over-exposure, backlight, contrast, blur, noise. Produces one specific instruction. |
| Enhancement | `src/precision/image-enhance.mjs` | Low Light mode only. Gamma, local contrast, denoise are each tried live against unprocessed input and kept only if tracking measurably improves. Applied to the inference copy only: the camera view, recordings and the Anatomy pose input never receive enhanced pixels. |
| Integrity | `src/precision/landmark-validity.mjs` | On the raw model output: per-landmark visibility and presence, subject loss, left/right swap, joint jumps, implausible limb-length change. |
| Gate | `src/precision/measurement-gate.mjs` | Decides per frame whether the pose is a measurement. |
| Modes | `src/precision/precision-modes.mjs` | Adaptive, Precision, Low Light: thresholds and preferences only. |
| Setup check | `src/precision/calibration-check.mjs` | Eight checks with one correction each. A check that cannot be made is "Not checked", never a pass. |
| Coordinator | `src/precision/precision-engine.mjs` | One object the app asks per frame. |

A frame the gate rejects is still drawn, but:

- for up to 0.4 s it does not advance the exercise state machine. A failure that lasts
  longer is handed to the exercise as it would be without the gate, so each exercise's own
  partial-tracking rules decide. The live counter can therefore advance on such frames;
  they stay marked rejected, and the repetition is reported as low-confidence and left out
  of the session averages. A missing person is reported as tracking loss: at once when the
  model returns nobody, after 0.4 s without a torso (timed separately from other failures);
- the timed balance hold is the exception: a failure that outlasts 0.4 s ends the hold, as
  tracking loss does, so rejected frames never add hold time. A shorter one is bridged,
  the same 0.4 s the balance exercise already allows between camera frames;
- it contributes no angle to the repetition, so it cannot set depth, range of motion or
  tempo;
- it is recorded with `rejected: 1`, so a replay or export makes the same decision.

Depth the model does not report is never replaced by zero: 3D angles, the world filter,
the bone-length constraint, the view estimate and recorded sessions treat it as unavailable.

Angles are labelled by what they are: planar 2D (image plane), estimated 3D (single
camera), or a blend. The overlay's motion prediction is display-only and feeds nothing.

### Model selection

The existing step-down (Heavy → Full → Lite when latency or frame rate is poor) is kept.
Added: after a step-down, one return to the earlier model per camera session, only when the
device has become fast enough that the earlier model is estimated to fit (its latency at
the step-down, scaled by how much quicker the faster model now runs, under 80% of the
limit), sustained for 300 evaluations and at least 20 s after the last switch. A device
that is simply too slow for the heavier model is never sent back to it. A second step-down
pins the faster model. Every switch is announced and stays visible in the quality panel
with its reason. The controller is paused while Low Light is comparing enhancement arms,
so their CPU cost is not mistaken for a slow model.

## Validation

Two separate suites.

1. **Frozen biomechanics benchmark** — `bench/accuracy-bench.mjs --json`, unchanged:
   9165 bytes, sha256 `145cb60460c6539c8f4e499f0e8f609eb92e1132acbd8f0335eef31b3c47286e`
   before and after this work. CI enforces it.
2. **Precision validation suite** — `bench/precision-validation.mjs` (`--json`, `--latency`),
   tested by `tests/precision-validation.test.mjs`. It reuses the frozen benchmark's
   synthetic squat and degrades the landmarks to model each condition. The clean-condition
   baseline reproduces the frozen benchmark's RMSE exactly (asserted).

### What the suite is

Synthetic squats (6 reps, 5 noise seeds per condition) seen by a pinhole camera, with
landmark noise, confidence loss, dropouts, swaps and jumps added. Lighting conditions are
**models of what poor light does to landmarks**, not rendered images. MediaPipe is not run.

### Results: knee flexion, best leg

MAE in degrees over all frames with an angle; "accepted" is the same over frames the gate
kept. Availability is the share of frames with a usable knee angle. Rep errors are
miscounts out of 30 repetitions.

| Condition | MAE before | MAE after (all / accepted) | Availability before → after | Rejected | Rep errors before → after |
|---|---|---|---|---|---|
| Bright, side-on | 2.5 | 2.5 / 2.5 | 100 → 100% | 0% | 0 → 0 |
| Indoor | 2.8 | 2.8 / 2.8 | 100 → 100% | 0% | 0 → 0 |
| Dim | 6.5 | 6.5 / 6.5 | 93.1 → 91.9% | 8.1% | **20 → 0** |
| Dim, confidence uninformative | 6.3 | 6.3 / 6.3 | 98.3 → 97.0% | 3.0% | **6 → 0** |
| Backlit | 7.3 | 7.3 / 7.3 | 65.1 → 62.4% | 37.6% | **30 → 0** |
| Uneven shadow | 6.2 | 6.2 / 6.2 | 100 → 99.0% | 1.0% | 0 → 0 |
| 30° off side-on | 3.1 | 3.1 / 3.1 | 100 → 100% | 0% | 0 → 0 |
| 45° | 6.6 | 6.6 / 6.6 | 100 → 100% | 0% | 0 → 0 |
| 60° | 10.5 | 10.5 / 10.5 | 100 → 100% | 0% | 0 → 0 |
| Frontal | 8.3 | 8.3 / 8.3 | 100 → 100% | 0% | 0 → 0 |
| Far (1.4× noise) | 2.9 | 2.9 / 2.9 | 100 → 100% | 0% | 0 → 0 |
| Slow (4 s/rep) | 2.0 | 2.0 / 2.0 | 100 → 100% | 0% | 0 → 0 |
| Fast (1.2 s/rep) | 3.5 | 3.5 / 3.5 | 100 → 100% | 0% | 0 → 0 |
| Near ankle hidden periodically | 3.5 | 3.5 / 3.5 | 100 → 99.9% | 0.1% | 0 → 0 |
| Left/right swaps (frontal) | 8.2 | 8.2 / 8.2 | 100 → 97.1% | 2.9% | 0 → 0 |
| Ankle jumps | 2.6 | 2.6 / 2.5 | 100 → 97.5% | 2.5% | 0 → 0 |
| Subject lost 600 ms | 2.6 | 2.6 / 2.6 | 96.6 → 96.6% | 3.4% | 0 → 0 (recovery 600 ms) |

Hip flexion follows the same pattern (bright 4.5°, dim 5.6°, backlit 6.2°, 60° 7.3°,
frontal 7.5°, fast 5.9°). Run the suite for the full table, RMSE and jitter.

### Reading the results honestly

- **The gate does not make angles more accurate.** The filter is unchanged, so all-frame
  MAE is identical before and after. What changed is which frames count: miscounted
  repetitions in poor light fall from 20 to 0 (dim) and from 30 to 0 (backlit), at the
  cost of the rejected frames shown. The miscount figure is a net count per session, so an
  over-count and an under-count in the same session would cancel.
- **The ≤5° engineering target** is met in this synthetic model for knee flexion side-on
  to 30° in bright or indoor light at any tested speed and distance. It is **not** met
  beyond 30° off the movement plane (6.6° at 45°, 10.5° at 60°, 8.3° frontal) or in dim,
  backlit or unevenly lit conditions (6.2–7.3°). Hip flexion meets it only up to 45° in
  good light, and not for fast movement (5.9°). These are not real-world guarantees.
- **Backlight stays poor.** More than a third of frames are rejected and the angle error
  is 7.3°. The app tells the user to move the light; it cannot measure through it.
- **Clean frames are not rejected** at any tested camera angle or speed (0%, asserted).

### Filters compared

The task asked for One Euro and Kalman to be compared with the existing pipeline. Two
candidates were built (`bench/confidence-filter.mjs`) and are benchmarked beside it:

| | Bright MAE / jitter | Fast MAE / jitter | Dim MAE / jitter |
|---|---|---|---|
| Existing One Euro + outlier filter | 2.5° / 1.12° | 3.5° / 1.29° | 6.5° / 7.42° |
| Confidence-weighted One Euro | 2.6° / 1.12° | 3.5° / 1.28° | 6.5° / 7.40° |
| Constant-velocity Kalman | 2.2° / 2.23° | 2.3° / 2.32° | 6.9° / 8.20° |

The confidence-weighted One Euro is indistinguishable from the existing filter. Kalman
lags less on fast movement but roughly doubles jitter and is worse in dim light; no
parameter setting tried matched the existing jitter. **Neither was adopted.** The app
keeps its existing filter, and the candidates live under `bench/`, not in the app.

### Cost

Pure-JS cost of filtering plus the gate: p50 0.016 ms, p95 0.018 ms per frame on the
development machine (pose inference excluded). In the browser on that machine, Heavy on
GPU ran at about 11 ms inference with the engine active.

### Independent reviews

Five independent reviews (architecture, biomechanics, performance, privacy, UX) were run
on the change. Fixed as a result, each with a test where one applies:

- a sustained gate failure no longer ends a repetition that the exercise would have kept;
- a one-frame torso dropout no longer counts as tracking loss;
- free tracking accepts a seated or waist-up person;
- rejected frames carry no angle into repetition depth, range of motion or tempo;
- an unmistakable swap stays flagged instead of only its first frame;
- a hidden shoulder or hip no longer switches the integrity checks off;
- the frame where a jumped joint returns is no longer rejected;
- the model upgrade no longer retries a model the device cannot run;
- Precision mode no longer overrides the chosen camera size;
- the Anatomy preview mounts only while all three of its capabilities are available, and a
  test pins the held modules outside the app's import closure;
- the setup check no longer covers the camera view during the countdown; status text is
  held 2 s so it is readable and announced once; wording that read as an accuracy claim
  was replaced.

Left open, by decision:

- Enhancement runs on the CPU with a pixel readback. A GPU path would remove most of the
  cost; it was not built.
- The image-quality sample (twice a second, 320 px) runs on the frame path. Measured at
  0.7 ms on a desktop.
- The locked Anatomy button is still a disabled control with a screen-reader description
  and a hover title; keyboard users cannot focus it to read the reason.
- The quality panel's angle label describes the active movement's primary joint, not every
  angle in the list.

### Not measured

- Real people against a reference system (motion capture, goniometer). No such data exists
  in this repository, and licensed datasets are restricted (see `docs/validation.md`).
- Real lighting. The image-quality thresholds and the enhancement trial are tested on
  synthetic images and synthetic tracking responses; no dim-room footage was processed.
  In the browser the engine was exercised end to end with a synthetic video feed and no
  person in view (camera path, model load, lighting guidance, setup check, mode switching).
- Heavy / Full / Lite accuracy against each other. That needs real footage.
- Phones. CPU, GPU and memory were not profiled on any device; 720p/1080p and 60 fps
  behaviour was not measured on real cameras.
- Clothing, body types, footwear, backgrounds, camera heights, tilt and partial framing
  beyond what the landmark-degradation model expresses.
- Shoulder, elbow, lunge, sit-to-stand and balance movements in this suite (squat only).

## Supported conditions and limits

- **View**: the movement plane within about 30° of the image plane for knee and hip.
  Beyond that the app says so in the setup check and the angle label changes to estimated.
- **Light**: even light from in front of the person. Backlit and very dim scenes are
  detected and named in every mode. Only Low Light mode also rejects frames because the
  image itself is poor; Adaptive and Precision reject on what poor light does to the
  landmarks (low confidence, missing joints, jumps), not on the image assessment.
  The image assessment is made on a copy 320 pixels wide, and its blur and noise limits
  are set for that size.
- **Enhancement comparison (Low Light)**: the arms are tried one after another, about
  1.5 s each, not on the same frames, so a change in the scene between arms can sway it.
  It starts over when brightness shifts, the movement changes or the model is switched,
  and an arm is kept only if it loses no landmarks and jitter was measured and not worse.
  The enhanced copy is at most 480 pixels tall; unprocessed input may be larger. The
  comparison is between those two real configurations, so that cost is part of the result.
- **Missing depth**: a landmark without depth is passed on and recorded as missing, never
  as zero. 3D angles are then unavailable, and the Anatomy observation for that frame is
  dropped (its validation requires finite depth). MediaPipe reports depth for every pose
  landmark, so this path is not expected in normal use.
- **Subject size**: at least 320 source pixels tall (400 in Precision mode). Precision
  mode uses the camera size chosen in Settings; it does not force 1080p, because for a
  person filling more than about half the frame the extra pixels are never used.
- **Balance timing**: a rejection shorter than 0.4 s is bridged, as a gap between camera
  frames already is; a longer one ends the hold. Hold time is not built from rejected frames.
- **Left/right swaps**: detected when the two sides are apart in the image (front or
  oblique views). An unmistakable swap stays flagged until the sides cross back, for at
  most 3 s. Side-on, where the two sides overlap, a swap cannot be detected.
- **Frame rate**: integrity checks compare consecutive frames up to 250 ms apart; the
  limb-length limit scales with the interval. Below about 4 fps nothing is compared.
- **Uncertain joints**: a jump of a joint the model itself reported as uncertain rejects
  the frame only when it is gross (twice the speed limit) and on the side being measured.
  Smaller spikes are left to the existing outlier filter.
- **Low Light mode**: the enhancement trial takes about 6 s of tracked frames and repeats
  if the scene brightness changes markedly or the model changes. The enhanced copy is
  capped at 480 px high. On a desktop the two heavier arms cost roughly 12–23 ms per frame
  at that size (pure JS, measured in Node); on a phone they are expected to exceed the
  frame budget, and the trial then rejects them for latency only after trying each for
  45 frames. Cost is not re-checked after an arm is adopted.
- **Browsers**: focus, exposure and white-balance controls and frame-rate selection depend
  on the camera driver; where unsupported they are skipped without error.

## Anatomy: why it is locked on the regular web app, and what is left

The regular site rejects Anatomy **by design**. `src/anatomy/preview-gate.mjs` opens the
surface only on the opt-in loopback development server or the allowlisted cloud-preview
hosts, each with a build-stamped marker. The committed `index.html` carries no marker,
and the project's own documents forbid widening the allowlist until the release hold is
lifted. That gate is unchanged by this work.

Added: `src/anatomy/capability-gate.mjs`, which sits **under** the surface gate and can
only narrow it. On an authorized surface it separates what is educational and
development-qualified from what is held, each with its own blocker:

| Capability | State | Blocker |
|---|---|---|
| Illustrative body reference | Available on authorized surfaces | — |
| Illustrative muscle and joint guides | Available on authorized surfaces | — |
| Study and practice (fixture content) | Available on authorized surfaces | Reviewed study content is a separate admission; its release inventory is empty |
| Licensed anatomical meshes | Held | No asset has cleared licence review; manifests are empty |
| Face and hand tracking | Held | Privacy review; external qualification (T01, T03) |
| Anatomy recording and replay | Held | Privacy review and replay-consent qualification |
| Clinical interpretation | Held | No clinical validation exists |

To make the educational capabilities available on the regular web app, the owner still
has to:

1. Accept the T-series release requirements. Formal acceptance stands at 0 of 36;
   T01–T03 need external evidence, T06 and T10 are pending qualification, T36 is the hold.
2. Decide the production host and add it to the surface gate allowlist with a build
   marker, through the reviewed deployment process.
3. Complete the privacy review before any face, hand or replay processing is enabled.
4. Clear licences for any third-party asset before it ships. The 23 candidate assets are
   on hold with unclear licences.

None of these can be done from code alone, and none was bypassed.

## Two-camera triangulation (evaluated, not built)

A second synchronized camera would address the largest measured error: angles outside
the image plane (6.6–10.5° at 45–60°), which a single camera can only estimate.

What it would need, all in the browser:

- two `getUserMedia` streams (two cameras on one device, or a second device over WebRTC,
  which introduces a peer connection the app does not have today);
- a one-time extrinsic calibration (a printed board or a body-based routine);
- frame pairing by capture timestamp, with a tolerance tied to movement speed: at 30 fps
  an unsynchronized pair can be 17 ms apart, about 5° of knee angle in a fast squat;
- two pose inferences per frame, roughly halving frame rate on one device;
- triangulation with per-landmark confidence weighting, and a fallback to the existing
  single-camera path whenever one view drops.

Recommendation: build it as a separate optional mode behind its own setting, after the
single-camera path has been validated on real footage, because calibration error and
synchronization error must be measured against a reference before triangulated angles
can be called measurements. The single-camera path does not depend on it.

## Deployment state at the time of writing

*2026-12-25: Auto-Deploy is off and this work is live on Render ([record](../../../docs/engineering/DEPLOYMENT_LEDGER.md#render-deployment-of-8a6fba8-2026-12-25)). What follows describes 2026-12-13.*

Verify the live Render service's auto-deploy setting before any merge to `main`:
`render.yaml` sets `autoDeployTrigger: 'off'`, but the dashboard setting is separate and
was found **on** (trigger "commit", branch `main`) when queried on 2026-12-13. Nothing in
this work was merged, pushed or deployed.
