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

### 2026-12-24, before any score: the OpenCap files (closes open items 1 to 4)

Written from the files on disk, before any tracker has seen a clip. Zip `LabValidation_withVideos.zip`, 19977058086 bytes, SHA-256 `c36f8c24b8c779b742ad69711644f0d79a6da1d2e57ecde40a97b127309ed5b1`.

**People.** The set has 10 folders, `subject2` to `subject11`. `subject6` has reference files but no video; its `VideoData/README.txt` says the participant chose not to share them. So 9 people can be scored, not the 10 the table above says. Codes: `P01` to `P09` are `subject2`, `3`, `4`, `5`, `7`, `8`, `9`, `10`, `11`, in that order.

**Trials (item 1).** Each person has exactly four squat or sit-to-stand trials, and all four are used: `squats1`, `squatsAsym1`, `STS1`, `STSweakLegs1`. Each movement is reported as its own row. The gate is judged on the two squat trials together (`squats1` and `squatsAsym1`); each is also shown alone.

**Cameras (item 1).** Five phones, `Cam0` to `Cam4`. OpenCap's own script (`ReproducePaperResults/labValidationVideosToKinematics.py` in `stanfordnmbl/opencap-core`) names `Cam1` and `Cam3` as the ±45° pair and `Cam2` as 0°, which leaves `Cam0` and `Cam4` as ±70°. The set's calibration files agree on the order: measured against `Cam2`'s viewing direction, `Cam0` and `Cam4` sit at 58° to 70° and `Cam1` and `Cam3` at 32° to 43°, one on each side, for all 9 people. "70°" and "45°" are therefore the paper's nominal names, not measured angles. `Cam2` is not scored.

- 70° view: `Cam0` and `Cam4`. 45° view: `Cam1` and `Cam3`. Each camera gets its own table.
- The gate is judged on the worse of the two 70° cameras.
- Clip used: `VideoData/Session0/<Cam>/<trial>/<trial>_syncdWithMocap.avi`. All 144 such clips exist (9 people, 4 trials, 4 cameras): 720×1280, 60 frames a second, MPEG-4 in AVI. The preparation command is unchanged apart from the input name.

**Clock (item 2).** Every reference `.mot` starts at 0 s and has 100 rows a second. 132 of the 144 clips are as long as their reference file to within 0.02 s. The other 12 are the `STSweakLegs1` clips of `subject3`, `subject7` and `subject9`, which are 1.00 s, 0.87 s and 1.92 s shorter than the reference. A shared clock is not assumed for any clip: the lag is estimated per trial as fixed above, and a trial whose lag cannot be found is "failed". The 1.92 s case is close to the ±2000 ms search limit.

**Knee columns (item 3).** `knee_angle_r` and `knee_angle_l`, in `OpenSimData/Mocap/IK/<trial>.mot`, in degrees, bend positive (0° to 3° standing, 87° to 124° at the bottom of `squats1`). The `180 − x` conversion above stands.

**Both knees in view (item 4).** One frame per person per 70° camera was looked at, taken at the deepest right-knee bend of `squats1`. Both legs are in the picture for all 9 people in both cameras. The far knee is partly behind the near leg in most of them. This is one frame each, judged by eye; how often the tracker reports each knee is measured in the run itself.

**What the clips are not.** The legs carry reflective markers, tape and EMG sensors, several people wear a face mask, and the room is a motion lab. A tracker may behave differently on a student in plain clothes.

### 2026-12-24, before any paper-settings score: PBL at the paper's settings

Written after the demo-settings score was known (10.04°, a fail) and on the same 36 clips, so it is not blind. Every value below comes from the paper (Peiffer et al., [PMC13562619](https://pmc.ncbi.nlm.nih.gov/articles/PMC13562619/), Methods), the authors' own code, or OpenCap's calibration files. None was chosen by looking at an angle error, and none may be changed after the score.

**Restored** (`pc_check.py --recipe paper`):

| Setting | Demo | Now | Source |
| --- | --- | --- | --- |
| Steps | 10,000 | 25,000 | Paper |
| Learning rate | 1e-3 falling to 1e-7 | 1e-3 falling to 1e-6 | Paper |
| Time points per step | every frame | 300 | Paper |
| Keypoint confidence | 1 for every keypoint | 10 altered views of each frame; spread turned into 0 to 1 by a sigmoid with its half at 30 mm and a width of 10 mm. The keypoint is the mean of the 10 views | Paper. How the spread is measured (views matched in scale first, then the root of the summed x, y and z variances) is from the authors' PosePipeline, `wrappers/bridging.py` |
| Lens | Galaxy S20 at 1080×1920 | The iPhone 12 Pro lens OpenCap measured, at the clips' own 720×1280, with its full distortion | OpenCap's `cameraIntrinsicsExtrinsics.pickle` |
| Phone tilt | none | One fixed tilt per camera, given to PBL as its phone attitude. PBL then also starts the pelvis 1.5 m from the camera, as the paper does | Same file, from the calibration board on the wall |

**Not restored, and why:**

- *Tilt from the phone's motion sensor.* OpenCap did not record one. The board stands in for it; if the board hung off plumb, the tilt is off by as much. Compass heading is unknown, so the camera is said to look along the model's rest direction, which treats `Cam0` and `Cam4` alike.
- *The 5-pixel limit in the 2D error.* The paper says 5; the authors' released code has 50 written into it. The code is left as released.
- *One body size fitted across all of a person's clips.* The paper does this per session. Here each clip is fitted alone, because a student's check is one clip.
- *The authors' person tracker, and the looser person detector that goes with it.* The demo's detector is kept: it found a person in every frame of all 36 clips.
- The pose detector is not told the lens, because the authors' pipeline does not tell it either.

**Judged by** the same gate reading as before: both squat trials together, `Cam0` and `Cam4`, worse knee, worse camera. 5° or less passes. Over 5° and up to 10° is "feedback only". Above 10° is a fail, as the owner decided for the demo settings.

**Order of work.** First `check_paper_fit.py`, which uses a made-up person and no clip. Then one gate clip for its time and memory; its angles are not compared with the reference. Then the other 35. Scored once, when all 36 files exist. If the tool has to be corrected, all 36 are run again with the corrected version and the log says so; `score-pbl.mjs` refuses a mix.

### 2026-12-24, before any RTMPose angle: how RTMPose is run and judged (task 2.7)

Written while the PBL paper-settings batch was running and unscored. The live score (9.4°) and the PBL demo score (10.04°) were known.

- **Run:** `rtm_check.py`, rtmlib 0.0.16, `BodyWithFeet`, mode `performance`, the two model files already on the PC (checksums saved with every result), on the graphics card. The same 36 prepared gate clips as PBL.
- **Person followed:** the largest box the person detector finds in each frame. The number of frames with more than one person is saved.
- **A frame with nobody in it is left out.** rtmlib itself does not do this: when its detector finds no one, it guesses a skeleton from the whole picture. The tool therefore calls the detector first.
- **Angle:** 180° minus the angle between hip, knee and ankle in the picture, for each knee. It is a flat, 2D angle. The cameras are not side-on, so a bent knee can look more or less bent than it is. That is part of what is measured, and it is not corrected here.
- **No threshold on the keypoint scores**, and lens distortion is not removed. This is the library as shipped.
- **Scored** by `score-pbl.mjs DATA_DIR rtmpose`, through the same path as PBL, with the same smoothing, time matching and exclusions.
- **Judged** as a PC check, by the same gate reading: both squat trials together, `Cam0` and `Cam4`, worse knee, worse camera. 5° or less passes, over 5° and up to 10° is "feedback only", above 10° is a fail.

### 2026-12-24, before any REHAB24-6 number: how the correction is fitted and judged (task 2.8)

Written while the PBL paper-settings batch was running and unscored. The live score (9.4°) was known, so whoever wrote this knew the live engine's bias on the OpenCap clips. No angle had been computed from REHAB24-6.

- **What it corrects:** the live engine's deepest squat bend, one number per rep. It says nothing about any other angle on the screen, and it is not fitted for the PC checks.
- **Data:** the squats of REHAB24-6 (exercise 6, 9 people, 9 recordings), prepared by `rehab_prepare.py`. One clip per direction the person faces, because a recording mixes two directions and two recordings are longer than the clip runner's 3600 frames. Views used: the side view (camera 18 while the person faces camera 17) and the half-profile (both cameras). The front view is not used.
- **Reference:** the angle at the knee between the set's own hip, knee and ankle joint centres, in 3D. This is not the same definition as OpenCap's `knee_angle`, so part of any fixed offset may be the definition and not the tracker.
- **Left out, by the set's own labels:** reps marked `mocap_erroneous`, and reps where a noticeable part of another person is in that camera's picture (level 2 or 3). Everything else follows the exclusions above.
- **Lag:** estimated per clip and knee on the whole reference, then kept for the usable reps.
- **The line:** one straight line for both knees and both views, `corrected = a + b × app`. Every person weighs the same. It is fitted as tracker against reference and then turned round, because the direct fit pulls every number towards the group's usual squat depth and looks better without correcting anything. If the tracker follows the reference with a slope under 0.5, there is no correction. Beyond the fitted angles the shift at the nearest end is used.
- **Test:** each person is corrected by a line fitted on the other eight.
- **Rule for using it:** on people left out, the worst row (view and knee) must have a smaller mean absolute error, and the worst range must not get wider. Otherwise no correction is used, and that is the result.
- **OpenCap:** the line is then applied once to the live results on the gate clips and printed beside them. Gate 2 stays decided on the uncorrected numbers. The line is not refitted after that.

### 2026-12-25, before any correction number: two repairs to the task 2.8 rules

Written before any REHAB24-6 clip was cut or tracked. Only the labels and the reference joints had been read.

- **One clip per unbroken stretch in one direction**, not one per direction. In `PM_105` the person faces camera 17, then turns to the half-profile, then faces camera 17 again. That is 10 stretches facing camera 17 and 9 in half-profile, so 28 clips. Which reps count does not change.
- **No range, no approval.** If the worst row has too few people for a range, the correction is not used. The rule already asked for a range that does not get wider; the first version of the tool let a missing one through.

### 2026-12-25, before any correction number: the far knee in the side view (task 2.8)

Changed after 2 of the 28 clips had been tracked. What had been seen: how many frames gave a knee angle, and the smallest and largest live angle in those two clips. No error against the reference had been computed.

- **What was wrong:** in the first side-view clip the right knee, which is behind the left leg, got no angle in any of 3321 frames. A row without values can never improve. If the other side-view clips are the same, the rule above could not have approved any correction, whatever the data said.
- **Now:** in the side view only the knee nearest the camera (left) is fitted and judged. The half-profile keeps both knees. A row without values, or with too few people for a range, still blocks approval.
- **Stricter as well (the owner's condition):** on people left out, the near knee in the side view must get a smaller mean absolute error, and no other judged row may get a larger one. This comes on top of the worst-row rule above.
- **Far knee:** reported on its own as coverage, the number of frames with an angle in each side-view clip, or "unmeasured". Nothing is claimed about its accuracy.
- **Effect:** approval becomes possible where it probably was not. It does not touch gate 2.
- **To check before the error is read:** that the left knee is the measured one in every side-view clip.

### 2026-12-25, after the gate scores, before the correction score: what `trust-data.json` holds (task 2.9)

The plan names this file but its format is not in the repo. The format below is mine, approved by the owner. It was written after every gate score was known, so it only repeats rules that were already fixed and adds none that could change a result.

- **Where:** `src/detective/knowledge/trust-data.json`, made by `bench/detective-trust-data.mjs` from the scored files. No number is typed in.
- **Per tracker, movement and view:** each camera and knee with people, trials, failed trials, reps, share measurable, mean absolute error, bias, SD and range.
- **`gate`:** `passes`, `feedback_only` or `fails` by the limits above, on the worst knee and camera. Only the squat in the 70° view is judged; everything else is `not_judged`. A missing error or range fails.
- **`show`:** `with_range` only for a measure that passed, `feedback_only` for that band, `hidden` for everything else, including what was not judged. A small error in a view the gate does not judge stays hidden.
- **`correction`:** `not_scored` until task 2.8 is scored, then `helps` with its line, or `not_used` without one.
- **Not connected:** nothing in the app reads this file. What students see is the owner's decision.

### 2026-12-25, AFTER the correction score: a correction can be held (task 2.9)

Written after the result was known, so it is not a rule fixed in advance. It can only hold a correction back, never approve one.

- **Why:** the correction passed the rule of task 2.8 and then made three of the four lab rows worse. With the format above, `trust-data.json` would have said `helps` and given the app a line to use.
- **Now:** `helps`, with its line, only if the rule is met and no lab row gets a larger mean absolute error. If the rule is met but a lab row gets worse, or no lab row was checked, the status is `held`, with the reason and without the line. `not_used` is unchanged.
- **Not changed:** the task 2.8 rule, its result, and gate 2. The owner can undo this.

### 2026-12-25, after all scores: the app shows the live range (owner's decision)

- **Rule:** no live knee angle without its range beside it. The range is the worst one of the live squat rows at 70°, read from `trust-data.json`, and only while that measure says `with_range`.
- **Where it applies:** squats, Full model, Auto angle setting, and a body turned at most 35° from side-on by the app's own estimate. The accepted cameras stood about 20° to 32° from side-on; the next pair, at about 47° or more, was not accepted. A true side view (0°) was not tested on this set and is included as a judgement, because the app asks for it and it is the view the 2D angle is made for. Anything else is marked as unknown. No number is borrowed from another movement, view or model.
- **What it stands for:** the deepest bend of a squat, averaged per person. The app shows it beside the angle at every moment of the squat, which is more than was tested. The sentence under the dial says so.
- This replaces "Not connected" in the entry on `trust-data.json`.

### 2026-12-25, before any Heavy angle: how the Heavy model would be run and judged

**Not blind.** Written after every other score was known, including the Full model's on these same 36 clips (9.4°, ±35.4°, worst row `Cam4` left knee). No angle from the Heavy model on these clips had been computed. **Not approved:** the owner has not yet decided whether to run it. This entry only fixes the rules in case they do.

**Why.** Computers start on Heavy with the default settings, and the app shows "Range unknown" there because only Full was scored. (Phones did too in the release of 2026-12-25, `8a6fba8`, until the owner had them start on Full.) Full stays the headline and gate 2 stays as decided, whatever Heavy does.

**Run.** `run-live-heavy.sh`, which calls the same `live_clip_run.py` and clip runner as task 2.5 with `--model heavy`.

- **Clips:** the 36 gate clips only: `P01` to `P09`, `squats1` and `squatsAsym1`, `Cam0` and `Cam4`. Each clip's checksum must match `SHA256SUMS.txt`, before the run and again when scored.
- **Same as for Full:** MediaPipe Tasks Vision 1.2.3 from the saved tracker files, Microsoft Edge, 30 frames a second, the whole clip, the squat rep rules, the `adaptive` pass, GPU. The tracking, filter, angle and rep code the clip runner uses has not changed since the Full run (`700dae3`).
- **Model:** `pose_landmarker_heavy.task` with the checksum in the table above. The tracker falls back to Full or Lite, or to the CPU, without stopping. A run where that happened in either pass does not count and is not saved.
- **Output:** a new folder, `opencap-runs/live-heavy`. The Full results are not touched.
- **Order:** first one clip, for its time only; its angles are not compared with the reference. Then the other 35. A run that stopped may be repeated with the same code. If the code has to change, all 36 are run again into another new folder, and the log says so.

**Score.** `score-pbl.mjs DATA_DIR heavy`, once, when all 36 files exist. It gives no score if a clip is missing, or if a file has another model, model file, clip checksum, processor or code version. The angles are the ones the app recorded (`live`), as for Full. Time matching, exclusions and failed trials are unchanged. The held correction is not applied.

**Judged by** the gate reading already in use for the live engine: both squat trials together, `Cam0` and `Cam4`, worse knee, worse camera, mean absolute error **under 10°**, read before rounding. A row without an error or a range fails.

**Range,** same definition: the outer edge of the confidence interval of the 95% limits, larger side, one value per person. The app's number is the widest of the four rows.

**What each outcome would mean for the app.** None of them changes the app by itself. Any change is a separate step and the owner's decision.

| Outcome | Meaning |
| --- | --- |
| Passes | Heavy may be proposed for its **own** range, under the same conditions as Full: squats, Auto angle setting, at most 35° from side-on. Full's ±35° is never used for Heavy, or the other way round. If Heavy's range is wider than Full's, the wider number is the one shown |
| Fails | Heavy keeps "Range unknown". Its error is reported. Whether computers should then start on Full is a separate question |
| Cannot be scored (it does not run on the GPU, or not all 36 clips finish) | Heavy keeps "Range unknown", and the log says why. No partial score |

- **Heavy better or worse than Full:** reported side by side as a description. 9 people and one run each are too few to call one model more accurate.
- **If Heavy is ever added to `trust-data.json`,** the app must first pick the range by model. Today it takes the first live squat entry and allows it for Full only.
- **What it would not show:** the same limits as for Full. Lab clips, 9 people, no true side view, no hand-held phone, and nothing about how fast Heavy is on a student's computer.

### 2026-12-25, before any Heavy error: a knee the tracker hardly ever saw

The owner approved the Heavy run. All 36 clips finished, on one code version (`e44fdfa`), without a failure. The first try at scoring stopped with an error and gave no score: nothing was printed or saved except the line that all 36 files are clean.

**Cause.** In both `Cam0` clips of `P01`, Heavy gave the far (left) knee an angle in 0 of 240 and 7 of 270 frames. The scoring script stopped at a knee with fewer than 10 values. Full never came near that.

**Rule, unchanged.** "If no lag gives enough overlap, the trial is failed: counted, not scored." Fewer than 10 values can never be matched in time, so such a trial is failed for that knee. Its reps count as unmeasurable, and a person left without a value is listed. `detective-validate.mjs` now does this instead of stopping. An angle name the app does not have is still an error.

**What was known when this was written.** For every clip and knee, in how many frames there is an angle, for Heavy and for Full. No Heavy angle and no error. The knee seen less had an angle in 55% of the frames in the middle clip of the 36 (from 0% to nearly all), against nearly all with Full in 34 of 36 clips.

- **Clips not run again.** The change is in the scoring script. The code that made the 36 files is not touched, and the score still checks that one version made them all.
- **To be reported with the score, whatever it is:** failed trials, people and share measurable for each row. A low share means the error describes only the reps in which the knee was seen. The pass rule itself does not change.
