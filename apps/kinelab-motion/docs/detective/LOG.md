# Movement detective: log

Practice tool for PT students. Off by default. This file holds baseline numbers, gate reports, decisions and the AI-use log.
No names and no health details belong here.

## Phase 1 · Safe base · 2026-12-23

### Baseline, before any change

- Base commit: `a42ffb609b06634704d381450b310c6b472378a4` (`origin/main` had not moved for `apps/kinelab-motion`).
- Branch: `feat/movement-detective`.
- Machine: Windows 11, Git Bash. Node `v26.15.1`. Python `3.14.11`.

```text
$ node --test "apps/kinelab-motion/tests/*.test.mjs"
ℹ tests 1838
ℹ pass 1838
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0

$ node --test "tools/kinelab-anatomy-offline/**/*.test.mjs" "tools/kinelab-anatomy-pr0/**/*.test.mjs"
ℹ tests 261
ℹ pass 261
ℹ fail 0

$ node --test "tools/kinelab-cloud-preview/*.test.mjs"
ℹ tests 10
ℹ pass 10
ℹ fail 0

$ node -e "...accuracy-bench.mjs --json... sha256"
9165 145cb60460c6539c8f4e499f0e8f609eb92e1132acbd8f0335eef31b3c47286e
```

### After phase 1

```text
$ node --test "apps/kinelab-motion/tests/*.test.mjs"
ℹ tests 1874
ℹ pass 1874
ℹ fail 0

anatomy tools: 261 pass, 0 fail      cloud preview: 10 pass, 0 fail
benchmark: 9165 145cb60460c6539c8f4e499f0e8f609eb92e1132acbd8f0335eef31b3c47286e   (unchanged)

$ git diff --numstat a42ffb6 HEAD -- apps/kinelab-motion/src/app.mjs
13	0	apps/kinelab-motion/src/app.mjs

$ python -m unittest apps/kinelab-motion/tests/test_detective_live_browser.py     (Playwright 1.66.0, Chromium headless shell 160.0.8195.19)
Ran 3 tests in 6.956s
OK                                                                                (6 runs in a row, all OK)
```

The 36 new Node tests: switch 4, engine 10, measures 4, case store 9, capture 5, lens 4.

Printed by the tests:

```text
engine paths:    {"paths":241,"longest":5,"ends":{"finding_gone":1,"several_possible":167,"best_supported":1,"cannot_tell":72}}
40 s capture:    {"frames":1200,"rawBytes":1118400,"exportBytes":1491547}
```

So a 40 s capture at 30 frames a second is about 1.1 MB in the database and about 1.5 MB in an export file.

### What exists now

| File | Does | Used by a screen |
| --- | --- | --- |
| `src/detective/switch.mjs` | On/off switch. The only detective file that loads while it is off | Yes, by `app.mjs` |
| `src/detective/detective-controller.mjs` | Stand-in. Counts frames and nothing else | Only when switched on |
| `src/detective/case-store.mjs` | Own database `kinelab_detective` v1: save, list, delete, export, import | No |
| `src/detective/capture.mjs` | Keeps frames (image 33 × 4, world 33 × 3). `model_changed` throws the capture away | No |
| `src/detective/view-guard.mjs` | Asks for the 1× lens and reads it back: `wrong_lens`, `unknown_lens` | No |
| `src/detective/measures.mjs`, `engine.mjs`, `validate-knowledge.mjs`, `knowledge/squat.json` | Geometry, reasoning, card check, draft card | No |

### Decisions made while building

- **Failed writes are `storage_full`, failed opens are `storage_blocked`.** Any write that does not commit is reported as not saved, whatever the browser's reason. There is no fallback to memory.
- **Import.** A file with the wrong format, a row without an id, or the same id twice is refused whole (`import_broken`). A case whose id already exists is saved beside the old one under a new id, with `import_duplicate` in its log, and its captures move with it.
- **Missing points are `NaN`, not 0,** in saved frames. A frame with nobody in it is left out.
- **`at` in a case log is milliseconds since 1970** (`Date.now()`), the same clock family as `nowMs`. The plan did not fix a format.
- **Lens.** A phone whose range does not include 1× gives `wrong_lens` without being asked. A reading within 0.01 of 1 counts as 1×.
- **Node tests use a small stand-in for IndexedDB** (`tests/fixtures/detective-fake-indexeddb.mjs`), because the app has no packages. The real database is tested in Chromium.

### Not verified

- No real camera, real tracker or phone has run any of this. The browser tests use a fake camera and a made-up person.
- The lens lock has only met fake camera tracks.
- The repo's other browser suites were not run.
- Synthetic checks here are not device qualification.

### Surprises: what the plan did not expect on Windows

1. **Git for Windows rewrites line endings** (`core.autocrlf=true` in its system config). A plain clone fails 2 baseline tests on file hashes. Fix: `git config core.autocrlf false` in the clone, then check the files out again. It also protects the mixed line endings in `app.mjs`.
2. **A deep working folder breaks the browser tests.** Windows refuses paths of 260 characters or more unless long paths are enabled, and Python's test server then answers 404 for the longest source files, so the app never starts. Node is not affected. Use a short folder such as `C:\kd`, or a short-path `git worktree`.
3. **Python's test server refuses connections on Windows.** Its default queue holds 5 connections and the app asks for about 80 modules at once. Linux retries; Windows answers `ERR_CONNECTION_REFUSED`, and the app sometimes never starts (4 of 5 runs failed). `test_detective_live_browser.py` now uses a queue of 128. The repo's older browser suites still use the default and may be flaky on Windows for the same reason.
4. **The "off" browser test could pass with a broken app.** It only checked which detective files were requested. It now also requires that the app started.
5. **The Playwright commands in the plan install into the user's Python.** Here they went into a throwaway environment in the session's temp folder instead. Playwright 1.66.0 wants Chromium build 1259.
6. **A CI gate pins character offsets inside `app.mjs`.** `tools/kinelab-js-regression/targets.tsv` lists 48 functions in `app.mjs` by UTF-16 offset, so any added line moves them and the "Supplemental JavaScript behavior and coverage" step fails. The plan's baseline (stack B) does not run this step. Its README says to check each moved target and update the offsets. Done as its own commit: all 48 functions are identical for 600 characters at their new offsets, the list still has 112 targets, and no target was retired. The line column was already a few lines off for 37 rows in the base file; it was shifted, not corrected.

### After gate 1, approved by the owner on 2026-12-23

- **1x lens for all of KineLab**, its own commit: `planTrackTuning()` asks for 1x, clamped to the camera's range, instead of the widest zoom. Current users on phones with an ultra-wide lens will notice. Not tried on a real phone.
- **CI runs `test_detective_live_browser.py`**, its own commit.
- App tests after these: 1878 pass, 0 fail (4 new lens tests). Benchmark hash unchanged.

## Phase 2: measuring contest

Gate 1 approved by the owner on 2026-12-23. The safe base was merged to `main` by the owner the same day (PR 119).

### Baseline for phase 2, before any change

Branch brought level with `main` at `197f10f`. Windows 11, Node v26.15.1.

| Check | Result |
| --- | --- |
| App tests | 1878 pass, 0 fail |
| Anatomy tools | 261 pass |
| Cloud preview | 10 pass |
| Benchmark | `9165 145cb60460c6539c8f4e499f0e8f609eb92e1132acbd8f0335eef31b3c47286e` |

### Task 2.1: `bench/detective-validate.mjs`

Reuses `src/validation/`; `bench/validate.mjs` is untouched. Real output on synthetic files (12 made-up people, 2 clips each, 5 squats a clip; each person's own error drawn with mean 3° and SD 2°):

```text
people 12, trials 24, reps 120, share measurable 1
mean absolute error 3.033, RMSE 3.033, bias 3, SD 2.007
per person:  limits -0.933 to 6.933, upper limit's interval 4.725 to 9.142, range 9.142
pooled reps: limits -0.782 to 6.782, upper limit's interval 6.178 to 7.386   (contrast only: too narrow)
```

- The offset and the spread come back. The per-person interval is about three times as wide as the pooled one, and the script reports the per-person one.
- Broken on purpose, each failed a test: pooling reps in place of people (1 test); keeping media time in seconds (1 test).
- These are synthetic numbers. They say nothing about any tracker.

### Task 2.3: protocol

`docs/detective/PROTOCOL.md`, committed before any score. Five items in it stay open until the files are on disk.

### Decisions in phase 2

- **A person's value is the mean over their scored reps.** The limits therefore describe a multi-rep average, which is what the app shows (plan 5.8), not a single rep.
- **Bias keeps the app's convention** (180° is straight), also when the measured side is a `.mot`.
- **Rep windows for sources without the app's status** (a `.mot`, joint positions) come from the app's own exercise state machine. Where only one knee was measured, that state machine is shown the same knee twice. No value is scored from that.
- **Person codes** must look like `P01`; anything else is refused, so a name cannot slip into a results file.
- **The gate view and knee were fixed in the protocol** (70°, worse knee). The plan does not say which; this is the stricter reading and needs the owner's yes.

### Task 2.4: tracker files saved, and a lab-only way to load them

Approved by the owner on 2026-12-23. The app is unchanged: `tools/kinelab-pc-check/live_clip_run.py` opens the clip runner in Chromium and answers the tracker's requests from a folder outside the repo.

- Saved to `C:\kinelab-data\trackers\` (59 MB, 6 files, checksums in `tracker-files.json` there and in the protocol). `git status` shows none of it.
- Same clip twice, every outside request refused (real output, 3 s of `test/videos/MOT16-03.mp4`, 90 frames a pass, Full model, GPU delegate):

```text
run 1  numbersSha256 cf66791a3ba96691664c6ebca5f9df668a1440f705f81e0957dc20a8cee64ebd  refused []  usageLogsRefused 2
run 2  numbersSha256 cf66791a3ba96691664c6ebca5f9df668a1440f705f81e0957dc20a8cee64ebd  refused []  usageLogsRefused 2
```

- The first run, with the network, gave the same checksum. A person was tracked in 81 of 90 frames of the adaptive pass and none of the direct pass. That clip is a street scene: it shows repeatability only and says nothing about accuracy.
- "Network off" here means every request outside the local server and the saved files was refused by the browser. The PC's network adapter stayed on.
- **Finding: the tracker library posts a usage log on its own**, to `https://odml.pa.googleapis.com/v1/log`, twice per run of the clip runner. Its content was not read. The script refuses and counts it. The live app does the same: see the check below.
- Playwright's Chromium played the repo's H.264 clip. Whether it plays the datasets' clips is not known yet.
- The script's own 4 checks run with `python tools/kinelab-pc-check/test_live_clip_run.py`. CI does not run them.

### Check: does the live app send the usage log? Yes

Asked for by the owner on 2026-12-23. The live app (`index.html`, detective off, as on `main`) was run in Chromium with a fake camera and the saved tracker files, and every request to an outside address was recorded and refused.

| Run | Outside requests |
| --- | --- |
| 25 s | None |
| 75 s | One: `POST https://odml.pa.googleapis.com/v1/log`, `application/x-protobuf`, 143 bytes |

- The library's own code sends its queue every 60 seconds and once more when a tracker is closed. That is why the short run showed nothing and the clip runner, which closes a tracker after each pass, showed two.
- The 143 bytes hold the library version `1.2.3` and a few small numbers. That is too small to hold a picture. What each number means was not worked out.
- Like any request, it also shows the sender's network address to the receiver, and the library adds its own key as a header.
- This comes from MediaPipe Tasks Vision 1.2.3, not from the detective, and it was there before this work. The app's start screen says "Local processing".
- Nothing was changed. Switching it off would mean an edit under `src/tracking/`, outside this plan's file list, and whether the library has a switch for it was not looked up.
- Not checked: a real phone, a real camera, or what the receiver does with it.

### Check: can the usage log be switched off? Not by an option; a guard works

Asked for by the owner on 2026-12-24.

- **No supported switch.** The 1.2.3 library builds its logger for every task, with no option read. An open request upstream, `google-ai-edge/mediapipe` issue 6407 (opened 2026-11-16), asks for one and has no maintainer answer. A commenter there reports the same in 1.3.0.
- **A guard works.** The logger calls the page's own `fetch` when it sends. A wrapper that rejects only `https://odml.pa.googleapis.com/` was injected by the test browser, with no app file changed (real output):

```text
clip runner, guard on     outside requests []  guarded 2  numbersSha256 cf66791a3ba96691664c6ebca5f9df668a1440f705f81e0957dc20a8cee64ebd  page errors []  console errors []
live app 80 s, guard on   outside requests []  guarded 1  page errors []  console errors []
```

- The checksum is the same as without the guard, so tracking is unchanged.
- Not tested: the leg-recovery worker. It loads the library a second time and has its own `fetch`, so it needs the same guard.
- Nothing in the app was changed. The fix would touch `src/tracking/`, outside this plan's file list, so it waits for the owner's yes.

### Fix: the usage log no longer leaves the browser

Approved by the owner on 2026-12-24, for two files outside this plan's list: `src/tracking/mediapipe-runner.mjs` (17 lines added) and `src/tracking/recovery-worker.mjs` (one line changed, one added). `blockUsageLog()` refuses `https://odml.pa.googleapis.com/` in the scope's own `fetch`; the runner calls it before the library loads, and so does the leg-recovery worker.

- Tests first: `tests/usage-log-guard.test.mjs`, 5 tests. With the function but without the two calls, the two wiring tests failed; with the calls, 5 of 5 pass.
- In a browser, every outside request recorded and refused (real output, before is `main` at `4bfd9db`):

| Run | Before | After |
| --- | --- | --- |
| Live app, 90 s | 1 request to the usage log | none |
| Leg-recovery worker started directly, one detection, 70 s | 1 request to the usage log | none |
| Clip runner on saved tracker files | 2 refused by the script | 0 reached the script, same checksum `cf66791a…` |

- App tests 1893 of 1893 (5 new), anatomy tools 261, cloud preview 10, benchmark hash unchanged, detective browser test `Ran 3 tests … OK`.
- The leg-recovery switch did not start its worker with the fake camera, so the worker was started directly from a test page.
- Not checked: a real phone or camera. The guard does not cover any other address the library might use in a later version.

- **Finding: the tracker library posts a usage log on its own**, to `https://odml.pa.googleapis.com/v1/log`, twice per run of the clip runner. Its content was not read. The script refuses and counts it. The live app loads the same library, so it probably does the same; that was not checked.
- Playwright's Chromium played the repo's H.264 clip. Whether it plays the datasets' clips is not known yet.
- The script's own 4 checks run with `python tools/kinelab-pc-check/test_live_clip_run.py`. CI does not run them.

### After PR 121: three review findings on `bench/detective-validate.mjs`, all fixed

PR 121 was merged to `main` by the owner on 2026-12-23 (squash `a2a88f0`). Its automated review left three findings. Each was reproduced as a failing test first.

| Finding | Fix |
| --- | --- |
| A clip-runner export lost its recorded rep state, so reps were found a second, different way | The conversion keeps every recorded field; only the time is converted |
| A trial whose clocks could not be matched did not lower "share measurable" | Its reps count as unmeasurable |
| A sit-to-stand `.mot` without a hip angle gave zero reps and no warning | Unscored columns can be passed to find the reps; a trial with no reps is marked `no_reps` and counted as failed |

One of this phase's own tests was changed for the first fix: it had asserted that the conversion keeps only time and angles, which was the defect. It now asserts more, not less. Script tests: 7 before, 10 after.

### Task 2.2, first half: REHAB24-6 downloaded (2026-12-24)

The owner approved this download in writing on 2026-12-24 and accepted its terms. It is outside the repo, in `C:\kinelab-data\rehab24-6\`.

- **Source:** https://zenodo.org/records/13305826 (DOI 10.5281/zenodo.13305826), nine files, 5,670,629,324 bytes.
- **Checked:** `md5sum -c` against the nine MD5 values in Zenodo's record: nine of nine OK.
- **Terms:** saved beside the files as `LICENSE.txt`, dated. The page's wording is "academic or non-profit organization noncomercial research use only" and asks for the SISAP 2024 paper to be cited. Zenodo's licence field says `cc-by-nc-4.0`. The narrower wording is the one followed.
- **File list:** `FILES.txt` beside the files (size, MD5, SHA-256 of each download, and every file inside each zip). Its SHA-256 is `e7938b88622fd0944d04d94de44e510fd5f3d56ea05b561163493da9d9f07f4d`.
- **Contents, read from the zips and `Segmentation.csv` without unpacking:** 65 recordings of 10 people, two cameras each (130 `.mp4`), 1,072 labelled repetitions. Squats are exercise 6: 195 repetitions by 9 people, 4 of them flagged `mocap_erroneous`, 98 facing camera 17 and 97 half-profile.
- **Use:** tuning only (task 2.8), never scoring. Nine people did squats, not ten, so the leave-people-out fit has nine.
- **Not done:** the zips are not unpacked, no clip was played, and no number was computed from the data. `git status` in the repo shows none of it.

### Task 2.6, setup: Ubuntu and PBL on the PC (2026-12-24)

The owner asked for the Ubuntu install and then for this setup, in writing, on 2026-12-24. Everything below is on the PC, outside the repo. No clip of a person other than PBL's own sample was processed, and no accuracy number exists yet.

**Ubuntu.** `wsl` first answered `Wsl/CallMsi/Install/REGDB_E_CLASSNOTREG`, and its own repair failed with the same error. Cause: the Store package (3.0.5) was present but its system component was not installed. The owner installed `wsl.3.0.5.0.x64.msi` from Microsoft's GitHub release (SHA-256 `2313efc5...a525eaa`, as published). `wsl --install -d Ubuntu-24.04 --no-launch` then worked without a restart. `C:\Users\<name>\.wslconfig` sets `memory=11GB`, `swap=16GB`; Ubuntu reports 10 GB and 16 GB. `nvidia-smi` inside Ubuntu lists the RTX 4070 Laptop GPU, 8188 MiB. Ubuntu has no user account yet, so everything runs as root.

**PBL.** Section 8, step 2, as written, with these results:

| Item | Result |
| --- | --- |
| Code | `MonocularBiomechanics` at `118de08f5cfc91ba8eb02de53aa21f76cba6b75e`, in `/opt/kinelab-pc/`, unmodified (`git status` clean). Licence: AGPL-3.0 |
| Packages | `uv sync --extra cuda` (uv 0.14.0): Python 3.12.3, JAX 0.10.1, TensorFlow 2.21.0, 7.6 GB. The `setuptools` pin was not needed |
| Pose model | MeTRAbs, fetched by PBL from `bit.ly/metrabs_l`, which resolves to `metrabs_eff2l_y4_384px_800k_28ds.tar.gz` at RWTH Aachen. 1.1 GB. Its licence was not read yet |
| GPU, JAX | Seen at once |
| GPU, TensorFlow | Not seen at first: it could not load the NVIDIA libraries that `uv` had installed inside the environment. Fixed outside PBL by `/opt/kinelab-pc/pbl-env.sh`, which adds them to `LD_LIBRARY_PATH` |
| Pose model location | PBL's default is `/tmp/tfhub_modules`, which is cleared. Moved to `/opt/kinelab-pc/tfhub` via `TFHUB_CACHE_DIR`; checksums of its 4 files in `/opt/kinelab-pc/tfhub.sha256` (that file's SHA-256: `531af4b1f2cc26081400a1cac737a5e981f5a06a6ca35bb1dfe2b906639c5e48`) |

**PBL's own test on its own sample clip** (`tests/test_pipeline.py`, `data/running_sagittal.mp4`):

| Part | Result |
| --- | --- |
| Video reader | Passed |
| MeTRAbs detection | Passed |
| Biomechanical fit, 10 steps | Passed |
| Overlay render | Segmentation fault. PBL's README says WSL is not supported for overlays. The PC check does not need this part |

The three passing parts took 248 s. GPU memory peaked at 3904 MiB of 8188, from 1074 MiB before the run.

**Full-length fit, demo settings** (10,000 steps, `lr_init_value=1e-3`, all-ones confidences, Samsung lens, no phone tilt), run with a 40-line script kept beside PBL in `/opt/kinelab-pc/full_fit.py`, not in the repo:

| Clip | Frames | Detection | Fit | GPU memory, peak of 8188 MiB | PBL's own loss, step 1,000 to end |
| --- | --- | --- | --- | --- | --- |
| PBL's sample, as shipped | 43 | 97 s | 157 s | 4390 (1073 before the run) | 16.63 to 14.53 |
| The same clip looped 7 times, 30 frames a second | 301 | 131 s | 181 s | 4442 (1126 before the run) | 16.51 to 14.52 |

A person was found in every frame of both. Seven times the frames cost 52 MiB more memory and 24 s more fitting, so 8 GB is enough for a 10-second clip at the demo's settings. The looped clip jumps at each repeat, so it tests memory and time only. The first attempt at the full fit stopped before fitting on a bug in the script's own progress line, since fixed; PBL was not at fault.

**The PC-check tool** (`tools/kinelab-pc-check/pc_check.py`, with `test_pc_check.py`, 9 tests written first). It imports PBL at run time from PBL's own folder; no PBL code, model or clip is in the repo. It writes the `kinelab-detective.pc-check/1` file of section 8 with four series: knee flexion and hip adduction, right and left, in degrees. Run on PBL's sample clip (43 frames, 10,000 steps): exit 0, every frame used, largest gap 0.033 s, the checksum in the file equals the clip's, PBL's folder still clean.

| Series | Lowest | Highest |
| --- | --- | --- |
| Right knee flexion | 6.7° | 118.5° |
| Left knee flexion | 4.9° | 114.0° |
| Right hip adduction | -8.2° | 16.7° |
| Left hip adduction | -13.8° | 4.1° |

These are what PBL reported for a runner, with no reference to compare against. They are not accuracy numbers and carry no range.

Choices the plan leaves open, made here:

- Knee flexion is PBL's `knee_angle` with the sign turned, so bending is positive. Hip adduction keeps PBL's sign. Neither sign convention was checked against a reference.
- `settings` states what was really used: `iterations 10000`, `confidence "ones"`, `tilt false`, `lens "galaxy-s20"`. The plan's example shows the paper's settings, which are not restored.
- `quality.pblMeanReprojectionRaw` replaces the example's `meanReprojectionPx`: the number is PBL's own loss term and its unit was not verified, so it is not called pixels.
- A frame where no person is found is left out of every series, never filled in, and since the review fix below weighs nothing in the fit. `framesUsed` counts the frames with a person.
- The checksum is of the clip as given. The tool does not convert the clip; section 8's `ffmpeg` step is still done by hand.

Five behaviours were broken on purpose after the tests passed. Four failed a test (knee sign, radians for degrees, keeping a no-person frame, incomplete settings). The fifth, removing the missing-joint check, still stops the run, with a less clear message.

**What this does not show.** No accuracy number exists yet. The paper's 25,000 steps were not run. The four differences between demo and paper in section 8 are not restored. The tool has not seen a squat clip, a clip with a missing person, or a clip with a varying frame rate. CI does not run `test_pc_check.py`.

### After PR 126 review: one finding on `pc_check.py`, fixed

The review found that a frame with no person was left out of the series but not out of the fit. Its keypoints were zeros and every keypoint had confidence 1, so the fit took the zeros for a body at the origin, which moved the fitted pose of the frames around it. The tool now gives the keypoints of such a frame confidence 0. PBL multiplies each keypoint's error by its confidence (`monocular_trajectory.py` at PBL's pinned commit `118de08`), so the frame weighs nothing. A frame with a person still weighs 1, so the run above, where every frame had one, is not changed by this.

Checked: `test_pc_check.py` has two more tests, on the weights (11 in all), and they pass. Not checked: a clip with a missing person has still not been run through PBL, so the effect on the fitted angles is reasoned from PBL's source and not measured.

### Task 2.7, setup: RTMPose on the PC (2026-12-24)

The owner asked for this setup in writing on 2026-12-24. Everything is in Ubuntu on the PC, outside the repo. Nothing was scored.

Section 8, step 4, as written: `uv venv ~/.venv/rtm --python 3.12`, `rtmlib` 0.0.16 (Apache-2.0), `onnxruntime` swapped for `onnxruntime-gpu` 1.32.0 (MIT). `BodyWithFeet(mode='performance', backend='onnxruntime', device='cuda')` downloads two models from `download.openmmlab.com`: `yolox_x_8xb8-300e_humanart-a39d44ed.onnx` (396 MB) and `rtmpose-x_simcc-body7_pt-body7-halpe26_700e-384x288-7fb6e239_20230606.onnx` (200 MB). Their SHA-256 values are in `/opt/kinelab-pc/rtm-models.sha256`. The models' own licence was not read.

**One trap.** `get_available_providers()` listed `CUDAExecutionProvider`, which is the plan's check, but both models then ran on the processor: this build needs CUDA 13 and cuDNN 9, and neither was installed. The check that counts is each session's `get_providers()`. Fixed with the package's own extras, `onnxruntime-gpu[cuda,cudnn]`, plus `nvidia-cublas`, and `/opt/kinelab-pc/rtm-env.sh`, which adds them to `LD_LIBRARY_PATH`. The environment is now 2.7 GB.

**PBL's sample clip, 43 frames** (`/opt/kinelab-pc/rtm_try.py`, not in the repo):

| | On the processor | On the graphics card |
| --- | --- | --- |
| Provider of both sessions | `CPUExecutionProvider` | `CUDAExecutionProvider` |
| Frames with a person | 43 of 43 | 43 of 43 |
| Points per person | 26 | 26 |
| Median time per frame, after the first | 1053 ms | 85 ms |
| GPU memory, peak | not sampled | 3767 MiB of 8188 (1714 before the run) |

**What this does not show.** No joint angle was computed and nothing was compared with a reference. The times include detection on every frame and come from one run of one clip.

### Task 2.2, second half: OpenCap lab validation on disk (2026-12-24)

The owner downloaded `LabValidation_withVideos.zip` through their SimTK account and accepted its licence on the download form (Apache License 2.0, copyright Stanford University, as shown there).

| Item | Value |
| --- | --- |
| Zip | 19977058086 bytes, SHA-256 `c36f8c24b8c779b742ad69711644f0d79a6da1d2e57ecde40a97b127309ed5b1` |
| Unpacked to | `C:\kinelab-data\opencap\`, outside the repo and outside OneDrive |
| Files | 12057 files, 24630566297 bytes, every one CRC-checked while unpacking |
| Left out | 1794 `desktop.ini` files |
| Beside it | `FILES.txt` (size and path of every file) and `LICENSE.txt` (a dated note of the licence as shown; not the full text) |

- The first download was the wrong file set (`FieldStudy`: no video, no lab reference). It was not used and was left where the owner saved it.
- The owner also unpacked the zip into a OneDrive folder. That copy was read but not changed; the scored copy is the one above.
- The zip holds `.dll`, `.cpp` and `.pickle` files. None is run. The camera calibration pickles were read through a reader that only allows numpy arrays.
- `subject6` has no video, so 9 people can be scored.
- Open items 1 to 4 of `PROTOCOL.md` are closed by its amendment of this date. No tracker has seen a clip and no score exists.

**Choices made where the plan is silent,** all fixed before any score: both 70° cameras are scored and the gate takes the worse one; the gate uses both squat trials together; `Cam2` (0°) is not scored.

**Not checked.** The 45° and 70° names are the paper's; the calibration files give 32° to 43° and 58° to 70° between viewing directions, which is not the same measure. Whether Playwright's Chromium plays the converted clips. The full Apache text against what the form showed below the visible lines.

### Task 2.5: the live engine on the OpenCap clips (2026-12-24)

**Run.** All 144 prepared clips (9 people, 4 trials, 4 cameras) went through `tools/kinelab-pc-check/live_clip_run.py` with `run-live.sh`: MediaPipe Tasks Vision 1.2.3, Full model, GPU delegate, in Microsoft Edge (Playwright's Chromium has no H.264), every outside request refused. 144 of 144 runs finished, none failed, none asked for anything outside the saved tracker files. The batch took about 3 h 45 min. Clips were prepared with the protocol's `ffmpeg` command (`prepare-opencap.sh`); their checksums are in `C:\kinelab-data\opencap-prepared\SHA256SUMS.txt`.

**Scoring.** `bench/detective-validate.mjs` on the 20 manifests from `make-manifests.py`, at commit `700dae3` of the scoring code (unchanged on `main`). Reference: the set's marker-based `IK/<trial>.mot`. One value per person; app angle minus reference, 180° = straight knee. "Range" is the plan's half-range: the outer edge of the confidence interval of the 95% limits of agreement.

**Gate 2, live half, as fixed before the run** (squat, 70° view, both squat trials, worse knee, worse camera): mean absolute error **9.4°** (`Cam4`, left knee). The limit is under 10°, so it passes, narrowly. The range beside that number is **±35.4°** (bias +6.0°, SD 8.9°, 9 people), so a single person's value can be far off even though the average error is under the limit.

| Movement | View | Knee | People | Trials failed | Reps | Measurable | MAE ° | Bias ° | SD ° | Range ° |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| squat-both | 70° `Cam0` | right | 9 | 0 of 18 | 88 | 100% | 5.2 | +3.5 | 4.5 | ±18.2 |
| squat-both | 70° `Cam0` | left | 9 | 0 of 18 | 85 | 97% | 7.0 | -4.4 | 6.6 | ±26.2 |
| squat-both | 70° `Cam4` | right | 9 | 1 of 18 | 84 | 99% | 5.9 | -1.6 | 5.7 | ±20.3 |
| squat-both | 70° `Cam4` | left | 9 | 1 of 18 | 85 | 100% | 9.4 | +6.0 | 8.9 | ±35.4 |
| squat-both | 45° `Cam1` | right | 9 | 0 of 18 | 90 | 100% | 8.4 | +0.2 | 10.0 | ±33.1 |
| squat-both | 45° `Cam1` | left | 9 | 0 of 18 | 90 | 100% | 10.6 | -3.6 | 11.8 | ±42.5 |
| squat-both | 45° `Cam3` | right | 9 | 0 of 18 | 88 | 100% | 7.9 | -1.4 | 8.3 | ±28.8 |
| squat-both | 45° `Cam3` | left | 9 | 0 of 18 | 88 | 100% | 8.6 | +3.6 | 7.2 | ±27.2 |
| squats1 | 70° `Cam0` | right | 9 | 0 of 9 | 45 | 100% | 6.4 | +5.3 | 5.8 | ±24.4 |
| squats1 | 70° `Cam0` | left | 9 | 0 of 9 | 44 | 98% | 4.4 | -1.2 | 4.9 | ±17.5 |
| squats1 | 70° `Cam4` | right | 9 | 0 of 9 | 45 | 98% | 6.4 | -3.2 | 6.7 | ±25.2 |
| squats1 | 70° `Cam4` | left | 9 | 0 of 9 | 46 | 100% | 9.5 | +5.9 | 9.5 | ±37.3 |
| squats1 | 45° `Cam1` | right | 9 | 0 of 9 | 45 | 100% | 8.6 | +2.4 | 10.2 | ±36.1 |
| squats1 | 45° `Cam1` | left | 9 | 0 of 9 | 45 | 100% | 6.8 | +1.7 | 9.2 | ±31.9 |
| squats1 | 45° `Cam3` | right | 9 | 0 of 9 | 45 | 100% | 7.9 | -3.1 | 8.9 | ±32.4 |
| squats1 | 45° `Cam3` | left | 9 | 0 of 9 | 45 | 100% | 7.0 | +0.3 | 7.9 | ±26.3 |
| squatsAsym1 | 70° `Cam0` | right | 9 | 0 of 9 | 43 | 100% | 3.9 | +1.5 | 4.5 | ±16.5 |
| squatsAsym1 | 70° `Cam0` | left | 9 | 0 of 9 | 41 | 95% | 10.0 | -8.6 | 8.4 | ±36.2 |
| squatsAsym1 | 70° `Cam4` | right | 8 | 1 of 9 | 39 | 100% | 5.3 | +0.7 | 6.4 | ±22.5 |
| squatsAsym1 | 70° `Cam4` | left | 8 | 1 of 9 | 39 | 100% | 8.3 | +4.6 | 8.0 | ±31.9 |
| squatsAsym1 | 45° `Cam1` | right | 9 | 0 of 9 | 45 | 100% | 8.0 | -1.7 | 10.9 | ±37.7 |
| squatsAsym1 | 45° `Cam1` | left | 9 | 0 of 9 | 45 | 100% | 13.9 | -8.4 | 16.2 | ±61.8 |
| squatsAsym1 | 45° `Cam3` | right | 9 | 0 of 9 | 43 | 100% | 7.8 | +0.6 | 9.4 | ±31.7 |
| squatsAsym1 | 45° `Cam3` | left | 9 | 0 of 9 | 43 | 100% | 10.4 | +7.0 | 9.9 | ±39.4 |
| STS1 | 70° `Cam0` | right | 9 | 0 of 9 | 45 | 100% | 4.7 | -0.8 | 5.8 | ±19.8 |
| STS1 | 70° `Cam0` | left | 8 | 0 of 9 | 40 | 89% | 3.4 | -2.1 | 3.1 | ±12.6 |
| STS1 | 70° `Cam4` | right | 9 | 0 of 9 | 45 | 100% | 3.3 | +1.3 | 3.9 | ±14.0 |
| STS1 | 70° `Cam4` | left | 9 | 0 of 9 | 45 | 100% | 3.8 | +1.6 | 4.2 | ±15.5 |
| STS1 | 45° `Cam1` | right | 9 | 0 of 9 | 45 | 100% | 6.3 | -5.5 | 4.7 | ±21.2 |
| STS1 | 45° `Cam1` | left | 9 | 0 of 9 | 45 | 100% | 10.1 | -10.1 | 4.3 | ±24.1 |
| STS1 | 45° `Cam3` | right | 9 | 0 of 9 | 45 | 100% | 5.4 | -5.2 | 3.6 | ±17.0 |
| STS1 | 45° `Cam3` | left | 9 | 0 of 9 | 45 | 100% | 9.9 | -9.9 | 2.0 | ±16.7 |
| STSweakLegs1 | 70° `Cam0` | right | 9 | 0 of 9 | 42 | 96% | 4.3 | -0.9 | 5.1 | ±17.5 |
| STSweakLegs1 | 70° `Cam0` | left | 8 | 0 of 9 | 38 | 86% | 3.3 | -0.9 | 4.0 | ±14.6 |
| STSweakLegs1 | 70° `Cam4` | right | 9 | 0 of 9 | 40 | 89% | 3.2 | +0.3 | 3.8 | ±12.8 |
| STSweakLegs1 | 70° `Cam4` | left | 9 | 0 of 9 | 44 | 98% | 4.1 | +1.1 | 4.6 | ±16.3 |
| STSweakLegs1 | 45° `Cam1` | right | 9 | 0 of 9 | 45 | 100% | 5.4 | -2.8 | 5.4 | ±20.8 |
| STSweakLegs1 | 45° `Cam1` | left | 9 | 0 of 9 | 45 | 100% | 7.1 | -7.0 | 4.0 | ±20.3 |
| STSweakLegs1 | 45° `Cam3` | right | 9 | 0 of 9 | 45 | 100% | 5.4 | -3.5 | 5.1 | ±20.3 |
| STSweakLegs1 | 45° `Cam3` | left | 9 | 0 of 9 | 45 | 100% | 7.9 | -7.7 | 5.0 | ±24.0 |

**What stands out.**
- The knee farther from a 70° camera is the worse one: left from `Cam4` (9.4°), left from `Cam0` (7.0°), against 5.2° and 5.9° for the right.
- The 45° cameras are not better than the 70° ones for the squat (7.9° to 10.6°).
- The sit-to-stand rows score the straightest knee, not the deepest bend (protocol), so they are not comparable with the squat rows. From the 45° cameras they carry a steady bias of 5° to 10° toward "more bent".
- The asymmetric squat is the hardest clip: up to 13.9° (left knee, `Cam1`).

**Checks on the scoring itself.**
- Time lag: found for all 288 trial-and-knee rows, between −240 ms and +290 ms, median 95 ms; none near the ±2000 ms limit. Lag correlation: median 0.98, lowest 0.79.
- The 12 clips that are shorter than their reference got lags of −10 to +290 ms like the rest, so they are cut at the end, not shifted.
- Within one trial, the lag differs between cameras and knees by a median of 140 ms (up to 270 ms). A rep's extreme value is not sensitive to that; frame-by-frame error would be.

**Not scored, and why.**
- `P01`, `squatsAsym1`, `Cam4`: the app's rep rules found no rep (`no_reps`), both knees. Counted as a failed trial; `P01` still has a value in the combined squat row from `squats1`.
- `P01`, left knee, `Cam0`, both sit-to-stand trials: all 5 reps excluded by the protocol's sample rules, so `P01` has no value in those two rows.

**What this does not show.**
- One run per clip. Whether a second run gives the same numbers was shown for one street clip in task 2.4, not for these.
- Only the Full model; Heavy cannot be chosen in the clip runner.
- People in a motion lab with markers, tape and EMG sensors on their legs, several in face masks, filmed by fixed phones. Nothing here says how the tracker does on a student in plain clothes, on a hand-held phone, or in a true side view.
- 9 people is few: the ranges are wide partly for that reason.
- No correction has been fitted (task 2.8) and the PC check and RTMPose are not scored yet (tasks 2.6 and 2.7), so gate 2 as a whole is not decided.
- Results, clips and manifests are in `C:\kinelab-data\opencap-runs\`, not in the repo.

### Decision before the PC check is scored: the gate reading is accepted (2026-12-24)

The owner accepted the gate reading as written in `PROTOCOL.md`: the squat, both squat trials together, the 70° view (`Cam0` and `Cam4`), mean absolute error, the worse knee, the worse of the two cameras. PC check: 5° or less passes; between 5° and 10° is "feedback only". The PBL result is labelled as the demo's settings, not the paper's.

When this was decided the live half had already been scored under the same reading (9.4°, task 2.5). The PC check had not been scored: PBL had finished 27 of its 36 gate clips, the last 9 were being run, and no accuracy number had been worked out. The scoring script (`tools/kinelab-pc-check/score-pbl.mjs`) was written before the score too, and tried only on made-up files with known errors.

### Task 2.6: the PC check on the 36 gate clips, demo settings (2026-12-24)

**Gate 2, PC half, as fixed before the score** (squat, 70° view, both squat trials, worse knee, worse camera): mean absolute error **10.04°** (`Cam0`, left knee), range **±28.7°** (bias -10.0°, SD 5.7°, 9 people). The limit is 5° or less, so **PBL at its demo's settings does not pass**. It is also 0.04° above the "feedback only" band (5° to 10°). The protocol has no rule for a PC result above 10°, so it went to the owner, who counts it as a fail (next entry); it is not rounded into the band.

These are PBL's demo settings (10,000 steps, all-ones confidences, Samsung lens, no phone tilt), not the paper's. This says nothing about PBL as published.

App angle minus reference, 180° = straight knee, so a negative bias means PBL reads the knee as more bent. One value per person; "range" as in task 2.5. No trial failed and every rep could be scored, in every row.

| Movement | View | Knee | People | Reps | MAE ° | Bias ° | SD ° | Range ° | Live MAE °, task 2.5 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| squat-both | 70° `Cam0` | right | 9 | 91 | 5.3 | -3.9 | 4.6 | ±19.2 | 5.2 |
| squat-both | 70° `Cam0` | left | 9 | 91 | **10.0** | -10.0 | 5.7 | ±28.7 | 7.0 |
| squat-both | 70° `Cam4` | right | 9 | 89 | 6.0 | -6.0 | 2.1 | ±13.0 | 5.9 |
| squat-both | 70° `Cam4` | left | 9 | 89 | 4.0 | +0.3 | 5.3 | ±17.9 | 9.4 |
| squats1 | 70° `Cam0` | right | 9 | 46 | 4.1 | -2.4 | 4.6 | ±17.5 | 6.4 |
| squats1 | 70° `Cam0` | left | 9 | 46 | 8.4 | -8.4 | 4.4 | ±23.0 | 4.4 |
| squats1 | 70° `Cam4` | right | 9 | 46 | 7.1 | -7.1 | 3.0 | ±17.0 | 6.4 |
| squats1 | 70° `Cam4` | left | 9 | 46 | 3.5 | -0.2 | 5.2 | ±17.4 | 9.5 |
| squatsAsym1 | 70° `Cam0` | right | 9 | 45 | 6.6 | -5.4 | 4.9 | ±21.6 | 3.9 |
| squatsAsym1 | 70° `Cam0` | left | 9 | 45 | 11.6 | -11.5 | 7.3 | ±35.4 | 10.0 |
| squatsAsym1 | 70° `Cam4` | right | 9 | 43 | 4.9 | -4.9 | 1.7 | ±10.3 | 5.3 |
| squatsAsym1 | 70° `Cam4` | left | 9 | 43 | 4.6 | +0.9 | 5.7 | ±19.8 | 8.3 |

The live column is for reading side by side only: the live run found slightly different reps and lost one trial (`P01`, `squatsAsym1`, `Cam4`).

**Checks.**
- `score-pbl.mjs` at commit `556917c`: 36 of 36 files have the right format, PBL commit, settings, frame rate and clip checksum, and a person in every frame.
- Time lag found for all 72 trial-and-knee rows of the combined squat: -170 ms to +180 ms, median 60 ms, lowest correlation 0.995. No rep excluded.
- The gate row was worked out a second way, without the rep rules: highest bend in each PBL file against highest bend in its reference file. Mean absolute difference 9.9° against 10.04°, same direction. By person it runs from about 1° (`P06`) to 18° (`P08`), so the miss is not one bad clip.

**Run.** PBL took about 5 to 6 minutes a clip. GPU memory peaked near 4.4 of 8 GB in the setup runs; it was not measured in this batch.
- The first 27 clips finished between 12:41 and 14:59, when the run ended with the session that had started it.
- A second run at 17:34 had all 9 remaining clips `Killed` after about 80 s each. No `.wslconfig` existed then, so the 11 GB and 16 GB of swap in the setup notes above were not in effect and WSL's defaults applied. Running out of memory is the likely cause; no kernel log was kept, so it is not confirmed.
- At 17:49 a `.wslconfig` with `memory=12GB`, `swap=4GB` was made and WSL restarted. The same 9 clips then finished, the last at 18:45. According to the person watching the PC, nothing else was changed. When the earlier file went missing is not known, so neither are the limits for the first 27 clips.

**Correction.** The entry above says no accuracy number had been worked out when the gate reading was accepted. A test manifest for one clip (`P01`, `squats1`, `Cam0`, 12:42 the same day) is on the PC, so that single clip was probably scored to test the tool. No gate row was: 9 of its clips did not exist yet.

**What this does not show.**
- The paper's settings: 25,000 steps, confidence from 10 views, phone tilt, the right lens. None of it is built yet.
- The 45° cameras, the sit-to-stands and the other 108 clips. PBL has not been run on them.
- Whether a second run gives the same angles.
- 9 people is few, and 10.04° is not a measurable distance from 10°. The distance from 5° is the finding.

### Decision after the PC check was scored: 10.04° is a fail (2026-12-24)

The owner decided that the demo-settings result counts as a fail: it is not "feedback only", and no PBL numbers from these settings are shown in the app. This was decided after the score was known, because the protocol had no rule above 10°. It is the stricter of the two readings.

Gate 2 as it stands: the live engine passes (9.4°, range ±35.4°) and PBL at its demo settings fails (10.04°, range ±28.7°). PBL at the paper's settings and RTMPose are not scored yet; each gets its own score under the same gate reading.

### Task 2.6: PBL at the paper's settings, built but not run (2026-12-24)

The settings, their sources and what could not be restored are fixed in `PROTOCOL.md` (last amendment). Built in `tools/kinelab-pc-check/`:

- `pc_check.py --recipe paper --camera FILE`. The demo recipe is still the default and makes the same PBL calls as before. New files also carry the recipe and the tool's own checksum.
- `make_cameras.py`: turns OpenCap's calibration into one camera file per person and camera. It refuses a pickle that holds anything but plain arrays.
- `check_paper_fit.py`: fits a made-up person whose knee angles are known, to catch a wrong axis, sign or lens before any clip is run.
- `run-pbl-paper.sh`: the 36 gate clips, into `pbl-paper`. It stops at the first failure and never touches `pbl-demo`.
- `score-pbl.mjs DATA_DIR paper`: the same checks and the same scoring as the demo run.

**Found on the way.** PBL's demo lens is for 1080×1920 video, and the clips are 720×1280. In the scored demo run PBL therefore took the picture's centre to be 180 pixels too far right and 320 too low, which is about 7° and 13° of viewing angle. How much of the 10.04° comes from this is not known. The demo score stands as a score of the demo as shipped.

**Checked without PBL.** 25 tests of the tool's own arithmetic pass. Tilt was compared with OpenCV for 200 random cameras, the lens straightening against a plain pinhole camera (no difference inside the picture), and the confidence against a separate numpy version. The new scorer gives the same demo results as the old one on made-up files, and refuses wrong or mixed paper files.

**Not checked.** The recipe has never run inside PBL. There is no accuracy number, no measured time and no memory figure for it.

### Task 2.7: RTMPose scoring tool, built but not run (2026-12-24)

The rules are in `PROTOCOL.md` (last amendment). Built in `tools/kinelab-pc-check/`: `rtm_check.py`, its tests, `run-rtm.sh` for the 36 gate clips, and an `rtmpose` mode in `score-pbl.mjs`.

**Correction to the setup entry above.** It says a person was found in 43 of 43 frames of the sample clip. That count could not have come out lower: rtmlib returns a guessed skeleton when its detector finds no one. The new tool asks the detector first and leaves such frames out.

**Checked.** Three tests of the tool's own arithmetic pass. On made-up files the scorer gives the same demo and paper results as before, scores a clean `rtmpose` set, and refuses a PBL file placed in it. **Not checked:** the tool has not run on any clip, so there is no angle and no accuracy number.

### Task 2.8: correction tools built, not run; the REHAB24-6 downloads are missing (2026-12-24)

The rules are in `PROTOCOL.md` (last amendment). Built:

- `tools/kinelab-pc-check/rehab_prepare.py`: cuts the squat recordings into one clip per direction and writes the knee reference beside each.
- `tools/kinelab-pc-check/run-live-rehab.sh`: those clips through the live engine, as in task 2.5.
- `apps/kinelab-motion/bench/detective-correction.mjs`: fits the line, tests it on the person left out, and prints the OpenCap rows before and after.

**Found.** The five REHAB24-6 zips (`videos`, `2d_joints`, `3d_joints`, `2d_markers`, `3d_markers`) are no longer in `C:\kinelab-data\rehab24-6\`. The folder last changed on 2026-12-24 at 20:09 EST. The small files, the labels and the checksums are still there. The zips are not in the recycle bin or in the owner's Downloads, Desktop, Documents or OneDrive folders. Who or what removed them is not known; no command of this session did. Task 2.8 needs two of them, `videos.zip` (2.65 GB) and `3d_joints.zip` (0.55 GB). Nothing was downloaded again. The OpenCap files that tasks 2.6 and 2.7 need are complete: 36 clips and 18 references.

**Checked.** Six Python tests, one of them a made-up recording taken through zip, cut and reference, and six Node tests. On nine made-up people with a planted error the command returned the planted line exactly. A test also caught a fault in the first version: it fitted the reference on the tracker, which would have rewarded pulling everyone towards the usual depth. **Not checked:** nothing has run on the real set. Three things are assumed until then: camera 18's "transposed" videos are upright, the fourth value stored per joint is 1 (the tool stops if it is not), and the two directions follow each other in time (the tool stops if they do not).

### Task 2.8: files back, three faults fixed before the first run (2026-12-25)

**Files.** The owner approved downloading all five REHAB24-6 zips again. `3d_joints.zip`, `videos.zip` and `2d_joints.zip` are back and match the size and MD5 on record; the other two were still downloading when this was written. Why the first copies disappeared is still not known.

**Fixed, each shown by a failing test or by the real labels first:**

- The correction could be approved when a row had too few people for a range (found by Codex in the review of PR 136).
- A clip whose timing could not be matched lost its count of unmeasurable reps, which made the share measurable look too good (found by Codex, same review).
- `rehab_prepare.py` refused the real labels, because `PM_105` returns to its first direction. It now cuts one clip per unbroken stretch.

**Checked on the real files, reading only:** all 9 squat recordings have 26 joints with a fourth value of exactly 1, no missing knee value, and are longer than their last label. **Still assumed:** that camera 18's "transposed" videos are upright. No clip has been cut or tracked and there is no correction number.

### Task 2.6: the PC check on the 36 gate clips, paper settings (2026-12-25)

**Gate 2, PBL at the paper's settings, as fixed before the score** (squat, 70° view, both squat trials, worse knee, worse camera): mean absolute error **9.09°** (`Cam0`, left knee), range **±24.4°** (bias -9.0°, SD 4.7°, 9 people). The limit for a pass is 5°, so **it does not pass**. It is over 5° and up to 10°, which the protocol calls **"feedback only"**.

App angle minus reference, 180° = straight knee, so a negative bias means PBL reads the knee as more bent. One value per person. No trial failed and every rep could be scored, in every row.

| Movement | View | Knee | People | Reps | MAE ° | Bias ° | SD ° | Range ° | Demo settings MAE ° | Live MAE ° |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| squat-both | 70° `Cam0` | right | 9 | 91 | 6.7 | -6.3 | 4.1 | ±19.8 | 5.3 | 5.2 |
| squat-both | 70° `Cam0` | left | 9 | 91 | **9.1** | -9.0 | 4.7 | ±24.4 | 10.0 | 7.0 |
| squat-both | 70° `Cam4` | right | 9 | 90 | 7.0 | -7.0 | 2.2 | ±14.4 | 6.0 | 5.9 |
| squat-both | 70° `Cam4` | left | 9 | 90 | 4.5 | -3.6 | 3.9 | ±16.4 | 4.0 | 9.4 |
| squats1 | 70° `Cam0` | right | 9 | 46 | 5.8 | -5.3 | 4.0 | ±18.4 | 4.1 | 6.4 |
| squats1 | 70° `Cam0` | left | 9 | 46 | 7.8 | -7.8 | 3.6 | ±19.7 | 8.4 | 4.4 |
| squats1 | 70° `Cam4` | right | 9 | 46 | 8.0 | -8.0 | 3.0 | ±17.9 | 7.1 | 6.4 |
| squats1 | 70° `Cam4` | left | 9 | 46 | 4.5 | -3.9 | 3.7 | ±16.0 | 3.5 | 9.5 |
| squatsAsym1 | 70° `Cam0` | right | 9 | 45 | 7.5 | -7.3 | 4.4 | ±21.6 | 6.6 | 3.9 |
| squatsAsym1 | 70° `Cam0` | left | 9 | 45 | 10.3 | -10.2 | 6.1 | ±30.5 | 11.6 | 10.0 |
| squatsAsym1 | 70° `Cam4` | right | 9 | 44 | 6.1 | -6.1 | 1.9 | ±12.4 | 4.9 | 5.3 |
| squatsAsym1 | 70° `Cam4` | left | 9 | 44 | 4.5 | -3.3 | 4.5 | ±18.3 | 4.6 | 8.3 |

**What the paper's settings changed.** The gate row fell from 10.04° to 9.09°, but the other three combined rows got 0.5° to 1.4° worse. In all four combined rows PBL now reads the knee as more bent than the lab does. A shared lean in one direction can come from the tracker or from the two systems measuring the knee differently; this run cannot tell them apart. No correction was fitted.

**Checks.**
- `score-pbl.mjs` at `6620881`, run once: 36 of 36 files have the right format, PBL commit, settings, frame rate and clip checksum, were made by one version of the tool (`24622bb1361b`), and have a person in every frame.
- Time lag found for all 72 trial-and-knee rows of the combined squat: -170 ms to +180 ms, median 60 ms, lowest correlation 0.995. No rep excluded.
- The four combined rows were worked out a second way, without the scorer or its rep rules: the deepest bend of each squat in the PBL file against the lab file. It gives 6.1°, 9.2°, 7.1° and 4.4°, against 6.7°, 9.1°, 7.0° and 4.5°. By person the gate row runs from about 2° (`P07`) to 17° (`P08`), so it is not one bad clip.

**Run.**
- First `check_paper_fit.py` on a made-up person: knee angles within 0.03° on average and 0.14° at worst. Then one gate clip for time and memory (511 s). Its angles were not compared with the reference.
- That clip left only 466 MB of memory free, so the run stopped there. With the owner's approval WSL's swap went from 4 GB to 16 GB; memory stayed at 12 GB.
- The other 35 clips ran from 19:53 to 01:18 without a failure or a retry, 490 to 761 s each, 557 s on average. Lowest free memory 358 MB, highest swap use 1.3 GB, highest GPU memory 6.1 of 8 GB.

**What this does not show.**
- PBL exactly as published. `PROTOCOL.md` lists what could not be restored.
- The 45° cameras, the sit-to-stands and the other 108 clips.
- Whether a second run gives the same angles.
- With 9 people, 9.09° and 10.04° are not measurably different. Neither is near 5°, which is the finding.

**Gate 2 as it stands:** the live engine passes (9.4°, range ±35.4°), PBL at its demo settings fails (10.04°, range ±28.7°), PBL at the paper's settings is "feedback only" (9.09°, range ±24.4°). RTMPose is not scored yet.

**REHAB24-6 files.** All five zips are back and match the size and MD5 on record. The last one finished on 2026-12-25 at 00:37 EST.

### Task 2.7: RTMPose on the 36 gate clips (2026-12-25)

**Gate 2, RTMPose, as fixed before the run** (squat, 70° view, both squat trials, worse knee, worse camera): mean absolute error **15.9°** (`Cam4`, left knee), range **±36.3°** (bias +15.8°, SD 6.2°, 9 people). The limit is 5°, and above 10° is a fail, so **RTMPose fails**. No row reaches 5°.

App angle minus reference, 180° = straight knee, so a positive bias means RTMPose reads the knee as straighter than it is. One value per person.

| Movement | View | Knee | People | Trials failed | Reps | MAE ° | Bias ° | SD ° | Range ° |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| squat-both | 70° `Cam0` | right | 9 | 0 of 18 | 89 | 10.4 | +10.4 | 2.8 | ±19.7 |
| squat-both | 70° `Cam0` | left | 9 | 0 of 18 | 89 | 6.6 | +5.7 | 4.3 | ±20.0 |
| squat-both | 70° `Cam4` | right | 9 | 1 of 18 | 83 | 9.7 | +9.6 | 4.0 | ±22.7 |
| squat-both | 70° `Cam4` | left | 9 | 1 of 18 | 83 | **15.9** | +15.8 | 6.2 | ±36.3 |
| squats1 | 70° `Cam0` | right | 9 | 0 of 9 | 46 | 13.1 | +13.1 | 2.8 | ±22.4 |
| squats1 | 70° `Cam0` | left | 9 | 0 of 9 | 46 | 7.6 | +7.6 | 3.7 | ±19.7 |
| squats1 | 70° `Cam4` | right | 9 | 0 of 9 | 46 | 8.5 | +8.2 | 5.1 | ±25.1 |
| squats1 | 70° `Cam4` | left | 9 | 0 of 9 | 46 | 16.5 | +16.5 | 6.3 | ±37.4 |
| squatsAsym1 | 70° `Cam0` | right | 9 | 0 of 9 | 43 | 7.5 | +7.5 | 5.1 | ±24.4 |
| squatsAsym1 | 70° `Cam0` | left | 9 | 0 of 9 | 43 | 5.5 | +3.5 | 5.8 | ±22.4 |
| squatsAsym1 | 70° `Cam4` | right | 8 | 1 of 9 | 37 | 11.8 | +11.8 | 3.8 | ±24.6 |
| squatsAsym1 | 70° `Cam4` | left | 8 | 1 of 9 | 37 | 15.2 | +15.1 | 6.8 | ±38.2 |

**Reading it.** Every row leans towards a straighter knee. That fits a flat angle measured from a camera that is not side-on, which `PROTOCOL.md` named as a limit before the run. How much of the error comes from the flat angle and how much from the tracker's points was not measured. This is a score of RTMPose with a 2D angle, not of every way to use RTMPose.

**Checks.**
- `score-pbl.mjs` in `rtmpose` mode at `6620881`, run once: 36 of 36 files have the right format, version, settings, frame rate and clip checksum, and were made by one version of the tool. A person was found in every frame.
- One failed trial: `P01`, `squatsAsym1`, `Cam4`. Its timing matched the reference (correlation 0.99), but the app's rep rules found no squat in it. The live run lost the same trial. `P01` still has a value from `squats1`.
- Time lag -170 ms to +180 ms, lowest correlation 0.99. No rep excluded.
- The four combined rows without the scorer or its rep rules, deepest bend of each squat against the lab file: 10.7°, 6.2°, 10.3° and 16.2°, against 10.4°, 6.6°, 9.7° and 15.9°. By person the gate row runs from about 3° (`P06`) to 23° (`P09`).
- Several people were seen in part of four clips, all `Cam4`: `P01` `squats1` (64 frames) and `squatsAsym1` (147), `P04` `squats1` (34), `P07` `squats1` (120). A switch to another person would show as a jump in the angle. The largest step between two frames in these clips is 9°, no more than in the other clips, so no switch was seen.

**Run.** One clip first (18 s, 10 GB of memory free, 2.7 of 8 GB on the graphics card), then the other 35 in 860 s, without a failure or a retry.

**What this does not show.** The 45° cameras, the sit-to-stands and the other 108 clips; the smaller RTMPose modes; a 3D angle; whether a second run gives the same numbers.

**Gate 2, all trackers scored so far:**

| Tracker | Limit | MAE ° | Range ° | Result |
| --- | --- | --- | --- | --- |
| Live engine | under 10° | 9.4 | ±35.4 | Passes, narrowly |
| PBL, paper settings | 5° | 9.09 | ±24.4 | Feedback only |
| PBL, demo settings | 5° | 10.04 | ±28.7 | Fails |
| RTMPose, 2D angle | 5° | 15.9 | ±36.3 | Fails |

No PC check reaches the 5° limit. The best is PBL at the paper's settings, at "feedback only".

**Task 2.8, one assumption settled.** Stills from camera 18 in `PM_008`, `PM_105` and `PM_126` are upright and show the person from the side. No clip has been cut; that waits for the owner.

### Task 2.8: the clip cutter stopped on its first real run, fixed (2026-12-25)

The owner said go for cutting the 28 clips and running them through the live engine. `rehab_prepare.py` stopped itself at the fifth clip: 1317 frames in the clip, 1318 in the reference. In six of the nine recordings both cameras' videos end one frame before the joint data (checked on all 18 videos: same start, a steady 33.3 ms step). Only the two half-profile clips of `PM_022` run far enough to reach that last frame. A clip now ends where the shorter of the two ends, and a difference of more than one frame is refused. The made-up recording in the tests now has the same one-frame difference; it failed with the same message before the fix. No label, repetition or rule changed, and no angle had been computed.

### Task 2.8: only the near knee is judged in the side view (2026-12-25)

With 2 of the 28 clips tracked, the first side-view clip had no angle for the right knee in any of its 3321 frames; the left knee had one in all of them. The rule asks the worst row to improve, and a row without values cannot. If the other side-view clips are the same, no correction could have been approved. Made-up data confirmed it: a correction that removes nearly all of the error was refused as soon as one empty row was added. The owner accepted judging only the near (left) knee in the side view, with conditions: recorded before scoring, the far knee reported separately as coverage with no accuracy claim, and approval only if the near knee improves and no other judged row gets worse; the amendment in `PROTOCOL.md` says what had been seen. No error had been computed. The run on the PC was not touched.

### Task 2.9: `trust-data.json` built, without the correction (2026-12-25)

`bench/detective-trust-data.mjs` scored the OpenCap files again on the PC (27 s) and wrote `src/detective/knowledge/trust-data.json`: 9 measures, 36 rows. The people, reps, error, bias, SD and range of all 36 rows were compared with the tables in this log and agree to the printed decimal.

| Tracker | Movement, view | Worst error ° | Range ° | Gate | Show |
| --- | --- | --- | --- | --- | --- |
| Live | Squat, 70° | 9.42 | ±35.41 | Passes | With its range |
| PBL, paper settings | Squat, 70° | 9.09 | ±24.44 | Feedback only | Feedback only |
| PBL, demo settings | Squat, 70° | 10.04 | ±28.66 | Fails | Hidden |
| RTMPose | Squat, 70° | 15.89 | ±36.25 | Fails | Hidden |
| Live | Squat at 45°, and all sit-to-stands | 4.3 to 10.6 | ±17.5 to ±42.5 | Not judged | Hidden |

The correction field says `not_scored`: the REHAB24-6 run was at 3 of 28 clips. Nothing in the app reads the file.

**After PR 142: one review finding, fixed.** The errors were rounded to two decimals before the gate was read, so a PC check at 5.004° would have passed a limit of 5°. The gate is now read from the full numbers and only the saved ones are rounded. No result was that close to a limit (nearest: 10.04° against 10°), so no verdict changes.

### Task 2.8: ready to score, before any REHAB24-6 error was computed (2026-12-25)

- **Second method written in advance.** `check_correction.py` works the correction out without the scorer, the app's rep rules or a lag estimate. On made-up clips with a sloped error that differs per person, the two agree within 0.1° in every row. A difference of more than about 1° on the real clips needs an explanation.
- **Dry run on the PC with made-up clips.** The scoring command ran to the end in a temporary folder and gave the known answer. No REHAB24-6 result was scored.
- **What had been seen.** At 05:03 EST, 7 of 28 clips were tracked. Only the number of frames with an angle was counted: in the three side clips the left knee has an angle in every frame, the right knee in 0 of 3,321, 106 of 1,209 and 21 of 1,446.

**After PR 144, still before any REHAB24-6 error was computed.**
- A review by Codex found that `check_correction.py` stopped with an error when a row had no angles at all. Such a row is now reported as "unmeasured" and the others are still checked.
- It also placed frames by their number. It now uses their time, as the scorer does. In the 12 clips finished by 06:18 EST this makes no difference: six lack only their last one or two frames, after the last repetition, and every other frame is exactly on its time.
- Both changes have a test that fails on the old version. The scorer and the rules did not change.

### Task 2.8: the correction, scored once (2026-12-25)

**Result by the rule fixed in advance: it helps on people it was not fitted on. Result on the lab clips: it makes three of four rows worse. It is held and not used.**

The line is `corrected = -9.81 + 1.002 x app`, fitted on 44.8° to 117.5°, 9 people, 431 reps. In practice it takes about 9.6° off every deepest bend.

App angle minus reference, 180° = straight knee. One value per person. REHAB24-6, each person corrected by a line fitted on the other eight:

| View | Knee | People | Reps | MAE before ° | MAE after ° | Bias before ° | Bias after ° | Range before ° | Range after ° |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| side | left (near) | 9 | 96 | 5.7 | 4.3 | +5.6 | -4.0 | ±12.5 | ±11.3 |
| half-profile | right | 9 | 168 | **11.9** | **6.9** | +11.5 | +1.9 | ±27.9 | ±19.5 |
| half-profile | left | 9 | 167 | 10.4 | 6.0 | +10.2 | +0.5 | ±22.8 | ±14.2 |

Every condition is met: the worst row improves, the widest range does not get wider, the near knee improves, and no row gets worse.

The same line, applied once to the live results on the OpenCap gate clips, which had no part in the fit:

| View | Knee | People | Reps | MAE before ° | MAE after ° | Bias before ° | Bias after ° | Range before ° | Range after ° |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 70° `Cam0` | right | 9 | 88 | 5.2 | 7.1 | +3.5 | -6.1 | ±18.2 | ±20.8 |
| 70° `Cam0` | left | 9 | 85 | 7.0 | **14.0** | -4.4 | -14.0 | ±26.2 | ±35.9 |
| 70° `Cam4` | right | 9 | 84 | 5.9 | 11.5 | -1.6 | -11.3 | ±20.3 | ±30.0 |
| 70° `Cam4` | left | 9 | 85 | **9.4** | 7.3 | +6.0 | -3.6 | ±35.4 | ±33.1 |

**Reading it.** On REHAB24-6 the live engine reads every knee as straighter than the reference, by 6° to 12°. On OpenCap it leans both ways, by -4° to +6°, depending on camera and knee. One line cannot fix both. Part of the REHAB24-6 lean may be the reference: `PROTOCOL.md` warned in advance that its knee angle, between joint centres, is not defined like OpenCap's. This run cannot separate that from the tracker, the camera angle or the people.

**What was done about it.** `trust-data.json` says `held` and carries no line, by a rule added after this result (see `PROTOCOL.md`). Gate 2 stays on the uncorrected 9.4°. The line is not refitted.

**Far knee in the side view, coverage only.** No angle at all in 5 of 10 clips, 9 to 106 frames in 4, and 874 of 1,050 in `PM_038`. Nothing is claimed about its accuracy. The near knee has an angle in every frame of all 10.

**Checks.**
- 28 of 28 clips with a result before scoring, and the left knee is the measured one in every side clip. No trial failed. Time lag 0 to 90 ms, median 50 ms, lowest correlation 0.91. Share of reps measurable: 99%, 90% and 89%.
- `detective-correction.mjs` at `9e3924d`, run once.
- `check_correction.py`, which shares no code with the scorer: before 5.7°, 12.1° and 11.2°, after 4.4°, 6.6° and 6.3°, against 5.7°, 11.9°, 10.4° and 4.3°, 6.9°, 6.0°. The largest gap is 0.8°. Its line gives 69.9° for an app angle of 80°, the scorer's 70.4°.

**Run.**
- Started 02:18 EST, the same engine and tracker files as task 2.5, about 0.84 s per frame. No request outside the saved tracker files.
- At about 10:32 something removed files from Windows' Temp folder, where the Python setup and the engine code were. Clip 28 (`PM_126_c18_half`) then failed at its start (`failed to locate pyvenv.cfg`). What removed them is not known. No data was lost.
- With the owner's approval Playwright 1.66.1 and the engine code (`700dae3`) were set up again in `C:\kinelab-data\live-env`, and clip 28 was run: 1,419 frames, both knees in all of them.
- Clip 27 (`PM_126_c17_half`) had been running during the cleanup, so it was run again. The rule, fixed before, was that every measured number must be identical. The first attempt stopped after 74 s because every Edge process on the PC was closed. The next one finished and is identical (`numbersSha256` starting `3b9578ce`).

**What this does not show.** Whether a correction fitted on more people, per view, or against OpenCap's own definition would hold. Each would need new rules and data that had no part in the fit.

### The live knee angle gets its range (2026-12-25)

The owner chose "Show angle with range".

**Correction.** The question put to the owner said that students saw no change because the app did not read the accuracy file. That was misleading: the app already showed live knee angles, without a range. The work was therefore to add the range, not the angle.

- **Where:** the dial, the strip under the camera on phones, the best angle, the labels drawn on the body, the joint list, the exercise tile, the symmetry row and the anatomy joint label. Recovered, starting, saved baseline and two-phone angles are always marked `±?`, because they were not part of the test.
- **When:** `±35°` for squats on the Full model with the Auto angle setting, turned at most 35° from side-on, otherwise `±?`. True side-on is included although this set had no such clip. Computers use Heavy by default, so most students on a computer will see `±?`.
- **If the data file does not load,** the range is marked as unknown. The angle is never shown bare.
- **Not tested with the clips:** the app's lighting help and joint checks (`maximum` mode), which run on top of the tested pipeline.
- **Not covered:** saved sessions, replays, exports, and differences such as range of motion or change from baseline.
- **Checked** in the full app with a made-up camera and pose at phone and computer width. Not checked on a real phone.
- **An independent review** found five problems in the first version, all fixed: the number also appeared when facing the camera, the best angle could take over another model's range, two places had no marker, and "not tested" was wrong for sit-to-stands, which were measured but not judged.
- **CI then failed** in suites that had not been run locally. One was a fault in how the joint list stored its range cells, now simpler. The rest were exact expectations that had to follow the change: `trust-data.json` is now an allowed request, body labels must carry their range, and the detective switched off may load its switch and that data file, still no detective code. The pinned function list moved; 49 of its 50 affected functions are identical and one gained the baseline's `±?`.

**Deployed 2026-12-25, 2:04 PM EST:** `main` `8a6fba8` is live on `cam-tracker.onrender.com`, after the owner's explicit go. The live files match the commit, and the knee-range browser test passes against the live site. See the [deployment ledger](../../../../docs/engineering/DEPLOYMENT_LEDGER.md#render-deployment-of-8a6fba8-2026-12-25).

**Correction, 2026-12-25, after the deployment: phones start on Heavy, not Full.** This log, `GATE-2.md` and the README said that phones use Full by default. They do not: the default precision mode (`maximum`) asks for Heavy before the phone check is reached (`src/app.mjs`, `wantedModel`).

- **Effect:** with default settings, a phone shows "Range unknown" for a squat. It shows `±35°` when Full is chosen.
- **Checked** in Chromium with a Samsung phone profile and a made-up camera and pose: default settings gave "Range unknown", Full gave `±35°`. Not checked on a real phone.
- **Not changed:** the model a phone starts on is the owner's decision. The label in the app's settings still says Full on phones.

**Heavy model test prepared, not run.** `run-live-heavy.sh` runs the 36 gate clips with the Heavy model and `score-pbl.mjs DATA_DIR heavy` scores them. The rules are in `PROTOCOL.md`. `live_clip_run.py` now also refuses a run in which another model stepped in, and never overwrites a result.

**Fixed, 2026-12-25: phones start on Full.** The owner approved the change and its deployment.

- **Change:** the default precision mode no longer asks for Heavy, so Auto follows the device: Full on phones and tablets, Heavy on computers. A model the user chose is kept. The Precision mode still asks for Heavy.
- **Tests:** a phone profile and a computer, both with default settings. They failed before the change. A made-up camera and pose, not a real phone.
- **Deployed 2026-12-25, 4:19 PM EST:** `main` `6928309`. On the live site a phone profile starts on Full and shows `±35°` with default settings. See the [deployment ledger](../../../../docs/engineering/DEPLOYMENT_LEDGER.md#render-deployment-of-6928309-2026-12-25).
- **Deployed 2026-12-25, 5:35 PM EST:** `main` `babcb6f`. Live rep range, baseline change, left-right difference and replayed knee angles now show `±?`. Angle labels are no longer cut, and a camera pause no longer drops Full. The `±35°`, the correction (`held`) and the accuracy file did not change.

**Heavy model test, 2026-12-25: fails.** The owner approved the run. 36 of 36 clips finished on the PC without a failure, 65 to 108 s each, on code `e44fdfa`. Same 36 clips, angles and limit as Full.

| Row (both squat trials) | Heavy: error | Bias | Range | People | Measurable | Full: error | Range | Measurable |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `Cam0` right (near) | 8.8° | +8.1° | ±20.1° | 9 | 99% | 5.2° | ±18.2° | 100% |
| `Cam0` left (far) | 12.2° | - | none | 2 | 13% | 7.0° | ±26.2° | 97% |
| `Cam4` right (far) | 5.6° | +0.5° | ±27.5° | 6 | 22% | 5.9° | ±20.3° | 99% |
| `Cam4` left (near) | **13.66°** | +13.7° | ±25.6° | 9 | 94% | 9.4° | ±35.4° | 100% |

"Near" and "far" are read from which knee kept its angles, not checked by eye. `P06` does not fit the pattern: from `Cam0` both knees were seen, and from `Cam4` both were often lost.

- **It fails twice over.** The worst row is the near knee from `Cam4`, at 13.66° against a limit of 10°. The far knee from `Cam0` is over the limit too, and has too few people for a range.
- **Heavy read the near knee as too straight,** so a squat looked shallower than it was.
- **Heavy rarely saw the far knee** well enough to give an angle through a whole rep: 13% and 22% of the reps, against 97% and 99% with Full.
- **Decided by the rules fixed before the run.** The first try at scoring stopped with an error and gave no number, because Heavy hardly ever saw the far knee in two clips. The scoring script now counts that as a failed trial, as `PROTOCOL.md` already said. That fix was pushed (`29dd740`) and reviewed before the score. It does not decide the result: the failing near-knee row has no such trial.
- **Checked:** Full's accepted score came out identical with the changed script. A separate calculation that shares no code with it gave 14.1° for the worst knee, and 9.4° for Full. It handled the far knee more loosely, so those rows differ more (8.2° from 3 people, 3.8° from 9).
- **Weak spots:** time matching for `P06` from `Cam4` was poor (correlation 0.34 to 0.71; 0.97 or more everywhere else). Nine people and one run are too few to call one model better than the other in general.
- **Effect on the app: none.** Heavy keeps "Range unknown", and `trust-data.json` does not change. Computers still start on Heavy.

**Changed, 2026-12-25: computers start on Full too.** The owner approved the change and its deployment after the Heavy result.

- **Change:** Auto starts every device on Full. A model the user chose is kept, and the Precision mode still asks for Heavy. The app no longer calls Heavy "High accuracy".
- **Leg recovery:** when a leg is unclear, a session on Full can borrow readings from Heavy. They were already shown apart from the measured angles, with `±?`.
- **Tests:** a phone and a computer with default settings, and a computer where Heavy was chosen. The computer case failed before the change. A made-up camera and pose, not a real person.
- **Deployed 2026-12-25, 8:19 PM EST:** `main` `8b9fa88`. On the live site a phone and a computer with default settings both start on Full and show `±35°`. See the [deployment ledger](../../../../docs/engineering/DEPLOYMENT_LEDGER.md#render-deployment-of-8b9fa88-2026-12-26).

### Waiting on the owner

- Whether PBL also runs on the other 108 clips. Only the 36 gate clips are approved.
- Whether the correction stays held. Recommended: yes.
- The phone check, the screen choice, and any deletions on the PC.

### AI-use log

| Tool | Version | Files | Checked by a person |
| --- | --- | --- | --- |
| Claude Code | Claude Fable 5.2 | Everything in this phase: `src/detective/*`, `tests/detective-*`, `tests/fixtures/detective-*`, `tests/test_detective_live_browser.py`, the 13 lines in `src/app.mjs`, this log | Nothing yet |
| Claude Code | See the commit | Task 2.6 score: `tools/kinelab-pc-check/score-pbl.mjs`, the gate-reading and PC-check entries in this log | Nothing yet |
| Claude Code | See the commit | Task 2.6 paper settings: the `paper` recipe in `pc_check.py` and its tests, `make_cameras.py`, `check_paper_fit.py`, `run-pbl-paper.sh`, the `paper` mode of `score-pbl.mjs`, the last amendment in `PROTOCOL.md` and the log entry above | Nothing yet |
| Claude Code | See the commit | Task 2.7 tool: `rtm_check.py` and its tests, `run-rtm.sh`, the `rtmpose` mode of `score-pbl.mjs`, the last amendment in `PROTOCOL.md` and the log entry above | Nothing yet |
| Claude Code | See the commit | Task 2.8 tools: `rehab_prepare.py` and `detective-correction.mjs` with their tests, `run-live-rehab.sh`, the `keepReps` option in `detective-validate.mjs`, the last amendment in `PROTOCOL.md` and the log entry above | Nothing yet |
| Claude Code | See the commit | Task 2.6 paper-settings score: the log entry above | Nothing yet |
| Claude Code | See the commit | Task 2.7 score: the log entry above | Nothing yet |
| Claude Code | See the commit | Task 2.9: `detective-trust-data.mjs` and its tests, `trust-data.json`, the last amendment in `PROTOCOL.md` and the log entry above | Nothing yet |
| Claude Code | See the commit | Task 2.8 score: `check_correction.py` and its tests, the `held` status in `detective-trust-data.mjs`, `GATE-2.md`, the last amendment in `PROTOCOL.md` and the log entry above | Nothing yet |
| Claude Code | See the commit | The range beside live knee angles: `src/ui/knee-range.mjs`, its use in the app, its tests, the log entry above | Nothing yet |
| Claude Code | See the commit | Heavy model test: `run-live-heavy.sh`, the `heavy` mode of `score-pbl.mjs`, the failed-trial fix in `detective-validate.mjs`, their tests, the last two amendments in `PROTOCOL.md` and the log entry above | Nothing yet |
