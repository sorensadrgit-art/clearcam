# T36 — remaining human-only checks (one list)

Everything an agent can execute against the exact candidate is done and recorded in the
[final qualification receipt](../evidence/2026-12-13-final-qualification/README.md). What remains needs a person,
a device, an account or a signature. Work top to bottom; each line names the evidence that closes it.
Candidate: `main` `d0fae6c30ad8b37a3ba596462907537156927eab` (tree equal to qualified `3c4c1e30`), manifest `81f78cce9db23c697fb279d30e65eed4f60f4c7a6eb6088eb99df9b5b26fc628`.

## A. Owner actions now (unblock the release path)

- [ ] **O-R Render.** Render dashboard → `cam-tracker` → Settings → Build & Deploy → **Auto-Deploy: Off**. Do not
      redeploy or roll back. Record: screenshot of the setting, the active deploy (expected commit `7262a974`,
      live since 2026-12-13 03:59:54 UTC, app bytes equal to `d0fae6c3`) and the previous deploy (`d0fae6c3`) as the rollback target.
      The Blueprint correction (`autoDeployTrigger: 'off'`) is on `main` and holds after any Blueprint sync;
      Render still auto-deployed the PR #89 and #90 merges, so the dashboard setting must be confirmed.
- [x] **PR #89 merged** by the owner as `d0fae6c3` (tree equals the qualified head; post-merge CI and SonarCloud pass).
- [ ] **P-ODML privacy decision.** Disclose MediaPipe's usage-log request to `odml.pa.googleapis.com`, or request a
      reviewed `connect-src` change that blocks it. Pre-existing in live production; no camera or movement data.

## B. Physical device and accessibility results (T03, T21, T27, T34)

- [ ] Desktop Chrome, Edge, Firefox, Safari with a real camera: Start → LIVE, a body in frame shows pose and angles,
      Stop releases the camera light. ([Device checklist](DEVICE_TESTING_CHECKLIST.md))
- [ ] Android Chrome and iOS Safari, portrait and landscape: same, plus camera denied → app stays usable.
- [ ] Screen reader (NVDA or VoiceOver) and keyboard-only pass of Motion, Sessions, Export and Study.
      ([Accessibility](ACCESSIBILITY_QUALIFICATION.md))
- [ ] Record device, OS, browser versions and PASS/FAIL per row; no patient data, no recordings attached.

## C. Real-recording migration (D-M4, D-M6)

- [ ] D-M4 pilot in your original browser profile ([pilot](REAL_RECORDING_PILOT.md)); send redacted counts and
      PASS/STOP only.
- [ ] Only after PASS: name the announcement channel, responder and dated 30-day window. Do not publish before then.

## D. Independent reviews and sign-offs

- [ ] Privacy/security review of the exact candidate, including P-ODML ([packet](PRIVACY_REVIEW_PACKET.md)).
- [ ] T35 independent whole-branch review: spec, correctness, security, privacy, accessibility, performance; no P0/P1.
- [ ] Formal acceptance of applicable T01–T35 rows (currently 0 formally accepted), recorded separately from tests.
- [ ] License reviewer and qualified educator for any anatomy asset or educational content; until then all 23 assets
      and unreviewed content stay quarantined ([inventory](ASSET_LICENSING_INVENTORY.md),
      [educator packet](EDUCATOR_REVIEW_PACKET.md)).
- [ ] Release-scope exclusion decision: held assets, unreviewed content, T31/T32, untested platforms.

## E. T36 decision

- [ ] Dated GO/NO-GO naming commit and manifest digest, cohort, window, rollback operator, rollback target
      (`5043898d`, built from `07eccea9`), abort criteria and excluded features. Until then: **HOLD**.
