# ClearCam / KineLab Motion — project status

> **Current state (2026-12-26 UTC) — read this first.** `main` was `1146f7d` (PR #158) when this was written,
> the live commit. Render `cam-tracker` serves `1146f7d` (PR #158) since 2026-12-26 03:01:55Z, after the owner's explicit go.
> Auto-Deploy is off. The rollback target is `11b1df8`, not rehearsed; older versions publish the withdrawn meshes ([record](DEPLOYMENT_LEDGER.md#render-deployment-of-1146f7d-2026-12-26)).
> Cloudflare is unchanged: Anatomy `5043898d`, Motion recovery `09b452f0`. T36 stays on **HOLD**; the Render
> deployment is not T36 acceptance. Waiting on the owner: [T36 checklist](owner-packet/T36_REMAINING_HUMAN_CHECKS.md)
> and [movement detective](../../apps/kinelab-motion/docs/detective/GATE-2.md#open-for-the-owner). Everything below
> this paragraph is older; where it conflicts, this paragraph wins.
>
> **Checkpoint 2026-12-13, superseded.** `main` is `5fa6a8b7` (PRs #84–#91 merged; post-merge CI and
> SonarCloud pass at that checkpoint). Artifact `81f78cce…` was qualified on staging `ae2afb9e`. The local candidate
> on `docs/kinelab-product-finalization` (code `fde712f0`, artifact `14356011…`) addresses PR #93 review findings.
> Candidate regression and re-review are tracked in the receipt; formal qualification is separate. It has not been deployed. At the checkpoint: Anatomy `5043898d`, Motion recovery `09b452f0` (Cloudflare, unchanged); Render
> `cam-tracker` serves `7262a974` (rollback `d0fae6c3`; Auto-Deploy believed off, dashboard unverified). T36 **HOLD**.
> Current evidence: [product finalization receipt](evidence/2026-12-13-product-finalization/README.md). Remaining
> work: [one owner checklist](owner-packet/T36_REMAINING_HUMAN_CHECKS.md). Everything below this note is a
> historical snapshot; where it conflicts with this note, this note wins.

**Snapshot date:** 2026-12-12 · **Release state:** T36 HOLD · **Owner approval required for any release, beta or deploy.**

## Current integration checkpoint

| Source | Exact commit | Tree | Disposition |
| --- | --- | --- | --- |
| `main` | `96a22f878ad33d5fea262f119776538fef1a9e09` | `2d0d0a6395c9a377d85dca2f9bc47508c52597b9` | #68 added legacy-project Pages configuration; no `main` write or migration authorized by this checkpoint. |
| `feat/kinelab-anatomy-development` | `300b3f129c153b11d2aba166cbfe8a352f35c300` | `ccc9a96ba44c0ebe50cd7a425f23e39c27345706` | Contains #72–#76. Tree identical to the reviewed `b4b06a3121db01101f7ad76b2386f2bef1739202`; [push CI on this SHA](https://github.com/sorensadrgit-art/clearcam/actions/runs/48976098246) passed. Its artifact (manifest `582a8d85…`) is byte-identical to the `e112c662` build promoted as `bc240c7d…` on 2026-12-12. The earlier [failure at `78612840`](https://github.com/sorensadrgit-art/clearcam/actions/runs/48934331779) is superseded by this head, not withdrawn. |
| `review/kinelab-anatomy-candidate-baseline` | `dcc8a0479ff2069c00be329afc9f792f7eec25b2` | `8ff93f33f7ce06cf00baea8d548b715144021ffc` | Development was 11 ahead and 3 behind. Its common ancestor `bf1abcd47cdc23379c5e70c35364d769683a42a3` and this review head have identical trees; the review-only merge commits carry no net file changes. |
| `feat/kinelab-anatomy-cloud-preview` | `e4d854b4283d2b52c2b71ac8a37dbe5083faad8c` | `f888001e519cca43d0ea1721f78410cd93e6d15d` | Already an ancestor of development; no second continuity merge. This tip is not the deployed source pin. |
| `integration/kinelab-release-candidate` | `75b326793d95503aa8f11dde55bf61fbf0ecc498` | `174054a990331ac601162690e015aa29c3b78969` | Historical verification and rollback evidence; ancestor of development. |
| `integration/kinelab-unified-qualification` | `b4b06a3121db01101f7ad76b2386f2bef1739202` | `ccc9a96ba44c0ebe50cd7a425f23e39c27345706` | Merged into development only, as #76. Repairs the development merge `2b8ec1ab`; independent review approved it with no blockers. [PR CI](https://github.com/sorensadrgit-art/clearcam/actions/runs/48968564881) and [push CI](https://github.com/sorensadrgit-art/clearcam/actions/runs/48968561384) passed. Its first ancestry checkpoint was `92a8f97183e225721f78916469dd821e6c12c5bc`. |

The boot, reviewed data-intake, and packaging changes are combined at `fbb3efc813066dc4af38a8101e8bcadc6647b21e`: one shell/marker, B1 storage-discovery deadline, non-evicting continuity import with exact-match retry, and standalone export packaged from committed bytes. Source commits are identified by the cherry-pick trailers. On that SHA: Node 24.23.0 and 26.12.1 each passed 1,388 Motion tests, 261 offline/PR0 tests and 7 build/deploy policy tests, with zero skips, and reproduced the 9,165-byte frozen benchmark. Python 3.15.2 passed 12 unit tests. Both build manifests matched for 144 artifact files (including `_headers`); manifest SHA-256 `e5a2ddb776f8b0e31330785dcf04765819518f836bb0687806f8f4c0ab03c658`. The six CI browser suites passed in Chrome and Edge; an additional generated-video test found a stale fixture that supplied no capture owner. The fixture-only correction `4a9d013894215bdecbacbc273488b739b75bcf90` passed that test on Chrome 158.0.8127.109 and Edge 158.0.4370.61 without changing runtime admission or exact-pixel assertions. Later integrated changes (Sessions write-status feedback, CI browser witnesses and the development merge repair) were independently reviewed, and exact-head CI passed at `ceb419736d787d97995329449804d18a6287cb68` and `b4b06a3121db01101f7ad76b2386f2bef1739202`. Locally on `b4b06a31`, each Node passed 1,393 Motion, 261 offline/PR0 and 7 policy tests; Python passed 12/12; Chrome and Edge each passed 136/136 synthetic browser tests; and two builds matched (manifest `582a8d85…`). None of this is physical-device, assistive-technology or release qualification.

P0: Development `07eccea9…` is live as canonical `5043898d…` (preceded by `e112c662` as `bc240c7d…`), each with a 143/143 byte check, hosted smoke checks and a measured rollback/roll-forward rehearsal; see the [promotion records](DEPLOYMENT_LEDGER.md#production-promotion-of-07eccea9-2026-12-12). Development `d39a070b…` and later add docs only. Next: provenance for `8545762b…` and `d45ff824…`, owner-gated real-recording migration, and human qualification. Do not copy the historical `main` Pages config into the unified candidate: it targets the legacy project and publishes a raw app path. Current public hosting is recorded in the [deployment checkpoint](DEPLOYMENT_LEDGER.md#current-continuity-deployment-checkpoint-2026-12-12-read-only). Real migrations, physical/AT qualification, asset admits, and owner G12 remain open. The historical sections below do not constitute current release evidence. Migration: the [request](MIGRATION_REQUEST_2026-12-12.md) is approved and Phases 0–2 are done (the Motion origin serves the reviewed export page as `09b452f0…`). Next is the owner pilot (D-M4); there is no public window yet.

This file is the short, current-state view. The detailed per-task evidence lives in
[`../kinelab-anatomy/IMPLEMENTATION-EXECUTION-LEDGER.md`](../kinelab-anatomy/IMPLEMENTATION-EXECUTION-LEDGER.md)
and the deployment record in [`DEPLOYMENT_LEDGER.md`](DEPLOYMENT_LEDGER.md).

## Historical engineering snapshot (before the current integration checkpoint)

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

## Deployed state at the historical checkpoint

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
| T30 formal acceptance | **Decision made:** owner D-1 = B1, implemented in `50f3177e` (#70) and `87cdde16` (#73, independent spec PASS / quality APPROVE / privacy PASS at the exact head), with the discovery deadline `1ec39ac5` in the reviewed #76 candidate. The T30 suite passes 50/50 on Chrome and Edge at `4261435f`. Still open: independent **acceptance** against the T30 criterion, and the owner's decision to lift the T31/T32 runtime-intake hold (the feature stays dormant and default-off). | T30 acceptance; T31/T32 activation |
| Cloudflare deployment ID | — | **Resolved.** Deployment IDs are now captured for the canonical, candidate and legacy-redirect deployments |
| ~~Preview build completeness~~ | — | **Resolved.** `build.sh` now emits the two anatomy descriptor files; a rebuilt artifact is 139 of 139 served paths byte-identical to the live deployment |

## Release verdict

**HOLD.** T36 is not satisfied, formal acceptance is 0/36, and no beta or deploy is authorized beyond the owner-authorized 2026-12-12 promotions of the preview-grade `e112c662` and `07eccea9` builds to `kinelab-anatomy-preview` (see the [promotion records](DEPLOYMENT_LEDGER.md#production-promotion-of-07eccea9-2026-12-12)). Those are not a release, beta or T36 acceptance. The engineering work
below the gate continues; the release decision does not.
