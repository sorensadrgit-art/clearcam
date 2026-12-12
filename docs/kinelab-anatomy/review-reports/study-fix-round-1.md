# T25–T28 Study fix round 1

**Local commit:** `4cc0e91d41b409ec5a9f652bb830ccd5e1ee4a0a` — `fix(kinelab): frame Study content and keep practical cues legible`  
**Parent:** `34e579123f57f1d2d7d22fec19f097a8a8a6ab43`  
**Branch/worktree:** `feat/kinelab-study-content-integration`, `C:/Users/soren/Projects/clearcam-anatomy-foundation/anatomy-study-integration` (clean after commit).

## Findings addressed

1. **Off-origin atlas:** The admitted projector computes a fixed orbit pivot and lens from the actual mesh vertices. The fitted home view holds both meshes and their route; Reset and Home restore it without clearing selection or layer isolation. Orbit still changes projected facets; deliberate 300% zoom can clip. The off-origin witness had projected facet Y values starting at `453.23` before the fix (viewBox height `420`); after fitting they span `178.64–265.05`. The fictional demo keeps its original projection.
2. **Occluded practical:** The released visual practical composites its depth-sorted context once at reduced opacity and paints the actual target facets and dashed ring last at full opacity, with a contrasting edge. A pinned fixture puts twelve blue solids over the orange target. The browser test samples pixels of the rendered PNG, not SVG presence, and grades the same item to `1 of 1 correct` with both the visual and text-only paths. No media calls or unexpected requests occurred.
3. **Canonical labels:** Catalog search compares the query, names, and aliases in NFC with case-insensitive comparison. Admission rejects canonically duplicate aliases and visually identical quiz options with different keys. Authored labels and citations remain intact; an equal-length composed/decomposed byte substitution still fails its original hash pin. IDs, the release inventory, and hashing were not changed.

## RED → GREEN receipts

All commands ran from the worktree. Set `out='C:/Users/soren/AppData/Local/hermes/cache/scratch/kinelab-phase-a-study-25u3oeig'` for the transcript paths below. Node was `v24.23.0`.

```bash
# Before changes, and again after all three changes:
node --test --test-name-pattern='off-origin admitted|canonically' \
  apps/kinelab-motion/tests/anatomy-development-study-panel.test.mjs \
  apps/kinelab-motion/tests/anatomy-study-release.test.mjs

# Scoped GREEN
node --test --test-reporter=dot --test-reporter-destination=stdout \
  --test-reporter=tap --test-reporter-destination="$out/study-round1-scoped.tap" \
  apps/kinelab-motion/tests/anatomy-study-release.test.mjs \
  apps/kinelab-motion/tests/anatomy-development-study-panel.test.mjs \
  apps/kinelab-motion/tests/anatomy-development-study.test.mjs \
  apps/kinelab-motion/tests/anatomy-development-interlock.test.mjs \
  apps/kinelab-motion/tests/anatomy-development-preview.test.mjs

# Complete Motion GREEN
node --test --test-reporter=dot --test-reporter-destination=stdout \
  --test-reporter=tap --test-reporter-destination="$out/study-round1-motion.tap" \
  apps/kinelab-motion/tests/*.test.mjs
```

- Focused RED (exit 1, `study-round1-red-node.log`): 0 passed, 4 failed for the intended reasons: geometry outside the home viewport, composed query not found, duplicate alias admitted, duplicate choice labels admitted.
- Focused GREEN (`study-round1-green-focused-node.log`): 4 passed, 0 failed. Scoped: 79 passed, 0 failed/skipped. Complete Motion: 904 passed, 0 failed/skipped. All GREEN runs exited 0.

Browser runs used existing local browsers and cached Python Playwright `1.64.0`, without installing or changing dependencies. Exact invocation environment and commands (add `StudyReleaseBrowser.test_overlapping_practical_keeps_real_target_and_ring_visible_and_scores_both_modes` to select the single RED or mutation witness):

```bash
cache='C:/Users/soren/AppData/Local/hermes/cache/uv/archive-v0'
export PYTHONPATH="$cache/hCxtLhKbHULdpbgK;$cache/qVly4nm85I6gaIMk;$cache/u9N9ufDFcOUY2JmQ;$cache/hRbaj9csG99W84Aj"
export TEMP="$out" TMP="$out"
KINELAB_FIXTURE_CHROME='C:/Program Files/Google/Chrome/Application/chrome.exe' \
KINELAB_FIXTURE_VIEWPORT=1440 python3 -B apps/kinelab-motion/tests/test_anatomy_study_release_browser.py
KINELAB_FIXTURE_CHROME='C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' \
KINELAB_FIXTURE_VIEWPORT=390 python3 -B apps/kinelab-motion/tests/test_anatomy_study_release_browser.py
```

| Browser / state | Target pixels | Bright ring pixels | Blue cover pixels | Result / receipt |
|---|---:|---:|---:|---|
| Chrome `158.0.8127.108`, 1440 px, original drawing | 0 | 0 | 884 | Intended RED, `study-round1-red-chrome.log` |
| Chrome, 1440 px, fitted view with overlay temporarily disabled | 0 / 463 | 0 | 705 | Intended RED, `study-round1-overlay-disabled-chrome.log` |
| Edge `158.0.4370.61`, 390 px, fitted view with overlay temporarily disabled | 0 / 145 | 0 | 398 | Intended RED, `study-round1-overlay-disabled-edge.log` |
| Chrome, 1440 px, final | 137 / 463 | 87 | 588 | 4/4 GREEN, `study-round1-green-chrome.log` |
| Edge, 390 px emulated touch, final | 36 / 145 | 50 | 330 | 4/4 GREEN, `study-round1-green-edge.log` |

The first narrow run showed the old fixed count was viewport-dependent. The final witness measures the colored fraction within a nontrivial interior area and still fails in both browsers when the overlay alone is disabled. The mutation was restored before final verification. All browser fixtures used routed synthetic inputs, blocked unexpected requests, and denied camera access. `git diff --check`, exact staged-path comparison, and post-commit status passed.

## Exact file scope and limits

- `apps/kinelab-motion/src/anatomy/`: `catalog.mjs`, `dev-study-panel.css`, `neuro-schematic.mjs`, `quiz-engine.mjs`, `study-content-fields.mjs`, `study-view.mjs`.
- `apps/kinelab-motion/tests/`: `anatomy-development-study-panel.test.mjs`, `anatomy-study-release.test.mjs`, `fixtures/study-release-fixture.mjs`, `test_anatomy_study_release_browser.py`.
- Default public/local approved inventory remains empty; no real content, assets, permissions, camera, external network, runtime dependencies, or protected/shared files were added or changed. No global config, push, merge, or deploy.
- P3 per-item attribution and content-specific failure guidance were deliberately deferred. Educator/rights review, physical desktop/phone acceptance, and assistive-technology qualification remain outside this software check. The visual comparison is NFC, not arbitrary homoglyph detection. The practical is an illustrative foreground cue, not a geometrically accurate occlusion depiction.
