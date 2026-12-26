# KineLab asset licensing inventory: owner action packet

**Prepared:** 2026-12-12 against worktree `completion/kinelab-final` at HEAD `edceda65` (base `development` `4261435f`).
**Release state:** T36 **HOLD** (`docs/engineering/PROJECT_STATUS.md:3`, `:112`). This packet records what the repository says. It approves nothing: no admission, no license, no release. An educator review does not authorize redistribution of model bytes either (`docs/kinelab-anatomy/ASSET-PROVENANCE-MANIFEST.md:5`).

All paths are relative to the repository root. `file:N` means line N.

> **Note, 2026-12-25: this inventory misses one pack.** Since 2026-12-13 the repository holds 32 elbow and knee meshes
> converted from BodyParts3D (`tools/kinelab-anatomy-offline/reference-atlas/pack/assets/anatomy/bodyparts3d-4-0/`; source, licence CC BY 4.0 and
> changes are in its [CREDITS.md](../../../tools/kinelab-anatomy-offline/reference-atlas/pack/assets/anatomy/bodyparts3d-4-0/CREDITS.md)). Render published
> the folder it was added to (`apps/kinelab-motion/assets/`), so the files could be downloaded from the live site (see the update below), but the app there cannot show them
> (`apps/kinelab-motion/src/anatomy/preview-gate.mjs:27-46`). So the rows "Mesh bytes in repo or shipped: None" and
> "Already on the public web" below are out of date. The pack is separate from rows M01-M23, which are still held. No
> licence reviewer or educator sign-off for the pack is recorded here.
>
> **Update, 2026-12-26 (UTC):** `main` now stores this pack outside the folder Render publishes. That was not enough:
> `11b1df8` removed the files, but Render still served all 34 ten minutes after the deployment. So each old address now holds
> a short "Not available" note, live since 03:01:55Z ([record](../DEPLOYMENT_LEDGER.md#render-deployment-of-1146f7d-2026-12-26)). Keep the notes: deleting them, or going
> back to `8b9fa88` or earlier, can bring the files back. The pack stays held until it can be shown with credit there and the
> licence and educator reviews exist. On the licence: the publisher's licence page and its
> [notice of 2026-11-26](https://dbarchive.biosciencedbc.jp/update_histories/180), both read again on 2026-12-26, say CC BY 4.0 is
> in effect and the "CC BY-SA 2.1 Japan" comments in some source files are outdated. This records what the publisher says; it
> is not a legal review.

---

## 1. Summary

| Fact | Value | Evidence |
| --- | --- | --- |
| Admitted runtime assets | **0** | `tools/kinelab-anatomy-pr0/assets/anatomy/manifest.json:1-4` (`"assets": []`) |
| Held mesh candidates | **23**, all `HOLD` | `tools/kinelab-anatomy-offline/t02-holds/input/asset-candidates.csv:2-24`; `docs/kinelab-anatomy/ROADMAP-RECONCILIATION.md:24` |
| Count re-verified for this packet | `python -I -B tools/kinelab-anatomy-offline/t02-holds/check_holds.py` printed `rows=23 unique_ids=23 holds=23`, `manifest_assets=0`, `original_source_id=0/23 original_dataset_release=0/23 per_mesh_sha256=0/23`, exit 0 (run 2026-12-12) | `tools/kinelab-anatomy-offline/t02-holds/check_holds.py:95-101` |
| Upstream of all 23 | One package: `Hashem-Al-Ghaili/xray-mirror` @ `ffc9ead78c09e2d63493645d001616285d968569`, file `index.html`, git blob `7aeaa3644e51d97b50f92f78b4d312aee2b31828` | `check_holds.py:17-23`; CSV columns 4-7 |
| License as recorded | Package-level **claim** "CC BY-SA 2.1 Japan". No per-mesh terms or attribution field exists in the CSV schema | CSV column 8; `check_holds.py:100` (`per_mesh_terms_attribution=not_in_csv_schema`) |
| Conflicting notices | X-Ray Mirror code is MIT; its README credits BodyParts3D © DBCLS under CC BY-SA 2.1 JP; the BodyParts3D archive now states CC BY 4.0 for its database, which "does not relicense X-Ray Mirror's converted meshes" | `tools/kinelab-anatomy-pr0/assets/anatomy/CREDITS.md:7-9` |
| App code license | GPL-3.0. It does not cover the meshes | `LICENSE.md:1-2`; `CREDITS.md:7` |
| Mesh bytes in repo or shipped | None | `CREDITS.md:3`; `ASSET-PROVENANCE-MANIFEST.md:3` |
| Already on the public web | Only the empty `manifest.json` and `CREDITS.md`, served at `/assets/anatomy/` | `docs/engineering/DEPLOYMENT_LEDGER.md:267-270` |

## 2. Owner decisions needed before a reviewer starts

| # | Decision | Options (from repo) | Your answer |
| --- | --- | --- | --- |
| D1 | Intended use for any admitted asset | Local only / browser-delivered / public web (see §3) | OWNER TO SUPPLY |
| D2 | Source route for real meshes | (a) X-Ray Mirror converted meshes (the 23 rows); (b) independent conversion from the BodyParts3D archive (`CREDITS.md:9`); (c) approved original meshes (`docs/kinelab-anatomy/EXTERNAL-BLOCKERS.md:6`); (d) stay synthetic-only | OWNER TO SUPPLY |
| D3 | Named license reviewer (independent of the implementer) | `EXTERNAL-BLOCKERS.md:6`; `docs/engineering/PROJECT_STATUS.md:102` | OWNER TO SUPPLY |
| D4 | Should the stock MediaPipe pose SDK and models be in this review? They load from public CDNs (`apps/kinelab-motion/src/tracking/mediapipe-runner.mjs:9-14`). Their qualification is T03, not T02 (`IMPLEMENTATION-EXECUTION-LEDGER.md:85`) | In scope / out of scope | OWNER TO SUPPLY |

## 3. Intended-use definitions

| Use | Meaning in this repo | Evidence |
| --- | --- | --- |
| **Local** | Loopback development preview at `127.0.0.1` only; must not be exposed through a proxy, tunnel or production host | `docs/kinelab-anatomy/local-development.md:9-13` |
| **Browser-delivered** | The app's loader fetches asset bytes into the visitor's browser and checks their digest. That puts a copy on the visitor's device | `apps/kinelab-motion/src/anatomy/asset-loader.mjs:230-235`; ledger `:91` ("all-byte/digest gate") |
| **Public web** | The canonical preview `https://kinelab-anatomy-preview.pages.dev`, built by `build.sh`, which already publishes `/assets/anatomy/*` | `PROJECT_STATUS.md:39`; `DEPLOYMENT_LEDGER.md:267-270` |

**Rights codes** used in §4: **R** = redistribute exact bytes · **M** = modify/derive (format conversion, simplification, re-alignment) · **A** = attribution text shown to users · **C** = compatibility of the asset terms with the GPL-3.0 app and its delivery, reviewed separately from the code license (`CREDITS.md:14`).

| Requirement set | Local | Browser-delivered | Public web |
| --- | --- | --- | --- |
| **RQ-MESH** (23 meshes) | M (conversion for development) + record A | R + M + A + C | R + M + A + C, plus the same check for every served byte (`CREDITS.md:14-16`) |
| **RQ-PHOTO** (test photos) | Local test use only, as recorded | Not intended: "not in the product or in promotion" (`CREDITS.md:20`); "No resized image is distributed" (`CREDITS.md:21`) | Not intended |
| **RQ-DRAFT** (review-only Study draft) | Review only | R + A for text, citations and geometry; Study release requires both an educator and a rights record (`study-release.mjs:155-157`) | Same as browser-delivered |
| **RQ-SYN** (synthetic) | None external; original repo code (`CREDITS.md:7` GPL-3.0) | Same | Same; confirm no third-party content |

## 4. Inventory

**Common facts for rows M01–M23.** Referenced only in: `tools/kinelab-anatomy-offline/t02-holds/input/asset-candidates.csv` (row line given), the byte-identical copy `tools/kinelab-anatomy-offline/L02-atlas/input/asset-candidates.csv` (verified identical with `cmp` 2026-12-12), `check_holds.py:11-16`, `test_check_holds.py`, `L02-atlas/atlas-schematic.test.mjs:151-171`, and `docs/kinelab-anatomy/ASSET-PROVENANCE-MANIFEST.md` (row line given). No application source references any of them (`git grep` for `hand_palm`, `hand_b_1_2` and `cerebrum`, 2026-12-12). Status `HOLD: exact source mapping and output hash not reviewed`. Source: X-Ray Mirror package (§1). Original source item, dataset release and per-mesh SHA-256: empty (§1 check). **Author: UNKNOWN — not recorded in repo.** Per-mesh license and attribution: **UNKNOWN — not recorded in repo** (package-level claim only). "What it is" gives the embedded name and declared counts only. The anatomical content is unverified (`ASSET-PROVENANCE-MANIFEST.md:5`).

| # | ID | What it is (as recorded: name, vertices/indices declared) | CSV line / manifest line | Status | Source / author / license | Rights needed | Decision (Admit / Reject / Needs info) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| M01 | `eyes` | mesh, 1254 / 7500 | 2 / 9 | held | common; per-mesh UNKNOWN | RQ-MESH | |
| M02 | `cerebrum` | mesh, 35147 / 210000 | 3 / 10 | held | common; per-mesh UNKNOWN | RQ-MESH | |
| M03 | `hindbrain` | mesh, 7935 / 48000 | 4 / 11 | held | common; per-mesh UNKNOWN | RQ-MESH | |
| M04 | `muscles` | mesh, 18249 / 108000 | 5 / 12 | held | common; per-mesh UNKNOWN | RQ-MESH | |
| M05 | `cranium` | mesh, 29041 / 174000 | 6 / 13 | held | common; per-mesh UNKNOWN | RQ-MESH | |
| M06 | `jaw` | mesh, 7030 / 42000 | 7 / 14 | held | common; per-mesh UNKNOWN | RQ-MESH | |
| M07 | `skin` | mesh, 7039 / 41997 | 8 / 15 | held | common; per-mesh UNKNOWN | RQ-MESH | |
| M08 | `hand_b_10_11` | mesh, 252 / 1500 | 9 / 16 | held | common; per-mesh UNKNOWN | RQ-MESH | |
| M09 | `hand_b_11_12` | mesh, 227 / 1350 | 10 / 17 | held | common; per-mesh UNKNOWN | RQ-MESH | |
| M10 | `hand_b_13_14` | mesh, 302 / 1800 | 11 / 18 | held | common; per-mesh UNKNOWN | RQ-MESH | |
| M11 | `hand_b_14_15` | mesh, 252 / 1500 | 12 / 19 | held | common; per-mesh UNKNOWN | RQ-MESH | |
| M12 | `hand_b_15_16` | mesh, 227 / 1350 | 13 / 20 | held | common; per-mesh UNKNOWN | RQ-MESH | |
| M13 | `hand_b_17_18` | mesh, 302 / 1800 | 14 / 21 | held | common; per-mesh UNKNOWN | RQ-MESH | |
| M14 | `hand_b_18_19` | mesh, 252 / 1500 | 15 / 22 | held | common; per-mesh UNKNOWN | RQ-MESH | |
| M15 | `hand_b_19_20` | mesh, 229 / 1350 | 16 / 23 | held | common; per-mesh UNKNOWN | RQ-MESH | |
| M16 | `hand_b_1_2` | mesh, 352 / 2100 | 17 / 24 | held | common; per-mesh UNKNOWN | RQ-MESH | |
| M17 | `hand_b_2_3` | mesh, 302 / 1800 | 18 / 25 | held | common; per-mesh UNKNOWN | RQ-MESH | |
| M18 | `hand_b_3_4` | mesh, 251 / 1500 | 19 / 26 | held | common; per-mesh UNKNOWN | RQ-MESH | |
| M19 | `hand_b_5_6` | mesh, 302 / 1800 | 20 / 27 | held | common; per-mesh UNKNOWN | RQ-MESH | |
| M20 | `hand_b_6_7` | mesh, 252 / 1500 | 21 / 28 | held | common; per-mesh UNKNOWN | RQ-MESH | |
| M21 | `hand_b_7_8` | mesh, 227 / 1350 | 22 / 29 | held | common; per-mesh UNKNOWN | RQ-MESH | |
| M22 | `hand_b_9_10` | mesh, 302 / 1800 | 23 / 30 | held | common; per-mesh UNKNOWN | RQ-MESH | |
| M23 | `hand_palm` | mesh, 3522 / 21000 | 24 / 31 | held | common; per-mesh UNKNOWN | RQ-MESH | |

**Other candidate and synthetic items**

| # | ID | What it is | Where referenced | Status | Source / author / license as recorded | Rights needed | Decision |
| --- | --- | --- | --- | --- | --- | --- | --- |
| P1 | Face test photo | *Ellen Ochoa, official portrait*, credited to NASA | `CREDITS.md:20,27`; used by `tools/kinelab-anatomy-pr0/bench/anatomy-sdk-spike.py` (`CREDITS.md:23`) | Local SDK-spike input. Not committed or shipped (`CREDITS.md:23`) | NASA; the pinned Commons page identifies it as public domain in the US (`CREDITS.md:20`) | RQ-PHOTO | |
| P2 | Hand test photo | *Open Palm of the Left Hand, Fingers* | `CREDITS.md:21,28-29`; same bench | Local SDK-spike input. Not committed or shipped | Eyefive45, CC BY-SA 4.0 International (`CREDITS.md:21`) | RQ-PHOTO | |
| D1 | Review-only sourced Study draft: `atlas.json`, `practical.json`, `sources.json`, `schematic-geometry.json`, `README.md` | Candidate real Study content (T25/T26 "review-only sourced draft", ledger `:107-108`) | **Not in repo.** SHA-256s recorded in `docs/kinelab-anatomy/review-reports/HANDOFF-CHECKPOINT-MANIFEST.json:2255-2280`. A copy with matching SHA-256 exists locally (path omitted from the public packet) (verified 2026-12-12) | Candidate. "Review-only anatomical material is not admitted or published" (`HANDOFF-CHECKPOINT-MANIFEST.json:2`) | **UNKNOWN — not recorded in repo** (sources, authors, licenses) | RQ-DRAFT | |
| S1 | Study fictional catalog (7 records: Crown junction … East terminal) | Invented branching model, not human anatomy | `apps/kinelab-motion/src/anatomy/catalog.mjs:231-257` | synthetic-only | Original repo code. `license: 'fixture-license-local-only'` is a "Fixture-schema sentinel, not a license assertion" (`catalog.mjs:239`) | RQ-SYN | |
| S2 | Fictional routes and schematic stations | 2 routes (west, east), 7 procedural stations | `neuro-schematic.mjs:101-108,150-159` | synthetic-only | Original repo code (`neuro-schematic.mjs:159` "original schematic station") | RQ-SYN | |
| S3 | Fictional practical | 4 questions about S1/S2 | `quiz-engine.mjs:108-140` | synthetic-only | "No question, key, or asset is loaded from an external source" (`quiz-engine.mjs:108-109`) | RQ-SYN | |
| S4 | Procedural body reference and 7 illustrative muscle-group guides | Limb/torso guide plus labelled triangles (deltoid, gluteal, quadriceps, trunk wall) | `body-rig.mjs:3-35`; `educational-overlays.mjs:1-14,26-47`; `local-development.md:15` | synthetic-only, procedural. Applied dormant at `9042150` (ledger `:106`) | Original repo code | RQ-SYN (content goes to educator review) | |
| S5 | L02 offline fixtures | 3 fictional records, 1 route; scope `fictional-education-only` | `tools/kinelab-anatomy-offline/L02-atlas/atlas-fixture.json:1-55`; `schematic-fixture.json` | synthetic-only, test-only | `fixture-license-test-only` (`atlas-fixture.json:16,30,44`) | RQ-SYN | |
| S6 | Synthetic head-layer marks (T15) | "lazy original synthetic marks only" | ledger `:13`, `:97` | synthetic-only, dormant | Original repo code; "admits no assets" (ledger `:97`) | RQ-SYN | |
| S7 | Test-suite manifest metadata | Invented metadata, no bytes | `CREDITS.md:3`; `tools/kinelab-anatomy-pr0/tests/anatomy-manifest.test.mjs` | synthetic-only | Invented (`CREDITS.md:3`) | RQ-SYN | |

## 5. How admission works technically

Admission rule: a candidate can never authorize itself. The reviewed record must be kept separately from the candidate manifest (`CREDITS.md:13`; `ASSET-PROVENANCE-MANIFEST.md:33`; `asset-manifest.mjs:52-57`).

| Gate | What must change to flip HOLD to admitted | Exact match required | Enforced by |
| --- | --- | --- | --- |
| **A. Runtime 3D meshes** (T09, T11–T21) | 1. Add an entry to the `assets` array in `tools/kinelab-anatomy-pr0/assets/anatomy/manifest.json`. 2. Supply an independently sourced `reviewedAssets` inventory to `validateManifest` (`tools/kinelab-anatomy-pr0/src/anatomy/asset-manifest.mjs:58`) and `createAssetLoader` (`apps/kinelab-motion/src/anatomy/asset-loader.mjs:230`) | Every field matches: `id, path, sha256, bytes, metersPerUnit, side, parent, lod`, `source{url,version,assetId,path}`, `license{id,attribution,changes}` (`asset-manifest.mjs:2-4,46-50`; `asset-loader.mjs:88-103`). Shared objects between candidate and review are rejected (`asset-loader.mjs:96`). Path must be relative `assets/anatomy/*.glb` (`asset-manifest.mjs:9`). License ID must be one of `CC-BY-SA-2.1-JP, CC-BY-4.0, CC-BY-SA-4.0, CC0-1.0` (`asset-manifest.mjs:5`; `asset-loader.mjs:7`) | `tools/kinelab-anatomy-pr0/tests/anatomy-manifest.test.mjs:20` (entry cannot clear itself), `:26` (any change invalidates clearance), `:94` (checked-in manifest grants nothing); `apps/kinelab-motion/tests/anatomy-development-sdk-scene.test.mjs:140-143` and `anatomy-qualified-placement.test.mjs:277-279` (empty or unreviewed packs never fetch). CI runs the offline, PR0 and Python suites (`docs/engineering/RELEASE_GATES.md:25`) |
| **B. T02 frozen HOLD snapshot** | Edit `t02-holds/input/asset-candidates.csv` (`redistribution_status`, the per-mesh fields) and the frozen checker. The checker "cannot admit assets" (`check_holds.py:1`) | Fails if any status ≠ the exact HOLD string (`:75-76`), if any per-mesh field is filled ("manual re-audit required", `:80-82`), or if the input manifest is non-empty (`:92-93`) | `tools/kinelab-anatomy-offline/t02-holds/test_check_holds.py:22-40`; `L02-atlas/atlas-schematic.test.mjs:151-171` (input files unchanged) |
| **C. Study content release** (T25–T28) | Add a pinned entry to `LOCAL_STUDY_RELEASE_INVENTORY` (`apps/kinelab-motion/src/anatomy/study-release.mjs:59-61`), which is "a build-owned allowlist, not an importer" (`:23-28`) | Pin fields `id, version, classification, byteLength, sha256, educatorReviewId, rightsReviewId, bytes` (`:14`). Classification `educational-reference` (`:39`). Educator and rights IDs must differ (`:40`). SHA-256 must match (`:71-74`). The pack must carry `review.educator` = approved, scope `educational-accuracy`, and `review.rights` = approved, scope `static-study-distribution`, each with a named reviewer (`:104-107,155-157`). Licenses limited to `CC0-1.0, CC-BY-4.0, CC-BY-SA-4.0, LicenseRef-WrittenPermission` (`:15-20`). Every source needs an https citation (`:123-139`). Every structure, route and question carries its license and sources (`:163-168`) | `apps/kinelab-motion/tests/anatomy-study-release.test.mjs:21` (bundled inventory is empty) |

**Gaps the reviewer should know about**
- **License-list mismatch.** The mesh gates accept `CC-BY-SA-2.1-JP` (`asset-manifest.mjs:5`; `asset-loader.mjs:7`). The Study release gate does not (`study-release.mjs:15-20`). The recorded claim for M01–M23 therefore could not be admitted as Study geometry without a code change. Whether that change is wanted: OWNER TO SUPPLY.
- **No application caller builds a reviewed inventory yet.** `qualified-placement.mjs`, which uses `qualified-live-scene.mjs`, is imported by no module under `apps/kinelab-motion/src` (grep, 2026-12-12). Wiring is separate engineering work (`EXTERNAL-BLOCKERS.md:11`). Who will own the reviewed inventory file: OWNER TO SUPPLY.
- A future loader must reject undeclared or external GLB subresources before decoding (`CREDITS.md:16`).

## 6. Evidence needed to close T02

**Acceptance line (ledger `docs/kinelab-anatomy/IMPLEMENTATION-EXECUTION-LEDGER.md:127`):** "Asset provenance and permission reviewed; manifest allows only relative approved runtime asset paths."
**Ledger row (`:84`):** `BLOCKED_EXTERNAL`. "Confirm exact source member, mapping, output hash, license and redistribution rights." Original dependency: T01. Original dependencies stay binding for formal acceptance (`ROADMAP-RECONCILIATION.md:83`).

Per admitted asset, the reviewer supplies (from `ASSET-PROVENANCE-MANIFEST.md:33` and `CREDITS.md:14-16`):

| # | Evidence item | Recorded today |
| --- | --- | --- |
| E1 | Immutable source ID, release, archive and member | Empty for 23/23 (§1 check) |
| E2 | Exact upstream hashes and license statement | Package blob only. Per-mesh: UNKNOWN — not recorded in repo |
| E3 | Authors and exact attribution text | UNKNOWN — not recorded in repo |
| E4 | Independently reviewed redistribution and derivative terms, separate from the GPL-3.0 code license | Not done |
| E5 | Versioned conversion, output SHA-256, byte count, relative `assets/anatomy/*.glb` path | Not done |
| E6 | Orientation, units (`metersPerUnit`), side, parent, LOD | Not done |
| E7 | Educator approval of content (separate track; see `EDUCATOR_REVIEW_PACKET.md`) | Not done |
| E8 | Reviewer decision recorded in a reviewed inventory kept separate from the candidate manifest | Not done |

**What closing T02 unblocks.** T02 is necessary but not sufficient for each of these.

| Task | Ledger line | Link to T02 | Still needed after T02 |
| --- | --- | --- | --- |
| T09 Lazy asset loading | `:91` | Direct dependency | Integrate an admitted scene once assets and runtime clear review |
| T25 Reference atlas metadata | `:107` | Direct dependency | Reviewed content, exact bytes, educator approval (`ROADMAP-RECONCILIATION.md:54`) |
| T35 Security, license and release-candidate review | `:117` | Direct dependency | Independent whole-branch, privacy, device and rollback review |
| T13–T28 (production) | `:95-110` | Named as blocked by the asset owner/license reviewer (`EXTERNAL-BLOCKERS.md:6`; `PROJECT_STATUS.md:102`) | Educator review, devices, AT, live integration per row |
| T36 Controlled beta | `:118` | Via T35 | Stays **HOLD** until all formal gates are met and you give written authorization |

## 7. Sign-off

Complete one block per reviewer. A signature here records a licensing decision for the listed IDs only. It does not authorize T36, a beta or a deploy (`PROJECT_STATUS.md:112`).

```
Reviewer name:                       ______________________   (OWNER TO SUPPLY)
Role / qualification:                ______________________
Organization / independence note:    ______________________
Date (YYYY-MM-DD):                   ______________________
Scope - asset IDs reviewed:          ______________________   (e.g. M01-M23, P1, D1)
Scope - intended use approved:       [ ] Local   [ ] Browser-delivered   [ ] Public web
Rights review record ID:             ______________________   (becomes `rightsReviewId`, scope
                                                                `static-study-distribution`, for Study packs)
Decisions (Admit / Reject / Needs info per ID): see §4 table
Evidence attached (E1-E8 per admitted ID):  [ ] yes   [ ] no
Signature:                           ______________________

Owner acknowledgment (Soren):        ______________________   Date: __________
T36 remains HOLD after this sign-off: [x]
```
