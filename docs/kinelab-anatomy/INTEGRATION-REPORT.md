# Development integration report

The candidate is local-only on `feat/kinelab-anatomy-development`. Fork `main` at `d2b17e11a7299322a8c18045f078afc431833280` (merged PR #18) was the verified starting point. Its tree exactly matched the preceding public loopback preview. The older dirty local checkout was preserved. No new remote ref, pull request, deployment, asset admission, or qualification was made here.

## Phase A: five review fixes combined

All paths and output bytes were independently compared with the five mirror reports and the 264-file input manifest. No file overlaps the preceding parent lifecycle fix. All five sets are in `b98733877113b80a981c957a10fb36f995132010`, on top of `48088a0d1fd5ebd7e69e33f76d4b9d4427858e01`.

| Fix | Files | Combined behavior and limits |
| --- | --- | --- |
| Body repaint and visibility | `dev-body-surface.mjs`, `dev-preview.css`, Body surface and composite tests | Intrinsic format invalidates old pixels even if dimensions return. CSS-only resize, mirror and letterbox continue; transparent Body is visible with stock overlays still on. |
| Optional Vision ownership | `face-tracker.mjs`, `hand-tracker.mjs`, `optional-vision-owner.mjs`, Vision and face tests | Accepted loss retires the last face; boot/use/close serialize. The actual SDK/capture broker and subject matching remain disconnected. |
| Qualified scene resource limits | `qualified-live-scene.mjs`, `qualified-resources.mjs`, scene tests | Check admitted bytes while streaming; bounded concurrency and totals; cancel readers and retire pack/decoder resources. No real GLB or model admitted. |
| Recording authority and replay readiness | `anatomy-session-store.mjs`, `dev-recording-authority.mjs`, `dev-replay-runtime.mjs`, `dev-visual-db.mjs`, authority and replay runtime tests | A stage is not playable until exact committed confirmation. Bounded synthetic storage only; not proof of native cross-store erasure, and not wired into the stock recorder/player. |
| Study isolate framing | `study-view.mjs`, Study panel tests | Isolate keeps the selected object within the authored view without losing orbit/zoom; All restores framing. Fictional content only. |

The original worktree remains byte-identical across its pinned scope. The new branch does not revisit any stock measurements, estimator defaults, session modules, settings schema, protected deployment configuration, or NVR files. The integration checks below are separate from the follow-up spec and code-quality review and from formal release evidence.

## Development evidence at the integration commit

- Node `24.23.0` and `26.12.1`: 851/851 Motion, 18/18 PR0 mocks, and 147/147 offline Node fixture tests on each. Identical 9,165-byte frozen biomechanics output on both: `145cb60460c6539c8f4e499f0e8f609eb92e1132acbd8f0335eef31b3c47286e`.
- Generated-frame lifecycle: 6/6 in Chrome desktop at 1440 px and 6/6 in Edge at 390 px. Two offline Chrome Body composition cases passed (including 4:3 mirrored letterbox). These runs did not use a physical camera, real SDK or real media.
- Python: 4/4 loopback entry cases, 5/5 PR0 tests, and 3/3 asset-hold cases. The T35 stock-to-candidate settings witness returned `PASS_OFFLINE_ONLY`. These are not CI, target-device or staging rollback results.

## Subsequent runtime checkpoints

- `80608a73f9b03810ad641035bc32dbdb0ec2f0c1`: after sustained optional overload the Body preview stops both sampling and painting. Explicit Resume is required; Motion settings and tracking are unchanged.
- `050ca9ccc9f763c2b09eea047fbea15e2e530109`: the opt-in loopback diagnostic captures scalar stock timings and optional renderer events from the real application. The offline join requires an explicit matching case pin and separate teardown observations. On this code snapshot both Node versions pass 854 Motion cases and 24 paired adapter/collector cases, and Chrome/Edge pass eight generated-frame lifecycle cases each. No camera permission or physical baseline was tested.
- `e331635a181055579f12466028770aefb3f68478`: optional named teaching groups and identical stock joint readings, joined to the admitted body sample. Invalid/ambiguous timing stages now stay explicit and do not discard the underlying attempt. The frozen stock benchmark is byte-identical; teaching marks do not enter stock telemetry, replay or exports. Accurate anatomy and registered geometry still depend on asset/educator review.

See [development verification](DEVELOPMENT-VERIFICATION-REPORT.md), [the execution ledger](IMPLEMENTATION-EXECUTION-LEDGER.md), and [external blockers](EXTERNAL-BLOCKERS.md). Formal release acceptance remains 0/36; **T36 stays HOLD**.
