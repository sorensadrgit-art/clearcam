# BodyParts3D reference atlas implementation

Date: 2026-12-13. Implementation branch: `feat/kinelab-reference-atlas`.

## Purpose and release boundary

This implements the BodyParts3D reference-layer recommendation in the anatomy
research plan. It adds a source-attributed, camera-free elbow/knee viewer to the
existing Anatomy Study surface. The live motion engine remains the authority for
landmarks, current/target angles, repetition decisions and exported measurements.

The implementation is a development candidate. Engineering/source checks do not
constitute anatomical-expert, educator or clinical approval. The formal holds in
`RELEASE-HOLD-STATUS.md` remain in effect for their respective capabilities. The
new `referenceAtlas` capability admits only the named, byte-pinned regional pack
on the existing authorized development/preview surface. It does not admit other
meshes, educational lessons, patient registration, face/hand features or recording.

No deployment, DNS, server, database, schema or user-data change is included.
The Cloudflare project is configured for direct uploads; this feature branch and
the CI workflow do not deploy it. Railway, Supabase and Render are outside the
change set.

## Research decision and original sources

BodyParts3D is the selected anatomical reference source because its original
publication, source catalogue, downloadable geometry and current redistribution
grant can be traced together. This is an integration decision based on evidence,
not a claim that a published benchmark proves it the universally most accurate
atlas. A detailed atlas does not improve monocular measurement accuracy by itself.

- Original publication: Mitsuhashi et al., *BodyParts3D: 3D structure database for
  anatomical concepts*, Nucleic Acids Research, DOI
  [10.1093/nar/gkn613](https://doi.org/10.1093/nar/gkn613).
- [Official release description and catalogue](https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/README_e.html).
- [Original 4.0 ISA `obj_99` geometry archive](https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/isa_BP3D_4.0_obj_99.zip).
- [Current distributor's CC BY 4.0 grant](https://dbarchive.biosciencedbc.jp/en/bodyparts3d/lic.html).
- [Publisher clarification of stale OBJ licence headers](https://dbarchive.biosciencedbc.jp/update_histories/180).
- [MediaPipe landmark and coordinate definitions](https://ai.google.dev/edge/mediapipe/solutions/vision/pose_landmarker).

The current grant is retained as evidence in the offline `licence-review.json`;
original headers are preserved in the selected source archive. Dataset geometry
version is **4.0**, not the date of its later licence clarification. No commercial
vendor entitlement, Z-Anatomy addition or copied third-party lesson is assumed.

## What is implemented

1. **Actual source anatomy:** 32 bones/muscle components, organized as left/right
   elbow and left/right knee, with original FMA, representation and element IDs.
2. **A dedicated reference viewer:** joint/side selection, bones/muscles layers,
   structure selection and isolation, drag/keyboard rotation, zoom and reset.
   Source labels and attribution remain readable when 3D rendering is unavailable.
3. **On-demand loading:** opening Study alone does not fetch GLBs or Three.js.
   The user explicitly opens Reference anatomy. Study's existing camera-stop
   barrier, cancellation and Return to Motion behavior remain authoritative.
4. **Local, pinned rendering:** Three r160, GLTFLoader and their local dependency,
   with MIT attribution and exact vendor hashes. There is no unpinned runtime CDN
   import. Lighting makes the untextured source geometry visible.
5. **Strict asset admission:** independent literal review pins, exact lengths and
   SHA-256 hashes, a self-contained extension-free GLB contract, and explicit
   runtime build paths. Raw source/tooling stays outside the web artifact.
6. **Failure recovery:** a retry action for interrupted loading, text/source
   fallback, bounded region loading, close/load cancellation, resource disposal
   and graphics-context recovery. Static Study redraws on input or resize.
7. **An optional live-adapter foundation:** explicit observed/held/predicted/
   rejected/missing evidence, frame/session matching, side-preserving presentation,
   conservative image-plane alignment and existing optional-work budgeting.

The real pack's `REFERENCE_ATLAS_LIVE_BINDINGS` is deliberately empty. BodyParts3D
does not supply the reviewed functional joint frames needed by this adapter.
The camera overlay is therefore not enabled for these assets. Source mesh bounds
are for fitting the reference viewport, not for inventing anatomical pivots.
Muscles remain static source geometry; no activation, force or deformation model
is implied. No reference atlas value sets a patient's exercise target.

## Asset conversion and measured engineering limits

All original vertices and triangle indices are preserved, with no further
decimation. The publisher's selected `obj_99` source already represents reduced
geometry. Normals and display materials are generated for rendering only.

Every selected original OBJ explicitly declares millimetres. Conversion is:

```text
[x, y, z] -> [x, z, -y] / 1000
```

This yields a Y-up metre frame while preserving the common source origin. Source
left remains positive X and right remains negative X. Region fitting is a
presentation transform. There is no patient registration or measurement scaling.

| Region | Structures | GLB bytes | Triangles | Geometry buffer bytes |
|---|---:|---:|---:|---:|
| Left elbow | 8 | 311,084 | 13,608 | 300,552 |
| Right elbow | 8 | 315,744 | 13,598 | 305,172 |
| Left knee | 8 | 534,544 | 26,528 | 524,088 |
| Right knee | 8 | 532,644 | 26,412 | 522,144 |
| Total | 32 | 1,694,016 | 80,146 | 1,651,956 |

The exact-release audit enforces at most eight structures, 27,000 triangles,
550,000 transferred GLB bytes and 550,000 geometry buffer bytes per region.
These are audited pack limits, not general claims about GPU memory. Rendering
adds vendor code, objects, framebuffer/driver allocations and other overhead.
The viewer caps DPR at 1.5; physical Windows performance still needs profiling.

The maximum float32 conversion rounding is approximately `5.999e-8 m`. That
describes preservation of supplied coordinates, **not anatomical accuracy**.
Some original reduced-muscle headers disagree with their own vertices by up to
0.5065 mm; the converter records that discrepancy without moving geometry.

The entire pack is about 1.7 MB of GLBs. Runtime provenance/credits add about
81 KB. The local Three dependency set is about 1.41 MB before HTTP compression.
Only one selected region is loaded at a time, with at most two concurrent asset
requests. No inference service, native OpenSim solver or new paid backend is
introduced. Hosting bills and actual device frame time have not been benchmarked.

## Integration map

| Files | Responsibility |
|---|---|
| `tools/kinelab-anatomy-offline/reference-atlas/` | Exact selected source inputs, source locks, licence evidence, deterministic conversion and source-preservation tests. |
| `tools/kinelab-anatomy-offline/reference-atlas/pack/assets/anatomy/bodyparts3d-4-0/`, served as `assets/anatomy/bodyparts3d-4-0/` by the local development server and the cloud-preview build only | 32 GLBs, metadata and attribution. The hyphenated folder respects the existing loader grammar. |
| `reference-atlas-release.mjs`, `reference-atlas-pins.mjs` | Immutable manifest, separate reviewed pins, source region map, exact pack limits and empty live-binding inventory. |
| `reference-atlas-panel.mjs`, `reference-atlas-scene.mjs`, `reference-three-binding.mjs`, `vendor/three-r160/` | On-demand camera-free UI, display transforms, lights and qualified local decoder. |
| `dev-study-panel.mjs`, `dev-study-panel.css` | Existing Study entry, retry/close lifecycle and responsive presentation. |
| `capability-gate.mjs` | Exact-pack development admission; all unrelated holds remain. |
| `reference-retarget.mjs`, `reference-live-surface.mjs` | Dormant, opt-in mapping infrastructure. Requires future authored bindings and evidence integration. |
| `tools/kinelab-cloud-preview/build.sh` | Verify and package only the committed paths in `runtime-files.json`. No deployment action. |
| Focused tests and `.github/workflows/ci.yml` | Source preservation, loader admission, DOM/lifecycle, geometry, real browser rendering and reproducible builds. |

No functional changes to `app.mjs`, camera framing/exposure, pose inference,
precision gates, angle conventions, settings or session serialization are needed
for the reference phase. The frozen biomechanics benchmark is retained as a
measurement-regression check.

## Verification record

The first complete hosted qualification passed on runtime commit
[`b44ef0b9`](https://github.com/sorensadrgit-art/clearcam/commit/b44ef0b9f57abc9c8b2bb7c1c544b40d8feaef4d),
[CI run 49127400526](https://github.com/sorensadrgit-art/clearcam/actions/runs/49127400526).
All four jobs passed: Node 24, Node 26, Python and Chromium.

| Verification | Result |
|---|---|
| Motion JavaScript suite | 1,692 tests passed on both Node versions. |
| Offline anatomy and PR0 JavaScript | 261 tests passed on both Node versions. |
| Real-source conversion | Six tests passed locally and in hosted Python. |
| Build/deployment policy | Nine tests passed; no deployment executed. |
| Reproducible preview build | Two builds produced identical manifests, 205 files each. |
| Hosted Chromium | 152 tests passed across ten suites, with no skips. |
| Atlas-specific browser tests | Five passed: rendered pixels/rotation, region/side/reflow/disposal, altered asset rejection, no-WebGL fallback, graphics loss/recovery. |
| Full application integration | Study opens the actual atlas on demand and returns without restarting the camera. |

Chromium version in that run: `160.0.8195.19`. The first browser run exposed an
ambiguous programmatic name on the joint/side selects. The controls now explicitly
reference their short label spans; exact accessible-name assertions pass.

The frozen biomechanics output remains exactly 9,165 bytes with SHA-256
`145cb60460c6539c8f4e499f0e8f609eb92e1132acbd8f0335eef31b3c47286e`.
The local browser host prohibited process socket creation; its launch attempts
executed **zero** tests. Browser evidence comes from the hosted run above.

[Desktop screenshot from the passing real-geometry test](qa/reference-atlas-desktop.png).
This is the source-atlas component in an isolated browser fixture, not a physical
camera recording or a deployed-site screenshot. Model attribution:
BodyParts3D, © The Database Center for Life Science licensed under CC Attribution
4.0 International. KineLab supplies the viewer/UI and conversion described above.

Visual review of the initial 320px screenshot led to a taller phone viewport.
At narrow widths the canvas now uses a 3:4 aspect ratio with an 18rem minimum
height. The browser regression requires at least 280px of displayed canvas and
at least 220 CSS pixels of actual opaque model height, while retaining the
no-horizontal-overflow assertion. Subsequent results are recorded in the
[feature branch's CI history](https://github.com/sorensadrgit-art/clearcam/actions?query=branch%3Afeat%2Fkinelab-reference-atlas).

Commands used for reproducible engineering checks:

```sh
node --test apps/kinelab-motion/tests/*.test.mjs
python -m unittest discover -s tools/kinelab-anatomy-offline/reference-atlas -p 'test_prepare.py' -v
node --unhandled-rejections=strict apps/kinelab-motion/bench/accuracy-bench.mjs --json
node --test tools/kinelab-cloud-preview/*.test.mjs
python -m unittest apps/kinelab-motion/tests/test_reference_atlas_browser.py -v
python -m unittest apps/kinelab-motion/tests/test_anatomy_study_release_browser.py -v
```

The build intentionally packages committed HEAD bytes, so build tests must run
after the candidate files are committed. CI also compares two complete builds.

## Remaining qualification and clinical limitations

- A qualified anatomical reviewer must assess selected identities, geometric
  relationships, coverage and any future functional descriptions or teaching
  material. Source preservation is not the same as anatomical validation.
- Real webcam testing must cover lighting, home-distance framing, temporary
  occlusion, joint exit/re-entry, inference latency and memory on the intended
  Windows CPU/GPU/browser. This atlas does not claim to fix measurement bias.
- Patient-aligned illustration requires reviewed joint frames, calibrated
  coordinate conventions and explicit raw observation provenance from the live
  producer. Held/predicted landmarks must not generate measured progress.
- Clinical ROM claims need an appropriate reference method, prespecified movement
  protocols and acceptance thresholds, bias/error/limits-of-agreement analysis,
  repeatability and failure reporting. A disclaimer does not establish validity
  or a regulatory exemption; see the [FDA's function-specific guidance](https://www.fda.gov/medical-devices/device-software-functions-including-mobile-medical-applications/examples-software-functions-are-not-medical-devices).

Patient-facing meaning: generic anatomical reference, not imaged internal anatomy.
Camera movement angles remain estimates; highlighted muscles do not indicate
measured activation, force or injury. Clinical decisions require appropriate
assessment and clinician judgment.
