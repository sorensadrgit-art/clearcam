# T36 — remaining owner and human-only work (one list)

Automated evidence is recorded below. Candidate evidence and exact-head checks are tracked separately from formal T35 acceptance:

- [final qualification receipt](../evidence/2026-12-13-final-qualification/README.md): the hosted artifact, historical, `81f78cce…`;
- [product finalization receipt](../evidence/2026-12-13-product-finalization/README.md): current, candidate below.

The remaining owner and human checks need a person, a device, an account or a signature. Each row gives the action, why it is
needed, the evidence that closes it, and what it unlocks. Do not attach recordings, patient data or credentials to
any of it. T30’s storage-discovery deadline (option B1) is already decided and is not reopened.

**Artifacts.**

| Role | Source | Artifact | Status |
| --- | --- | --- | --- |
| Live (`main`) | `main` `5fa6a8b7` | manifest `81f78cce9db23c697fb279d30e65eed4f60f4c7a6eb6088eb99df9b5b26fc628` | Hosted-qualified on staging `ae2afb9e` |
| Next candidate | PR #93 branch, code commit `fde712f0` | manifest `14356011e56b4a439e9e391d39a681795f44aff465aa12ba8e2486b217e9f8c6` | Full clean-clone regression passed; scoped independent follow-up approved; exact PR checks pending |

**Update 2026-12-25.** The table above is from 2026-12-13. PR #93 was merged that day as `72e1540`. `main` has moved on, and
Render now serves `8b9fa88` ([record](../DEPLOYMENT_LEDGER.md#render-deployment-of-8b9fa88-2026-12-26)). No staging or T36
qualification of `8b9fa88` is recorded, so it is live but not accepted. The Cloudflare origins are unchanged.
The movement detective has [its own short list for you](../../../apps/kinelab-motion/docs/detective/GATE-2.md#open-for-the-owner).

## A. Owner decisions (no device needed)

| # | Action | Why | Evidence that closes it | Unlocks |
| --- | --- | --- | --- | --- |
| A1 | **Closed 2026-12-25; nothing to do.** Render's API reports Auto-Deploy off since 2026-12-13T22:49:23Z ([record](../DEPLOYMENT_LEDGER.md#render-deployment-of-8a6fba8-2026-12-25)). Original request: **Render.** Dashboard → `cam-tracker` → Settings → Build & Deploy → confirm **Auto-Deploy: Off** (set it if not). Do not redeploy or roll back. | The Blueprint now says `autoDeployTrigger: 'off'`. The PR #91 merge (04:09:54 UTC) was not deployed, which suggests the setting is off, but nobody has read the dashboard. Without the setting, every merge to `main` republishes the legacy origin. | Screenshot of the setting and of the deploy list: active `7262a974` (03:59:54 UTC; same app bytes as `d0fae6c3`), rollback target `d0fae6c3`. | Safe merges to `main` (including the next candidate) without touching the legacy origin. |
| A2 | *2026-12-25:* the app on Render (since `8a6fba8`) contains a guard that blocks this request (PR #123); the older Cloudflare app does not. The choice is still yours. **P-ODML.** Choose (a) **block**: approve a reviewed `Content-Security-Policy: connect-src 'self' https://cdn.jsdelivr.net https://storage.googleapis.com` on `/*`, or (b) **disclose** only. Recommended: (a). | MediaPipe sends a 139-byte usage log (no camera or movement data) to `odml.pa.googleapis.com`, revealing IP and origin to Google. A tested policy blocks it with tracking, recording, export and import intact. ([details](../evidence/2026-12-13-product-finalization/README.md#5-p-odml-decision-support-tested-not-implemented)) | Your written choice. For (a): the PR, an independent review and a staging re-run that includes `/export` and the Anatomy variant. | Closes the privacy packet's R5/T1 item. |
| A3 | *2026-12-25:* the merge is done (PR #93, `72e1540`) and A1 is closed. Only the optional staging run is left, and this artifact is now older than `main`. Original request: **Next candidate.** Approve merging the finalization PR (exact head, all checks green), and optionally authorize deploying its artifact `14356011…` to `kinelab-qualification-staging` only for a hosted re-run. | It fixes three P1 measurement and camera-loss defects in the live code. Merging can republish Render if Auto-Deploy is on; confirm A1 first. | Written approval naming the head SHA; post-merge CI; a tree-equality check. | Physical-device testing (B) on the corrected code. |
| A4 | **Video default.** Decide whether Record keeps saving camera video by default (current, now stated truthfully in the footer) or becomes opt-in per recording. | A privacy-preserving default changes a core workflow, so it is a product decision. | Your decision. If opt-in: implemented with tests (finding A4). | Closes A4. |
| A5 | **ClearCam PT branch.** Decide the fate of `clearcam-pt-upgrade` (`40566405`, pushed; 181 tracked paths without a same-path match in main or its history; 11 uncommitted files preserved as a patch). | It holds PT research, teaching pages and fixes on a pre-unification base. Its missing defect fixes were ported (A1–A3) or are listed as open findings. | A decision: archive, or port named features as separate reviewed PRs. | Clears the last unreconciled workspace. |

## B. Physical devices, real camera, accessibility (T03, T21, T27, T34)

*2026-12-25:* the candidate is merged and the live Render app is `8b9fa88`; the phone check is still open. Original
instruction: use the next candidate once it is merged, or the live artifact if you test before that. Record the device, OS,
browser version, artifact digest, and PASS/FAIL per row.

| # | Action | Why | Evidence | Unlocks |
| --- | --- | --- | --- | --- |
| B1 | Desktop Chrome, Edge, Firefox, Safari with a real camera: Start → LIVE; a body in frame shows pose and angles; do a squat and a 5 s single-leg hold; unplug the camera or revoke permission while live → "Camera disconnected", OFFLINE; Stop releases the camera light. ([checklist](DEVICE_TESTING_CHECKLIST.md)) | The [Dec. 11 preview check](../DEPLOYMENT_LEDGER.md) records a live webcam stream but no detected pose. Pose, rep counting, and disconnect handling still need real-camera verification. | Filled checklist rows. | T03/T21 device acceptance. |
| B2 | Android Chrome and iOS Safari, portrait and landscape: the same rows, plus camera denied → app stays usable and says why. | Mobile permission and layout behavior differ. | Filled checklist rows. | Mobile scope in the release decision. |
| B3 | Screen reader (NVDA or VoiceOver) and keyboard-only pass of Motion, Sessions, Export and Study. Include the open accessibility findings A11Y-R01–R07 ([list](../evidence/2026-12-13-product-finalization/review-findings.md#accessibility-wcag-22-aa)). ([plan](ACCESSIBILITY_QUALIFICATION.md)) | Automated axe and keyboard checks found focus, state and contrast issues; only a human pass decides their impact. | AT tool and version, PASS/FAIL per workflow, and severity per finding. | T27/T34 acceptance; prioritizes the P2 backlog. |

## C. Real-recording migration (D-M4, D-M6)

| # | Action | Why | Evidence | Unlocks |
| --- | --- | --- | --- | --- |
| C1 | D-M4 pilot in your original browser profile ([pilot](REAL_RECORDING_PILOT.md)). | Only synthetic backups have been migrated. Real recordings live only in that profile on the legacy origin. | Redacted counts and PASS/STOP. No recordings. | C2. |
| C2 | After PASS only: name the announcement channel, the responder and a dated 30-day window. | The migration notice must not be published before a pilot passes. | The written channel, responder and dates. | Publishing the migration notice. Retiring the legacy origin stays out of scope. |

## D. Independent reviews and sign-offs

| # | Action | Why | Evidence | Unlocks |
| --- | --- | --- | --- | --- |
| D1 | Privacy/security review of the exact release artifact, including A2 and the open data-integrity findings ([packet](PRIVACY_REVIEW_PACKET.md)). | Agent reviews are not a privacy sign-off. | A signed review naming the digest. | T36 privacy gate. |
| D2 | T30 formal acceptance (enumeration availability; storage-discovery option B1 already decided) and T35 independent whole-branch review (spec, correctness, security, privacy, accessibility, performance; no open P0/P1). | Software verification does not replace formal acceptance. | Reviewer, date and verdict per item. | T30/T35 rows. |
| D3 | Formal acceptance of applicable T01–T35 rows (0 accepted today), recorded separately from tests. | Required by the release gates (G10–G12). | An acceptance table with reviewer and date. | T36. |
| D4 | License reviewer and qualified educator for each anatomy asset and educational item. Until then all **23 assets** and unreviewed content stay quarantined ([inventory](ASSET_LICENSING_INVENTORY.md), [educator packet](EDUCATOR_REVIEW_PACKET.md)). T31/T32 stay dormant. *2026-12-25:* also covers the 32-mesh BodyParts3D pack added 2026-12-13, which Render publishes as files but cannot display. *2026-12-26:* on `main` the pack is outside the published folder, and a short note replaces each file at its old address from the next Render deployment; see the [inventory note](ASSET_LICENSING_INVENTORY.md). | No asset has an approved license or educational review. | Per-asset license record and educator sign-off. | Any asset admission. Without it, the release excludes Anatomy assets. |
| D5 | Release-scope exclusion decision: held assets, unreviewed content, T31/T32, untested platforms, open P2/P3 findings. | The release must name what it excludes. | A written scope. | T36. |

## E. T36 decision

- [ ] A dated GO/NO-GO naming:
  - the commit and manifest digest;
  - the cohort and window;
  - the rollback operator and rollback target (Anatomy canonical `5043898d`, built from `07eccea9`);
  - the abort criteria and excluded features.

  Until then: **HOLD**.
