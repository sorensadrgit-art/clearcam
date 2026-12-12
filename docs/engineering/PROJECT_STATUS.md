# ClearCam / KineLab Motion — project status

**Snapshot date:** 2026-12-11 · **Release state:** T36 HOLD · **Owner approval required for any release, beta or deploy.**

This file is the short, current-state view. The detailed per-task evidence lives in
[`../kinelab-anatomy/IMPLEMENTATION-EXECUTION-LEDGER.md`](../kinelab-anatomy/IMPLEMENTATION-EXECUTION-LEDGER.md)
and the deployment record in [`DEPLOYMENT_LEDGER.md`](DEPLOYMENT_LEDGER.md).

## Where the code stands

| Area | State | Evidence |
| --- | --- | --- |
| Main branch | `73bee9355b06463df237ee0c5943b5f3ef91b229`, tree `5abab1c22fccb50feedfa58f405174b2218f41e0` | Matches the pre-T36 anchor `d2b17e11a7299322a8c18045f078afc431833280` — owner PR #53 restored the pre-T36 source baseline |
| Anatomy development | `5498b19fc39087c8be30de7baba03ded375e15e6` (refreshed 2026-12-12; was recorded here as `02f2a38`, which is 21 commits earlier) | The working candidate branch; carries the reviewed dormant anatomy slices. Mission work continues on `feat/kinelab-mission-20261212` — see [`../superpowers/plans/2026-12-12-kinelab-unified-mission-master-plan.md`](../superpowers/plans/2026-12-12-kinelab-unified-mission-master-plan.md) |
| Review baseline | `review/kinelab-anatomy-candidate-baseline` at `a72fc1c33150a710b151d874dff36c2bd75d4ae6` | Carries the identical tree as PR #58 |
| T-series ledger (36 tasks) | 3 `IMPLEMENTED_DEV_VERIFIED`, 3 `IMPLEMENTED_QUALIFICATION_PENDING`, 3 `BLOCKED_EXTERNAL`, 26 `IN_PROGRESS`, 1 `HOLD` (T36) | Ledger task table |
| Strict software gate | **6/36** (T04, T05, T06, T07, T10, T29) | Roadmap reconciliation |
| Formal acceptance | **0/36** | No formal acceptance has been granted for any task |
| Asset provenance | **0 admitted / 23 HOLD** | Asset manifest carries an empty inventory |
| CI | `.github/workflows/ci.yml` runs the Motion suite on Node 24 and Node 26, the offline + PR0 suites, the frozen stock-benchmark digest, the preview build, the Python suites and the Chromium browser suites. **All jobs pass on the release SHA** (`51f2078`) — runs `48838154309`, `48838143929` | GitHub Actions check runs, every job `success` |

## Deployed state

- **Unified preview (canonical)** — live at https://kinelab-anatomy-preview.pages.dev, production deployment
  `112f6cc7-3c32-4ec2-aea5-12b296d680a6`, built from the merged release commit
  `d22b424ff68cb5b097bbc618e8f776f472bed8ed` with `commit_dirty=false`; 139 of 139 served paths verified
  byte-identical to the build. The previous production deployment `97bab679` is still served and **not deleted** —
  it is the rollback target. Source was unrecoverable; it has now been recovered from the deployment and preserved on
  `recovery/kinelab-anatomy-cloud-preview-provenance` (PR #59, merged).
- **Unified candidate (verified)** — deployment `c735aa63-a5b6-4c28-bee6-3ec5b67dc99b` on branch
  `kinelab-unified-candidate`, built from commit `51f2078a368987a1bbda586f244736167805f258` with
  `commit_dirty=false`. **139 of 139 served files byte-identical** to the live production deployment, and 137 of 137
  byte-identical to the local build. The live production deployment was **not** replaced. URL:
  https://c735aa63.kinelab-anatomy-preview.pages.dev
- **Legacy Motion preview** — the `kinelab-motion-preview` root returned HTTP 404 ("Deployment Not Found") because
  the project had no production deployment. It now returns **HTTP 301 to the canonical unified preview** (deployment
  `a3274ac9-515e-46d6-ba59-ce4277f3e838`), verified root -> 301 -> 200. The historical deployment
  https://6b8b07e7.kinelab-motion-preview.pages.dev still serves HTTP 200 and is **not** deleted: it remains the
  recording recovery and export source.

## Test results (this session)

| Run | Result |
| --- | --- |
| `node --test apps/kinelab-motion/tests/*.test.mjs` on the recovery tree, Node 24.23.0 | **1343 tests, 1343 pass, 0 fail** |
| Same suite at the candidate base `02f2a38` | 1337 tests, 1337 pass, 0 fail |
| All offline suites (L01–L10, T-series) | **139 tests, 139 pass, 0 fail** |
| Stock biomechanics output parity (L04) | 52 tests, 52 pass, 0 fail |
| T34 camera lifecycle witness | 8 tests, 8 pass, 0 fail |
| New gate regression suite | 6 tests, 6 pass, 0 fail |
| Frozen stock benchmark `accuracy-bench.mjs --json` | 9,165 bytes, SHA-256 `145cb604…87286e` — **exact match** to the recorded frozen value |
| Live deployment byte comparison | **137 of 137 deployed files byte-identical**, 0 differing, 0 missing |
| Live browser runtime | HTTP 200, marker present, Anatomy surface mounts, Study opens, **0 console errors**, 61 resources loaded, 0 failed requests |

| Live camera + tracking (deployed candidate, real webcam) | 1280x720 stream opens, MediaPipe WASM loads, tracker runs, HUD reports `NO POSE` for an empty scene with the correct guidance |
| Browser suites (Chromium, local) | lifecycle **13/13**, study release **13/13**, stock visual **40/40**, serve **4/4** |
| Preview build/deploy policy tests | **6/6 pass** (3 build-policy, 3 deploy-policy) |
| Rebuilt artifact vs live deployment | **139 of 139 served paths byte-identical** |
| Deployed candidate vs live deployment | **139 of 139 served files byte-identical** |
| Responsive layout at 360/390/430/768/1024/1440/1920 px | **horizontal overflow 0, 0 clipped controls** at every breakpoint |

These are offline software checks, a hosted runtime verification and a real-webcam pipeline check. They are **not**
physical-device qualification of the product surface, not accessibility qualification and not release acceptance.
`playwright` was installed locally to run the browser suites (the CI workflow installs it the same way); the
`tools/` Python suites still need `pytest`, which is not installed for any available interpreter (3.14.9, 3.15.2)
and which the repository defines no manifest to install from.

## Local workspace

One shared Git repository with **43 worktrees** under `C:\Users\soren\Projects\clearcam-anatomy-foundation`, plus
`clearcam-pt-kanban` and `clearcam-pt-research` as separate checkouts. Sparse checkout limits each worktree to
`apps/kinelab-motion/`, `tools/kinelab-anatomy-pr0/`, `tools/kinelab-anatomy-offline/`, `docs/kinelab-anatomy/` and a few root files.

**Local unpublished paths — audited, no unique content at risk.** The `anatomy-finalization` worktree carries 40
uncommitted paths (2 modified, 38 untracked) including `src/anatomy/body-rig.mjs`, `catalog.mjs`,
`anatomy-session-store.mjs` and the `dev-*.mjs` preview modules. Every one of those 40 files was hashed and checked
against every object reachable from every ref: **all 40 are byte-identical to blobs already published in reachable
history**, held by commits `050ca9c`, `48088a0` and `dfc5eaf` on `feat/kinelab-anatomy-development`. None is unique to
the local machine. The worktree HEAD `9fb3fb1` is an ancestor of the candidate tip `02f2a38` and 235 commits behind
it, so the working-tree copies are stale generations of files that have since been revised. Nothing is lost here;
the worktree is a rollback reference, not pending work.

## What is blocked, and by whom

| Blocker | Needs | Blocks |
| --- | --- | --- |
| Asset rights and anatomy education | Asset owner/license reviewer, anatomy educator | T02, T13–T28, and the whole admitted-scene path |
| Physical device qualification | Target devices, SDK/network reviewer | T01, T03, T22, T33 |
| Privacy and release review | Independent privacy and security reviewers | T29–T35 |
| Deployment and rollback | Site operator plus a separate owner authorization | T35, T36 |
| T30 availability decision | Owner decision on fail-closed behavior vs an authorized migration | T30, and the T32 follow-on |
| Cloudflare deployment ID | — | **Resolved.** Deployment IDs are now captured for the canonical, candidate and legacy-redirect deployments |
| ~~Preview build completeness~~ | — | **Resolved.** `build.sh` now emits the two anatomy descriptor files; a rebuilt artifact is 139 of 139 served paths byte-identical to the live deployment |

## Release verdict

**HOLD.** T36 is not satisfied, formal acceptance is 0/36, and no beta or deploy is authorized. The engineering work
below the gate continues; the release decision does not.
