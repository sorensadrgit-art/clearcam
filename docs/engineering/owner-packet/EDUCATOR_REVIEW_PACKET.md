# KineLab educator review packet

**For:** a qualified anatomy educator reviewing content intended for PT/DPT students.
**Prepared:** 2026-12-12 against worktree `completion/kinelab-final` at HEAD `edceda65` (base `development` `4261435f`).
**Release state:** T36 **HOLD** (`docs/engineering/PROJECT_STATUS.md:3`, `:112`). Your review is one required input. It is not a release approval. It also does not authorize redistribution of any model or image (`docs/kinelab-anatomy/ASSET-PROVENANCE-MANIFEST.md:5`). Licensing is reviewed separately in `ASSET_LICENSING_INVENTORY.md`.

> **Note, 2026-12-25:** since 2026-12-13 the repository also holds a BodyParts3D elbow and knee reference (32 meshes, with
> names and descriptions) for the development preview. It is not in this packet and no educator has reviewed it. See the
> [inventory note](ASSET_LICENSING_INVENTORY.md).

Paths are relative to the repository root. `file:N` means line N. Source files are under `apps/kinelab-motion/src/anatomy/` unless another path is given.

---

## 1. What exists today, in one table

The app holds **no real, educator-reviewed anatomy content**. The bundled Study inventory is empty (`study-release.mjs:59-61`; test `apps/kinelab-motion/tests/anatomy-study-release.test.mjs:21`). With an empty inventory, Study shows a fictional model and says so (`dev-study-panel.mjs:258-260`).

| Area | Exists now (what you can see) | Synthetic or real? | Does not exist yet |
| --- | --- | --- | --- |
| **A. Live labels (T24)** | Seven illustrative muscle-group guides labelled `L/R deltoid group`, `L/R gluteal group`, `L/R quadriceps group`, `Trunk wall group` (`educational-overlays.mjs:3-8`). Joint read-outs `L/R shoulder`, `L/R elbow`, `L/R hip (trunk–thigh)`, `L/R knee` (`:9-14`) | Procedural guides, but they use **real anatomical terms**. They are reachable on the deployed preview: the "muscle-group / joint-label controls toggle" (`docs/engineering/RELEASE_GATES.md:27`) | True muscle geometry or attachments (`local-development.md:15`) |
| **B. Study catalog (T25)** | 7 fictional records: Crown junction, Axial relay, Lower hub, West/East gate, West/East terminal (`catalog.mjs:242-257`) | Fictional (`dev-study-panel.mjs:258`: "does not represent human anatomy") | Real catalog. Inventory empty; "source-backed records, exact reviewed bytes, attribution and release owner/educator approval outstanding" (`docs/kinelab-anatomy/ROADMAP-RECONCILIATION.md:54`) |
| **C. Neuro schematic routes (T26)** | 2 fictional routes, west and east, through 5 stations each (`neuro-schematic.mjs:101-108`), drawn as procedural 3D stations (`:150-159`) | Fictional | Brain, brainstem, cord, nerves and supported pathways: "rights-cleared, sourced and educator-reviewed" content needed (`ROADMAP-RECONCILIATION.md:55`) |
| **D. Practical / question bank (T28)** | 4 fictional identification questions (`quiz-engine.mjs:119-136`) | Fictional | Reviewed question bank (`IMPLEMENTATION-EXECUTION-LEDGER.md:110`; `ROADMAP-RECONCILIATION.md:57`) |
| **E. Attribution display** | Code that shows sources and licenses per description, geometry, route and question (`study-view.mjs:126-139,338-342,387-389`; `quiz-engine.mjs:173-174`). It only renders for an admitted release (`study-view.mjs:384`) | Exercised only with synthetic test packs (`docs/kinelab-anatomy/review-reports/study-review-followup-implementation.md:79`) | Real citations. None admitted |
| *(Candidate, outside repo)* | Review-only sourced Study draft (`atlas.json`, `practical.json`, `sources.json`, `schematic-geometry.json`). SHA-256s in `docs/kinelab-anatomy/review-reports/HANDOFF-CHECKPOINT-MANIFEST.json:2255-2280` | Content, sources and licenses: **UNKNOWN — not recorded in repo** | Whether you should review this draft: OWNER TO SUPPLY |

**Offline fixtures** in `tools/kinelab-anatomy-offline/L02-atlas/atlas-fixture.json` and `schematic-fixture.json` are fictional test data, scope `fictional-education-only`. No review is needed beyond confirming they never appear as real content.

## 2. Content schema you would be approving (real releases)

A real Study pack is rejected unless it carries an educator record with status `approved`, scope `educational-accuracy`, and a named reviewer. The pin keeps the educator ID separate from the rights ID (`study-release.mjs:40,104-107,155-157`).

| Item | Fields the educator owns | Code |
| --- | --- | --- |
| Structure record | `name`, `aliases`, `system`, `region`, `side` (`left/right/midline/none`), `description`, `function`, `clinicalNote` (optional), `sourceRefs` (≥1); see the separate [rights review](ASSET_LICENSING_INVENTORY.md) for `license` | `catalog.mjs:4-5,117-160` |
| Route | `label`, ordered `pathIds` (≥2 structures), `limitation`, `sourceRefs`. Always displayed as "Illustrative reference only" | `neuro-schematic.mjs:80-99`; UI text `study-view.mjs:346` |
| Question | `kind` `identification` (needs a mesh) or `function`; 2–6 choices with distinct labels; `prompt`, `textPrompt` (text alternative), `feedback`. The correct structure's `clinicalNote` is appended as "Learning note" | `quiz-engine.mjs:144-178` (note: `:172`) |
| Citation | `title`, `credit`, `section`, https `url`, `license` | `study-release.mjs:131-143` |

## 3. Review criteria per area

| Criterion | A. Live labels | B. Catalog | C. Routes | D. Practical | E. Attribution |
| --- | --- | --- | --- | --- | --- |
| **Accuracy** | Guides are triangles spanning 18–87% of a limb segment (`educational-overlays.mjs:37-47`). Is that defensible, or does it misplace muscle extent? Gluteal guide runs from the hip midpoint to the hip landmark (`body-rig.mjs:33-34`) in a camera view; is a posterior group misrepresented? | Each description and function matches its cited source | Station order matches the cited pathway | One defensible answer per item; feedback is correct | Each credit points to the actual source used |
| **Terminology** | Are "deltoid group", "gluteal group", "quadriceps group", and especially "Trunk wall group", acceptable terms? Is "hip (trunk–thigh)" clear? | Current standard terminology per the educator's cited reference (reference: OWNER TO SUPPLY), with accepted aliases | Tract and nucleus names standard | Distractor labels unambiguous | Source titles and sections complete |
| **Laterality** | `left-upper-arm` uses pose landmarks 11→13 (`body-rig.mjs:6`). Code states the display mirror does not change anatomical side (`body-rig.mjs:4`), while guide geometry swaps when mirrored (`dev-educational-muscle-overlays.mjs:56-57`). Verify "L" = the subject's left in mirrored and unmirrored views | `side` field correct per record | Decussation and side changes are represented | "Left/right" wording in prompts is unambiguous | n/a |
| **Clinical relevance (PT/DPT)** | Labels must not imply activation, force or injury (`local-development.md:15`; `educational-overlays.mjs:26-27`) | `clinicalNote` appropriate for the PT/DPT level | Pathways relevant to the neuro exam | Items test what PT/DPT students need | n/a |
| **Misleading simplification** | "Trunk centerline" is "a midpoint connector, not the spine" (`body-rig.mjs:23-24`). Is that clear to the user? | Simplified descriptions flagged as such | Conceptual routes carry a `limitation` (`neuro-schematic.mjs:91`) | Text cue matches the visual cue (`docs/kinelab-anatomy/review-reports/study-rereview.md:28`) | License shown per item, not only per pack |

**Fictional content check (B–D today).** Confirm nothing in the fictional model could be mistaken for human anatomy. Relevant strings: `dev-study-panel.mjs:43,258-260`; `study-view.mjs:250,347` ("West and east refer to left and right in the front view, not clinical directions").

## 4. How to run it locally

Commands are from `docs/kinelab-anatomy/local-development.md`. Run them from the repository root.

| Step | Command / action | Source |
| --- | --- | --- |
| 1. Start the preview | `python3 -I -B apps/kinelab-motion/serve.py 4186 --host 127.0.0.1 --anatomy-dev` | `local-development.md:9-11` |
| 2. Open | `http://127.0.0.1:4186/`. Use the literal address only; do not proxy or tunnel it | `:13` |
| 3. Live labels (area A) | Start Motion (camera required), then tick **Show body reference** and **Show illustrative muscle groups** | `:15`; `dev-preview.mjs:66,70` |
| 4. Study (areas B–D) | **Open Study**. Works without a camera; includes the four-question practical | `:16` |
| 5. Optional checks | `node --unhandled-rejections=strict --test "apps/kinelab-motion/tests/anatomy-development-*.test.mjs"` | `:24-26` |

Area E cannot be seen locally: it renders only for an admitted pack, and none exists (§1). Whether to review on the public preview instead (`PROJECT_STATUS.md:39`): OWNER TO SUPPLY.

## 5. Acceptance criteria for T24–T28 (quoted)

From `docs/kinelab-anatomy/IMPLEMENTATION-EXECUTION-LEDGER.md`. Current status rows are at `:106-110`. All five are `IN_PROGRESS`.

| Task | Ledger line | Original acceptance line (verbatim) | Current gap (ledger) |
| --- | --- | --- | --- |
| T24 Major muscles and joint educational overlays | `:149` | "Review nomenclature, attachments and laterality; no false physiological claims." | "Educator review, rights, actual 3D assets, physical alignment and live integration remain unqualified." (`:106`) |
| T25 Reference atlas metadata and provenance | `:150` | "No unsourced generated anatomy facts; catalog coverage and ownership checked." | "no admitted real pack. Await reviewed content" (`:107`) |
| T26 Neuroanatomy educational pack | `:151` | "Anatomy educator/source review; explicit illustrative pathway geometry." | "Fictional schematics and the separate sourced pathway candidate are not approved real content" (`:108`) |
| T27 Camera-free 3D Study mode | `:152` | "Works with camera denied, on desktop and phone; dispose on exit." | "admitted pack, phone and accessibility evidence remain open" (`:109`) |
| T28 Interactive anatomy practical exams | `:153` | "Reviewed question bank, accessible alternatives, keyboard/touch completion." | "Reviewed bank plus keyboard/touch/AT acceptance remain open." (`:110`) |

T27 and T28 also need device and assistive-technology testing. Those are outside the educator's scope (`docs/kinelab-anatomy/FORMAL-QUALIFICATION-PLAN.md:15`).

## 6. Findings template

Severity: **S1** factually wrong or unsafe for clinical learning · **S2** misleading or ambiguous · **S3** terminology or style · **S4** suggestion.

| # | Area (A–E) | Item (file:line or record/question ID) | Severity | Finding | Correction | Source citation (title, edition, section/page, URL) |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | | | | | | |
| 2 | | | | | | |
| 3 | | | | | | |

## 7. Sign-off

```
Educator name:                         ______________________   (OWNER TO SUPPLY)
Credentials / institution:             ______________________
Date (YYYY-MM-DD):                     ______________________
Scope reviewed:   [ ] A live labels  [ ] B catalog  [ ] C routes  [ ] D practical  [ ] E attribution
                  [ ] Review-only Study draft (outside repo; SHA-256s per HANDOFF-CHECKPOINT-MANIFEST.json:2255-2280)
Artifact reviewed (commit SHA or pack SHA-256): ______________________
Educator review record ID:             ______________________   (becomes `educatorReviewId`, scope
                                                                  `educational-accuracy`, study-release.mjs:104-107,156)
Verdict:          [ ] Approved   [ ] Approved with listed corrections   [ ] Not approved
Findings attached (count by S1/S2/S3/S4): ____ / ____ / ____ / ____
Signature:                             ______________________

This review does not grant redistribution rights or release approval. T36 remains HOLD.
Owner acknowledgment (Soren):          ______________________   Date: __________
```
