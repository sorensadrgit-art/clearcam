# ClearCam — Hermes session handoff

**Development persistence · T36 HOLD.** Not a release. Hermes owns `feat/kinelab-anatomy-development` and `feat/kinelab-exact-pose-input`. Claude Code is not assigned; keep separate worktrees if it starts.

## Candidate

- Branch: `feat/kinelab-anatomy-development`
- SHA (code, Study/placement/replay sources): `49bd63f83dfcc42cc594675a54113bee88e6c12c`
- This file and the execution ledger ride a following docs-only commit on the same branch.
- Fork: `sorensadrgit-art/clearcam`
- Production `main`: `d2b17e11a7299322a8c18045f078afc431833280` (do not change)
- Formal acceptance: 0/36. Strict software gate still **6/36**. Isolated sources on the candidate are not a finished product.

## Isolated branches (Hermes)

| Branch | SHA | Review | On candidate? |
| --- | --- | --- | --- |
| `feat/kinelab-study-review-followup` | `603b3092958d5915a28a806e9cd0f36f9400bdb7` | Independent P2/P3 PASS | Study software applied as `3fc11eee`; not a cleared content pack |
| `feat/kinelab-qualified-placement-recovery` | `fe13c68546561c38a97dda59bfe50c67fcedf8b0` | Independent PASS, dormant | Adapter only `16f744b7`; no app wiring |
| `feat/kinelab-stock-replay-binding` | `dee8fc9e9b6b88e0297fe8d82256298c0338a944` | Independent PASS, dormant | Sources `49bd63f8`; no app wiring |
| `feat/kinelab-exact-pose-input` | `4ad0e0a8e001b2f75d896c80e890aad4ed0186aa` | B1 changes required | **Not installed** |

## Next eligible software

Fix Pose B1 on `feat/kinelab-exact-pose-input`: bind requested video, actual draw video, and capture-owner track/epoch before copy/readback; stock inference on mismatch. Do not wire `app.mjs`. Independent review before any candidate apply.

## Checks at 49bd63f8

Motion 972/972 and L04 62/62 on Node 24.23.0 and 26.12.1. Frozen bench SHA-256 `145cb60460c6539c8f4e499f0e8f609eb92e1132acbd8f0335eef31b3c47286e`. No `app.mjs` placement/replay imports.
