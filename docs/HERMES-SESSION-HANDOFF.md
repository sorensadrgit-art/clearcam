# ClearCam — Hermes session handoff

**Development persistence · T36 HOLD.** Not a release. Hermes owns `feat/kinelab-anatomy-development` and `feat/kinelab-exact-pose-input`. Claude Code is not assigned; keep separate worktrees if it starts.

## Candidate

- Branch: `feat/kinelab-anatomy-development`
- Latest verified code checkpoint: `79e8865185713fa6620abb4edb51fe55c7b44b0f` (owner-merged #37; exact independently approved repair tree; dormant restrictions unchanged); the [T01–T36 execution ledger](kinelab-anatomy/IMPLEMENTATION-EXECUTION-LEDGER.md) indexes preceding work.
- Candidate verification: 1128/1128 serial Motion across 81 files and 37/37 L04 paired-metrics on Node 24.23.0 and 26.12.1; frozen 9,165-byte stock benchmark matched byte-for-byte on both. Stock two-argument `detectForVideo` unchanged. Both repaired blobs match `e8f0704b`; this is development evidence, not formal qualification.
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
- **T21** — Hermes isolated `feat/kinelab-t21-fixture-controls` / `anatomy-t21-fixture-controls`, immutable local `d97202ae2d6fa7b6406f41a4038930a9a7fff4b3` (previously published, no longer remote tip). [Draft #36 round 3](https://github.com/sorensadrgit-art/clearcam/pull/36#issuecomment-7545024350); prior FAIL/CHANGES at `5f875da1`. Cancellation-only observer is separate from the writer. Coordinator verified 204/204 focused and 1128/1128 full Motion on both Nodes, frozen benchmark byte match, six round-3 Chrome/Edge software-WebGL cases per browser, and retained cleanup/AX smoke. [Independent spec PASS / quality APPROVE](https://github.com/sorensadrgit-art/clearcam/pull/36#issuecomment-7545218035) at `d97202ae` only. All original findings addressed; no approval of the later head or merged tree. Default OFF, no app/capture wiring or formal AT/device qualification.
- GitHub merged drafts #29, #27 and #26 into development outside the coordinator's actions (`c60c03c9`, `d51227b6`, `8cfbc1fe`); the tree remained identical to `9248c60`. Subsequent merges #25/#24 changed `dev-fixture-scene.mjs`: the stale duplicate surface block fails `node --input-type=module --check` (`Unexpected identifier 'status'`). This was verified at the published commits `7f93eeaf` and `2d928553`. The coordinator withheld intake on the broken candidate; always re-fetch exact refs before writing. PR #36 was externally merged from `9c18f7293c31db45615df1ea2953adabcdc88a6a` at `1174aa5c1d486532266956c92a37fb0f8957bf8a`; independent re-review is historical to isolated `d97202ae` only. Pre-repair development `21b53a44457c13c028e45f0ff348aedff9686d1f` failed the scene syntax check and differed from the isolated code in the scene and Hand-lease blobs. Isolated recovery `feat/kinelab-development-merge-repair` is now published at `e8f0704b65223c3ae77f0c6d182c52176b277b1d` ([draft #37](https://github.com/sorensadrgit-art/clearcam/pull/37)). Exact scene and hand blobs restored; 208/208 focused, 1128/1128 full Motion and frozen benchmark on both Nodes, plus Chrome/Edge camera-free smoke. [Independent spec PASS / quality APPROVE](https://github.com/sorensadrgit-art/clearcam/pull/37#issuecomment-7545589717) for `e8f0704b` on `21b53a4` only: no findings; 47/47 targeted per Node and exact loopback fixture/Hand scope confirmed. Owner merged #37 at 2026-12-09 09:29:05 UTC; coordinator fast-forwarded to `79e8865` and verified the exact repaired tree. No repeat repair, duplicate PR, coordinator merge, or deployment.
- **T22 isolated** `feat/kinelab-t22-paired-core-regression` / `anatomy-t22-paired-core-regression`, `ead37cb097cf21d63cd8e27ad7ff2ca1281c1a90`, [HOLD draft #38](https://github.com/sorensadrgit-art/clearcam/pull/38). OFF/ON stock outputs equal on all 173 synthetic frames; 70/70 L04, 1128/1128 Motion and frozen benchmark on both Nodes. Independent review pending; not live or formal timing qualification.
- **T32 isolated** `feat/kinelab-t32-consent-cutoff` / `anatomy-t32-consent-cutoff`, `853bf6c613ad6fee5b5fd2e183c6bc7612f5a500`, [HOLD draft #39](https://github.com/sorensadrgit-art/clearcam/pull/39). Exact-capture cutoff and verified erase; 57/57 focused, 1136/1136 Motion and frozen benchmark on both Nodes. Independent review pending; no app wiring, real capture or formal privacy acceptance.
- Both milestones are published on separate worktree branches, not integrated. Claude processes exist, but no ClearCam ownership was established by command-line inspection; leave those sessions untouched.
- Do not merge drafts, wire Pose into `app.mjs`, target `main`, or deploy. **T36 HOLD.**

## Checks at 64f7c80

Motion **990/990** (includes 18 Pose lease tests) on Node 24.23.0 and 26.12.1. L04 paired-metrics **37/37** (the two files in that directory). Frozen bench SHA-256 `145cb60460c6539c8f4e499f0e8f609eb92e1132acbd8f0335eef31b3c47286e`. `app.mjs` still two-argument `detectForVideo`. No placement/replay/Pose broker imports in `app.mjs`.
