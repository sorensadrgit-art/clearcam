# ClearCam — Hermes session handoff

**Development persistence · T36 HOLD.** Not a release. Hermes owns `feat/kinelab-anatomy-development` and `feat/kinelab-exact-pose-input`. Claude Code is not assigned; keep separate worktrees if it starts.

## Candidate

- Branch: `feat/kinelab-anatomy-development`
- SHA (code, Study/placement/replay sources): `49bd63f83dfcc42cc594675a54113bee88e6c12c`
- This file and the execution ledger ride a following docs-only commit on the same branch.
- Fork: `sorensadrgit-art/clearcam`
- Production `main`: **moved** to `565a8c3e9f30e9aceffc7be13b63bb1fd4d1259a` when GitHub user `sorensadrgit-art` merged draft PR **#19** at 2026-12-09T02:54:22Z. Hermes did not merge, force-push, or deploy. Do not treat that merge as a release. T36 remains HOLD. Formal acceptances remain 0/36. Do not open further PRs against `main`.
- Formal acceptance: 0/36. Strict software gate still **6/36**. Isolated sources on the candidate are not a finished product.

## Isolated branches (Hermes)

| Branch | SHA | Review | On candidate? |
| --- | --- | --- | --- |
| `feat/kinelab-study-review-followup` | `603b3092958d5915a28a806e9cd0f36f9400bdb7` | Independent P2/P3 PASS | Study software applied as `3fc11eee`; not a cleared content pack |
| `feat/kinelab-qualified-placement-recovery` | `fe13c68546561c38a97dda59bfe50c67fcedf8b0` | Independent PASS, dormant | Adapter only `16f744b7`; no app wiring |
| `feat/kinelab-stock-replay-binding` | `dee8fc9e9b6b88e0297fe8d82256298c0338a944` | Independent PASS, dormant | Sources `49bd63f8`; no app wiring |
| `feat/kinelab-exact-pose-input` | `a1c3073a527437b149530a1206767b04a7cd4b3e` | B1 implementer GREEN; independent review pending | **Not installed.** Draft PR #21 into the candidate. Do not merge. |

## Next eligible software

Independent review of Pose B1 (`4ad0e0a8..a1c3073a`) on the isolated Pose worktree. Do not apply to the candidate until that review passes. Do not wire `app.mjs`. Do not target `main`.

## Checks at 49bd63f8

Motion 972/972 and L04 62/62 on Node 24.23.0 and 26.12.1. Frozen bench SHA-256 `145cb60460c6539c8f4e499f0e8f609eb92e1132acbd8f0335eef31b3c47286e`. No `app.mjs` placement/replay imports.
