# ClearCam / KineLab Motion — Hermes handoff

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
>
> Superseded instructions in the historical text below: "no CI exists" (CI now runs Node 24/26, offline, policy,
> Python and Chrome/Edge browser suites); "Python suites cannot be run" (they run via `python -m unittest`);
> "cut the integration candidate from `02f2a38`" (done long ago; `main` is the baseline); wrangler/upload notes
> (staging uses a project upload JWT; production deploys need explicit owner authorization). Still valid: never
> force-push or touch `main` without authorization; keep Anatomy inert and the 23 assets quarantined; keep T31/T32
> dormant; do not describe synthetic checks as device or AT qualification; create PRs with `gh api … /pulls`.

**Date:** 2026-12-11 · **Release state:** T36 HOLD · **Next executable action:** cut the integration candidate from the verified baseline, then reconcile the 40 unpublished local paths.

This document is written so another authorized engineering agent can resume without repeating completed work.
Read it together with [`PROJECT_STATUS.md`](PROJECT_STATUS.md), [`RELEASE_GATES.md`](RELEASE_GATES.md) and
[`DEPLOYMENT_LEDGER.md`](DEPLOYMENT_LEDGER.md). The per-task evidence of record stays in
[`../kinelab-anatomy/IMPLEMENTATION-EXECUTION-LEDGER.md`](../kinelab-anatomy/IMPLEMENTATION-EXECUTION-LEDGER.md).

## Work package completed in this session — P0, Cloudflare source provenance

**Problem.** The KineLab Anatomy cloud preview was live and serving a real application, but it was tied to nothing:
the reported deployment commit `c463d75efc0c2d71b1f259c46b0f797b3d666ff2` does not exist in the repository
(GitHub API HTTP 422), the reported deployment branch `anatomy-cloud-preview` does not exist (HTTP 404), there is
no `wrangler.toml`, no CI, and no deployment ledger. The source could not be recovered from GitHub, from any of the
43 local worktrees, from any dangling Git object, or from a previous session workspace.

**Root cause.** The deployment was produced from an uncommitted working-tree patch that was never pushed. The patch
authorized the Anatomy development surface on the HTTPS preview host by replacing the local-only loopback marker
check with a two-origin gate module and stamping the page with a build marker.

**Fix.** Recovered the patch from the deployment itself and preserved it under version control.

| | |
| --- | --- |
| Branch | `recovery/kinelab-anatomy-cloud-preview-provenance` |
| Commit | `b44ff382f5857b71fae836f9eb6e94f86f18da67` (tree `e1efcadc0705e14d34fb5310ade063244b39918c`) |
| Pull request | https://github.com/sorensadrgit-art/clearcam/pull/59 |
| Base of the recovered patch | `02f2a38c28114f166806e0fded3f577ed08af54b` (`feat/kinelab-anatomy-development`) |
| Files changed | `index.html`, `src/app.mjs`, `src/anatomy/dev-preview.mjs`, `src/anatomy/dev-study-panel.mjs`, new `src/anatomy/preview-gate.mjs`, new `tests/anatomy-preview-gate.test.mjs`, new `docs/engineering/*` |

**Verification.**

- Every file served by the live deployment was fetched over HTTPS and hashed against the reconstructed tree:
  **137 of 137 byte-identical, 0 differing, 0 missing.** The two remaining repository paths (`serve.py`, `docs/*`)
  are not deployed and correctly fall back to the Pages SPA index.
- All five recovered blobs re-read from the commit object match the deployed SHA-256 exactly — the commit is a
  faithful record of what is running.
- Full Motion suite on Node 24.23.0 at the recovery commit: **1343 tests, 1343 pass, 0 fail** (1337 at the base plus
  6 new gate cases).
- Live runtime check in a real browser against https://kinelab-anatomy-preview.pages.dev: HTTP 200, page loads,
  `cloud-preview-v1` marker present, Anatomy surface mounts with 4 canvases and the reference/muscle/joint controls
  visible, **zero console errors and zero unhandled rejections**.

**Hosted runtime verification.** Real browser against the live deployment: HTTP 200 over HTTPS with
`permissions-policy: camera=(self)`, `cloud-preview-v1` marker present, Anatomy surface mounts with 4 canvases,
the camera-free Study view opens and states the illustrative-not-clinical provenance, the reference and muscle-group
toggles respond, 61 resources load with 0 failed responses, and there are **0 console errors, 0 warnings and 0
unhandled rejections**. With no camera attached the surface reports "Body reference is paused" — the designed
behaviour, and the reason physical-device qualification stays open.

**Deployment status.** Unchanged. This session deployed nothing; the live preview was read only. The Cloudflare
deployment ID is still uncaptured because no API token is available to the agent and wrangler is unauthenticated.

**Remaining issues.** See the gate table in `RELEASE_GATES.md`. The short list: no CI exists; 26 tasks are
`IN_PROGRESS`; T30 needs an owner decision on fail-closed behavior; the motion preview has no deployment; no
rollback drill exists.

**Next executable action.** Cut the integration candidate from `02f2a38` — the reviewed candidate tip — and reconcile
the branch set against it. The 40 unpublished local paths need no rescue: every one of them is byte-identical to a
blob already published in reachable history, so nothing is lost by resetting that worktree.

## Standing rules for whoever resumes

- Work on a dedicated branch and worktree. Do not touch `main`, and do not overwrite another agent's worktree.
- The `anatomy-finalization` worktree has 40 uncommitted paths. They were audited: all 40 are byte-identical to
  blobs already published in reachable history (`050ca9c`, `48088a0`, `dfc5eaf`), so no unique work is at risk and the
  worktree is a stale rollback reference rather than pending work. Inspect before assuming it is clean.
- Do not merge owner-merged HOLD drafts as if they were approvals. PRs #50–#58 are review checkpoints; several carry
  independently rejected bytes.
- The optional Pose lease remains unwired: `app.mjs` still calls two-argument `detectForVideo`. Do not wire it.
- The Anatomy development surface is inert by default and must stay that way until T35 and T36 clear.
- Do not describe offline Node and SwiftShader checks as physical-device, real-GPU or real-asset qualification.

## Environment notes that will save time

- The repository is a **shared** Git repository with 43 linked worktrees; every worktree is sparse-checked down to
  `apps/kinelab-motion/`, `tools/kinelab-anatomy-pr0/`, `tools/kinelab-anatomy-offline/` and `docs/kinelab-anatomy/`.
  To add a file outside those paths, use `git add --sparse <path>` or the sparse rules will refuse the add.
- Windows + Git Bash, `core.autocrlf=false`. The committed `index.html` uses CRLF in the blob but the deployed file
  uses LF; the recovered commit stores the deployed bytes, so a rebuild matches the live preview exactly.
- `wrangler` 4.172.1 exists in the npx cache at
  `C:\Users\soren\AppData\Local\npm-cache\_npx\32026684e21afda6\node_modules\wrangler`. It is **not** authenticated.
- The Pages upload helper at
  `%TEMP%\soren-cloudflare-preview-20261209\upload-preview.mjs` allowlists the target project names and takes a
  one-shot upload credential on stdin.
- Node 24.23.0 is the pinned runtime; the ledger also records results on 26.12.1.
- `gh` is authenticated as `sorensadrgit-art`, but `gh pr create` fails with "Access is denied" because it tries to
  shell out to the bundled Git. Create pull requests through `gh api repos/.../pulls -X POST` instead.
- The Python suites under `tools/` cannot be run on this machine: `pytest` is not installed for any available
  interpreter (3.14.9, 3.15.2) and the repository ships no Python package manifest. The Node suites are the only
  automated coverage that runs here.
