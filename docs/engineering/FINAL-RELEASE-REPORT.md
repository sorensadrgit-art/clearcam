# KineLab Motion / ClearCam — final release engineering report

**2026-12-13 · T36 NO-GO / HOLD · formal acceptance 0/36.** One unified development application. The legacy Motion origin remains a recovery route, not a second product. This report authorizes no deployment, release, beta, or public notice. [Completion checklist](COMPLETION_CHECKLIST.md) is the authority for open items.

> **Update 2026-12-25.** This report describes 2026-12-13. `main` has moved on since, so the candidate below is no longer
> `main`. Render now serves `8b9fa88`, deployed after the owner's explicit go, and Auto-Deploy is off
> ([record](DEPLOYMENT_LEDGER.md#render-deployment-of-8b9fa88-2026-12-26)). That deployment is not T36 acceptance: T36 stays on HOLD, and the Cloudflare
> origins are unchanged.

## Current qualification checkpoint (2026-12-13, final post-merge)

**Engineering and hosted qualification are complete for the exact candidate. Production is on HOLD pending explicit T36 authorization.** Receipt: [final qualification](evidence/2026-12-13-final-qualification/README.md). Remaining human-only work: [one checklist](owner-packet/T36_REMAINING_HUMAN_CHECKS.md).

| Role | Commit | Tree | Canonical build manifest SHA-256 |
| --- | --- | --- | --- |
| **Release candidate = `main`** ([PR #89](https://github.com/sorensadrgit-art/clearcam/pull/89) merge `d0fae6c30ad8b37a3ba596462907537156927eab`, owner 2026-12-13T03:19:38Z; tree equal to qualified head) | `3c4c1e30e52863f66eb8296549cd1b778e1f6709` | `3bef8d0fe4975d1e69c86e637ec07d830da74cc7` | **`81f78cce9db23c697fb279d30e65eed4f60f4c7a6eb6088eb99df9b5b26fc628`** |
| `main` after [PR #88](https://github.com/sorensadrgit-art/clearcam/pull/88) (owner merge 2026-12-13T02:53:16Z) | `4e56b3e7154767cf6bba52ff3058e2422c1c6152` | `6d2e90b3c2d02fc828c0e7b6ad0234beb22a1006` | `9982a1660dacf6a9e946ce8f8adab2a844f8d91643f65f79b0c43287bb166257` |
| Production rollback baseline (live `5043898d`) | `07eccea919bef9d1ee9ba29c1db811fc2cc4c7d2` | — | `a91d912acb93cae44a9033bb1f9743b63fa83e6ae05da899b4ce66128fbc3e98` |

### T36 acceptance matrix

| T36 requirement | State | Evidence |
| --- | --- | --- |
| Green approved CI on the exact candidate | **Met (engineering)** | `3c4c1e30`: Node 24/26, Python, Chromium, SonarCloud quality gate, Snyk Code and Snyk Open Source pass; `main` `d0fae6c3` post-merge CI and SonarCloud pass |
| Reproducible artifact and digest | **Met** | Two builds, identical manifest `81f78cce…`; staging serves 143/143 byte-identical |
| Full regression | **Met** | 1,415 Motion ×2 Node, 261 offline/PR0, 8 policy, frozen benchmark, 12 Python, 138 browser tests ×2 browsers; 0 failures |
| Documented baseline and rollback | **Met on staging** | Rollback to `07eccea9` and roll-forward measured (pointer 1.3 s / 0.6 s, 0 errors in 504 polls); production rollback target `5043898d` |
| Hosted headers, export/import, settings integrity, camera, privacy | **Met (synthetic)** | Chrome 158 and Edge 159; tampered settings refused, intact restored |
| Hosted Anatomy | **Met (synthetic, staging-only variant)** | Gate stays off in the release artifact |
| T11 WebGL unavailable / T27 camera denied (executable parts) | **Met (synthetic)** | Chrome and Edge |
| Privacy: third-party traffic | **Finding P-ODML — owner decision** | MediaPipe usage log to `odml.pa.googleapis.com`; no media or movement data; pre-existing |
| Device results (desktop, Android, iOS, assistive technology) | **Human-only — open** | [Checklist B](owner-packet/T36_REMAINING_HUMAN_CHECKS.md) |
| Formal acceptances T01–T35, T35 independent sign-off | **Human-only — 0 formally accepted** | [Checklist D](owner-packet/T36_REMAINING_HUMAN_CHECKS.md) |
| Assets and educational content | **Quarantined** | 0/23 admitted; served asset manifest empty |
| Render auto-deploy off (O-R) | **Closed 2026-12-25: off** ([record](DEPLOYMENT_LEDGER.md#render-deployment-of-8a6fba8-2026-12-25)) | Recorded 2026-12-13: Blueprint fix on `main`; the PR #89 and #90 merges auto-deployed, the PR #91 merge did not (appears off); dashboard unreachable without an authenticated session |
| Owner GO/NO-GO | **HOLD** | — |

| Origin | Canonical pointer | Qualification |
| --- | --- | --- |
| [Anatomy](https://kinelab-anatomy-preview.pages.dev/) | `5043898d-3096-4c23-9963-da2ed846ae03` | Unchanged (live production, `07eccea9`) |
| [Motion recovery](https://kinelab-motion-preview.pages.dev/export.html) | `09b452f0-ec57-4a50-bf3b-a0358bc16946` | Unchanged; recovery origin preserved |
| [Staging](https://kinelab-qualification-staging.pages.dev/) | `ae2afb9e-0f62-4267-a4a9-e41e6ad82e2c` (`3c4c1e30`) | Synthetic only, `noindex`; Anatomy variant `fa32bfd0` on `anatomy-variant` |
| [Render](https://cam-tracker.onrender.com/) | **Since 2026-12-26 (UTC):** `8b9fa88`; rollback target `babcb6f`, not rehearsed. On 2026-12-13: `7262a974` (app bytes = `d0fae6c3`); rollback target `d0fae6c3` | Not part of the Pages contract; auto-deploy is off |

### Previous checkpoint (2026-12-12/13, superseded)

#### Post-#87 checkpoint

| Role | Commit | Tree | Canonical build manifest SHA-256 |
| --- | --- | --- | --- |
| **`main` after [PR #87](https://github.com/sorensadrgit-art/clearcam/pull/87)** (owner merge 2026-12-12T22:57:52Z) | `00ee9e27ca43608010ea1bc28a730c0655ca0986` | `931f89df6a92e58e57d869c7b36ca1cc8e4c3760` (= tested head `ed1ddc48`) | `0fc773c5cb4f0d146a7f0a930af2be0046e8b53ad7ded0a5312182d1677cfdf7` |
| Development after [PR #86](https://github.com/sorensadrgit-art/clearcam/pull/86) | `e5b5bd84aaa96d401eab7213a4cf17a76031afa7` | `15664b93598ed1b0efe494db676b4224294bacbf` | `e97f062562825892217bac137787bd41e260c0bf7eaef65c5b5d7db4cdccd079` |
| Previous `main` | `96a22f878ad33d5fea262f119776538fef1a9e09` | `2d0d0a6395c9a377d85dca2f9bc47508c52597b9` | Not a unified release build |

- **Post-merge:** [`main` push CI](https://github.com/sorensadrgit-art/clearcam/actions/runs/49037351465) passed (Node 24, Node 26, Python, Chromium). SonarCloud on `00ee9e27` still fails; the follow-up PR from `main` carries the remediation and the three open #87 review findings. Neither Cloudflare project deployed: both canonical pointers are unchanged.
- **Triggered deployment (finding):** the Render blueprint auto-published `apps/kinelab-motion` from `main` to https://cam-tracker.onrender.com within seconds of the merge. Its files are byte-identical to `00ee9e27` and it serves the site-wide policy without the export hardening. Not reverted; owner decision O-R in the [checklist](COMPLETION_CHECKLIST.md).
- **Isolated staging (E3):** [receipt](evidence/2026-12-13-staging/README.md). `00ee9e27` and rollback baseline `07eccea9` each 143/143 byte-identical on `kinelab-qualification-staging`; real edge headers, export hardening, framing denial, synthetic camera and export/import passed on Chrome and Edge; staging-only rollback and roll-forward measured. Full hosted Anatomy is NOT RUN.

- [PR #84](https://github.com/sorensadrgit-art/clearcam/pull/84) merged as `7341583d` and passed [post-merge CI](https://github.com/sorensadrgit-art/clearcam/actions/runs/49019153451). Its independent review and SonarCloud A apply to that exact reviewed tree.
- [PR #85](https://github.com/sorensadrgit-art/clearcam/pull/85) had already merged on arrival. [Post-merge CI](https://github.com/sorensadrgit-art/clearcam/actions/runs/49020192277) passed. Copilot did not review due to quota. Five Cubic threads required triage: the live-route assertion is correct per D-M1 evidence; #86 fixes magnetometer policy, app-camera verification, hosted procedure, and the misuse of the historical comparator. Local checks do not prove Cloudflare behavior.
- Exact `f74219eb`: Node 24.23.0 and 26.12.1 each passed 1,395 Motion, 261 offline/PR0 and 8 policy cases. Both matched the 9,165-byte frozen benchmark. Python passed 12; Chrome and Edge each passed 138 synthetic tests, including 51 B1 cases. [Regression receipt](evidence/2026-12-12-completion/regression-f74219eb.txt). Both candidate snapshots built twice with matching manifests (144 files including `_headers`). #86 also locally verified download and both export routes under the scoped policy, framing blocked, and app-origin synthetic camera access. Exact-head review and CI of #86 are separate; skipped checks are not approvals.
- T30 B1 is settled. Independent engineering review of `f74219eb` reported 7/7 targeted cases on each browser and 6/6 standalone discovery deadline tests on Node 24, no new blocker (`deleg_19a068d6`). This is not signed [formal qualification](../kinelab-anatomy/FORMAL-QUALIFICATION-PLAN.md). T31/T32 stay dormant. No new release mode is authorized.
- [PR #86 exact-head approval and scan receipt](https://github.com/sorensadrgit-art/clearcam/pull/86#issuecomment-7659516042) is development-only. The verified button label **Sessions** is used in the candidate pilot and draft notice; the notice remains unpublished.
- `main` and development diverge at `d83dbc8de844cb93353331b902e3690b44bbc4bf`: 5 main-only / 302 development-only, with 20 automatic-merge conflicts. Independent source reconciliation identified unwanted changes outside conflict markers. The candidate merge uses exact #86 tree equality (not conflict-by-conflict auto-merge), retaining both parents, rollback ancestry and the unchanged Render blueprint. The old `wrangler.toml` and raw app `_headers` are superseded, not the active deployment contract. Unchanged pre-existing CRLF file bytes and Markdown hard breaks were retained to preserve the artifact. The initial draft added only evidence docs to that pin; subsequent changes are scoped to scanner findings and pilot copy. No provider-facing changes are authorized.

### Draft release scans are separate from development CI

[Draft PR #87](https://github.com/sorensadrgit-art/clearcam/pull/87) initially ran at `c03bc54ab564dc6b22bf6b27f49ac685b3d7fbd8`: two matching builds, CI green, Chrome and Edge regression and hardening green. Against `main`, [SonarCloud](https://github.com/sorensadrgit-art/clearcam/runs/150789157765) reported 27 findings (reliability E, security C) and Snyk Code reported one regex finding on the custom stock-witness `.matches` method. See the [scanner checkpoint](https://github.com/sorensadrgit-art/clearcam/pull/87#issuecomment-7659484297). The next draft incorporates focused remediation after that source pin. Do not carry the earlier CI evidence forward as a pass for changed code, equate a code-level false-positive conclusion with an improved scanner status, or mark #87 ready for review or merge while checks are red.

| Origin | Canonical pointer | Qualification |
| --- | --- | --- |
| [Anatomy](https://kinelab-anatomy-preview.pages.dev/) | `5043898d-3096-4c23-9963-da2ed846ae03` | Unchanged; historical 143-path byte check. `bc240c7d` is a prior rollback reference. |
| [Motion recovery](https://kinelab-motion-preview.pages.dev/export.html) | `09b452f0-ec57-4a50-bf3b-a0358bc16946` | Unchanged; D-M1 recovery exceptions and temporary 302 preserved. `d45ff824` is retained as historical evidence. |
| [Isolated staging](https://kinelab-qualification-staging.pages.dev/) | `4e58c8ee-d1d1-4051-89dc-c900391557da` (`00ee9e27`); rollback target `77bd675e` (`07eccea9`) | Synthetic only, `noindex`; [E3 receipt](evidence/2026-12-13-staging/README.md). |
| [Render](https://cam-tracker.onrender.com/) | Auto-deploy from `main` (`00ee9e27`) | Not part of the Pages release contract; owner decision O-R. |

### Owner decisions, in order of dependency

| Classification | Decision text (substitute bracketed values) | Receipt |
| --- | --- | --- |
| DONE, confirmed 2026-12-25 (O-R decided 2026-12-13: auto-deploy off) | Render's API reports it off since 2026-12-13T22:49:23Z ([record](DEPLOYMENT_LEDGER.md#render-deployment-of-8a6fba8-2026-12-25)). Original request: Turn Auto-Deploy off in the Render dashboard for `cam-tracker` and record the setting; do not redeploy or roll back. The Blueprint carries `autoDeployTrigger: 'off'` once PR #89 merges. | Screenshot of the setting; active deploy and rollback target from Render's deploy list. |
| DONE 2026-12-13 | PR #89 merged by the owner as `d0fae6c3`; tree equals the qualified head; post-merge CI and SonarCloud pass. | [PR #89](https://github.com/sorensadrgit-art/clearcam/pull/89) |
| OWNER REQUIRED | P-ODML: “[Disclose MediaPipe's usage-log request / authorize a reviewed `connect-src` change that blocks it].” | Dated privacy decision. |
| DONE 2026-12-13 | Staging-only Anatomy variant authorized and qualified (`fa32bfd0`, `anatomy-variant` branch). Never promote it. | [Receipt](evidence/2026-12-13-final-qualification/README.md) |
| OWNER REQUIRED | “I will run D-M4 in my original browser profile and send only redacted counts and PASS/STOP.” | [Pilot receipt](owner-packet/REAL_RECORDING_PILOT.md), never the backup. |
| BLOCKED on D-M4 PASS | “Publish the draft 30-day notice only after D-M4 PASS, in [channel], supported by [named responder/private contact] on [start and end with time zone].” | [Draft](MIGRATION_REQUEST_2026-12-12.md#phase-4-notice--draft-only-do-not-publish); approved dates and channel. No retirement. |
| OWNER REQUIRED | “For H3 I confirm [operator, approval, exact evidence] for [IDs], or retain these items as unverified.” | Dated sanitized records, no credentials and no backdated authority. |
| EXTERNAL REQUIRED | “Appoint [license reviewer] and [qualified educator]; preserve quarantine pending signed approval.” | [23 asset records](owner-packet/ASSET_LICENSING_INVENTORY.md) and [versioned educator sign-off](owner-packet/EDUCATOR_REVIEW_PACKET.md). |
| EXTERNAL REQUIRED | “Appoint [consented operators] for [desktop, Android, iOS, browser and assistive-technology matrix]. No patient data.” | [Device](owner-packet/DEVICE_TESTING_CHECKLIST.md) and [accessibility](owner-packet/ACCESSIBILITY_QUALIFICATION.md) receipts. |
| EXTERNAL REQUIRED | “Assign [independent reviewers] to privacy, security, B1 and T35 release qualification on the pinned artifact.” | [Privacy/security](owner-packet/PRIVACY_REVIEW_PACKET.md) and [formal review](../kinelab-anatomy/FORMAL-QUALIFICATION-PLAN.md), named rollback operator. |
| OWNER REQUIRED; no exclusion granted yet | “Exclude held assets, unreviewed educational content, combined/dormant T31/T32 modes, and any unqualified platforms from this release. Verify excluded features remain disabled; retain safety and accessibility requirements for all included features.” | Written scoped decision and fail-closed evidence. |
| BLOCKED on scoped gates | “T36 NO-GO; preserve both deployments and recovery.” A later GO must identify commit/digest, scope, cohort/window, operator, rollback target and abort criteria. `main` and production authority must be explicit. | Dated decision tied to all applicable evidence. |

Recommended scope after approval: verified stock Motion, recording/replay and continuity; include only explicitly accepted Anatomy and Study experiences. Do not imply clinical validation or untested platform support.

## Historical report (2026-12-11; not current instructions)

## 1. Executive summary

The KineLab preview is now a reproducible, traceable, verified release. Every hosted artifact is tied to a named GitHub
commit, every deployed file was verified byte-for-byte against a build from committed bytes, the legacy Motion preview
404 is resolved, and permanent CI runs the required checks on every push.

Three things were true at the start of this work and are no longer:

| Problem | Now |
| --- | --- |
| The live anatomy preview served content from a commit that **did not exist** in the repository (`c463d75e`) on a branch that did not exist (`anatomy-cloud-preview`) | Source recovered, version-controlled (PR #59), and the live preview is deployed from a real commit with `commit_dirty=false` |
| The repository defined **zero** GitHub Actions workflows, so no required check could pass or fail | `ci.yml` runs the Motion suite on Node 24 and Node 26, the offline + PR0 suites, the frozen benchmark digest, the preview build, the Python suites and the Chromium browser suites. All jobs pass on the release SHA |
| `kinelab-motion-preview` returned **HTTP 404** at its apex | Resolved: 301 to the canonical unified preview, verified root -> 301 -> 200. The historical deployment is preserved, not deleted |

A fourth gap was found and closed during deployment: the preview build script emitted **137** of the **139** paths the
deployment actually serves. Two anatomy descriptor files live in the PR0 bench rather than the app directory, so a rebuild
would have silently dropped them. The build script now emits them, and a rebuilt artifact is **139 of 139 served paths
byte-identical** to the live deployment.

A fifth item is recorded as a limitation rather than a fix: `wrangler login` cannot complete in this environment, so the
repository's single-command `deploy.sh` was not run as-is. The equivalent two steps were run directly and are documented
in the deployment ledger.

## 2. Original versus final repository state

| | Before | After |
| --- | --- | --- |
| Integration candidate | Did not exist | `integration/kinelab-release-candidate`, merged into `feat/kinelab-anatomy-development` |
| Candidate tree vs anatomy-development tree | Divergent | **Byte-identical** (`95f7128…`), so no duplicate implementation exists |
| GitHub Actions workflows | 0 | 1 (`ci.yml`), all jobs green on the release SHA |
| Cloudflare deployment IDs recorded | 0 | 3 (canonical production, release promotion, legacy redirect) |
| Legacy Motion apex | HTTP 404 | HTTP 301 -> canonical, verified |
| Preview build reproduces served file set | No (137/139) | **Yes (139/139)** |
| Rollback drill | Never performed | **Rehearsed: 1,829 ms, zero downtime, 53/53 apex polls HTTP 200** |
| Open pull requests | 3 merged in this mission (#59, #60, #61) + 1 merged (#62) | 0 |

## 3. Phase results

### Phase 1 — Repository consolidation

- Integration candidate cut from `02f2a38`, verified as the correct base for the recovered preview source.
- PR #59 (provenance recovery), PR #60 (integration candidate) and PR #61 (unified preview contract) reconciled and
  merged. **PR #62** (this work) merged as `d22b424`.
- **No functionality lost.** The integration candidate's tree is byte-identical to `feat/kinelab-anatomy-development`'s
  at `ea1e981`, and PR #59's recovered patch is preserved inside it.
- **No duplicate implementations.** The tree comparison is the proof: two branches, one identical tree.
- The 40 unpublished local paths in the `anatomy-finalization` worktree were audited and confirmed byte-identical to
  blobs already published in reachable history — no content is unique to that machine.
- **No branch was deleted.** Every branch, including the archive and `archive/kinelab-*` set, is intact.

### Phase 2 — Continuous integration

`.github/workflows/ci.yml` runs on every push:

| Job | Covers |
| --- | --- |
| Motion tests (Node 24) | 1343 tests |
| Motion tests (Node 26) | 1343 tests |
| Python suites | T02 hold checker, PR0 SDK spike, local anatomy entry |
| Browser suites (Chromium) | lifecycle, study release, stock visual |
| Offline + PR0 suites | 261 tests |
| Frozen stock benchmark | exact 9,165-byte output and SHA-256, so a change to stock measurement is caught |
| Preview build | entry, app, gate module and `_headers` present in the artifact |

CI passed on the release SHA: runs `48838154309`, `48838143929` (pre-merge) and `48847351684` (post-merge), every job
`success`.

### Phase 3 — Cloudflare deployment

Three deployments were made and recorded:

| Deployment | ID | Target | State |
| --- | --- | --- | --- |
| Release (canonical, live) | `112f6cc7-3c32-4ec2-aea5-12b296d680a6` | `kinelab-anatomy-preview`, production branch `anatomy-cloud-preview`, commit `d22b424`, `commit_dirty=false` | **live** |
| Verified candidate | `c735aa63-a5b6-4c28-bee6-3ec5b67dc99b` | same project, branch `kinelab-unified-candidate`, commit `51f2078` | preview, retained as evidence |
| Legacy redirect | `a3274ac9-515e-46d6-ba59-ce4277f3e838` | `kinelab-motion-preview`, production branch `preview` | live |

**Are the Anatomy and Motion previews separate or consolidated?** They are the **same product and the same runtime**
(`apps/kinelab-motion/`), so they are consolidated onto one canonical Pages project with one build. The legacy project
was **not** deleted and did not get a second implementation: it serves a 1-file redirect stub with no application code,
and its historical deployment `6b8b07e7` still serves HTTP 200 as the recording recovery and export source.

### Phase 4 — Functional QA (real browser, against the deployed preview)

| Capability | Result |
| --- | --- |
| Camera initialisation and permissions | A real webcam (`Integrated Webcam`, 1280x720) opens: `getUserMedia` returns a live track, `readyState 4`, `currentTime` advancing. Denial yields "Camera permission denied. Enable camera access in browser settings and retry." — a specific, recoverable instruction |
| Live motion tracking | MediaPipe tasks-vision WASM loads from `cdn.jsdelivr.net`; pose, face, hand and holistic landmarkers instantiate. HUD reports `NO POSE` / "No body detected" — **correct for an empty scene**, with the designed guidance shown rather than a failure |
| Skeleton rendering | Skeleton overlay control is present and wired (`cfg-overlay-skeleton`); the pose canvas is the render target |
| Muscle visualization | "Show illustrative muscle groups" control present and toggles state on change |
| Anatomical overlays | "Show body reference" enables; the panel states "Illustrative reference only, not patient anatomy. Licensed head and hand models are not available in this build." |
| 3D rendering | `angle-dim-toggle` cycles `AUTO → 2D → 3D → 2D` with the active badge following; the 3D world-space path is exercised by the biomechanics suites |
| Responsive layouts | At 360 / 390 / 430 / 768 / 1024 / 1440 / 1920 px: **horizontal overflow 0, 0 clipped controls**. The only elements extending past the viewport are decorative `aria-hidden` gradients and the HUD separator, both intentionally contained by `overflow-x: hidden` and `pointer-events: none` |
| Loading states and error recovery | Study opens camera-free with the illustrative-only provenance; camera denial is recoverable; no unhandled rejections |
| Browser compatibility and performance | Chromium: 61 resources, **0 failed responses**, **0 console errors/warnings/unhandled rejections**. TTFB 46–1125 ms, DOMContentLoaded 187–1449 ms, load 189–1454 ms |

**This is not physical-device qualification.** The webcam was real, but the scene contained no body, so `NO POSE` is the
correct result and does not qualify the product surface on a target device.

### Phase 5 — Release finalization

- PR #62 merged as `d22b424` after CI passed and Codex review returned **no findings**.
- The merged commit was rebuilt and promoted to the canonical preview, then re-verified **139 of 139** byte-identical.
- `docs/engineering/DEPLOYMENT_LEDGER.md`, `PROJECT_STATUS.md` and `RELEASE_GATES.md` updated with the evidence.
- Production DNS, Railway, Render, Supabase, IronVane, existing accounts and user data are untouched.

## 4. Files and components changed

| File | Change |
| --- | --- |
| `tools/kinelab-cloud-preview/build.sh` | Emits the two anatomy descriptor files from their committed PR0-bench locations, so the build reproduces the deployed file set exactly |
| `tools/kinelab-cloud-preview/build-policy.test.mjs` | New regression test pinning that the descriptor files are byte-identical to the committed blobs and appear in the manifest |
| `docs/engineering/DEPLOYMENT_LEDGER.md` | Canonical + candidate + legacy deployment IDs, the release promotion, the full served-file manifest, the host/marker gate, the build method, the rollback target and the open deployment work |
| `docs/engineering/PROJECT_STATUS.md` | Current branch, CI and deployed state; the resolved blockers |
| `docs/engineering/RELEASE_GATES.md` | G2, G3, G8 -> Met; G5, G6, G7, G9 -> Partial with the remaining evidence named |

## 5. Tests executed

| Suite | Result |
| --- | --- |
| Motion, Node 24.23.0 | 1343 / 1343 pass |
| Motion, Node 26.12.1 | 1343 / 1343 pass |
| Offline + PR0 suites | 261 / 261 pass |
| Preview build/deploy policy | 6 / 6 pass |
| Browser lifecycle | 13 / 13 pass |
| Browser study release | 13 / 13 pass |
| Browser stock visual | 40 / 40 pass |
| Python serve | 4 / 4 pass |
| GitHub Actions on the release SHA | all jobs `success` |
| Release artifact vs live deployment | 139 / 139 byte-identical |
| New production deployment vs release artifact | 139 / 139 byte-identical |
| Canonical apex vs release artifact | 139 / 139 byte-identical |

## 6. Commits and pull requests

| PR | Commit | Subject |
| --- | --- | --- |
| #59 | `577b1cb` | Recover anatomy cloud preview provenance + deployment ledger |
| #60 | `51f2078` | Integration candidate: recovered anatomy preview, CI, reproducible build and deploy |
| #61 | `3369d8b` | Unify KineLab Motion and Anatomy preview deployment |
| #62 | `d22b424` | Release stabilization: reproducible preview build, candidate deployment, legacy 404 resolved |

## 7. Working URLs

| URL | Deployment | Status |
| --- | --- | --- |
| https://kinelab-anatomy-preview.pages.dev | `112f6cc7` | **live, canonical** |
| https://112f6cc7.kinelab-anatomy-preview.pages.dev | `112f6cc7` | live, release-specific |
| https://c735aa63.kinelab-anatomy-preview.pages.dev | `c735aa63` | live, verified candidate |
| https://97bab679.kinelab-anatomy-preview.pages.dev | `97bab679` | live, **rollback target** |
| https://kinelab-motion-preview.pages.dev | `a3274ac9` | 301 -> canonical |
| https://6b8b07e7.kinelab-motion-preview.pages.dev | `6b8b07e7` | 200, legacy recovery/export source |

## 8. Known limitations

1. **T36 HOLD; formal acceptance 0/36.** No clinical, privacy or owner acceptance is claimed.
2. **Physical-device qualification is open.** The real webcam test scene contained no body.
3. **Asset rights remain 0 admitted / 23 HOLD.** The anatomy surface is explicitly illustrative-only.
4. ~~**No rollback drill has been rehearsed.**~~ **Rehearsed 2026-12-11:** the canonical pointer switched in
   **1,829 ms** with **zero downtime** (53/53 apex polls HTTP 200) and 139/139 served paths byte-identical after
   roll-forward. Operator and abort criteria are recorded in the deployment ledger.
5. **The `tools/` Python suites still need `pytest`**, which has no install path in this repository.
6. **Accessibility was audited for layout, not audited to a standard.** No WCAG conformance claim is made.
7. **The `anatomy-finalization` worktree still carries 40 unpublished paths**, proven safe but never cleaned up.
8. **The repository's own `tools/kinelab-cloud-preview/deploy.sh` was never executed end-to-end.** It requires
   `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`, and `wrangler login` cannot complete in this environment
   ("Timed out waiting for authorization code"). The deployments were instead made by the two steps the script itself
   performs — `wrangler pages project upload` for the assets, then the deployment-creation API call carrying the exact
   commit metadata — so the path is proven, but the script as a single command is not. Its policy is covered by three
   passing `deploy-policy` tests (rejects the legacy project, rejects stable promotion, requires scoped credentials).
   Running it unmodified needs a token with Pages write scope.

## 9. Remaining owner decisions

1. **T36 go/no-go** for the release scope, naming artifact, cohort, window, rollback operator and abort criteria.
2. Whether to promote the canonical preview to `kinelab.sorensadr.com` (never configured; deliberately untouched).
3. Whether to retire the legacy Motion project, and when, after the historical-origin recording export is verified.
4. Asset admission: who signs off anatomy asset rights, and whether the empty manifest stays empty.
5. Whether to delete the `anatomy-finalization` worktree's 40 audited paths.

## 10. Rollback

**To roll the canonical preview back:** issue
`POST /accounts/{aid}/pages/projects/kinelab-anatomy-preview/deployments/97bab679-95aa-4505-817c-69bce1f9ffbf/rollback`.
This repoints the project at the existing deployment — no rebuild, no re-upload, no new deployment. **Rehearsed and
measured: 1,829 ms to switch, zero downtime across 53 apex polls.** Then confirm `canonical_deployment.id` equals the
target and the apex still returns 200.

**Legacy historical rollback note:** this snapshot predates D-M1. Do not delete deployments or restore the 404. For current evidence and restrictions see the [deployment ledger](DEPLOYMENT_LEDGER.md).

**To roll the repository back:** revert PR #62 (`d22b424`) and redeploy from `51f2078`. The pre-merge tree is intact on
`feat/kinelab-anatomy-development` at `ea1e981`.

## 11. Release verdict

**PREVIEW READY — PRODUCTION ACCEPTANCE PENDING**

The engineering work is complete and verified: the preview builds reproducibly from a named commit, deploys with
recorded provenance, serves byte-identical content to its build, passes every automated check, and resolves the legacy
404 without a second implementation or any data loss.

What is **not** complete, and cannot be completed by engineering: the clinical, privacy, asset-rights and owner
acceptances. Until T36 is granted by the owner, this remains a verified **preview** and must not be presented as an
accepted release.
