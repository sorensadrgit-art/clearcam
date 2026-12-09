# ClearCam — Hermes session handoff

**Development persistence · T36 HOLD.** Not a release. Hermes owns `feat/kinelab-anatomy-development` and `feat/kinelab-exact-pose-input`. Claude Code is not assigned; keep separate worktrees if it starts.

## Candidate

- Branch: `feat/kinelab-anatomy-development`
- Latest verified code checkpoint: `10b9cd6af2495d8331733bdc135ca8b34c05bfaf` (dormant T16/T17 added); preceding reviewed sources and evidence are indexed in the [T01–T36 execution ledger](kinelab-anatomy/IMPLEMENTATION-EXECUTION-LEDGER.md).
- Latest observed remote tip before this docs checkpoint: `3f6bf0e01746f1460daf425bb9e5177e8541bbe8`. This handoff and the ledger are docs only.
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

- **T15** — `feat/kinelab-t15-fixture-layers`, worktree `anatomy-t15-fixture-layers`, local/remote review base `4b78c40cde2e008e1b543824c9dc4474d4ce1e8d`. [Draft #34](https://github.com/sorensadrgit-art/clearcam/pull/34). Spec PASS, quality changes requested; 1063/1063 on Node 24 and 26 at the reviewed head. Fix: remove unused admission inspection from the inert fixture and add a no-getter regression.
- **T20** — `feat/kinelab-t20-fixture-lens`, worktree `anatomy-t20-fixture-lens`, local/remote review base `f5330cc41b915745ad8ad167d7a60f003a20c189`. [Draft #35](https://github.com/sorensadrgit-art/clearcam/pull/35). Spec FAIL, quality changes requested; 1064/1064 on Node 24 and 26 at the reviewed head. Fix: require the exact T16 association, replace stale masks on lease loss, and use one validated projection without evaluating getters.
- Round 1 fixes are assigned to separate Hermes workers. Verify each published SHA and get independent re-review before candidate intake. Neither task is integrated. Do not merge the drafts, wire Pose into `app.mjs`, target `main`, or deploy. **T36 HOLD.**

## Checks at 64f7c80

Motion **990/990** (includes 18 Pose lease tests) on Node 24.23.0 and 26.12.1. L04 paired-metrics **37/37** (the two files in that directory). Frozen bench SHA-256 `145cb60460c6539c8f4e499f0e8f609eb92e1132acbd8f0335eef31b3c47286e`. `app.mjs` still two-argument `detectForVideo`. No placement/replay/Pose broker imports in `app.mjs`.
