# KineLab completion checklist

**Single source of truth for what is left.** It was last verified against development `4261435f55977e422df7038bd3a42fba9f3593da` (tree of the live build) on 2026-12-12. Every closed item names its evidence; an item without evidence is open. The other status documents are detail views: [`PROJECT_STATUS.md`](PROJECT_STATUS.md), [`RELEASE_GATES.md`](RELEASE_GATES.md), [`MIGRATION_REQUEST_2026-12-12.md`](MIGRATION_REQUEST_2026-12-12.md) and [`../kinelab-anatomy/EXTERNAL-BLOCKERS.md`](../kinelab-anatomy/EXTERNAL-BLOCKERS.md).

**Release state:** T36 HOLD. Formal acceptance is 0/36. No release, beta or further deployment is authorized by this checklist.

## Live state

| Origin | Deployment | Source | Verified |
| --- | --- | --- | --- |
| `kinelab-anatomy-preview.pages.dev` | `5043898d-3096-4c23-9963-da2ed846ae03` | `07eccea9`; app bytes equal to `4261435f` | Yes. See C2 |
| `kinelab-motion-preview.pages.dev` | `09b452f0-ec57-4a50-bf3b-a0358bc16946` | 302 to canonical, plus the reviewed export page | Yes. See C5 |

## A. Engineering: closed (evidence attached)

| # | Item | Evidence |
| --- | --- | --- |
| C1 | One authoritative completion branch | `completion/kinelab-final`, branched from development `4261435f`. |
| C2 | Exact artifact: development HEAD equals live | Two clean `build.sh` runs of `4261435f` gave manifest SHA-256 `a91d912acb93cae44a9033bb1f9743b63fa83e6ae05da899b4ce66128fbc3e98`, identical to the promoted `07eccea9` build. The apex and `5043898d` host each served 143/143 paths byte-identical, with 0 errors. Hosted smoke on Chrome and Edge at 320 px and 1440 px passed. There are no app or tool changes between `07eccea9` and `4261435f` (`git diff --stat 07eccea9 4261435f -- apps tools .github` is empty). |
| C3 | Full CI-equivalent regression on `4261435f` | [`evidence/2026-12-12-completion/regression-4261435f.txt`](evidence/2026-12-12-completion/regression-4261435f.txt): Motion 1,393/1,393, offline/PR0 261/261 and policy 7/7 on both Node 24.23.0 and 26.12.1; frozen benchmark 9,165 bytes, SHA-256 `145cb604…86e`, on both; Python 3 + 5 + 4 OK; Chrome 158 and Edge 158 each passed all 8 browser modules (136 tests) on the first attempt with 0 retries. Push CI on `4261435f`: [run 49005868810](https://github.com/sorensadrgit-art/clearcam/actions/runs/49005868810) passed. |
| C4 | Worktrees reconciled; unpublished work preserved | 64 worktrees were classified (status, ancestry, publication, and whether `git merge-tree` against development adds anything). 60 clean worktrees whose work is contained in development were removed. **No branch was deleted.** Both dirty worktrees with real changes were archived as `archive/2026-12-12/*` commits; the third had only `__pycache__`. A full branch bundle is at `C:\Users\soren\Projects\clearcam-archive-2026-12-12.bundle` (SHA-256 `637e934b…0218`, `git bundle verify` OK). 14 unmerged branches and snapshots were independently classified by content (`deleg_00565a54`): 13 SUPERSEDED with dev file:line evidence and 1 UNIQUE-VALUABLE (C6). Remaining worktrees: `kinelab-completion`, `anatomy-development-candidate` (fast-forwarded to development), `mission-20261212` (pushed plan doc), and two archived dirty states (`anatomy-finalization` per G1, `t31-t32-synthetic-prep`). |
| C5 | Motion export-path deployment (D-M1) | Ledger [D-M1 record](DEPLOYMENT_LEDGER.md#motion-export-path-deployment-d-m1-2026-12-12): 176/176 paths match `d45ff824` on status, Location and headers; 10/10 export paths are byte-identical; the rollback rehearsal is recorded; the synthetic round trip passed. Independent review: see C7. |
| C6 | Ported unpublished regression test | `64c72432` adds `test_native_view_keeps_peer_seekable_after_scoped_erase`. It passes 10/10 on Chrome and 10/10 on Edge, and the full module passes 41/41 on both. **Red witness:** mutating `erase` to notify every view (`notify("*")`) makes this test fail while the existing individual-erase test still passes, which shows it closes a real coverage gap. |
| C7 | Independent review of D-M1 | `deleg_b60d293e` returned **APPROVE**. Live bytes for all 10 export paths equal `4261435f`. 176-path parity and a 114-path adversarial GET/HEAD sweep found 0 differences from `d45ff824`. Headers showed no regression. The module closure is exactly 7. The synthetic round trip passed. All three should-fix findings are fixed (C8). |
| C8 | D-M1 review findings fixed | (1) `continuity-bundle.test.mjs` now enforces **equality**: the doc list must equal the closure, and the committed `_redirects.txt` must serve exactly the closure modules plus the 3 page aliases, with the 302 wildcard last. It rejects `import()`, workers and unparsed imports. **Red witnesses:** dropping a module rule, adding an extra served module, changing the wildcard to 301, adding an extra doc path, adding a dynamic import, and adding a double-quoted or side-effect import of a new module each fail it. The file passes 34/34; Motion is 1,394/1,394 on Node 24 and 26, and policy 7/7. (2) `docs/continuity-export-import.md` now describes the deployed state: 302, 10 served paths, and version skew (not breakage) as the reason the list is complete; steps 4–6 stay on HOLD. (3) The ledger records the control-file SHA-256s (byte-identical to the uploads), the compared header set and the poller semantics (`poll_motion.py` committed). `motion_table.py` and `cmp_table.py` now take the artifact as an argument. Re-run against live: 176 paths with 0 unexpected differences, export paths 10/10, table identical to the committed after-table. `roundtrip.py` now asserts all 8 source responses are same-origin 200s; the re-run passed. |

## B. Engineering: open, no human needed

| # | Item | Next step |
| --- | --- | --- |
| E1 | Exact-head CI and independent review of `completion/kinelab-final` | Must pass on the exact PR head before merge. |
| E2 | Export-page hardening: `frame-ancestors 'none'` and `camera=()` on `/export*` (reviewer nit; not a regression) | Needs a new Motion-project deployment, so it waits for the next owner-approved change. **No redeploy for this alone.** |
| E3 | Remove the stale "redirect exception is on hold" comment from `export.html` | Fold it into the next reviewed release; changing it now would alter the live-verified bytes. |

Every other unfinished engineering item in [`EXTERNAL-BLOCKERS.md`](../kinelab-anatomy/EXTERNAL-BLOCKERS.md) waits on an input listed in section C, below. These are: live same-capture Head/Hand scene and effective controls (T02 admitted assets), articulated Body placement (approved geometry), the real Study catalog and practical bank (educator), native stock-visual recording and timeline composition (T30 availability decision and T31/T32 runtime intake), and integrated workload receipts (physical devices). Each stays fail-closed and dormant. No further synthetic-only work on them would change a gate.

## C. Owner- or human-dependent (blocked; exact evidence needed)

| # | Needs | Who | Unblocks |
| --- | --- | --- | --- |
| H1 | Real-recording pilot (D-M4): export on the Motion origin with videos unticked, import on canonical, counts unchanged on both sides | Owner, in the original browser profile | Migration Phase 4 |
| H2 | Announcement channel and the named person who answers user reports (D-M6) | Owner | Migration Phase 4 |
| H3 | Who uploaded `8545762b` and `d45ff824`, with what approval and from which full SHA | Owner or whoever holds the Cloudflare account | G8 provenance gap |
| H4 | Separate staging Pages project for future rollback rehearsals (creating a hosting resource) | Owner decision | Removes the G9 deviation |
| H5 | Consented desktop operator and independent baseline reviewer | Owner-recruited | T01 |
| H6 | Asset rights and redistribution review for 23 held assets | Asset owner and license reviewer | T02, T09, T13–T28 |
| H7 | Real SDK, model and device qualification with egress review | Physical devices and SDK/network reviewer | T03, T22, T33 |
| H8 | Anatomy educator review of catalog, neuroanatomy and question bank | Educator | T24–T28 |
| H9 | T30 availability decision, and lifting the T31/T32 runtime-intake hold | Owner | T30–T32 |
| H10 | Privacy, security and release review of the exact artifact | Independent reviewers | T29–T35 |
| H11 | Physical-device and assistive-technology qualification | Devices and AT testers | G5, G6, T34 |
| H12 | Dated written go/no-go naming artifact, cohort, window, rollback operator and abort criteria | Owner | G12, T36 |
