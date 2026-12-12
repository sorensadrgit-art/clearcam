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
| A — T30 | P0 | **B1 owner-approved; HOLD for independent review** (see §5). PR #70 merged into development, which is not acceptance. | Review the listing-validation correction and verify its exact candidate | Independent specification, quality, and privacy approval |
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

## 5. Subsystem plan A — T30 enumeration availability (owner decision D-1: B1)

**Goal.** When `indexedDB.databases()` is missing, rejected, or unusable, ordinary stock save/delete/clear may use a bounded native check. Normal enumeration still avoids unnecessary opens. Startup and consent-only preparation never open or create the journal. Existing authority must be respected and uncertainty must stop the stock mutation.

**Decision and history.** The owner selected B1. The localStorage experiment changed stock-quota behavior and was discarded. The Cache Storage approach (PR #67) admitted an authority misclassification when the marker and IndexedDB diverged; B1 removes that dependency. PR #70 (`50f3177e20ceed02069684c7da64cd994e969c9b`) merged as `bf1abcd47cdc23379c5e70c35364d769683a42a3`; merge does not satisfy the review or acceptance gates.

**Design.** Each store access makes at most one initial fallback open when the listing cannot establish presence or absence. An existing database goes through its ordinary schema and transaction checks. A trusted version-zero upgrade aborted by this access establishes absence; no logical database, journal, or payload is committed by the check. A second open is possible only on an already-authorized create path after a proven miss. A blocked, failed, malformed or otherwise uncertain native check does not authorize a stock mutation. Media association uses the same conservative native checks; in-memory or otherwise uncertain video state cannot authorize visual replay.

**Review result for `50f3177`.** Independent privacy review failed (P2): incomplete enumeration could be mistaken for a confirmed empty result. The focused correction checks each slot before accepting a listing; an incomplete listing goes through the normal fallback. The browser service blocked the first specification/quality review without a verdict. Neither verdict transfers to a new commit.

**Browser metadata.** In the independent review’s isolated profiles, one aborted check left enumeration empty but increased the reported browser-managed storage usage from 0 to 292 bytes, then to 722 bytes in Chrome and 718 bytes in Edge after a browser restart. After 80 checks the reviewer observed 467 bytes before restart and 901/897 bytes afterward. This records native browser metadata, not an application journal, payload, named Cache, or persisted logical database. Treat the figures as observations on the tested browser versions, not a portable size guarantee.

**Cache cleanup.** No runtime cleanup was added: tracked application paths never imported the Cache-enabled bridge, and the deployment ledger lists no deployment from the marker commits. A manual developer import cannot be ruled out. Any old development Cache is ignored; do not clear site data or touch user recordings.

**Files.** `apps/kinelab-motion/src/anatomy/dev-stock-visual-db.mjs` and `apps/kinelab-motion/tests/test_anatomy_t30_enumeration_availability_browser.py`. CI already runs the dedicated T30 suite. The existing Node zero-open assertion still applies to a fixture without Web Locks and was not changed.

**Verification commands.**
```
KINELAB_FIXTURE_CHROME=<chrome|edge> python -B apps/kinelab-motion/tests/test_anatomy_t30_enumeration_availability_browser.py -v
KINELAB_FIXTURE_CHROME=<chrome|edge> python -B apps/kinelab-motion/tests/test_anatomy_development_stock_visual_browser.py
node --test apps/kinelab-motion/tests/*.test.mjs            # Node 24 and 26
node --unhandled-rejections=strict apps/kinelab-motion/bench/accuracy-bench.mjs --json   # 9165 B, 145cb604…
```

**Rollback boundary.** Do not deploy, activate, or migrate real recordings from this branch. Keep the feature dormant and default OFF until intake is verified; the Cache-marker design is not an acceptable rollback target.

**Completion criteria.** Obtain independent spec PASS, quality APPROVE and privacy PASS on the exact corrected candidate, with regressions green. Owner decision D-1 is already recorded; neither a merge nor the correction formally accepts T30. T31/T32 integration remains gated.

## 6. Owner decisions required

| ID | Decision | Default if undecided |
| --- | --- | --- |
| D-1 | **Decided: B1 bounded native check** when listing is unusable | No further owner decision pending; independent acceptance remains open |
| D-2 | Scoped Cloudflare token for an **isolated** preview project to run `deploy.sh` end-to-end | `deploy.sh` stays unverified as a single command |
| D-3 | Asset licence reviewer and anatomy educator named | 0 admitted assets; illustrative fallback only |
| D-4 | Physical-device qualification session (devices, consenting participant) | All device rows NOT RUN |
| D-5 | Independent privacy reviewer | T29–T35 privacy acceptance stays open |
| D-6 | G12 go/no-go | T36 HOLD |
