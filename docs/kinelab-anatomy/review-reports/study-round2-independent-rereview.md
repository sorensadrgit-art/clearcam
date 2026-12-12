# T25–T28 Study round 2 — independent re-review

**Not eligible for development integration.** The geometry regressions are addressed in the tested cases, but an invisible character still lets indistinguishable choices grade differently. The attribution commit also reports visual geometry credits in an attempt that never showed geometry. No P0/P1 found. This review is not a formal T25–T28 sign-off.

| Exact commit | Spec verdict | Quality verdict |
|---|---|---|
| `5dd51ff08692c612f133ee8e1ba36772246d0dc4` — geometry and labels | **Request changes.** Home/Reset, fitted practical geometry and scoring fallback meet the named regression cases. Render-equivalent labels and ordinary alias lookup are still incomplete (P2 below). | **Request changes.** Admission and display disagree on an allowed invisible character. The NFC/space regression tests do not cover it. |
| `38f7c7701136c40d2d154a4414e232afff7ec294` — attribution and recovery | **Request a scoped correction.** Item binding, pre-submit withholding, fail-closed admission and recovery work in the tested cases. A text-only attempt can still report credit for a visual it never showed (P3 below). | **Request changes (P3).** The credit condition checks SVG construction, not whether the visual was used. No separate P2 found in this commit; the first commit's P2 persists at HEAD. |

## Reproduced findings

Paths below are relative to `apps/kinelab-motion/`. Both observations use the **same** repinned synthetic fixture, the real release gate and panel handlers, and the checked-in Node DOM shim. The shim proves label text, grades, `hidden` state and feedback focus; it does not do browser rasterization or AT. Browser receipts below are separate.

1. **P2 — Indistinguishable practical options still receive opposite grades; the equivalent alias misses.** `src/anatomy/study-content-fields.mjs:5–11`; `src/anatomy/catalog.mjs:135–137,194–215`; `src/anatomy/quiz-engine.mjs:161–171` (`5dd51ff`: 159–169); `src/anatomy/dev-study-panel.mjs:121–129`. A trailing U+2060 WORD JOINER is allowed, is not folded by the key, and adds no glyph to the rendered label span. The repinned visual question exposed choices `1 = Copper spindle` and `2 = Copper spindle\u2060`; selecting them in separate text-mode attempts returned **`0 of 1 correct.`** and **`1 of 1 correct.`** respectively. The same pack's `sky\u2060 pivot` alias resolved `study-indigo`, but `sky pivot` returned `[]`. This is a remaining admission/grade case, not a claim that the patch introduced it. Reject invisible format characters that the release label policy cannot distinguish, or normalize their display-equivalence in a common comparison key and add a repinned regression. Do not rewrite authored strings, IDs or pin bytes. Distinguishing ordinary glyph homoglyphs by eye is not the issue here.
2. **P3 — A text-only attempt shows a credit for unshown visual cue geometry.** `src/anatomy/dev-study-panel.mjs:35–38,92–107,158–163`; the container can also suppress the figure in `src/anatomy/dev-study-panel.css:121–131`. Toggle Text-only cues, submit, and retry with the setting still checked. In the retry, the figure starts hidden, no SVG is visible while answering or after submission, but `Visual cue geometry sources and license` and the distinct target mesh credit are emitted. The witness returned `svgWhileAnsweringAndAfter: 0, geometryCredit: true`. The credit refers to the right *optional* mesh, and it does not leak before submission. The issue is that `scene` means an allocated/painted-into SVG, not a presented visual. Tie displayed geometry credit to the actual cue path, including stylesheet/narrow/unsupported fallback, or clearly distinguish credit for an optional visual from credit for the cue that was shown. Assert the no-visual retry case and keep the grade/focus unchanged.

**Reproduction** (from the named worktree, in memory via `node --input-type=module -`, Node `v24.23.0`; no app or fixture edit):

```js
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { searchStructures } from './apps/kinelab-motion/src/anatomy/catalog.mjs';
import { mountDevelopmentStudy } from './apps/kinelab-motion/src/anatomy/dev-study-panel.mjs';
import { createStudyReleaseInventory, loadStudyRelease } from './apps/kinelab-motion/src/anatomy/study-release.mjs';
import { STUDY_SAMPLE_TEXT, syntheticStudyManifest } from './apps/kinelab-motion/tests/fixtures/study-release-fixture.mjs';
const shim = readFileSync('apps/kinelab-motion/tests/anatomy-development-study-panel.test.mjs', 'utf8')
  .split(/\r?\n/).slice(7, 105).join('\n'); // helpers only, no tests registered
const { fixture, visible, button, dispatch } = new Function('assert',
  shim + '\nreturn { fixture, visible, button, dispatch };')(assert);
const pack = JSON.parse(STUDY_SAMPLE_TEXT);
pack.structures[1].name = pack.structures[0].name + '\u2060';
pack.structures[1].aliases = ['sky\u2060 pivot'];
pack.questions.length = 1;
const source = { ...pack.sources[0], id: 'study-probe-target-mesh', title: 'Generated target mesh credit' };
pack.sources.push(source);
pack.geometry.meshes[1].sourceRefs = [source.id];
const manifest = syntheticStudyManifest(JSON.stringify(pack));
const [pin] = manifest.entries;
Object.assign(pin, { byteLength: pin.bytes.length, sha256: createHash('sha256').update(pin.bytes).digest('hex') });
const inventory = createStudyReleaseInventory(manifest);
const { kind, content } = await loadStudyRelease(inventory);
const ids = q => searchStructures(content.catalog, q).map(row => row.id);
console.log(kind, pin.byteLength, pin.sha256, ids('sky pivot'), ids('sky\u2060 pivot'));
const { doc, host } = fixture();
const panel = mountDevelopmentStudy({ host, stopLive() {}, releaseInventory: inventory });
assert.equal(await panel.open(), true);
dispatch(button(host, 'Start practical'), 'click');
for (let i = 0; i < 2; i++) {
  if (i) dispatch(button(host, 'Retry same questions'), 'click');
  const [form] = visible(host, 'form');
  const toggle = visible(host, 'input').find(node => node.type === 'checkbox');
  if (!i) { toggle.checked = true; dispatch(toggle, 'change'); }
  const radios = visible(form, 'input').filter(node => node.type === 'radio');
  assert.equal(visible(form, 'svg').length, 0);
  assert.doesNotMatch(form.textContent, /Generated target mesh credit|Correct answer:/);
  radios[i].checked = true;
  dispatch(radios[i], 'change'); dispatch(form, 'submit');
  console.log('choice', radios[i].value, 'visible SVGs', visible(form, 'svg').length,
    'mesh credit', visible(form, 'summary').some(node => node.textContent === 'Visual cue geometry sources and license'),
    'focused feedback', doc.activeElement.textContent);
  dispatch(button(host, 'See results'), 'click');
  console.log(visible(host, 'p').find(node => /of 1 correct\./.test(node.textContent)).textContent);
}
panel.dispose();
```

Observed: `admitted`, 3,388 bytes, SHA-256 `9fd6d0059b8afe2dab7888b521d512f7ca1e62e9a9abf2d1d440c422ccb2bcc2`; alias IDs `[]` / `['study-indigo']`; outcomes `1 → Not quite. → 0 of 1 correct.` and `2 → Correct! → 1 of 1 correct.` Both had zero visible SVGs after switching to text and while submitting, visible target mesh credit after submission, and focus on feedback.

## What checked out

| Requirement | Code and witness |
|---|---|
| **T27: off-origin Open/Reset and selected outline** | `src/anatomy/neuro-schematic.mjs:232–280` fits projected vertices and retained route centers using a fixed, padded atlas lens. `src/anatomy/study-view.mjs:31–75,85–98` computes a padded outline from unchanged faces only at the home orbit when the ring would clip. Reset touches only orbit fields; normal zoom and isolate keep their existing paths. Fresh final-HEAD Node tests `anatomy-development-study-panel.test.mjs:248–328` passed: in-bounds off-origin facets/route, deliberate zoom clipping, retained selection/layer, and outline enclosing unchanged facets. The supplied `study-followup-1-red-node.log` records the old outline top at `−26.84`; the matching focused green passes. |
| **T25/T28: whitespace/NFC and exact pins** | Ordinary repeated spaces and canonical-equivalent forms now resolve stable IDs; equivalent labels/aliases for the covered cases reject before rendering. The query and label key are comparison-only. `src/anatomy/study-release.mjs:29–81` snapshots bytes and hashes before decoding; comparison does not affect pins. Fresh final Node tests `anatomy-study-release.test.mjs:51–91,143,164–170` passed, including equal-length byte substitution failing the old pin. P2 is outside those tested forms. |
| **T28: tiny, tall, overlapped and zero-area projections** | `src/anatomy/study-cue.mjs:1–61` checks the same rounded coordinates used by `src/anatomy/study-view.mjs:178–206`, including ring fit, area and thickness at the minimum plot size. A separate uniform fit keeps the foreground true mesh with its mark. Tall targets no longer poison pack admission; a collapsed/sliver cue yields text-only rather than an empty ring (`src/anatomy/quiz-engine.mjs:157–160,181–206`). Fresh tall admission/answer test passed. Browser compositor receipts for each commit (Chrome 1440px / touch-emulated Edge 390px): tiny filled target **25,380 / 7,755** pixels, tall **6,446 / 1,863**, rings wholly in bounds with all quadrants painted. Overlap still paints target **137 / 36**, ring **87 / 50**, with context paint present; the earlier overlay-disabled controls showed **0 / 0** for both target and ring. Tests: `tests/test_anatomy_study_release_browser.py:191–262,274–360`. |
| **T27/T28: supported fallback, focus and score** | `src/anatomy/dev-study-panel.mjs:74–173` uses one active item and one set of radios, and focuses progress/feedback. `src/anatomy/study-view.mjs:148–168,350–354,396–405` offers a focusable text/search path if the scene cannot paint. The SVG allocation/paint failure, stylesheet failure, sliver and 245px/narrow fallback receipts cover real keyboard completion, retained selection and post-submit focus; overlap, tiny and tall score **1/1** in both modes. The narrow receipt asserts the checked choice, not native focus transfer from the disappearing cue-mode checkbox; that edge is not established. Fresh final Node tests cover no double grade and focusable unsupported-paint recovery. |
| **T25/T26/T28: attribution bound to the item with no premature disclosure** | `src/anatomy/study-release.mjs:104–191` checks review scopes/pins, a closed license set, required source fields and resolved refs; binds description by record and geometry by its actual `meshId`. `src/anatomy/neuro-schematic.mjs:80–95,169–193` validates route/mesh rows. Selection/text-map credits use those validated objects (`src/anatomy/study-view.mjs:126–139,336–347,379–393`). Item and learning-note credits follow `reveal()` only after a valid submission (`src/anatomy/quiz-engine.mjs:165–177,207–213`; `src/anatomy/dev-study-panel.mjs:144–169`). Native receipt `tests/test_anatomy_study_release_browser.py:445–495` deliberately reverses mesh array order, verifies distinct description/mesh/route/item and learning-note sources, no answer-bearing practical sources pre-submit or after retry, and no network to citation/terms hosts. The URLs are text, not navigable links. P3 concerns whether credit should appear when the cue is not visible, not which mesh ID it resolves. |
| **Missing/corrupt/invalid/unapproved/attribution/geometry/render/load** | The empty default inventory opens the fictional demo with explicit missing-content guidance; absent text-only station geometry is called out; broken required geometry, bytes, review, refs and loads return bounded reasons (`src/anatomy/study-release.mjs:59–81,145–193`; `src/anatomy/dev-study-panel.mjs:7–15,245–293`). The preview sets the described status before restoring opener focus, releases the lease, and does not restart Motion (`src/anatomy/dev-preview.mjs:97–109,239–299`). Native receipt `tests/test_anatomy_study_release_browser.py:264–272,380–443` verifies the visible reason, focus and accessible description, no rejected title, Start enabled and zero camera calls; failed module load can recover on reload. Missing verification support has explicit source-level guidance; a rejecting verifier was exercised in the fresh Node lane. |

## Evidence and scope

- Read plan lines 306–338, owner attachment Priorities 1–3, both prior reviews and the implementation/red–green report. Checked the requested tree clean at `38f7c7701136c40d2d154a4414e232afff7ec294`. The three supplied SHA-256s match both the files and fresh `git diff --no-ext-diff --binary --unified=10` output for their exact ranges; `git diff --check` exited 0 for all three. The combined base resolves to `5fef11e2a744d8a19a80096d06b95eca97999798`.
- **Fresh, not a full-suite rerun:** `node --test --test-name-pattern='off-origin admitted|Home keeps|canonically equivalent queries|alias search treats visible whitespace|display-whitespace|bounded reasons|safe loading reason|focusable text recovery|tall asymmetric|scores visual and text-only' apps/kinelab-motion/tests/anatomy-study-release.test.mjs apps/kinelab-motion/tests/anatomy-development-study-panel.test.mjs` → **11/11**, exit 0, zero skips/failures. Also executed the single generated witness above.
- **Existing receipts read, not rerun:** `study-followup-1-red-node.log` / `green-focused-node.log`: 0/5 → 5/5, with Edge RED 0/4; stage 1 green browser files 8/8 each. Stage 2 Node 0/3 → 3/3, with browser RED for the recovery cases, missing description credit and missing-style fallback; stage 2 green browser files 13/13 each. Browser witnesses used intercepted local fixtures, a denied camera stub and no physical hardware. No full Motion, runtime/replay or broad browser suites repeated.
- **Demo/camera/inventory:** An in-memory Node check of Git blobs at the combined base, the prior source, and each new commit matched five fictional atlas display lists and all four demo practical previews/graded attempts (sample score 2/4 at each revision). Baseline `focusOverlay` is absent versus explicitly `false` afterward; the drawing branch is the same. The new missing-content/recovery copy is intentional. `git diff --exit-code` found no change to `src/app.mjs`, assets, the Study interlock, shared anatomy UI or entry/CSS. App camera acquisition and default-off fences remain outside these diffs; receipt `cameraCalls` remained zero for Study. `LOCAL_STUDY_RELEASE_INVENTORY` is empty; no new anatomical payloads, documented external rights, or educator approvals were asserted.
- **Gate:** resolve P2 and the scoped credit mismatch, obtain fresh review on the replacement SHA, then verify the integrated development candidate separately per Priority 3. No app edits, network, real media/assets, integration, deploy, formal promotion or T36 change. Only this report was written.
