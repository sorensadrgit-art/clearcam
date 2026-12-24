# Movement detective: test protocol for the measuring contest (phase 2)

Written 2026-12-23, before any score exists. The commit that adds this file must be older than the first result. Nothing here has been run on real video yet.

This is a practice tool for physical-therapy students. It does not diagnose, and these tests do not qualify any device.

## Rules for changing this file

- A change is added at the bottom under "Amendments", with its date and reason, before the score it affects is computed.
- A change made after seeing a score is reported as such next to that score.
- No setting, threshold or filter is tuned on the clips scored here. Any correction is fitted on REHAB24-6 only and tested on people left out of the fit (task 2.8).
- SUMediPose is not downloaded or opened until the method is frozen.

## Clips

| Item | Fixed now |
| --- | --- |
| Set | OpenCap lab validation, file set `LabValidation_withVideos`, 10 adults |
| Movements | Squats and sit-to-stands. Every such trial in the set is used |
| Views | The cameras at 70° and at 45°. Each view gets its own table |
| Preparation | Each clip is converted once to a constant 30 frames a second with no sound, before any tracker sees it: `ffmpeg -i in.mp4 -an -vf fps=30 -c:v libx264 -crf 16 out.mp4`. The checksum of the converted clip is saved with the results |
| People | Codes such as `P01`. No names enter the repo or the results |

The widest camera sits at 70°, so no clip is a true side view. The set has no single-leg squat and no step-down. The results say nothing about the front-view knee path.

## Trackers

| Engine | How it is run | Reported |
| --- | --- | --- |
| Live (MediaPipe, the app's own pipeline) | `bench/clip-runner.html`, sampling at 30 frames a second, with tracker files loaded from a local copy (task 2.4). The `adaptive` pass is the one scored, because it is what the app runs. The Full model is the headline, because it is the phone default; Heavy is reported beside it | Tasks 2.5 |
| PC check (PBL) | Section 8 of the plan, at the pinned commit, with every setting that differs from the paper written beside the result | Task 2.6, plus minutes per clip and peak memory |
| RTMPose through rtmlib | `BodyWithFeet`, mode `performance`. Knee angle from hip, knee and ankle positions | Task 2.7 |

## Angles

- **Scored:** knee bend, left and right, as separate rows. Reference columns `knee_angle_l` and `knee_angle_r`, converted with `180 − x` to the app's convention (180° is a straight knee).
- **Reference:** the set's own marker-based result for the same trial, as an OpenSim `.mot`.
- Hip and ankle angles are reported only if the same definition exists on both sides. A hip angle from OpenSim (thigh against pelvis) is not the app's hip angle (trunk against thigh) and is not scored against it.

## Time matching

- The lag between tracker and reference is estimated per trial by cross-correlation of the two knee series: search ±2000 ms in 10 ms steps, at least half of the samples overlapping (`estimateLag`).
- If no lag gives enough overlap, the trial is "failed": counted, not scored.
- A lag is never set by hand to improve a score.

## What counts as one value

- A rep is found by the app's own rep rules for that exercise.
- A rep's value is the extreme knee angle inside the rep, taken from recorded samples on both sides: the deepest bend for a squat. For a sit-to-stand the app's rep rule reports the straightest knee, so that is what is scored there; the squat is the movement the gate is judged on.
- **A person counts once.** Their value is the mean over all of their scored reps in that view. Agreement is then computed across people. Pooled reps are printed beside it for contrast only and are never the reported interval.
- Because of this, the limits describe a value averaged over a person's reps, not a single rep.

## Exclusions, all fixed in code before any score

| Excluded | Rule |
| --- | --- |
| A rep | Fewer than 90% of its samples present on both sides; or a gap over 80 ms in the tracker's samples; or a gap over 50 ms in the reference's samples (`src/validation/compare.mjs`) |
| A trial | Time matching failed |
| A person | Never. A person with no scored rep has no value and is listed as such |

Nothing is excluded for having a large error. Every excluded rep and failed trial is counted in "share measurable".

## Metrics, per engine, joint and view

| Column | Meaning |
| --- | --- |
| People, trials | People with a value; trials used; trials failed |
| Share measurable | Scored reps ÷ (scored + excluded reps) |
| Mean absolute error | Each person's mean absolute rep error, then the mean over people |
| RMSE | Each person's root-mean-square rep error, then the mean over people |
| Bias | Mean over people of (tracker − reference), in the app's convention |
| Limits | Bias ± 1.96 × SD across people, each with its 95% confidence interval |
| Range | The outer edge of the limits' confidence interval, larger side. With fewer than 3 people there is no range and the measure stays `hidden` |

Every number is labelled as a mean, a median or an RMSE. Published figures are compared only with the same kind.

## Gate 2

- The gate is judged on the squat, in the 70° view, on mean absolute error, and on the worse of the two knees.
- Live: under 10°. PC check: 5° or less.
- If the PC lands between 5° and 10°: "feedback only". If live misses: the numbers are dropped, as the plan says.

## Open, to close before the first score

These cannot be filled in until the files are on disk. Each is closed by an amendment below.

1. The exact list of trials and which camera files are the 70° and 45° views.
2. Whether the reference `.mot` shares a clock with the videos, and its sample rate.
3. The names of the knee columns in the reference files.
4. Whether both knees are visible in the 70° view for every person.
5. The tracker file checksums (task 2.4).

## Amendments

### 2026-12-23, before any score: tracker files (closes open item 5)

The live engine is run with `tools/kinelab-pc-check/live_clip_run.py run`, which answers the tracker's requests from saved files, checks each against its checksum and refuses every other outside request. MediaPipe Tasks Vision 1.2.3:

| File | Bytes | SHA-256 |
| --- | --- | --- |
| `+esm` (library) | 154938 | `34b0433c30a4d141b23c38e525b4d4414b4c8c3332f852eea260d3a6b0ac00e3` |
| `vision_wasm_internal.js` | 336624 | `2aa5fd3fdd3d8208cd7587df0bb19fb6925c4ea16a76dd025aedc1f64d6a6309` |
| `vision_wasm_internal.wasm` | 14665716 | `225bc06c0f51a9cf31fea0e9e0b0243e9e01fb5ef332cc1a7fa6656dbdfdaabf` |
| `pose_landmarker_full.task` | 9398198 | `5134a3aad27a58b93da0088d431f366da362b44e3ccfbe3462b3827a839011b1` |
| `pose_landmarker_heavy.task` | 30664242 | `64437af838a65d18e5ba7a0d39b465540069bc8aae8308de3e318aad31fcbc7b` |
| `pose_landmarker_lite.task` | 5777746 | `59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a` |

The clip runner always asks for the Full model. Scoring Heavy "beside it" needs a way to choose the model there, which does not exist yet; until it does, only Full is scored live.

### 2026-12-23, before any score: failed trials and rep windows (from the review of PR 121)

- A trial in which the app's rep rules find no rep is "failed" too, and is marked `no_reps`. It is never left silently empty.
- The reps found in a failed trial count as unmeasurable, so they lower "share measurable".
- For a clip-runner export, rep windows come from the rep state the runner recorded during the run. They are not rebuilt from the angles.
- A measured `.mot` may bring columns that are not scored (a hip for sit-to-stand). They only let the app's rep rules run.
