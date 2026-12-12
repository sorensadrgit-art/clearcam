# Exact scaled Pose input lease — implementation evidence

## Local commits, in application order

Worktree: `C:/Users/soren/Projects/clearcam-anatomy-foundation/anatomy-exact-pose-input`, branch `feat/kinelab-exact-pose-input`. Pinned starting parent `db91c415a8db6f919019dadc5b47b11e3d7b6640`; the initial and final worktrees were clean. Both commits used command-scoped `Hermes Agent <hermes-agent@users.noreply.github.com>`; neither was pushed.

| Commit | Parent | Entire file list (relative to `apps/kinelab-motion/`) |
|---|---|---|
| `aa10fdebed1471f66a29ea4aae40e0d723045579` `test(kinelab): synchronize GLB withdrawal fixture` | `db91c415a8db6f919019dadc5b47b11e3d7b6640` | `tests/anatomy-development-sdk-scene.test.mjs` only |
| `4ad0e0a8e001b2f75d896c80e890aad4ed0186aa` `feat(kinelab): add opt-in exact scaled Pose input lease` | `aa10fdebed1471f66a29ea4aae40e0d723045579` | `src/tracking/mediapipe-runner.mjs`, `src/anatomy/pose-input-broker.mjs`, `tests/anatomy-pose-input-lease.test.mjs`, `tests/test_anatomy_pose_input_browser.py` |

## Implemented boundary (T08/T10/T12/T16 prerequisite only)

- `createPoseInputBroker({ runner, sessionToken })` binds a session and Pose runner generation and starts unready. A future caller must explicitly set readiness, opt in per call using `broker.detectForVideo(video, timeMs, {sessionToken, frameId})`, and close it when that session/model goes away. The wrapper returns `{ result, lease }`; `result` is the original runner result, with the original `landmarks` and `worldLandmarks` references. A branded one-use request cannot be replaced by an arbitrary runner argument, a timestamp match or a post-hoc video read.
- The runner marks only its existing *successful scaled draw*. It does not expose the reusable canvas/context to the lease holder. The copy is taken synchronously from that same canvas before the unchanged `landmarker.detectForVideo(source, timestampMs)` call. There is no second video draw, timer or inference loop. Readback is restricted to intact, same-realm, opaque sRGB RGBA8 buffers. The detached copy is verified byte-for-byte, then the source is verified again before a successful synchronous Pose invocation can grant the lease. Detectable same-size source mutation, replacement, or nested runner entry invalidates admission. A failed Pose call still propagates its original exception; any provisional copy is disposed.
- A lease owns one detached canvas at the exact SDK input size (axis cap 2,048; area cap 1,048,576 pixels). Its frozen stamp contains the caller's exact `sessionToken`, `frameId` and fractional `timeMs`, Pose `poseGeneration`, original `sourceWidth`/`sourceHeight`, and normalized `width`/`height`. The source dimensions belong to the existing T05 body coordinate contract; they are not overwritten with the normalized bitmap dimensions. Frame ID and time must each advance within the broker. The caller must transfer the canvas once to T08 with the body derived from *that returned result*, or discard it with `disposePoseInputFrame`. Broker and runner retain no optional pixels after the call. The fixture exercises T08 replacement, Stop/reset disposal of pending input and retirement of an already borrowed frame on settlement; it does not zero a frame still used by T08.
- Explicit direct, adaptive-direct, headless, failed draw, invalid/missing source dimensions, unreadable/lost/unsupported context, non-opaque pixels, size caps, invalid or stale capture identity, no Pose, unready video/capability, Pose initialization or replacement, reentry, asynchronous/malformed result, and inconclusive copy all deny the optional lease. None selects a different Pose source or scales Direct. The ordinary two-argument call never probes optional video readiness, reads back pixels, allocates a second canvas or invokes the broker. The runner imports the passive handshake module; the off path has only synchronous reentry bookkeeping, not another timed step or SDK call.
- A certified input proves pixels at the synchronous Pose call boundary, **not** sensor timestamp accuracy, SDK-internal sampling/preprocessing, number of people, face/hand association, or match quality. No detector/provider/app code activates here. Production code adds no permissions, external requests, storage, output or device use. No actual MediaPipe runtime/model/camera and no private or recorded participant samples were exercised. The browser witness covers opaque sRGB canvas capture in the installed Chrome and Edge versions, not mobile, IO timing, performance/device qualification, or hostile code with authority to replace browser intrinsics or transiently mutate SDK inputs. A future application integration must supply the capture identity before Pose, carry the matching body after Pose, and drive readiness and Stop/Flip disposal. There is no readiness or subject-association claim outside that prerequisite.

## Separate fixture race

The original target test body was the same at `5fef11e` and `db91c41` (SHA-256 from the test title through its closing text: `f406f44896ad650c1c79fad4b3aa0b9026ef775bed685ba38740e444cac66ad1`). With only the second cranium digest completion delayed, unmodified RED on both Nodes exited **1**: expected `['fixture-cranium','fixture-digit']`, actual `['fixture-digit']`; probe counters `{"cranium":2,"digit":2,"delayed":1}`. The test was aborting before the cranium decoder had entered. The fixture now awaits both real entry signals, confirms early cranium disposal while the digit decode remains pending, then awaits binding retirement and asserts both disposals exactly once and zero canvas contexts. GREEN with the same probe exited **0**, **1/1** on both Nodes with the same probe counters. No provider code changed and no resource defect reproduced once both entries were observed.

```bash
probe='file:///C:/Users/soren/AppData/Local/hermes/cache/scratch/kinelab-candidate-provider-qa-emb2e4p9/delay-one-fixture-digest.mjs'
name='^withdrawal during GLB decode disposes late assets and never touches the canvas$'
# Run with each $engine below.
"$engine" --unhandled-rejections=strict --import "$probe" --test --test-reporter=tap --test-name-pattern="$name" apps/kinelab-motion/tests/anatomy-development-sdk-scene.test.mjs
```

Logs: `exact-pose-fixture-red-{24,26}.tap`, `exact-pose-fixture-green-{24,26}.tap`. Full seeded **probe only on the one case**; ordinary full suite used no probe.

## TDD and regression commands/output

Commands ran from the stated worktree. `$engine` was `node` (`v24.23.0`) or `C:/Users/soren/AppData/Local/hermes/tools/node-26.12.1-win32-x64/node.exe` (`v26.12.1`). Logs and benchmark bytes are beside this report.

```bash
node --unhandled-rejections=strict --test --test-reporter=tap --test-name-pattern='^the lease carries the successful stock scaled pixels and exact capture stamp$' apps/kinelab-motion/tests/anatomy-pose-input-lease.test.mjs
node --unhandled-rejections=strict --test --test-reporter=tap --test-name-pattern='^non-opaque input' apps/kinelab-motion/tests/anatomy-pose-input-lease.test.mjs
node --unhandled-rejections=strict --test --test-reporter=tap apps/kinelab-motion/tests/{anatomy-pose-input-lease,mediapipe-scaling,anatomy-scheduler,anatomy-observation}.test.mjs
"$engine" --unhandled-rejections=strict --test --test-reporter=tap apps/kinelab-motion/tests/*.test.mjs
"$engine" --unhandled-rejections=strict apps/kinelab-motion/bench/accuracy-bench.mjs --json
```

| Check | Node 24 | Node 26 | Evidence files |
|---|---:|---:|---|
| Missing same-call lease (RED, before implementation) | 0/1, exit 1 | Not needed for RED | `exact-pose-lease-red.tap`: assertion `expected a same-call lease of the actual scaled Pose input` with actual `null`. The temporary RED fixture invoked the real stock runner and returned no optional lease if the module was absent; that fallback was removed for GREEN. |
| Non-opaque false admission (RED, before the opacity guard) | 0/1, exit 1 | Not needed for RED | `exact-pose-alpha-red.tap`: actual lease vs expected `null` even though the simulated normalized bytes matched. |
| Focused new + existing scaling/observation/scheduler | 47/47, exit 0 | Covered by full suite | `exact-pose-lease-green-final.tap` |
| Clean pinned full Motion baseline | 871/871, exit 0 | 871/871, exit 0 | `exact-pose-baseline-motion-{24,26}.tap` |
| After fixture-only change, full Motion | 871/871, exit 0 | 871/871, exit 0 | `exact-pose-fixture-motion-{24,26}.tap` |
| After both changes, full Motion | 884/884, exit 0 | 884/884, exit 0 | `exact-pose-candidate-motion-{24,26}.tap`; 0 fail, cancelled, skipped or todo on each. |

The benchmark command emitted **9,165 bytes** on each engine, preliminary and final. Compared the raw files with `Path(...).read_bytes()` and `assert candidate == baseline`, then checked size and SHA-256 against the frozen value in `docs/kinelab-anatomy/DEVELOPMENT-VERIFICATION-REPORT.md`: **`145cb60460c6539c8f4e499f0e8f609eb92e1132acbd8f0335eef31b3c47286e`**. All checks exited 0. Artifacts: `exact-pose-{baseline,candidate}-{24,26}.json`. This is the synthetic stock biomechanics output, not a real SDK timing comparison.

## Real native browser witness

Used the installed Python Playwright `1.64.0` via command-local `PYTHONPATH`; no install, credentials, local server or external assets. A fresh sandboxed Chromium context intercepted every request; exactly one initially blank fixture document and three local source module URLs were fulfilled in process. The fixture set `Permissions-Policy: camera=(), microphone=()`, granted no permissions, opened no physical input, and generated two independent opaque native canvas patterns. It fed them through native `captureStream(0)` video elements and the real scaled runner. The injected synchronous Pose sink inspected every RGBA byte of the actual SDK argument; the second sample reused and repainted the stock canvas and the third resized that same canvas. The test also mutated just the owned copy, confirmed stock bytes didn't change, then exercised Direct and disposal. The sink was the only SDK substitute; no SDK module was loaded.

```bash
export PYTHONPATH='C:/Users/soren/AppData/Local/hermes/installs/6f623c1c0ce6b8d1/environments/f5841893680e4901a298e5f21e65b0f8/venv/Lib/site-packages'
export TEMP='C:/Users/soren/AppData/Local/hermes/cache/scratch' TMP='C:/Users/soren/AppData/Local/hermes/cache/scratch'
KINELAB_FIXTURE_CHROME='C:/Program Files/Google/Chrome/Application/chrome.exe' python3 -B apps/kinelab-motion/tests/test_anatomy_pose_input_browser.py
KINELAB_FIXTURE_CHROME='C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' python3 -B apps/kinelab-motion/tests/test_anatomy_pose_input_browser.py
```

Both **1/1, exit 0**, **0 unexpected requests** and no uncaught page errors: Chrome `158.0.8127.108`, Edge `158.0.4370.61`. Both reported `samples=[[360,270,12.75,388800],[360,270,29.5,388800],[480,360,47.125,691200]]`, `sdkCalls=4` (three scaled and one direct). Logs: `exact-pose-browser-{chrome,edge}-final.log`.

## Scope/protected proof

- `git log -2 --format='%H %P %an <%ae> %s'`, per-commit `git diff-tree --no-commit-id --name-status -r`, and `git diff --name-status db91c415a8db6f919019dadc5b47b11e3d7b6640 HEAD` returned exactly the two ordered commits and the five paths above. `git diff --exit-code <pinned> HEAD -- .` with only those five literal path exclusions, `git diff --check <pinned> HEAD` and scoped `node --check` all exited 0. Full untracked-inclusive porcelain status was empty. No `app.mjs`, dev-preview, provider, recipes, settings, angle/record/export/NVR, dependencies, permission config, or pre-existing scaling/scheduler/observation tests changed.
- Runner SHA-256 by verbatim `git show <ref>:<runner>` slices was identical at pinned and final refs: SDK version/CDN/model/preset constants `2dcc5b93446d30ab444aa060430c51448de51a91b34d51e54c6c4fe328423169`; constructor through initialization (including `numPoses: 1`) `14c389eb77def2ebc11e8820d4a6b3b0288d9b564449c34a003191c8bda4ddf0`; `close()` body `f8ff04087b2ccd7e61bf300a42e6c8878c417daee66d4e9348f65fb0cf4bfb7a`. The unchanged SDK call and extraction are visible in the runner diff and exercised by the fixtures, including unchanged video fallback and no-readback stock paths.
