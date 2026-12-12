# Qualified head/hand placement recovery — implementation evidence

**Result:** Recovered the adapter into the real KineLab Motion anatomy package and exercised it through `AnatomyController` → `createQualifiedLiveScene` → `createAnatomyRenderer`. This is an opt-in, fixture-verified T11/T13–T18 placement slice, not app activation or task sign-off.

## Local commit and exact postimage

- Worktree: `C:/Users/soren/Projects/clearcam-anatomy-foundation/anatomy-qualified-placement-recovery` (linked worktree, clean at start and after commit).
- Branch: `feat/kinelab-qualified-placement-recovery`.
- Commit: `fe13c68546561c38a97dda59bfe50c67fcedf8b0` — `feat(kinelab): recover qualified placement adapter`.
- Parent: `eecba32609ab8a6062f4e834681fc83c5d16e547`. Tree: `0a7c4b19075b2e5d1d848bad52ecd310b614bec0`. Local commit only.

| Entire change set | Mode and Git blob | Bytes / lines | SHA-256 |
|---|---|---:|---|
| A `apps/kinelab-motion/src/anatomy/qualified-placement.mjs` | `100644` `9093f53b8b326840555583e18782bfa1e2584e52` | 15,421 / 317 | `c76bb9f2453f4284e3cc6c8c24dc7ec011e9e131de5f7c7ce5590dfa0782c5bd` |
| A `apps/kinelab-motion/tests/anatomy-qualified-placement.test.mjs` | `100644` `a3e4eac5922296b6cc7ceb32563139b52a8c44f9` | 35,358 / 752 | `6be5cc58dd63bd2be2747cbf5b67a7aac61a3f84a303474fdfb4add6d037e898` |

`git ls-tree -r -z` comparison verified **all 505 pre-existing paths** unchanged by path, mode, type and object ID; the postimage contains 507 paths. Both new files match their committed blob bytes (`git cat-file blob` + `cmp`), and `git diff --check eecba32609ab8a6062f4e834681fc83c5d16e547 HEAD` passed. `git grep` for the module and export on the exact commit returned only these two files. No `app.mjs`, dev-preview, shared qualification/lifecycle helpers, SDK/permissions, assets, stock Motion, recording/export/NVR, build configuration, dependencies, or task-state files changed. No other worktree, external transport, real media, account/profile, push or deploy was used. The only runtime providers exercised for this adapter were in-memory fixtures; decoded nodes and the canvas/Three boundary were doubles, not a browser/device/asset qualification.

## Provenance and changes

Read the original plan `C:/Users/soren/AppData/Local/hermes/composer-pastes/pasted_content_2026-12-06_16-57-14-411_ad0e92.txt:184–248,249–280` and recovered from `C:/Users/soren/AppData/Local/hermes/cache/scratch/kinelab-remaining-after-checkpoint-y4ntq2oh/qualified-placement/`. All three source hashes matched again after commit:

| Preserved input | SHA-256 |
|---|---|
| `qualified-placement.mjs` | `6e734e0cc75c3f4afebd1f7db79b37d400cd6b8a0a7704cf99867a937a31f59f` |
| `qualified-placement.test.mjs` | `fc9ca79dee118a26141359b2518ec4a0347148a146cd47ce57773bf96e69f4ab` |
| `report.md` (original API and evidence) | `488485aa43e31bf1f104e730a40ac879db1a4908516cd2e41570e5ccaae6a893` |

- **Ownership fix:** The recovered wrapper awaited the raw `createThree` result, then returned a new object without the binding disposer. Both behaviors bypassed the scene's qualified completion/retirement rules. The port passes `createThree` unchanged through `qualified-placement.mjs:209–217`. Phase A's `qualified-live-scene.mjs:110–166` uses `qualified-binding.mjs` on the original result, invokes the decoder with the original receiver, and retires the original lease after any pending decodes and pack disposers drain. No new binding wrapper, Promise assimilation, or second owner was added. No shared guard was needed for this change; the loader's own rules for raw GLB decoder results are unchanged.
- **One placement metadata snapshot:** `qualified-placement.mjs:43–61,76–96` takes own-data snapshots of the candidate/review pack rows before selection, then sends those same pinned scalars to the scene. Shared inventory/row/source/license identity still cannot authorize itself. The scene/loader still own full exact source/license review, length and digest checks, GLB validation, decoding, scaling and releases. The descriptor-drift test proves the mapper, decoder and scale child agree on the original `left`/`0.001` pin without weakening the loader's admission.
- **Placement unchanged:** Only exact build-reviewed head layer IDs and side/segment-to-pack mappings are used; mirrors never exchange anatomical side. The real projection, authored rigid head/hinge, fit calibration and planar hand rig produce centered row-major transforms. Only `{ id, matrix }` rows reach the owned scene; no raw observation or detector frame does. In fixture tests, the skull anchor was `[104,120,0]` before mirror and `[152,120,0]` after; a reviewed millimeter pack placed the left link at its measured image endpoints with meter scale applied once. Float32 composition collapse and a drawing buffer above 4,096 pixels on an axis are denied; DPR caps at 2. Context loss suppresses submission, and restoration does not resurrect lost evidence.
- **Observed-frame fences:** Current branded `good` rows must share the attachment token, exact body capture frame ID, timestamp and dimensions, and be within 250 ms. `subjectCountFor(body)` must attest `1`; the caller supplies the same-subject face pose and original hand candidate lookup. Both candidates of a two-hand carrier go to the association solver for either side; ambiguity or a pruned batch cannot choose a winner. Lost, stale, cross-session, unassociated or unusable transforms clear without a last-known fallback. Retirement also clears a submission that was synchronously borrowed at reset.
- **Inert defaults:** With the controller off, the factory is not called. With explicit activation against the actual PR0 `assets: []` manifest or an unsupported material intent, the adapter returns no surface with zero fetches, zero Three factories, and zero canvas contexts. The unchanged PR0 manifest is blob `4a9a47efa330c3d9a60ab151c114b9a2088fce45`. No application import or invocation was added.

## TDD and verification

Executed from the named worktree with `node` v24.23.0 and `C:/Users/soren/AppData/Local/hermes/tools/node-26.12.1-win32-x64/node.exe` v26.12.1. Logs below are in this report's directory. The RED staging copies under `qualified-placement-tdd/` retain the uncorrected recovered module (only imports relocated to this worktree), the new tests, and the real candidate helpers. RED ran before installing the port.

```bash
# For each $engine, with $out set to this report's directory:
"$engine" --unhandled-rejections=strict --test --test-reporter=tap --test-name-pattern='^binding ownership' "$out/qualified-placement-tdd/qualified-placement.test.mjs"
"$engine" --unhandled-rejections=strict --test --test-reporter=tap --test-name-pattern='^binding ownership' apps/kinelab-motion/tests/anatomy-qualified-placement.test.mjs
"$engine" --unhandled-rejections=strict --test --test-reporter=tap apps/kinelab-motion/tests/anatomy-qualified-placement.test.mjs
"$engine" --unhandled-rejections=strict --test --test-reporter=tap 'apps/kinelab-motion/tests/*.test.mjs'
"$engine" --unhandled-rejections=strict apps/kinelab-motion/bench/accuracy-bench.mjs --json
```

| Check | Node 24 | Node 26 | Artifacts |
|---|---|---|---|
| Pinned Motion baseline | 871/871, exit 0 | 871/871, exit 0 | `qualified-placement-baseline-motion-{24,26}.tap` |
| Ownership RED | 1 pass, 9 assertion failures, exit 1 | 1 pass, 9 assertion failures, exit 1 | `qualified-placement-red-{24,26}.tap` |
| Ownership GREEN | 10/10, exit 0 | 10/10, exit 0 | `qualified-placement-binding-green-{24,26}.tap` |
| Dedicated placement suite | 27/27, exit 0 | 27/27, exit 0 | `qualified-placement-green-{24,26}.tap` |
| Full Motion (postimage) | 898/898, exit 0 | 898/898, exit 0 | `qualified-placement-motion-{24,26}.tap` |
| Frozen biomechanics benchmark (baseline and postimage) | Exact match, exit 0 | Exact match, exit 0 | `qualified-placement-{baseline-,}benchmark-{24,26}.json` |

RED showed the live original disposer missing, the native own-`undefined` constructor Promise misread via its own `then`, malformed direct `then` accessors invoked (one inherited callable even produced an attachment), late fulfillment and late-pack binding cleanup missing, and mismatched metadata views denying an otherwise valid placement. The late-rejection test already passed and remains a guard. Final TAP summaries have no failures, skips, cancellations or todos. `node --check` on both changed files passed on both Nodes. All four benchmark JSONs are byte-identical, 9,165 bytes each, matching frozen SHA-256 `145cb60460c6539c8f4e499f0e8f609eb92e1132acbd8f0335eef31b3c47286e`. Review was inline only; no independent/subagent review was performed.

## Caller boundary and work still gated

- A future caller can use `new AnatomyController({ createRenderer: attachment => createQualifiedPlacementSurface(attachment, options) })`. `options` carries the same explicit `{ enabled: true, mode: 'anatomy', style: 'solid', opacity: 1, layers }` used by the controller, exact `mappings`, `scene: { origin, fetch, manifest, reviewedAssets, createThree }`, synchronous `readViewport`/`subjectCountFor`, `head: { fit, jaw, authoredPoseFor }` and `hand: { rigs, handsFor }`. Pass the exact controller attachment and keep authored inputs stable within it. Loss is represented by absence. A newly selected, unloaded layer requires a new attachment; draws never acquire it.
- **No verified live association or raw pose conversion.** T05 stamps and the full-batch T16 wrist/handedness gate are necessary conditions, not proof that a particular live face/hand belongs to Motion's body or that only one person is present. The provider's `poseFor`/`handsFor` are raw candidates (`optional-vision-owner.mjs:177–182`); `face-tracker.mjs:13–40` preserves unqualified SDK matrix order. Before enabling, a caller needs the exact shared capture and verified same-subject/unique-subject evidence, plus reviewed SDK order, direction, axes, handedness, units and detector-to-lease registration before deriving any head matrix. The adapter accepts independently authored head evidence only (`authored-row-major-x-right-y-up-z-toward-viewer`); no transpose, raw world placement, inferred hand depth, gaze, or clinical claim. Tested association and calibration use synthetic references, not a consented device run.
- **No material substitution or live assets.** The scene accepts only `{ id, matrix }` and has no material/mask lease setter. The adapter preserves the reviewed decoded appearance for opaque-solid intent; X-ray, split, whole/reveal overrides, manual/fingertip masks and opacity overrides are unavailable here. Those require a separately qualified material-ownership path and live controls, not a fallback to solid. The empty manifest still needs independent asset/rig admission and real-device review. No T11–T21 task states were updated; nothing was enabled, integrated into startup or published.
