# Study T25–T28 follow-up — implementation and local evidence

Worktree: `C:/Users/soren/Projects/clearcam-anatomy-foundation/anatomy-study-review-followup`. Branch: `feat/kinelab-study-review-followup`. Started clean at `0d91e61a8800df22625c4201bf0c68628391341c`; finished clean at `38f7c7701136c40d2d154a4414e232afff7ec294`. The two commits are consecutive local-only commits. No push, merge, deploy, or other worktree edits.

## Changes and review artifacts

| Commit and exact range | Change | Diff file and SHA-256 (in this directory) |
|---|---|---|
| `5dd51ff08692c612f133ee8e1ba36772246d0dc4` — `0d91e61a8800df22625c4201bf0c68628391341c..5dd51ff08692c612f133ee8e1ba36772246d0dc4` | Uses a common whitespace/NFC/case lookup key without changing authored strings, IDs or pins. The visual check uses the SVG painter's two-decimal coordinates and a floor for painted facet area and thickness at a 200 CSS px plot. Already-usable cues keep their frame; others receive a target-specific uniform fit, retain front perspective, and composite the target in front. An irrecoverably thin cue, or a too-narrow plot, uses the same item's approved text and grading. The atlas uses a bounded outline for an asymmetric selected solid at Home rather than moving or shrinking the atlas. Intentional zoom and isolate still use their existing paths. | `study-review-followup-01-cues.diff` — `1588ba5aa045f4218bae0f28200e777a6e8a21b6e82b512fba1a358a381ff909` |
| `38f7c7701136c40d2d154a4414e232afff7ec294` — `5dd51ff08692c612f133ee8e1ba36772246d0dc4..38f7c7701136c40d2d154a4414e232afff7ec294` | Binds credits to a selected description, its actual mesh ID, and each conceptual route. Submitted practical items reveal their own credits and applicable credited cue geometry and learning note. No global list reveals answer-bearing item sources ahead of submission. Credits use only validated metadata; citation and terms addresses are plain text. Missing bundled assets retain the fictional demo. Integrity, invalid schema, required geometry, attribution, approvals, verification capability, and local load failures get bounded guidance without rejected content. Failed admission releases the lease, restores focus to Open Study, and never restarts Motion. Unsupported SVG drawing and missing cue styles retain a keyboard-usable text path. | `study-review-followup-02-attribution-recovery.diff` — `4e2cd40d0d332365f9f7b6a6cb480be5e2a8223fd288256f6fcf04d92330841b` |
| Combined: `0d91e61a8800df22625c4201bf0c68628391341c..38f7c7701136c40d2d154a4414e232afff7ec294` | 14 paths, 790 insertions / 131 deletions. One new source module (`apps/kinelab-motion/src/anatomy/study-cue.mjs`); remaining paths are Study source/styles and scoped synthetic Study tests/fixture, plus the Study-only error handoff in `src/anatomy/dev-preview.mjs`. | `study-review-followup-combined.diff` — `c670b75361e19b9173ac318df752d4f434d4d4c83488850f13b6ce05b871f1b7` |

All diffs are `git diff --no-ext-diff --binary --unified=10 <range>`. `git diff --check` for the combined range and `git apply --check --reverse` for the combined artifact both exited 0. Local commits used the previous Hermes Agent identity with per-command `git -c` options because this checkout did not have a Git author configured; no config was changed. No data inventory, authored pin, real asset, dependency, `app.mjs`, stock path, Body/timing/recording logic, or shared lifecycle test was changed. The release inventory is still empty.

## RED/GREEN development receipts

All commands ran from the worktree; logs are adjacent to this report. Node commands use Node `v24.23.0` unless specified. `out` below is `C:/Users/soren/AppData/Local/hermes/cache/scratch/kinelab-phase-a-study-25u3oeig`.

```bash
# Before commit 1 source edits, and after them:
node --test --test-name-pattern='visible whitespace|display-whitespace|tall asymmetric|Home keeps' \
  apps/kinelab-motion/tests/anatomy-study-release.test.mjs \
  apps/kinelab-motion/tests/anatomy-development-study-panel.test.mjs

# Before commit 2 source edits, and after the provenance/recovery changes:
node --test --test-name-pattern='bounded reasons|safe loading reason|focusable text recovery' \
  apps/kinelab-motion/tests/anatomy-study-release.test.mjs \
  apps/kinelab-motion/tests/anatomy-development-study-panel.test.mjs
```

- Commit 1 Node: intended RED **0/5**, exit 1 (`study-followup-1-red-node.log`); GREEN **5/5**, exit 0 (`study-followup-1-green-focused-node.log`). RED reproduced the wrong search result, both whitespace duplicate admissions, the rejected tall pack, and the selected marker clipping at Y = −26.84 after Home. An intermediate Node shim run was **84/85** because its `textContent` includes both CSS-switched legends (`study-followup-1-scoped-node24.tap`); the scoped check was updated to identify the unchanged question by its cue, and real browsers assert the actual accessible legend.
- Commit 2 Node: intended RED **0/3**, exit 1 (`study-followup-2-red-node.log`); GREEN **3/3**, exit 0 (`study-followup-2-green-focused-node.log`). RED rejected the allocated-but-unpaintable SVG study outright and returned no bounded reasons for a bad pack or verifier error.

Browser runs used cached Python `3.14.9` / Playwright `1.64.0`, the installed Chrome and Edge, blocked service workers, a dead proxy for external traffic, and explicit route fulfillment of all allowed requests (including an inert SDK stand-in). No physical camera call was made; tests counted calls to a denial stub. Exact invocation environment:

```bash
export TEMP="$out" TMP="$out"
export PYTHONPATH='C:/Users/soren/AppData/Local/hermes/installs/6f623c1c0ce6b8d1/environments/f5841893680e4901a298e5f21e65b0f8/venv/Lib/site-packages'
KINELAB_FIXTURE_CHROME='C:/Program Files/Google/Chrome/Application/chrome.exe' \
KINELAB_FIXTURE_VIEWPORT=1440 python3 -B apps/kinelab-motion/tests/test_anatomy_study_release_browser.py
KINELAB_FIXTURE_CHROME='C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' \
KINELAB_FIXTURE_VIEWPORT=390 python3 -B apps/kinelab-motion/tests/test_anatomy_study_release_browser.py
```

- Commit 1 browser RED used the Edge command with `StudyReleaseBrowser.test_tiny_target_gets_a_visibly_fitted_cue StudyReleaseBrowser.test_tall_target_keeps_a_visibly_fitted_cue StudyReleaseBrowser.test_serialized_sliver_uses_approved_text_cue_without_an_empty_ring StudyReleaseBrowser.test_cue_hides_in_a_too_narrow_surface_without_losing_the_answer`. **0/4**, exit 1 (`study-followup-1-red-edge.log`). Tiny had **0** filled target pixels; tall could not open, a serialized sliver incorrectly presented a mark, and the 245px resize left an unusable visual active. The full scoped browser file then passed **8/8** on each browser.
- Commit 2 browser RED used the Chrome command with `StudyReleaseBrowser.test_credits_follow_the_visible_item_and_practical_credits_wait_for_submission StudyReleaseBrowser.test_corrupted_pin_does_not_render_or_keep_the_camera_lease StudyReleaseBrowser.test_malformed_or_unapproved_content_has_specific_recovery StudyReleaseBrowser.test_failed_study_module_load_announces_reload_and_can_recover_without_media StudyReleaseBrowser.test_unsupported_scene_has_keyboard_text_recovery_and_a_gradable_practical`. Exit 1, seven expected recovery assertion failures (including four subcases) and one locator timeout for the absent description credits (`study-followup-2-red-chrome.log`). Re-running the credit method alone with an explicit visibility assertion gave **0/1**, exit 1, for the missing per-description credits (`study-followup-2-red-credits-chrome.log`). A subsequent RED on the existing preview without Study CSS used the Edge command with `StudyReleaseBrowser.test_missing_cue_styles_do_not_show_an_unverifiable_visual`: **0/1**, exit 1 (`study-followup-2-red-style-edge.log`); an unstyled mark was still exposed. The complete scoped browser file passed **13/13** on both browsers after the changes.

The following scoped and complete Motion Node commands ran at both commit trees (`stage=1` and `stage=2` respectively; `version` was the invoked binary's exact `--version`).

```bash
paths=(apps/kinelab-motion/tests/anatomy-study-release.test.mjs
       apps/kinelab-motion/tests/anatomy-development-study-panel.test.mjs
       apps/kinelab-motion/tests/anatomy-development-study.test.mjs
       apps/kinelab-motion/tests/anatomy-development-interlock.test.mjs
       apps/kinelab-motion/tests/anatomy-development-preview.test.mjs)
for exe in node 'C:/Users/soren/AppData/Local/hermes/tools/node-26.12.1-win32-x64/node.exe'; do
  version="$($exe --version | tr -d '\r')"
  "$exe" --test --test-reporter=dot --test-reporter-destination=stdout \
    --test-reporter=tap --test-reporter-destination="$out/study-followup-$stage-scoped-$version.tap" "${paths[@]}"
  "$exe" --test --test-reporter=dot --test-reporter-destination=stdout \
    --test-reporter=tap --test-reporter-destination="$out/study-followup-$stage-motion-$version.tap" \
    apps/kinelab-motion/tests/*.test.mjs
done
```

| Development lane | Commit 1 | Final commit 2 |
|---|---:|---:|
| Node `v24.23.0`, Study scope | 85/85 | 88/88 |
| Node `v26.12.1`, Study scope | 85/85 | 88/88 |
| Node `v24.23.0`, complete Motion | 913/913 | 916/916 |
| Node `v26.12.1`, complete Motion | 913/913 | 916/916 |
| Chrome `158.0.8127.108`, desktop 1440px | 8/8 | 13/13 |
| Edge `158.0.4370.61`, touch-emulated 390px | 8/8 | 13/13 |

All table runs exited 0, with zero failures, skips or cancellations. Browser receipts: `study-followup-{1,2}-green-{chrome,edge}.log`. The tests read actual browser screenshot pixels: final Chrome/Edge filled target pixels were **6,446/1,863** for tall and **25,380/7,755** for tiny; all four ring quadrants painted and the entire stroked ring fit. For the unmodified overlapping case, target pixels were **137/36** and bright ring pixels **87/50** with foreground cover still painted. Both fitted cases and the overlap case graded **1/1** in both modes. Sliver, narrow-resize and stylesheet failure use the scored text fallback. Browser workflows also verified real focus, recovery copy, no requests to citation/license hosts, and no answer-bearing source entered the practical DOM before submission or after retry.

## Limits and follow-up

- Implementation evidence only. Exact pinned bytes, test review records, browser output and mock CC metadata do not prove educator review, anatomy accuracy, visual/text cue equivalence for actual course items, or redistribution rights. No real reference assets or banks were admitted.
- No physical camera, physical-device or real touch acceptance, assistive-technology qualification, or real SDK/data checks were performed. Browser tests used keyboard focus/ARIA and touch emulation only; the Node DOM shim does not model raster or accessibility.
- A clean independent re-review of these two SHAs and integration are still for the parent workflow; not claimed here. No formal qualification gate advanced. T36 remains HOLD.
