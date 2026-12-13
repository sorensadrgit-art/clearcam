# Final post-merge qualification (2026-12-13 UTC)

Owner authorization of 2026-12-13, items 1–9. Synthetic data only. No Cloudflare production project, DNS, custom
domain, recovery origin, migration notice or T31/T32 mode was changed. No new paid service. T36 remains HOLD.

## Exact artifacts

| Role | Commit | Git tree | Canonical build manifest SHA-256 (144 files incl. `_headers`) |
| --- | --- | --- | --- |
| **Release candidate = `main` `d0fae6c30ad8b37a3ba596462907537156927eab`** (PR #89 merge; tree equal to qualified head `3c4c1e30`) | `3c4c1e30e52863f66eb8296549cd1b778e1f6709` | `3bef8d0fe4975d1e69c86e637ec07d830da74cc7` | **`81f78cce9db23c697fb279d30e65eed4f60f4c7a6eb6088eb99df9b5b26fc628`** ([manifest](artifact-3c4c1e30-manifest.json)) |
| `main` after PR #88 | `4e56b3e7154767cf6bba52ff3058e2422c1c6152` | `6d2e90b3c2d02fc828c0e7b6ad0234beb22a1006` | `9982a1660dacf6a9e946ce8f8adab2a844f8d91643f65f79b0c43287bb166257` ([manifest](artifact-4e56b3e7-manifest.json)) |
| Production rollback baseline (live Anatomy `5043898d`) | `07eccea919bef9d1ee9ba29c1db811fc2cc4c7d2` | — | `a91d912acb93cae44a9033bb1f9743b63fa83e6ae05da899b4ce66128fbc3e98` |

Each source was built twice from a clean detached worktree with `tools/kinelab-cloud-preview/build.sh`; the manifests
matched. The candidate differs from `4e56b3e7` only in `src/sessions/continuity-bundle.mjs`. The owner merged PR #89 at
2026-12-13T03:19:38Z as `d0fae6c3`, whose tree `3bef8d0f…` equals the qualified head, so the staged artifact is `main`.
This docs-only follow-up does not change the artifact; it was rebuilt to confirm `81f78cce…`.

## Staging (`kinelab-qualification-staging`, pages.dev only, `noindex`)

| Deployment | Source | Purpose |
| --- | --- | --- |
| `ae2afb9e-0f62-4267-a4a9-e41e6ad82e2c` | `3c4c1e30` | **Canonical staging candidate** — https://kinelab-qualification-staging.pages.dev |
| `a6cc6550-8645-4f44-aaf7-ce711f675f70` | `4e56b3e7` | `main` as merged |
| `fa32bfd0-f4df-41cd-87e8-a88219dd8b95` (preview branch `anatomy-variant`) | `3c4c1e30` + [one-line gate change](anatomy-variant.diff) | Staging-only hosted Anatomy variant — https://anatomy-variant.kinelab-qualification-staging.pages.dev |
| `77bd675e-8708-4c91-a453-cc0ba7b85d3c` | `07eccea9` | Rollback baseline (= live production bytes) |

Assets were uploaded with the project-scoped upload token (scratch file, deleted after use). Pages asset hashes were
reproduced locally (`blake3(base64(bytes) + ext)`, 143/143 equal to wrangler's own manifest) and every deployment
manifest was checked by digest before posting. Live Anatomy `5043898d` and Motion `09b452f0` pointers were read
before and after each change: unchanged.

## Results

| Check | Result | Evidence |
| --- | --- | --- |
| Bytes served | Every staging deployment 143/143 byte-identical, 0 errors; variant differs from the canonical host only in `preview-gate.mjs` | [bytecheck.txt](bytecheck.txt), script [`../2026-12-13-staging/bytecheck.py`](../2026-12-13-staging/bytecheck.py) |
| Headers, export/import, camera, privacy (Chrome 158, Edge 159) | `FAILURES: none`. `/` keeps `camera=(self)`; `/export` serves the hardened policy, exact CSP and `X-Frame-Options: DENY`; framing denied; fake camera opens; export of telemetry-only sessions; fresh profile imports 2, re-import adds 0; settings opt-out keeps settings; no outbound request; no page error | [candidate-alias-check.txt](candidate-alias-check.txt), script [`../2026-12-13-staging/staging_check.py`](../2026-12-13-staging/staging_check.py) (unchanged) |
| Settings integrity (Chrome 158, Edge 159) | `FAILURES: none`. Backup built by the deployed module carries settings and a whole-bundle checksum; **settings edited after export are refused while both sessions import and existing settings stay; the intact backup restores them**; nothing left the origin | [settings-integrity-check.txt](settings-integrity-check.txt), [script](settings_integrity_check.py) |
| Responsive smoke 320/1440 px | `FAILURES: none` | [hosted-smoke.txt](hosted-smoke.txt) |
| **Hosted Anatomy** (variant; Chrome and Edge at 1440 and 320 px) | Gate off on the release host, on only on the variant; illustrative-only notice; body/muscle/joint controls toggle; fake camera live, tracker loads, NO POSE so no reference drawn; Study ends the camera and closing it does not restart it; no session saved; served asset manifest admits nothing (quarantine); no page error. **Failed only on the privacy assertion below.** | [anatomy-check.txt](anatomy-check.txt) |
| T11 / T27 (executable parts) | WebGL disabled: Motion live on one track, stop releases it. Camera denied: stays OFFLINE, Study works, no track left. `FAILURES: none`. The tracker label read `HEAVY (GPU)` even with WebGL disabled, so that label is not evidence of the delegate actually used. | [t11-t27-check.txt](t11-t27-check.txt) |
| Staging rollback rehearsal | Rollback to `77bd675e` at 03:29:12.029Z: pointer 1,271 ms, first baseline bytes +0.71 s. Roll-forward to `ae2afb9e` at 03:29:53.300Z: pointer 550 ms, first candidate bytes +0.55 s, no reversion. 504 polls / 150 s, 0 errors, max 100 ms. Live pointers unchanged. | [poll log](rehearsal-poll-20261213T032846Z.jsonl), script [`../2026-12-13-staging/poll_staging.py`](../2026-12-13-staging/poll_staging.py) |

### Privacy finding P-ODML (pre-existing; owner/privacy decision)

When tracking starts, MediaPipe `tasks-vision@1.2.3` sends `POST https://odml.pa.googleapis.com/v1/log`
(`application/x-protobuf`, 139 bytes, `Origin` = the app origin). [Captured and blocked](odml-probe.json) with the
[probe](odml_probe.py): the payload holds the SDK version `1.2.3`, a task type, three lifecycle events and a few
model/performance integers — **no frames, landmarks or angles**. Camera and movement data stay local, but this is a
third recipient not listed in the privacy packet; it receives the visitor's IP address and the app origin.
`mediapipe-runner.mjs` is byte-identical in live production `07eccea9`, so live visitors already send it. With the
request blocked, tracking still loads and runs (no page error). Options for the privacy reviewer: disclose it, or
block it with a `connect-src` policy (a reviewed header change). No change made here. The T11 run did not block
network requests, so that synthetic test session may have sent this request from the test machine.

## Not covered

Physical cameras, phones and tablets, iOS/Android, assistive technology, real recordings, the legacy Motion origin
and Render (not a Pages artifact). The Anatomy variant is not a release artifact and must never be promoted.
