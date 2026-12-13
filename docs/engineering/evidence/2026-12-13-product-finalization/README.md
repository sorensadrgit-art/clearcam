# Product finalization receipt — 2026-12-13

Branch `docs/kinelab-product-finalization`, cut from verified `main` `5fa6a8b7efc1042e69f74f207f7e89ff0bbb7c33`.
**Do not deploy. T36 HOLD.** This receipt separates *current verification* (this session) from historical
results (earlier receipts, which stay valid only for the artifacts they name).

## 1. Verified starting state (read-only, 2026-12-13 04:40–04:45 UTC)

| Item | Observed |
| --- | --- |
| `main` | `5fa6a8b7` (PR #91 merge, 04:09:54Z). Post-merge checks: Browser, Node 24, Node 26, Python, SonarCloud all success. No open PRs. |
| Development | `feat/kinelab-anatomy-development` `e5b5bd84` (unchanged; an ancestor of `main`). |
| App bytes on `main` | Identical to the qualified `3c4c1e30`/`d0fae6c3` artifact (PRs #90 and #91 changed `docs/` only); manifest `81f78cce…`. |
| Cloudflare (API, read-only) | `kinelab-anatomy-preview` canonical `5043898d-3096-4c23-9963-da2ed846ae03`; `kinelab-motion-preview` canonical `09b452f0-ec57-4a50-bf3b-a0358bc16946`; `kinelab-qualification-staging` canonical `ae2afb9e-0f62-4267-a4a9-e41e6ad82e2c`. No git source on any project. Unchanged by this session. |
| Render `cam-tracker` | Serves `main` `7262a974` (Last-Modified 03:59:54 UTC; `index.html` and `src/app.mjs` byte-identical to `main`). The PR #91 merge at 04:09:54Z was **not** auto-deployed (still 03:59:54 at 04:42), whereas the #89 and #90 merges each deployed within ~20 s. Auto-Deploy therefore appears to be off, **but the dashboard setting is not read** (no authenticated session). `render.yaml` on `main` carries `autoDeployTrigger: 'off'`. Rollback target: `d0fae6c3`. |

## 2. Worktree and branch reconciliation (content-based)

Method: a read-only recheck of 17 worktrees compared blobs at the **same path** in `main` and its history. It inspected committed changes, the index and working files separately, using NUL-delimited Git paths and treating renames as a deletion plus an addition. For the separate Kanban history, the full tracked tree was compared by path and blob because no common commit object was found. The first-pass helper and raw receipts are retained locally as audit evidence, not shipped as product tooling. Nothing was reset, deleted, stashed or force-pushed. Uncommitted unique work was copied, not
moved, to the local `clearcam-preservation-2026-12-13/` folder (patches and a tar; the 2026-12-12 Git
archive bundle is untouched).

| Worktree / clone | Head | vs `main` | Classification |
| --- | --- | --- | --- |
| `anatomy-development-candidate` | `4261435f` | ancestor | Already integrated |
| `anatomy-finalization` | `9fb3fb18` | ancestor; 40 dirty paths: 11 integrated, 29 superseded, 0 unique | Superseded (stale rollback reference; matches the 2026-12-11 audit) |
| `anatomy-t04` (separate `t01-base.git`) | `4480b94d` | ancestor; 46 dirty paths: 33 current-path matches, 13 historical-path matches against this `main` | Superseded prototype of the Anatomy foundation (pre-`src/anatomy/dev-*` design). Preserved as `anatomy-t04-uncommitted.patch` + `anatomy-t04-untracked.tar`. Not for integration. |
| `kinelab-completion` | `da1c83a2` | ancestor | Already integrated |
| `kinelab-main-followup` | `141899b2` (= PR #91 head) | ancestor | Already integrated |
| `kinelab-release-integration-20261212` | `ed1ddc48` | ancestor | Already integrated (PR #87) |
| `kinelab-release-qualification` | `86783797` | +1 docs commit: 2 integrated, 2 superseded | Superseded |
| `kinelab-ci-pins-pr87-c03bc54a` | `35ecadd6` | +1 commit, both files identical on `main` | Already integrated (patch-equivalent) |
| `mission-20261212` | `5b95d04b` | +1 plan doc, superseded | Superseded |
| `kinelab-export-hardening`, `kinelab-release-export-qualification`, `kinelab-staging-*` | various | ancestors | Already integrated / staging build pins |
| `t31-t32-synthetic-prep` | `87cdde16` | 1 modified file identical to `main`; 1 untracked `T31-T32-SYNTHETIC-MANIFEST.md` | Blocked (T31/T32 stay dormant). Manifest copied to the preservation folder. |
| `clearcam-pt-kanban` (`clearcam-pt-upgrade`, pushed `40566405`) | separate history | 181 tracked paths with no same-path match (262 current, 8 historical); 11 unique working files, no staged changes (patch preserved) | **Unique and valuable, requires owner decision.** ClearCam PT research and fixes on a pre-unification base; it cannot merge wholesale. Its defect fixes were checked against `main` (§3, architecture review): measurement gating, stance-timing censoring and camera-teardown hardening were missing and are re-implemented here in `main`'s design (A1–A3); video opt-in (A4), verified deletion (A5), gap interpolation (A6) and depth labelling (A7) remain open. Education lessons, teaching pages and filters are features, not defects — product decision. |

## 3. Independent specialist reviews (synthetic data only)

Four independent reviewers (subagents, read-only) examined the release artifact on staging and the source at `main`.
Their reports are self-reports; every finding fixed below was reproduced here by a failing test first.
No P0 was found.

| ID | Sev | Finding (short) | Disposition |
| --- | --- | --- | --- |
| A1 | P1 | Production page ignores camera `ended`; LIVE and last angles stay on screen | **Fixed** (§4) |
| A2 | P1 | Reps count without an observed start posture (held through a loss or a stall) | **Fixed** (§4) |
| A3 | P1 | Single-leg hold credits unobserved time; starts without a two-foot start | **Fixed** (§4) |
| A4 | P1→P2 | Record stores camera video locally by default; footer said "No recording" | **Copy fixed** (§4). Default-off video opt-in changes a core workflow → **owner decision** |
| A5, KL-DI-02 | P2 | IndexedDB save failures reported as success | Open, P2 |
| KL-PRIV-02 | P3 | IndexedDB delete/clear failures reported as success | Open, P3 |
| KL-DI-01, A12 | P2 | `hasVideo` committed before the video; reload mid-recording loses it | Open, P2 |
| KL-PRIV-01 | P2 | Clear All leaves orphaned `kinelab_session_data_*` keys when the index is unreadable | Open, P2 |
| A6 | P2 | Offline smoothing interpolates recorded gaps ≤300 ms | Open, P2 |
| A7 | P2 | Missing depth treated as z=0 in 3D angles | Open, P2 |
| A8 | P2 | 59 of 135 shipped `src` modules unreachable from the HTML entries | Open, P2 (artifact hygiene; no runtime effect) |
| A9, A10 | P2/P3 | `app.mjs` size; duplicated angle-source logic | Open (maintainability) |
| A11 | P3 | Superseded model load not cancelled | Open, P3 |
| UX-01 | P2 | Start button and camera error below the fold at 1440×900 / 1024×768 | Open, P2 |
| UX-02 / A11Y-R08 | P2 | Delete Session has no confirmation or undo | Open, P2 |
| UX-03 | P2 | Sessions controls enabled but silent with no session loaded | Open, P2 |
| UX-04 | P2 | Two Tracker Model controls disagree while live | Open, P2 |
| UX-05 | P2 | "Stable"/"BALANCED"/"PARALLEL" shown with no data | Open, P2 |
| A11Y-R01–R07 | P2 | Focus lost to `<body>`; drawer state; tabs pattern; toggle state; contrast (4.25:1, 3.66:1, export 3.71:1); live regions | Open, P2 — feeds the human AT pass |
| UX-06, UX-07, UX-08, UX-09, UX-11, UX-12, A11Y-R09–R12, KL-DI-03 | P3 | Polish, reflow at 320 px, decompression memory pressure on import (no data written) | Open, P3 |

Each open finding keeps the reviewer's reproduction and acceptance criterion in
[`review-findings.md`](review-findings.md).

## 4. Changes implemented (this branch)

The behavior changes were test-first. The original defects failed against `main`; review follow-ups failed against the prior implementation or a scratch mutation.

| Change | Files | Red → green |
| --- | --- | --- |
| A2 — repetition counters (squat, lunge, shoulder abduction/flexion) arm only after their start posture is observed (squat: knee meets the preset standing threshold; hip height still helps finish an armed rep); more than `MAX_REP_TRACKING_GAP_MS` (1000 ms) without a valid frame, from a loss or a stalled feed, restarts the repetition disarmed. Brief dropouts keep the existing counted-and-flagged behavior (`rep-analysis.test.mjs`). Sit-to-stand already required a confirmed seated start. | `src/exercises/{exercise-base,squat-exercise,lunge-exercise,shoulder-abduction-exercise}.mjs` | 4 new tests failed on `main`, pass now |
| A3 — single-leg hold starts only after both feet are observed down since the last loss, gap or leg switch; a gap over `MAX_UNOBSERVED_GAP_MS` (400 ms) ends the hold, crediting only the observed part. `partial` overall quality does not end a hold (the hold already requires both hips and ankles; outstretched arms leaving frame are normal). | `src/exercises/balance-exercise.mjs` | 3 new tests failed on `main`, pass now; the existing hold test now feeds observed frames every 100 ms instead of one 3 s jump |
| A1 — every page, not only the Anatomy preview, stops on camera track `ended` with the ordinary teardown and announces "Camera disconnected". | `src/app.mjs` | New browser test failed on `main` (stayed LIVE), passes now |
| Copy — footer now reads "Recordings are stored locally and can be exported. KineLab does not upload recordings." | `index.html` | New DOM-contract test failed on `main`, passes now |
| T34 witness fixture — the VM camera-lifecycle witness's fake stream gains `getVideoTracks()` and listener methods, like a real camera `MediaStream`. `watchCamera` reports only a camera that ended during setup, so it is not a second generation fence. | `tools/kinelab-anatomy-offline/L09-browser/camera-lifecycle-witness.test.mjs`, `src/app.mjs` | Assertions unchanged; each of the 6 negative controls fails exactly as on `main` (2, 2, 1, 1, 1, 1 failures) |

The frozen accuracy benchmark is unchanged (`145cb604…`, 9,165 bytes): its synthetic squats start standing and
have no long gaps.

**Independent code review.** A fresh reviewer examined `5fa6a8b7..0bf8e4a6`, ran the suites and mutation-tested
the change, and returned REQUEST_CHANGES with:

- **P1:** with real landmarks, the squat hip cue armed the counter from a depth reference set on the same frame,
  for example the first sighting mid-descent, or after a long loss had decayed the reference. Every A2 squat test
  had used `landmarks: null`.
- **P3:** three branches were untested; lunge arming ignored the sensitivity preset; the balance comment and the
  `watchCamera` comment were inaccurate.

Changes made in `f8f7441b` in response to the five findings:

- the hip cue confirms standing only against a reference from earlier frames and with a near-extended knee;
- lunge arms on its preset upright threshold;
- balance needs feet down again after any gap;
- the comments were corrected;
- 4 new tests use real hip/ankle landmarks or close the untested branches.

Each of the reviewer's surviving mutations now fails a test, and the frozen benchmark is still `145cb604…`.
The original reviewer's follow-up ended with an HTTP 429 and no verdict. A separate reviewer returned REQUEST_CHANGES on `f8f7441b`: **P1** shallow 151°→149° descent and 150° after a 20.1 s gap still created false reps in the landmark-derived 2D path; **P3** the lunge preset boundaries lacked committed coverage.

`d5ef0861` removes depth-based arming, recalibrates hip height only from a standing knee angle at startup and after a sustained gap, and keeps the hip cue for finishing an armed rep. Tests use calculated 2D angles from landmarks. Both false-count tests and the positive re-arm at a different distance failed before the fix and passed after it. The lunge preset test fails against the previous fixed cutoff in an isolated copy. The focused run had 81 passes and a byte-identical accuracy benchmark. Independent code review then **APPROVED** `d5ef08615478c55470e1db041f025cbf5f25099a`. The reviewer ran the requested focused suites (73 passed, zero failed/skipped), matched the frozen benchmark, and independently reproduced both false counts and the new-distance regression against the preceding code. One nonblocking P3 test-coverage gap remains: directly assert the reference stays unset on a bent first frame and after reacquisition. This verdict applies to the runtime/test diff, not to formal T35 acceptance or production release.

**PR #93 follow-up.** Both GitHub CI runs, SonarCloud and Snyk Code passed on `24213c0c`; the Snyk dependency status reported no manifest changes. CodeRabbit and Devin did not run full reviews. A subsequent PR review identified that shoulder cycles could borrow another arm's start or return, and that the footer should explicitly mention user export. `54aebf81` qualifies shoulder rest per arm and keeps one arm from lift to return. Three shoulder regressions and the revised footer test failed before the change; 82 focused tests passed after, with the frozen benchmark unchanged. Re-review of `54aebf81` found that a lagging bilateral arm could count a second rep, choosing a side before peak could miss a valid rep, and legacy in-flight state lacked an arm identity. `5b793017` selects the side at its confirmed peak, re-arms only arms observed at rest after completing the cycle, and abandons unowned legacy peaks. All three new tests failed on `54aebf81`; the current focused suites passed 85 tests with the same frozen benchmark. Clean-clone regression is recorded in the [receipt](regression-5b793017.txt). Motion (1,440), policy (8), Python (12) and Chrome/Edge (139 each) passed. The first Windows checkout converted the two pinned inputs to CRLF; both full offline suites passed (261 each) in an exact-SHA checkout with conversion disabled. No pins changed. Re-review found two P2 follow-ups: short shoulder occlusions behaved differently when the other arm was visible, and rep analysis could measure the opposite arm. `e5feb28f` preserves unexpired peak evidence across partial visibility without crediting a missing frame, resets peak evidence on full tracking loss, and records the counted side for live and recorded ROM/confidence. Five regressions failed on the predecessor and passed on `e5feb28f`; focused suites passed 90 tests. The frozen benchmark is unchanged. [Full clean-clone regression at `e5feb28f`](regression-e5feb28f.txt) passed: 1,445 Motion, 261 offline/PR0, and 8 policy on each Node version; 12 Python and 139 browser tests each on Chrome and Edge. The two benchmark outputs matched the frozen pin. Independent re-review returned **REQUEST_CHANGES** on `e5feb28f`. The parent reran the review probes for both shoulder modes:

- P2: when a right rep settles after a left raise has begun, the shared analysis buffer drops the left start; the left rep reports 0° ROM with quality `ok`, including in offline replay.
- P2: a hidden opposite shoulder keeps the shared state in `raising` after the measured arm returns to rest, causing an aborted 175° peak to be included in the next right rep (155° ROM instead of 130° in live and stored-frame analysis).
- P3: reviewer found the clip benchmark still omits counter-side metadata from internal frames; this is separate from the frozen benchmark, which matched.

The PR branch had advanced separately to `b5710200`. Reconciliation commit `b23527d4` preserves both histories, including the original remote privacy copy, WCAG AAA classification, issue summary, storage-discovery wording, and historical webcam evidence.

`34b50fe0` records the last observed rest timestamp of the arm that qualifies the shoulder peak, and bounds its measurement at the count. This isolates each arm’s attempt even when the next arm begins early or the opposite arm is occluded. A missing or truncated start is rated partial when it can be summarized. Bounded saved shoulder reps use the recorded live measurements rather than angles smoothed across the whole session; older recordings keep their existing fallback. The clip runner passes the same metadata internally without adding fields to its frame export. Four new wrong-ROM cases failed on the reconciled predecessor and passed; the focused suites passed 75 tests. [Full clean-clone regression](regression-34b50fe0.txt) passed: 1,450 Motion, 261 offline/PR0 and 8 policy per Node version, 12 Python and 139 browser tests each on Chrome and Edge. The frozen benchmark matched on both Node versions. Independent review confirmed both original fixes and clip handoff on `34b50fe0`, but reproduced three additional cases: legacy recovery trimming erased a valid start, a rebound reset the reported raise start, and rounded timestamps could refer to two different frames. All three fail on `34b50fe0` and pass on `4af009db`. The latter maintains a separate bounded view of observed shoulder samples, fixes the summary to its declared start, and records the exact starting frame index so replay does not depend on rounded timestamp uniqueness. Focused run: 100 passes; frozen benchmark matched. The full clean-clone run on `4af009db` passed, and review confirmed those three fixes, including continuity import, but found a lower-amplitude rebound could end the summary before the confirmed return and understate missing samples. Both new rebound regressions failed on `4af009db`; in `fcde39de` the duration and coverage use the counted return as the end of the measured window. The focused suites passed 102 tests and the frozen benchmark matched. The [full clean-clone regression](regression-fcde39de.txt) passed 1,455 Motion, 261 offline/PR0 and 8 policy on each Node version, 12 Python, and 139 browser tests each on Chrome and Edge.

Review confirmed the counted return and complete confidence window on `fcde39de` but reproduced a floating-point edge: summing three quantized 0.70 inputs could put a frame below an inclusive 0.70 gate. `fde712f0` sums integer hundredths before dividing; the failing test now preserves 0.70 as passing and 0.69 as below gate in live, recorded and offline analysis. Its focused run passed 103 tests and matched the frozen benchmark. The [full clean-clone run](regression-fde712f0.txt) passed 1,456 Motion, 261 offline/PR0 and 8 policy on each Node version, 12 Python, and 139 browser tests each on Chrome and Edge. Independent review confirmed the previous end-boundary fix and approved the final confidence change at the exact code SHA (81 focused tests, frozen benchmark matched); this is engineering review, not T35 or release acceptance.

**Candidate.** Code commit `fde712f0ba8d8e365889a24e4de0d54aedb77db1`; two builds produced the same 144-file manifest **`14356011e56b4a439e9e391d39a681795f44aff465aa12ba8e2486b217e9f8c6`**. Against the previously staged artifact `81f78cce…`,
the expected runtime changes are in `index.html`, `src/app.mjs`, `src/exercises/`, and `src/sessions/session-recorder.mjs`. Docs-only commits
on this branch do not change the artifact.

**Historical local regression at `d5ef0861`** ([summary](regression-d5ef0861.txt); uncommitted changes were docs only).
Earlier results at [`f8f7441b`](regression-f8f7441b.txt) and [`0bf8e4a6`](regression-0bf8e4a6.txt) remain historical; their logs report dirty working trees and are not exact clean-tree qualification evidence.
The summary parser initially returned exit 1 because it expected `OK` at end-of-line without trimming spaces.
All six raw TAP logs, 19 Python/browser logs, and both benchmark digests were verified separately.

| Suite | Node 24.23.0 | Node 26.12.1 |
| --- | --- | --- |
| Motion | 1434 pass, 0 fail | 1434 pass, 0 fail |
| Offline + PR0 | 261 / 0 | 261 / 0 |
| Build/deploy policy | 8 / 0 | 8 / 0 |
| Frozen benchmark | 9,165 B, `145cb604…` (unchanged) | same |

Python: 3 + 5 + 4 tests OK. Browser suites, Chrome 158 and Edge 159: lifecycle 14 (one new), Study release 13,
accessibility 4, stock visual 41, T30 enumeration 51, video durability 8, sessions import 7, pose input 1, all OK.
These results are synthetic and local. They do not establish hosted, physical-device or AT qualification.

## 5. P-ODML decision support (tested, not implemented)

MediaPipe tasks-vision 1.2.3 POSTs a 139-byte usage log to `https://odml.pa.googleapis.com/v1/log` when tracking
starts (SDK version, task, lifecycle and performance integers; no frames, landmarks or angles). It reveals the
visitor's IP and the app origin to Google. Live production already does this, and the app's privacy settings text
already says MediaPipe "does send anonymous performance and usage metrics to Google" (`index.html:637`).

| Option | Effect | Evidence |
| --- | --- | --- |
| **Recommended — block it.** Add `Content-Security-Policy: connect-src 'self' https://cdn.jsdelivr.net https://storage.googleapis.com` to `/*` in the build's `_headers` (one line in `tools/kinelab-cloud-preview/build.sh`), then re-qualify on staging. | The browser refuses the log POST; tracking, record, export, import, delete and Clear All work. | Privacy reviewer, header injected on the staging document, Chrome, fake camera: `securitypolicyviolation connect-src … odml.pa.googleapis.com/v1/log`; "Tracker ready: HEAVY (GPU)"; 0 page errors; only the 4 accepted GETs left the origin. A fuller policy (adds `script-src … 'wasm-unsafe-eval'`, `worker-src 'self' blob:`, `media-src 'self' blob:`, `frame-ancestors 'none'`, …) also passed. Not yet run: Anatomy variant and `/export` under the combined policy. |
| Disclose it. | Docs and privacy text only; the request continues. | — |

Implementing the policy is a header change to the deployed artifact, so it needs owner approval, an independent
review and staging re-qualification before any release.

## 6. Release recommendation — 2026-12-13

**NO-GO for production (T36 HOLD).** The first PR head passed CI, but the follow-up needs fresh exact-head checks and review before the engineering gate closes. The previously reviewed P1 fixes remain in scope; the listed open P2/P3 findings remain, including storage/error reporting, measured-data gaps, UX and accessibility. Hosted re-qualification of this digest has not run. The prior staging and rollback evidence covers a different artifact.

| Remaining work | State or gate |
| --- | --- |
| GitHub CI, SonarCloud, applicable Snyk checks | Pending exact PR head; skips do not count as passes |
| Render and P-ODML | Owner must verify the live Auto-Deploy setting and choose a privacy policy; no configuration changed here |
| Candidate staging and merge | Separate explicit approvals; compare exact bytes and rerun hosted evidence if staged; no production authorization implied |
| Physical cameras and AT | Desktop/mobile real-camera and keyboard/screen-reader acceptance still open |
| Recording continuity | Pilot in the original browser profile before any migration notice; recovery origin stays available |
| Release scope and formal sign-off | Independent privacy, T30/T35, applicable T01–T35 acceptance, asset/content approvals or exclusions, and dated T36 authorization |

Use the [owner checklist](../../owner-packet/T36_REMAINING_HUMAN_CHECKS.md) for actions, evidence and unlocks. Keep the 23 unapproved assets quarantined and T31/T32 dormant.
