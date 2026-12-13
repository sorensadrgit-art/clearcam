# Enhanced home ROM: release verification

Date: 2026-12-13. Companion design: [research and implementation plan](enhanced-motion-plan.md).

## Release identity

Deployment was verified against the committed runtime below. The companion documentation is a later documentation-only commit; it does not change the deployed files.

- Source branch: `feat/kinelab-enhanced-home-rom` in `sorensadrgit-art/clearcam`.
- Original precision-engine baseline: `bb1a061b25c979bd61b4a6577eb101d2794b15fe`.
- Preserved intervening candidate additions: `6e878ddb06b0565c10e3807a8de4ac6f3de0b489`.
- Final runtime commit: `27ee04e729952d5152b37713eb27ec80a1635051`.
- Immutable enhanced preview: <https://be3e6443.kinelab-anatomy-preview.pages.dev>.
- Stable candidate alias: <https://kinelab-unified-candidate.kinelab-anatomy-preview.pages.dev>.
- Final CI evidence: [run 49111871903](https://github.com/sorensadrgit-art/clearcam/actions/runs/49111871903): **success**; Node 24, Node 26, Python and Chromium jobs all passed.

## Verified software behavior

| Area | Evidence and observed result | Boundary of the result |
| --- | --- | --- |
| Motion components | 1,651 Node tests passed, including full-chain framing, aspect-ratio geometry, per-angle rejection, display continuity, lighting, stored preferences, and recording/offline-analysis behavior. | Deterministic software tests; no camera or patient accuracy inference. |
| Anatomy/offline compatibility | 261 offline/PR0 tests passed, including camera lifecycle generation fences and unchanged negative controls. | Preserves existing authorization and lifecycle behavior; does not qualify held Anatomy features. |
| Deployment controls | Eight preview policy/build tests passed. Two independent builds produced identical manifests. The frozen legacy accuracy benchmark remains byte-identical, SHA-256 `145cb60460c6539c8f4e499f0e8f609eb92e1132acbd8f0335eef31b3c47286e`. | The old benchmark is a compatibility check, not evidence that the new enhancement is clinically accurate. |
| Backend/privacy additions | Seven synthetic backend-contract tests and four repository privacy-boundary tests passed. Other existing Python checks are included in CI. | Tests use synthetic inputs; no live backend data changed. |
| Guided browser flow | Seven guided tests passed: startup, observed angle and personal target, loss/recovery, stopped stream, responsive CTA, accessible target label, and authorized Anatomy navigation. | Synthetic camera/pose fixtures; no real patient. |
| Browser accessibility | Four tests cover keyboard settings, focus, recording indicator and reflow across eight widths from 320 to 1,920 px. A 9 px sidebar overflow exposed by Chromium 160 at 1,024 px was traced to an inherited two-column sidebar rule and corrected without relaxing the assertion. | Automated accessibility coverage; intended-user usability remains untested. |
| Existing Anatomy browser flows | Fourteen lifecycle and thirteen Study tests passed. Fixtures explicitly open the new disclosures before inspecting hidden telemetry, and reopen Anatomy after a deliberate reload. All prior numeric, loss, permission and recovery assertions remain. | Illustrative/fixture Anatomy capabilities only. |
| Actual model integration | On enhanced preview `58869622` at source `a143cd3`, the real MediaPipe SDK, WASM files and Heavy model each returned HTTP 200. Final source `27ee04e` changes only responsive CSS rules; all JavaScript/model configuration bytes are identical. Heavy initialized with its WebGL delegate, four inference calls returned, and Stop ended the canvas stream. Zero page errors or failed requests were observed. | Artificial checkerboard video produced zero landmarks, correctly leaving the current angle unavailable. This verifies actual model loading/execution, not human-pose accuracy or physical camera behavior. |
| Deployed guided interaction | On the HTTPS candidate, a separate synthetic-pose test displayed an observed 82-degree angle, paused on occlusion without advancing peak/target progress, and released its stream on Stop. Desktop and narrow-phone CTA/layout checks passed. | The estimator is stubbed in this interaction test; it is deliberately separate from the real-model smoke test. |
| Served files and headers | All 158 served runtime assets matched the committed SHA-256 manifest on both the immutable preview and stable alias. `/` and `/export` returned 200; `/export.html` redirected to `/export`. The export view has no camera/sensor permission and denies framing. | Final `be3e6443` and stable-alias asset checks both passed after the CSS-only deployment. |

The final full CI run passed on the deployed source and includes Node 24, Node 26, Python and Chromium. Its nine browser suites passed all 146 tests (14 lifecycle, 13 Study, 4 accessibility, 7 guided ROM, 41 stock visual, 51 T30, 8 continuity video, 7 imports and 1 exact pose-input). Local Chrome 158 and exact bundled Chromium 160.0.8195.19 checks are distinguished. The short-phone layout was also corrected so Start remains within a 320 by 640 initial viewport without hiding instructions or reducing the 44 px action target. A pass in one browser was not treated as a substitute for the other.

## Reported defect coverage

**Framing.** The original follow transform was replayed against 3,045 pose-bearing frames from the supplied private export. With an explicitly assumed 16:9 source/stage aspect and 0.55 landmark threshold, the original median display zoom was 2x; the enhanced transform kept all these incomplete-chain frames at native 1x. This demonstrates removal of the display crop under that replay assumption. The export does not contain source dimensions or video and cannot establish physical field of view, a required home distance, or why ankles were absent. The original recording was free tracking, so missing knee/hip angles are not described as a failed squat test. No private session payload or video was committed.

**Lighting.** Dark, bright, backlit and sudden-change fixtures verify bounded tone mapping, subject-aware metering, pre-pose acquisition trials, evaluated fallback, unsupported camera controls and discrete exposure steps. Low-confidence or missing observations remain unavailable. Real lighting, noise and motion blur were not measured.

**Precision and persistence.** In six synthetic geometry scenarios, all eleven injected isolated spikes were rejected, no clean observations were falsely rejected, and accepted clean movement had no additional guard-induced lag. Small-jitter error was unchanged. Error fell in the spike scenarios because inconsistent observations became unavailable; the plan reports availability alongside RMSE. The 250 ms continuity layer is display-only, visibly stale, and excluded from angles, ROM extrema, repetitions, target completion and exports. Real occlusion recovery and anatomical accuracy remain unmeasured.

**Beginner navigation.** Movement selection and Start are prominent; current angle, optional personal target and one positioning cue are near the camera. Mobile keeps a compact current/target strip beside the video. Advanced diagnostics and authorized Anatomy tools remain available through disclosures. The practice target is blank initially and is not an automatically prescribed treatment target.

## Default configuration and preserved state

Fresh preview storage uses Maximum enhancement, an ideal 1080p capture request, a Heavy model preference with supported model/hardware fallback, responsive lighting, structural framing, medium coordinate smoothing, per-angle rejection and bounded display continuity. Unsupported capture capabilities fall back without preventing startup. The active model and lighting state remain visible. More processing cannot overcome an absent landmark or poor camera view.

Existing explicit settings are respected. Recording remains opt-in. Recordings stay in the browser origin where they were created; this release does not migrate or delete them. Raw evidence and per-angle rejection metadata remain distinguishable in exports.

Cloudflare changes are confined to the `kinelab-unified-candidate` preview of `kinelab-anatomy-preview`. The production branch remains `anatomy-cloud-preview`, with canonical deployment `5043898d-3096-4c23-9963-da2ed846ae03` and production source `07eccea919bef9d1ee9ba29c1db811fc2cc4c7d2`. Railway, Supabase, Render, DNS and existing user data were not modified.

## Qualification still required

| Qualification | Required evidence before making a stronger claim |
| --- | --- |
| Typical home framing | Real phone/laptop cameras, portrait and landscape orientation, seated/standing movements, varying body proportions and available space. Verify the required chain stays visible throughout each chosen movement. |
| Low-light performance | Consented real video across measured light levels, backlighting, skin tones, clothing/backgrounds and movement speeds. Compare valid-observation rate, false acceptance, angle jitter, blur and latency with enhancement on/off. |
| Brief occlusion recovery | Known occlusion/out-of-frame intervals; time to fresh reacquisition; no completed target, repetition or timed hold accumulated from unavailable measurements. |
| Joint-angle agreement | Per-exercise, per-plane comparison with an independent reference such as a calibrated goniometer/optical system; report bias, agreement/error distribution, repeatability and missing-data rate together. Monocular inferred world coordinates are not calibrated 3D ground truth. |
| Patient usability | First-time users starting a session without instruction, interpreting current versus target and unavailable measurements, reading at actual camera distance, and navigating with relevant accessibility needs. |
| Sustained device operation | iOS/Android/laptop camera permission behavior, GPU/CPU fallback, frame cadence, thermal/battery limits and supported exposure controls on real hardware. |

No physical-camera, participant or clinical qualification was performed in this release. Automated checks and real-model startup support an engineering preview; they do not establish clinical use or a numerical anatomical accuracy specification.

## Reproduction

```sh
node --test apps/kinelab-motion/tests/*.test.mjs
node --test tools/kinelab-cloud-preview/*.test.mjs
python test/test_backend_contracts.py
python test/test_privacy_boundaries.py
python -m unittest apps/kinelab-motion/tests/test_guided_rom_browser.py -v
python -m unittest apps/kinelab-motion/tests/test_accessibility_basics_browser.py -v
python -m unittest apps/kinelab-motion/tests/test_anatomy_development_lifecycle_browser.py -v
python -m unittest apps/kinelab-motion/tests/test_anatomy_study_release_browser.py -v
node apps/kinelab-motion/bench/enhanced-angle-validation.mjs --json
bash tools/kinelab-cloud-preview/build.sh /tmp/kinelab-verification-build
node tools/kinelab-cloud-preview/verify-candidate.mjs be3e6443 < /tmp/kinelab-verification-build-manifest.json
```

Run the offline/PR0 suites and the pinned Python/Chromium setup as specified in `.github/workflows/ci.yml`. The build output directory must not already exist. Browser interaction tests use isolated local fixtures and never require the supplied private session.
