# ClearCam — Hermes session handoff

**Development persistence · T36 HOLD.** Not a release. Hermes owns `feat/kinelab-anatomy-development` and `feat/kinelab-exact-pose-input`. Claude Code is not assigned; keep separate worktrees if it starts.

## Candidate

- Branch: `feat/kinelab-anatomy-development`
- Latest verified code checkpoint: `01303594348319d6123a92a254e38613a6f0b188` (reviewed dormant T20 fixture plus guarded draw, context readiness and T16 provenance); the [T01–T36 execution ledger](kinelab-anatomy/IMPLEMENTATION-EXECUTION-LEDGER.md) indexes preceding work.
- Candidate verification: 1098/1098 serial Motion on Node 24.23.0 and 26.12.1; frozen stock benchmark matched on both. Stock two-argument `detectForVideo` unchanged. The previous remote tip was `bc68da04cc87dc5858e3dab9405e3ce35fea2a29`.
- Fork: `sorensadrgit-art/clearcam`
- Production `main`: **moved** to `565a8c3e9f30e9aceffc7be13b63bb1fd4d1259a` when GitHub user `sorensadrgit-art` merged draft PR **#19** at 2026-12-09T02:54:22Z. Hermes did not merge, force-push, or deploy. Do not treat that merge as a release. T36 remains HOLD. Formal acceptances remain 0/36. Do not open further PRs against `main`.
- Formal acceptance: 0/36. Strict software gate still **6/36**. Isolated sources on the candidate are not a finished product.

## Isolated branches (Hermes)

| Branch | SHA | Review | On candidate? |
| --- | --- | --- | --- |
| `feat/kinelab-study-review-followup` | `603b3092958d5915a28a806e9cd0f36f9400bdb7` | Independent P2/P3 PASS | Study software applied as `3fc11eee`; not a cleared content pack |
| `feat/kinelab-qualified-placement-recovery` | `fe13c68546561c38a97dda59bfe50c67fcedf8b0` | Independent PASS, dormant | Adapter only `16f744b7`; no app wiring |
| `feat/kinelab-stock-replay-binding` | `dee8fc9e9b6b88e0297fe8d82256298c0338a944` | Independent PASS, dormant | Sources `49bd63f8`; no app wiring |
| `feat/kinelab-exact-pose-input` | `a1c3073a527437b149530a1206767b04a7cd4b3e` | Independent B1 PASS / Approve | Dormant broker/runner/tests on candidate `64f7c80`. **No `app.mjs` wiring.** Do not merge PR #21. |

## Next eligible software

- **T15** — `feat/kinelab-t15-fixture-layers`, worktree `anatomy-t15-fixture-layers`, verified remote `af139ee6a709bc3b3930972ab3fde5ddbee8c9ff`. [Draft #34](https://github.com/sorensadrgit-art/clearcam/pull/34). Independent spec/quality PASS. Exact reviewed fixture and test on development at `9a82e42`, inert only; approved assets and app wiring remain out of this checkpoint.
- **T20** — `feat/kinelab-t20-fixture-lens`, worktree `anatomy-t20-fixture-lens`, reviewed remote `12807792066b7f0cc36e434f5685d4c26e5506a0`. [Draft #35](https://github.com/sorensadrgit-art/clearcam/pull/35). Independent spec/quality PASS for the dormant slice; exact blobs on development at `0130359`. Live WebGL/camera, app wiring and direct mixed nested T19 writes remain unqualified.
- **T21** — Hermes isolated `feat/kinelab-t21-fixture-controls` / `anatomy-t21-fixture-controls`, verified remote/local `19e5542825edc7e17c207d9615082ef5fb35a3fa`. [Draft #36 round 1 verdict](https://github.com/sorensadrgit-art/clearcam/pull/36#issuecomment-7544088064): spec FAIL / quality CHANGES / no intake. Accessible Solid fallback addressed. Round 2 assigned: preserve native cancellation when Disable/Motion/destroy precedes loss notification, and keep canvas ownership through native loss-driven resource cleanup. Previously verified 156/156 focused and 1114/1114 full Motion, frozen benchmark on both Nodes; independent Chrome/Edge/model probes exposed the remaining orders. Default OFF, no live app/capture wiring or formal AT/device qualification.
- Do not merge the drafts, wire Pose into `app.mjs`, target `main`, or deploy. **T36 HOLD.**

## Checks at 64f7c80

Motion **990/990** (includes 18 Pose lease tests) on Node 24.23.0 and 26.12.1. L04 paired-metrics **37/37** (the two files in that directory). Frozen bench SHA-256 `145cb60460c6539c8f4e499f0e8f609eb92e1132acbd8f0335eef31b3c47286e`. `app.mjs` still two-argument `detectForVideo`. No placement/replay/Pose broker imports in `app.mjs`.
