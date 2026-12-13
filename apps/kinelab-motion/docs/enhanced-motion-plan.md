# KineLab enhanced motion release: research and implementation plan

Research date: 2026-12-13. Baseline: ClearCam commit `bb1a061b25c979bd61b4a6577eb101d2794b15fe`.

## Outcome and boundaries

Build an isolated Cloudflare Pages candidate that makes a guided range-of-motion session understandable to a beginner, preserves the visible kinematic chain, adapts inference to changing illumination, and improves the stability and continuity of angle feedback. Keep the existing no-build ES module architecture and the unified Motion / Anatomy surface. Railway, Supabase, Render, production DNS, existing production deployment, and stored user data are outside this change.

Maximum enhancement becomes the default configuration for a new installation. This means the best available evidence-preserving pipeline with explicit, observable hardware fallback. It does not mean maximizing crop, contrast, confidence thresholds, prediction, or processing cost. Existing explicit user settings and saved sessions must remain usable.

The work targets software defects and predictable numerical behavior. Neither deterministic geometry tests nor a successful deployment can establish anatomical accuracy, usability with real patients, or clinical suitability. Physical-camera and clinical qualification remain separate gates.

## Evidence from the reported failure

The baseline framing implementation uses a target fill of `0.80` and a maximum display zoom of `2`. This can magnify an otherwise usable camera view and hide distal landmarks during movement. The user's private export contains 3,056 frames over 102.622 seconds; the inspected export has no valid in-bounds ankles and null knee/hip angle measurements. This was free tracking, not a squat session: absent lower-body coverage is not evidence of a failed squat measurement. The export also contains accepted elbow-angle transitions of approximately 147.5 to 54.2 degrees in 33 ms and 147.1 to 103.4 degrees in 32 ms. These motivate temporal-innovation tests; without ground truth they do not prove the true movement or its measurement error. The evidence supports investigating framing and missing-joint handling; it does not distinguish hardware field of view, pose-estimator error, camera orientation, or display cropping by itself. No private session payload or identifying video is to be committed or uploaded as a public test fixture.

## Open-source candidate survey

Licenses below describe the inspected project code. A code license is not a blanket license for every downloadable model checkpoint, dataset, or dependency. Exact artifacts and their terms must be checked before introducing them. Recommendations are engineering judgments for this browser-local release, not claims of measured superiority on the user's recordings.

| Candidate | Verified code license / source | Useful component or approach | Decision and reasoning |
| --- | --- | --- | --- |
| MediaPipe Pose Landmarker / BlazePose | [Apache-2.0 license](https://github.com/google-ai-edge/mediapipe/blob/master/LICENSE); [official Web task](https://developers.google.com/edge/mediapipe/solutions/vision/pose_landmarker?tab=Web) | Existing browser inference; 33 image-space and estimated world-space landmarks; visibility/presence; Heavy/Full/Lite variants; tracking and redetection | **Retain as the release estimator.** Prefer Heavy in the maximum profile, retain GPU-to-CPU and model-size fallback. Existing landmark mapping and privacy behavior remain compatible. Do not describe inferred world coordinates as calibrated 3D measurements. |
| MMPose / RTMPose / RTMW | [Apache-2.0 license](https://github.com/open-mmlab/mmpose/blob/main/LICENSE); [deployment guide](https://github.com/open-mmlab/mmpose/blob/main/docs/en/user_guides/how_to_deploy.md); [RTMPose paper](https://arxiv.org/abs/2303.07399) | Strong alternative pose-estimation family; explicit keypoint schemas; ONNX export; benchmark comparator | **Reserve for an evaluated alternative backend.** Its published benchmarks do not prove better joint angles on this camera/session. Browser deployment needs preprocessing, checkpoint selection, decoding, keypoint remapping, download budgeting, and device benchmarks. This release does not pretend to integrate RTMPose merely by adding its name to settings. |
| rtmlib | [Apache-2.0 license](https://github.com/Tau-J/rtmlib/blob/main/LICENSE); [project](https://github.com/Tau-J/rtmlib) | RTMPose-family inference with ONNX Runtime / OpenCV, avoiding the full training stack | **Candidate for an offline benchmark harness.** Python runtime is not a drop-in browser dependency. Useful for comparing the same consented clips in a later benchmark without changing the deployed privacy architecture. |
| CMU OpenPose | [official restricted license](https://github.com/CMU-Perceptual-Computing-Lab/openpose/blob/master/LICENSE) | Multi-person pose association; BODY_25 anatomical coverage; an established comparison pipeline | **Do not incorporate its code or weights.** The inspected license is restricted to noncommercial internal research, with distribution and derivative restrictions; it is not a permissive open-source deployment license. Native runtime cost is also mismatched to this browser-only release. Personal use does not make public redistribution unrestricted. |
| Sports2D | [BSD-3-Clause license](https://github.com/davidpagnon/Sports2D/blob/main/LICENSE); [project](https://github.com/davidpagnon/Sports2D); [authors' software paper](https://joss.theoj.org/papers/10.21105/joss.06849.pdf) | Joint/segment angle conventions, pose-to-angle pipeline, confidence handling, smoothing and export workflow | **Use as a design and validation reference.** Implement compatible general geometry and validity concepts in existing JavaScript rather than shipping its Python application. Any later copied implementation must retain attribution and notices. A 2D projected angle remains view-dependent. |
| Pose2Sim | [project and BSD-3-Clause license](https://github.com/perfanalytics/pose2sim); [package license declaration](https://github.com/perfanalytics/pose2sim/blob/main/pyproject.toml) | Confidence-aware filtering, camera calibration, multi-camera triangulation, OpenSim workflow; OpenPose-compatible pose data | **Use as a validation and future multi-camera reference.** Calibration and triangulation are valuable routes to stronger 3D evidence but cannot be silently reproduced from a single uncalibrated webcam. No multi-camera or OpenSim accuracy claim is made here. |
| FreeMoCap | [AGPL-3.0 license](https://github.com/freemocap/freemocap/blob/main/LICENSE); [project](https://github.com/freemocap/freemocap) | Camera synchronization, calibration, reconstruction and inspection workflow | **Reference only in this change.** Multi-camera desktop workflow differs from the target. Avoid merging AGPL implementation code into the ClearCam GPL-3.0 application without a deliberate licensing/distribution decision. The exclusion is scope and license management, not a claim that AGPL software is unusable. |
| OpenCap core | [Apache-2.0 license](https://github.com/opencap-org/opencap-core/blob/main/LICENSE); [authors' validation paper](https://pmc.ncbi.nlm.nih.gov/articles/PMC10586693/) | Calibrated smartphone-video pipeline, musculoskeletal modeling, independent reference measurements | **Use as a qualification reference.** Its calibrated multi-view system and validation do not transfer to this monocular application. Reusing an estimator alone would not reproduce its validated pipeline. |
| One Euro Filter | [authors' algorithm and license-linked implementations](https://gery.casiez.net/1euro/); [JavaScript implementation](https://github.com/casiez/OneEuroFilter/blob/main/javascript/OneEuroFilter.js) (BSD) | Speed-adaptive low-pass filtering: lower jitter when still, lower lag during movement | **Adapt the method within the existing filtering pipeline.** Use source timestamps, per-joint validity, bounded gaps and reset semantics. Tune in the units actually filtered. MediaPipe already contains smoothing, so test combined lag and do not stack filters blindly. The project has implementations under different licenses; the JavaScript version is the relevant BSD candidate. |
| Kinema knee ROM | [project and explicit no-license statement](https://github.com/NMS-Rehabilitation-Research-Center/kinema-knee-rom) | Browser goniometry UX; explicit knee-flexion convention and model/measurement caveats | **Do not copy code.** No project license was selected in the inspected repository. Its public workflow is useful context, and ordinary vector-angle mathematics is implemented independently. It is not evidence of validated clinical accuracy. |
| OpenCV illumination reference | [official histogram equalization / CLAHE documentation](https://docs.opencv.org/4.x/d5/daf/tutorial_py_histogram_equalization.html) | Contrast-limited local histogram equalization and interpolation between tiles, avoiding uncontrolled amplification | **Use as an algorithm reference for the existing inference-image enhancer.** Do not add the full OpenCV runtime merely for a small preprocessing operation. Contrast improvement is not evidence of improved detector accuracy until measured. |

## Chosen architecture and concrete changes

### 1. Body-structure framing and camera field of view

1. Replace tight fixed-fill zoom with bounds derived from reliable skeletal landmarks and the selected exercise's required kinematic chain. Include extremities and useful movement margin rather than just torso or a central anchor.
2. Preserve the full source image for inference. Display transforms must never change source coordinates, angle calculations, recording dimensions, or confidence gates.
3. Use a conservative default that retains the native camera view. Where display auto-framing is offered, cap enlargement, expand immediately when a reliable landmark approaches an edge, and contract slowly with hysteresis. Missing distal joints must cause wider framing or a positioning cue, never tighter zoom around the remaining torso.
4. When supported, request the widest camera zoom setting rather than commanding zoom-in. Capability checks and rejected constraints must degrade without blocking camera startup. Software cannot widen a camera's physical field of view.
5. Give directional and exercise-specific setup guidance: show the required shoulder/elbow/wrist or hip/knee/ankle chain, identify missing landmarks, and show that camera orientation/position needs adjusting. Do not require whole-body framing for an upper-limb exercise unnecessarily.

### 2. Responsive lighting and contrast

1. Make illumination assessment responsive to sudden changes, with timestamps and a faster sampling interval than the baseline 500 ms where the device budget permits.
2. Use image statistics and, when available, a reliable body-region sample to avoid a bright background hiding a dark subject. Bound gamma/contrast and retain highlight headroom. Reduce enhancement smoothly when good lighting returns.
3. Apply enhancement to a dedicated inference canvas. Do not destructively alter camera video, session evidence, or geometric coordinates. Avoid geometric crops or aspect-ratio distortion.
4. Prefer capability-gated continuous exposure and white balance, with a throttled best-effort adjustment. [The W3C camera-control draft](https://w3c.github.io/mediacapture-image/) defines exposure-mode, compensation, zoom and capability ranges; actual browser/hardware support must be detected. Do not assume these controls exist, or force long exposures that cause motion blur.
5. Evaluate enhancement with pose-confidence/measurement-validity evidence and observable failure fallback. A brighter image is not automatically a better measurement. Keep insufficient-light states explicit and avoid promoting dark, blurred or absent landmarks to valid observations.

### 3. Joint-angle precision and brief-occlusion continuity

1. Preserve a strict separation between observed measurement data and visually stabilized display data. Use aspect-correct image geometry for 2D angles; clamp numerical inputs and reject nonfinite or degenerate segments. Do not confuse the interior knee angle with flexion (`180 degrees - interior angle`).
2. Make per-joint state freshness explicit. Confidence must be based on all required landmarks, not an average that hides one missing endpoint. An isolated dropout in one chain must not invalidate independently observed joints.
3. Use bounded, timestamp-aware smoothing for valid observations and reset stale state on camera/session/exercise changes, long gaps, or timestamp discontinuity. Add an original per-angle temporal innovation guard for guided slow ROM, rejecting an isolated implausible angular jump without freezing sustained legitimate changes. Test noise, jump rejection, accepted slow ROM, reacquisition and step-response lag together. This guard detects inconsistent observations; it does not estimate ground-truth anatomical accuracy.
4. Bridge brief occlusion only for visual continuity, for a short explicit horizon. Held/predicted landmarks and angles must be labelled as held/reacquiring and excluded from recorded valid measurements, ROM extrema, repetitions, target completion, and summaries. Do not fabricate an anatomical path through an occlusion.
5. Reacquire fresh observations promptly. No displayed hold may indefinitely refresh itself. Missing confidence or out-of-frame data must not be upgraded by smoothing.

### 4. Beginner guided session UI

1. Put a clear `Start ROM session` action and exercise choice before expert controls. Organize the flow as choose movement, position camera/body, move with feedback, review progress.
2. Show the current observed angle and user-selected target together, with a visible target marker, numeric labels, and a short action cue. A target is a user/clinician-selected goal, not an automatically prescribed anatomical norm.
3. Keep the setup cue, selected side/joint, tracking state and session progress visible alongside the camera. Do not rely on color alone. Distinguish live observed feedback, briefly held visuals and unavailable measurements.
4. Group detailed diagnostics/settings behind progressive disclosure while preserving their functionality. Preserve keyboard use, readable contrast, touch targets, reduced motion and narrow-screen layouts.

### 5. Maximum enhancement defaults

Provide a named maximum-enhancement profile that combines Heavy preference, ideal 1080p capture with supported lower-resolution fallback, adaptive hardware fallback, responsive subject-luminance tone-mapping trials, capability-aware exposure, skeletal framing, medium motion-tuned smoothing, the per-angle innovation guard, and bounded display continuity. Ideal 1080p is a capture request, not a promise of native sensor detail. Keep validity gates enabled. Recording stays opt-in. Do not silently overwrite stored sessions, calibration, or explicitly saved user preferences. Expose active model/fallback and enhancement status accurately. Do not add a new server, inference runtime or model checkpoint licensing burden for this release.

## Verification plan and acceptance criteria

| Area | Automated evidence required | Physical or clinical evidence still required |
| --- | --- | --- |
| Framing | Synthetic full-body and partial-body fixtures; portrait/landscape geometry; raised wrists/wide stance; edge extremities; missing ankles; zoom never crops required observed chain; unchanged source geometry | Typical home distances across phone/laptop cameras; hardware auto-framing/zoom; seated and standing users with different body proportions |
| Lighting | Dark/bright/backlit image fixtures; fast light change; bounded adaptation and recovery; no mutation of original frame; unsupported/rejected camera constraints; confidence gate/fallback behavior | Real low-light detector stability, blur/noise, skin tones, clothing/backgrounds, auto-exposure behavior, sustained device performance |
| Angles and tracking | Known 2D/3D geometry, aspect ratios, degenerate values, noise and step response; one-joint dropout; bounded hold expiration; no held/predicted value in ROM/reps/target completion; reset and reacquisition | Ground-truth goniometer or calibrated optical comparison, view sensitivity, bias and agreement by movement; occlusion recovery on real video |
| Guided UX | Browser startup path; exercise/target changes; keyboard accessibility; mobile/desktop layouts; error/loading/permission states; clear missing-data state | First-time patient usability and comprehension, readability at actual camera distance, accessibility with intended users |
| Defaults / regression | Fresh settings load maximum profile; stored settings remain compatible; existing tests pass; no session data migration/deletion; permission and recording semantics preserved | Device thermal/battery/load behavior under the maximum profile |
| Deployment | Preview-only Cloudflare deployment; manifest/file checks; HTTP/module loading and browser smoke checks; source commit tied to deployed candidate | Physical camera in deployed HTTPS origin, camera permissions on target browsers |

The private session may be replayed locally for diagnostic comparison, with only aggregate results reported. Because it has no validated reference joint angles or raw camera exposure evidence, it cannot establish absolute joint-angle error or prove lighting improvement.

## Release reporting

Record the implementation commit, preview URL, test commands/results and any test exclusions. Distinguish deterministic algorithm tests, browser interaction tests, real estimator/video tests, physical-camera tests and clinical validation. Use `enhanced preview ready for physical-camera evaluation` only when the software and deployment checks have actually passed. Do not state clinical readiness or a numerical accuracy improvement without independent ground truth.

## Licensing and provenance of this change

ClearCam is GPL-3.0. This plan favors original JavaScript changes and the already-integrated MediaPipe dependency. No CMU OpenPose, FreeMoCap, unlicensed Kinema, or new model checkpoint is introduced by this plan. If implementation later copies a permitted component, add its exact copyright notice, license and source revision, and identify the modified files. Merely consulting a project or paper is not described as importing or forking its code.

## Angle-observation implementation and measured software results

Implemented in `src/precision/joint-angle-stabilizer.mjs`. The guard accepts a selected joint angle only when its image-space chain is in frame and reliable and the raw integrity validator does not reject it. Its configurable innovation threshold is `max(12 degrees, 720 degrees/second * elapsed seconds)` against the last accepted observation. It reacquires a stable new pose after three agreeing observations, or resets an obsolete reference after a gap longer than 250 ms. Source changes reset the reference. These constants are conservative artifact heuristics for guided ROM, not physiological limits.

No additional angle low-pass filter was added: the existing motion-tuned coordinate filter remains responsible for smoothing. Accepted angles are unchanged, which avoids another layer of delay and peak attenuation. A rejected observation is null. The display may handle brief continuity separately, but held, predicted, stale or display-only landmarks cannot enter this observation path.

Optional `rejectedAngles` recording metadata preserves rejection per joint, including explicitly unavailable/occluded angle inputs. Original `rawAngles` remain available as evidence; offline analysis masks rejected joints before filtering and again after interpolation. Independent valid joints remain usable. The mask survives JSON export, compact storage without raw angles, and offline CSV generation. Older recordings without this optional field retain their prior behavior.

The reproducible experiment is `node bench/enhanced-angle-validation.mjs --json`. It uses exact synthetic elbow geometry and the unchanged `computeFrameAngles` implementation at 30 Hz. It does not run MediaPipe, a physical camera or a clinical protocol.

| Synthetic case | Baseline RMSE | Enhanced accepted-observation RMSE | Enhanced availability | Additional findings |
| --- | ---: | ---: | ---: | --- |
| Clean slow ramp | 0 degrees | 0 degrees | 100% | 120-degree peak-to-peak ROM preserved; no added measured lag |
| Clean slow sine | 0.0026 degrees | 0.0026 degrees | 100% | Rounding-level error unchanged; no added measured lag |
| Stationary small jitter | 1.0279 degrees | 1.0279 degrees | 100% | Jitter unchanged; no unsupported claim of further smoothing |
| Stationary with isolated injected spikes | 11.6640 degrees | 1.0324 degrees | 98.33% | All 5 injected spikes unavailable; no clean false rejection |
| Slow sine with isolated injected spikes | 11.2517 degrees | 1.0314 degrees | 98.33% | All 6 injected spikes unavailable; no clean false rejection |
| Brief occlusion / out-of-frame wrist | 4.1637 degrees | 0.0026 degrees | 97.22% | 6 low-confidence and 4 out-of-frame observations unavailable; no invented replacement |

The lower error in degraded cases comes from quarantining inconsistent or unavailable observations. On the identical accepted frames, baseline and enhanced numerical error are equal. Reporting availability beside error is essential; these figures are not a new camera or clinical accuracy specification.

Targeted verification: `node --test tests/enhanced-angle-precision.test.mjs tests/offline-analysis.test.mjs tests/sessions.test.mjs tests/session-recorder-video.test.mjs` passed **39/39 tests**, including 24 new angle and recording-integration tests. This is a component-level result; full application, browser and deployment status must be recorded separately after those checks complete.

## Implementation decisions after review

| Concern | Implemented decision | Primary files |
| --- | --- | --- |
| Full-chain framing | Native view for an incomplete/clipped chain; at most 1.12x display enlargement for a complete, safely framed chain. Expand faster than contracting and honor reduced motion. Request the camera's minimum supported hardware zoom. | `tracking/auto-frame.mjs`, `tracking/framing-assistant.mjs`, `tracking/camera-acquisition.mjs`, `app.mjs` |
| Changing illumination | Sample at 200 ms; include subject luminance; bounded adaptive tone mapping and a conservative CLAHE blend compete against unmodified inference. Evaluate confidence, validity, jitter and measured cost before adoption. Recovery without baseline latency is refused. | `precision/image-quality.mjs`, `precision/image-enhance.mjs`, `precision/precision-engine.mjs` |
| Hardware exposure | Capability-checked compensation, at most 1.25 EV around baseline and at least 1,200 ms between requests. Preserve negotiated focus, size and frame-rate constraints. Respect discrete hardware steps; return toward baseline in normal light. Defer hardware requests during image comparisons and invalidate comparisons after an applied current-camera request. | `tracking/exposure-adapter.mjs`, `app.mjs` |
| Slow devices | Prefer Heavy, with visible supported fallback. A periodic enhancement retry needs both five seconds and 45 settled observations, allowing the model controller's 30-observation latency window to finish. The enhanced inference copy can retain 720-pixel height in maximum mode. | `precision/precision-modes.mjs`, `precision/precision-engine.mjs`, `tracking/mediapipe-runner.mjs` |
| Measurement continuity | Per-angle innovation rejection; optional per-joint recording rejection masks persist through offline analysis. Display-only continuity expires after 250 ms and uses visibly dashed, dimmed joints. It cannot create a valid angle, repetition, target completion or recorded measurement. | `precision/joint-angle-stabilizer.mjs`, `tracking/pose-continuity.mjs`, `sessions/session-recorder.mjs`, `sessions/offline-analysis.mjs`, `overlays/skeleton-renderer.mjs` |
| Interrupted movement | A timed hold stops accumulating on the first rejected observation. Sustained repetition loss and actual model changes restart partial movement state while retaining completed totals; reacquisition must observe a fresh starting posture. | `precision/exercise-observation.mjs`, `precision/precision-engine.mjs`, `app.mjs` |
| Beginner navigation | Choose movement, position, then start. Current angle, optional personal target, one positioning cue and progress stay close to the camera; advanced telemetry and authorized Anatomy tools use disclosures. Anatomy navigation opens its existing gated tools; it does not grant a new capability. | `ui/guided-rom.mjs`, `index.html`, `styles.css`, `app.mjs` |
| Defaults | Maximum enhancement and ideal 1080p on a fresh origin; existing explicit settings survive. Recording remains manual. No new server, model checkpoint, data migration or clinical target is introduced. | `settings/settings-schema.mjs`, `precision/precision-modes.mjs` |

During implementation, the existing candidate advanced to `6e878ddb06b0565c10e3807a8de4ac6f3de0b489`. Its compatible exercise-coach, backend lifecycle, privacy and deployment-verification additions were preserved in the enhanced branch. The structural framing implementation supersedes that candidate's fixed 1.25x cap. The earlier 2x framing comparisons remain explicitly comparisons against the original `bb1a061` baseline, not the intervening candidate.

Browser regression fixtures now open the intentionally collapsed detailed panels before inspecting their contents. Numeric, lifecycle, loss, convention-switch, permission and recovery assertions remain in place. Actual model loading is qualified separately from synthetic-pose interaction tests. Release-level evidence and the remaining physical-camera/clinical work are recorded in the accompanying verification report.
