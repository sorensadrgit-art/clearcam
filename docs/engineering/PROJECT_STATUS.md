# ClearCam / KineLab Motion — project status

**Snapshot date:** 2026-12-11 · **Release state:** T36 HOLD · **Owner approval required for any release, beta or deploy.**

This file is the short, current-state view. The detailed per-task evidence lives in
[`../kinelab-anatomy/IMPLEMENTATION-EXECUTION-LEDGER.md`](../kinelab-anatomy/IMPLEMENTATION-EXECUTION-LEDGER.md)
and the deployment record in [`DEPLOYMENT_LEDGER.md`](DEPLOYMENT_LEDGER.md).

## Where the code stands

| Area | State | Evidence |
| --- | --- | --- |
| Main branch | `73bee9355b06463df237ee0c5943b5f3ef91b229`, tree `5abab1c22fccb50feedfa58f405174b2218f41e0` | Matches the pre-T36 anchor `d2b17e11a7299322a8c18045f078afc431833280` — owner PR #53 restored the pre-T36 source baseline |
| Anatomy development | `02f2a38c28114f166806e0fded3f577ed08af54b`, 216 commits ahead / 3 behind main | The working candidate branch; carries the reviewed dormant anatomy slices |
| Review baseline | `review/kinelab-anatomy-candidate-baseline` at `a72fc1c33150a710b151d874dff36c2bd75d4ae6` | Carries the identical tree as PR #58 |
| T-series ledger (36 tasks) | 3 `IMPLEMENTED_DEV_VERIFIED`, 3 `IMPLEMENTED_QUALIFICATION_PENDING`, 3 `BLOCKED_EXTERNAL`, 26 `IN_PROGRESS`, 1 `HOLD` (T36) | Ledger task table |
| Strict software gate | **6/36** (T04, T05, T06, T07, T10, T29) | Roadmap reconciliation |
| Formal acceptance | **0/36** | No formal acceptance has been granted for any task |
| Asset provenance | **0 admitted / 23 HOLD** | Asset manifest carries an empty inventory |
| CI | **No GitHub Actions workflows exist in this repository.** The only check on the candidate tip is CodeRabbit, skipped. All verification is local `node --test` on Node 24.23.0 and 26.12.1 | `repos/.../actions/workflows` returns `total_count: 0` |

## Deployed state

- **Anatomy preview** — live at https://kinelab-anatomy-preview.pages.dev. Source was unrecoverable; it has now been
  recovered from the deployment and preserved on `recovery/kinelab-anatomy-cloud-preview-provenance`
  (`b44ff382f5857b71fae836f9eb6e94f86f18da67`, PR #59). 137 of 137 deployed files verified byte-identical.
  Cloudflare deployment ID is still uncaptured — no API token is available to the agent.
- **Motion preview** — `kinelab-motion-preview` serves no deployment (HTTP 404, "Deployment Not Found").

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

These are offline software checks plus a hosted smoke test. They are not physical-device proof, not accessibility
qualification and not release acceptance. Python suites in `tools/` could not be run here — no `pytest` is installed
for any available interpreter (3.14.9, 3.15.2), and the repository defines no Python package manifest to install it
from.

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
| Cloudflare deployment ID | Scoped API token | Deployment record completeness |

## Release verdict

**HOLD.** T36 is not satisfied, formal acceptance is 0/36, and no beta or deploy is authorized. The engineering work
below the gate continues; the release decision does not.
