# KineLab unified mission — master execution plan (2026-12-12)

**Mission source:** owner brief "KineLab Unified System — Full Development, Integration, Qualification & Release Readiness" (2026-12-12).
**Base commit (refreshed, not assumed):** `5498b19fc39087c8be30de7baba03ded375e15e6` = `origin/feat/kinelab-anatomy-development` at 2026-12-12 02:3x EST (PR #66 merge). Matches the historical audit checkpoint.
**Mission branch / worktree:** `feat/kinelab-mission-20261212` at `C:\Users\soren\Projects\clearcam-anatomy-foundation\mission-20261212` (full checkout; sparse checkout disabled for this worktree only via its `config.worktree`).
**Release state:** T36 **HOLD**. Nothing in this plan authorizes a release, a production deploy, a DNS change, a `main` change or a migration against real recordings.

## 1. Phase 0 — refreshed reality (evidence, 2026-12-12)

| Item | Observed | Command |
| --- | --- | --- |
| Dev branch head | `5498b19` (PR #66 merged 2026-12-11T21:48Z) | `git ls-remote origin` |
| `main` | `73bee93` (unchanged rollback commit) | same |
| `integration/kinelab-release-candidate` | `75b3267` | same |
| Open PRs | **0** | `gh pr list -R sorensadrgit-art/clearcam --state open` |
| Latest CI on dev head | run `48882836039`, `success` on `5498b19` | `gh run list -R …` |
| Remote branches | 209 | `git ls-remote origin 'refs/heads/*'` |
| Local worktrees | 43 under `clearcam-anatomy-foundation` + this mission worktree | `git worktree list` |
| Motion suite | **1343/1343** on Node 24.23.0 and 26.12.1 | `node --test apps/kinelab-motion/tests/*.test.mjs` |
| Offline anatomy + PR0 | **261/261** on both Nodes | CI expansion of `tools/kinelab-anatomy-{offline,pr0}` |
| Frozen benchmark | 9,165 bytes, SHA-256 `145cb604…87286e` on both Nodes — **exact** | `node --unhandled-rejections=strict apps/kinelab-motion/bench/accuracy-bench.mjs --json` |
| Deploy/build policy | **6/6** on both Nodes **only with Git Bash first on PATH**; with the Hermes-bundled bash, `spawnSync bash EPERM` (environmental, not a code fault) | `node --test tools/kinelab-cloud-preview/*.test.mjs` |
| `pytest` | still not installed for any interpreter (unchanged blocker for `tools/` Python suites run via pytest; the CI uses `unittest`) | `python -c "import pytest"` |

### Documentation discrepancies found

1. **T19 (G4).** `RELEASE_GATES.md` G4 says "T30 and T19 carry outstanding review findings". The handoff records T19 Round 3 `37781ba` independent re-review **spec PASS / quality APPROVE** (`deleg_1eb91975`), applied to development at `b722ebd`. Verified at `5498b19`: `dev-qualified-reveal.mjs` and its test are byte-identical to `37781ba`; `qualified-live-scene.mjs` differs **only** by the later T20 lens apply `3019e77` (additive, opt-in `fixtureFingertipLens`). Correct status: T19 = **INDEPENDENTLY REVIEWED** (dormant, unwired, not integrated, not formally accepted). G4 remains **Open** because of T30 and the 26 in-progress tasks.
2. **G0 vs G1.** G0 says the 40 `anatomy-finalization` paths are "still not on GitHub"; G1 says all 40 are byte-identical to published blobs. G1's hashed evidence supersedes G0's sentence; G0 must be reworded (re-verification of the 40 paths is task L-2 below).
3. **PROJECT_STATUS** pins the anatomy development head at `02f2a38`; actual head is `5498b19` (21 commits later, docs-only plus the release merges).

## 2. Status vocabulary

NOT STARTED · IN PROGRESS · IMPLEMENTED · INDEPENDENTLY REVIEWED · INTEGRATED · SOFTWARE VERIFIED · QUALIFICATION PENDING · BLOCKED EXTERNAL · FORMALLY ACCEPTED · HOLD. No generic COMPLETE.

## 3. Dependency graph (workstreams)

```
A  T30 storage availability ──► F  T32 privacy follow-on ──► F  integrated record/replay qualification
│                                                               ▲
B  camera/vision (T01,T03,T05–T12,T16,T22,T34) ─────────────────┤
C  asset rights (T02) ──► D  admitted 3D scene (T09,T13–T28) ──► E  Study with real content (T25–T28)
D  renderer/reveal/lens/controls (T11,T18–T21,T23,T24) ─────────┤
G  UX shell / a11y ─────────────────────────────────────────────┤
H  performance (T22,T33) ───────────────────────────────────────┤
I  physical-device qualification (T01,T03,T06,T10,T22,T34,T35) ─┤
J  CI/CD + deploy.sh end-to-end (isolated preview only) ────────┤
K  legacy recording export/import (before legacy retirement) ───┤
L  repo governance (branches, worktrees, backlog) ──────────────┘
                                                                ▼
                                       Release gates G0–G12 ──► T36 (HOLD until owner G12)
```

External human gates: asset owner / licence reviewer (C), anatomy educator (C, E), physical-device operator (B, I), independent privacy reviewer (A, F, K), site operator + owner (J production, K retirement, G12).

## 4. Workstream plans (summary; each becomes its own subsystem plan when started)

| WS | Priority | This session | Next eligible step | Blocked by |
| --- | --- | --- | --- | --- |
| A — T30 | P0 | **Option B prepared and tested** (see §5). Feature branch only, not merged. | Independent spec / quality / privacy review of the exact commit; owner decision D-1 | Owner D-1, independent privacy review |
| B — camera/vision | P0 | Not started (no code change; baselines green) | Operator checklist for human-subject tracking (T01/T03/T34) | Physical device + consenting participant |
| C — asset rights | P0 | Not started | Inventory schema (fields per brief §8) seeded from `ASSET-PROVENANCE-MANIFEST.md`; candidate source survey | Asset owner/licence reviewer, educator |
| D — 3D anatomy | P1 | T19 status reconciled | Wire reviewed dormant modules only after C admits assets; meanwhile stays fixture-only | C, I |
| E — Study | P1 | Not started | Content-pack contract review; no authoritative content without educator | Educator review |
| F — record/replay/privacy | P1 | Not started | T32 follow-on after A is approved | A, privacy reviewer |
| G — UX/a11y | P1 | Not started | Formal a11y audit plan (WCAG 2.2 AA, keyboard/AT) against canonical preview | AT operator for real screen-reader evidence |
| H — performance | P1 | Benchmark reconfirmed | Propose budgets for owner approval; profile on physical hardware | I |
| I — device qualification | P0 (release) | Not started | Operator checklist (NOT RUN until executed by Soren) | Hardware + operator |
| J — CI/CD | P1 | Policy suite env issue found | Exercise `deploy.sh` end-to-end into an **isolated preview project**, never the canonical one | Cloudflare scoped token for an isolated project (owner) |
| K — legacy recordings | P0 before retirement | Not started | Export/import contract + synthetic-data tests | Owner approval before any real-data run |
| L — governance | P2 | Docs discrepancies found | Classify 43 worktrees + 209 branches; re-verify the 40 unpublished paths | — (read-only) |

## 5. Subsystem plan A — T30 enumeration availability (Option B)

**Goal.** Ordinary stock save / delete / clear must not be blocked when `indexedDB.databases()` is missing or rejected, while preserving every established T30 invariant: no IndexedDB open and no journal creation on a fresh origin before authorized manual recording; existing authority always fenced; fail-closed when authority cannot be established.

**Root cause (reproduced).** `dev-stock-visual-db.mjs` `presence()` is the only absence proof. When listing is unusable it returns `unavailable`; `authority.begin` returns `unavailable`; `stockMutate` returns `authority-unavailable` and the stock write is refused, even on an empty origin. Reproduced in native Chrome 158.0.8127.109 and Edge 158.0.4370.61 (3 RED cases; control GREEN).

**Options evaluated.**
- *A — keep fail-closed.* Zero risk to fencing; on any engine or profile without usable listing, ordinary stock recording is unavailable whenever the realm cooperates. Requires user-facing recovery text and blocks T32.
- *B1 — probe open.* Use a `create:false` open whose trusted v0 upgrade is aborted as absence proof. Persists nothing, but **violates the owner-authorized "zero IndexedDB opens before manual recording"** rule. Rejected.
- *B2 — localStorage presence marker.* Implemented first; it **broke the reviewed invariant** `test_round1_opt_in_history_does_not_change_stock_quota_threshold` (Chrome and Edge) and two T31 storage-untouched tests. Rejected; the tests were not modified.
- *B3 — Cache Storage presence marker (selected).* An empty named Cache `kinelab-motion-stock-visual-authority-present-v1`. `caches.has()` creates nothing and opens no database. It lives in the same storage bucket as IndexedDB (site-data clearing removes both) and outside the localStorage quota.

**Design (B3).**
1. Every create of the authority or payload store first records the marker under the stock lock; if recording fails, the create fails closed (visuals unavailable; stock unaffected).
2. **Migration/backfill:** whenever native listing finds either store, the marker is (re)created. It is idempotent, adds one empty Cache, and changes no stock key, payload row or catalog entry.
3. When listing is unusable: marker absent ⇒ `missing` with **zero opens**; marker present ⇒ ordinary fenced open (`unlisted`); a trusted aborted v0 upgrade in that mode ⇒ `missing`; Cache Storage unusable ⇒ `unavailable` (fail closed).
4. No `caches` port ⇒ no witness ⇒ byte-for-byte prior behavior.
5. The marker is never trusted as publication or erasure authority, and never removed automatically.

**Residual risk (for owner/privacy review).** An authority store created by a *pre-marker* build and never since observed by a marker-aware build with working listing would be treated as absent when listing later fails. Scope: the stock visual authority has **never been imported by the application** (`src/`, `index.html` have no import of `dev-native-replay-view` or the authority), so such stores can exist only on development/test origins. A selective deletion of Cache Storage alone (DevTools) has the same effect; arbitrary same-origin tampering is already out of scope per the module contract.

**Known limitation (kept fail-closed).** Telemetry-only *visual replay* still needs listing to prove there is no stock video (`createStockVideoProbe`), so it reports `video-unproven` when listing is unusable. Stock data is unaffected.

**Files.** `apps/kinelab-motion/src/anatomy/dev-stock-visual-db.mjs`, `dev-stock-visual-authority.mjs`, `dev-stock-visual-replay.mjs`, `dev-native-replay-view.mjs` (port pass-through); tests: new `tests/test_anatomy_t30_enumeration_availability_browser.py` (8 native cases), fixture port in `tests/test_anatomy_development_stock_visual_browser.py` (`caches` added; no assertion changed).

**Verification commands.**
```
KINELAB_FIXTURE_CHROME=<chrome|edge> python -B apps/kinelab-motion/tests/test_anatomy_t30_enumeration_availability_browser.py -v
KINELAB_FIXTURE_CHROME=<chrome|edge> python -B apps/kinelab-motion/tests/test_anatomy_development_stock_visual_browser.py
node --test apps/kinelab-motion/tests/*.test.mjs            # Node 24 and 26
node --unhandled-rejections=strict apps/kinelab-motion/bench/accuracy-bench.mjs --json   # 9165 B, 145cb604…
```

**Rollback boundary.** Feature-branch only; reverting the single commit restores fail-closed Option A. No data migration is executed against real recordings; the module remains unwired and default OFF.

**Completion criteria.** Independent spec PASS, quality APPROVE and privacy PASS on the exact commit; owner decision D-1; then dormant intake into development by owner merge. T30 does **not** become FORMALLY ACCEPTED from this work.

**Independent review result (deleg_bfde78bf, 2026-12-12) on `bba86a9`:** Spec PASS (conditional) / Quality CHANGES / Privacy PASS with P2. Both reviewers reproduced the same P2:
- If the marker Cache is removed separately from the IndexedDB stores and listing is unusable, the journal is bypassed and a deleted session's sidecar survives, with later saves reported as `base-unsaved`.
- A writer constructed without `caches` can create the stores without a marker.

The findings are recorded on PR #67. The design choice is now an owner decision:

| D-1 option | Behaviour when listing is unusable | Opens on a fresh origin | Marker-loss risk | Residue |
| --- | --- | --- | --- | --- |
| **A — fail-closed (current dev)** | Stock save/delete/clear refused | 0 | none | none |
| **B3 — Cache marker (PR #67) + fixes** | Marker absent ⇒ proceed; marker present ⇒ fenced. Fixes: `caches` required in a cooperating realm, comment and test corrections | 0 | **accepted in writing** | one empty Cache |
| **B1 — non-persisting probe open** | A `create:false` open whose trusted v0 upgrade is aborted proves absence; otherwise fenced. No marker. | 1 aborted open per stock mutation (nothing persisted); relaxes the zero-opens rule **only where listing is unusable** and changes the reviewed Node assertion `opens()===0` | none | none |

## 6. Owner decisions required

| ID | Decision | Default if undecided |
| --- | --- | --- |
| D-1 | Accept T30 Option B3 (Cache Storage presence witness + backfill) vs keep Option A fail-closed | Option A stays in development |
| D-2 | Scoped Cloudflare token for an **isolated** preview project to run `deploy.sh` end-to-end | `deploy.sh` stays unverified as a single command |
| D-3 | Asset licence reviewer and anatomy educator named | 0 admitted assets; illustrative fallback only |
| D-4 | Physical-device qualification session (devices, consenting participant) | All device rows NOT RUN |
| D-5 | Independent privacy reviewer | T29–T35 privacy acceptance stays open |
| D-6 | G12 go/no-go | T36 HOLD |
