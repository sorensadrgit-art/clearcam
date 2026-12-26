# BodyParts3D reference asset preparation

This directory contains the reproducible, offline source preparation for the
KineLab elbow/knee reference pack. It is engineering tooling and must not be
served by the Cloudflare preview build.

## Inputs and rights

`selection.json` declares the 32 chosen FMA concepts. The official ISA catalogue
and element mapping establish one original mesh per selected concept. Exact
selected OBJ bytes, including their original headers, are redistributed in
`input/source-meshes.zip`. Selected source catalogue rows and their hashes are
included. `input/source-lock.json` records the complete official source archive
SHA-256, original per-element hashes, selected archive hash and source table
hashes. It does not certify clinical suitability.

The input and derived asset data use the original distributor's CC BY 4.0 grant.
`licence-review.json` records the original grant and publisher clarification URLs
and the retrieved-document hashes. The files do not include Z-Anatomy additions,
commercial assets or third-party educational descriptions. The required source
attribution is in the runtime pack's `CREDITS.md` and must accompany distribution.

Official source archive:
https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/isa_BP3D_4.0_obj_99.zip

Verified complete archive: 142,717,267 bytes;
SHA-256 `ac7d9ab0b3d75b4c75445f0f39e3782f309bbb321d2191f449773107ae504793`.

## Reproduce the released assets

From the repository root, with Python 3.10 or later (standard library only):

```sh
python tools/kinelab-anatomy-offline/reference-atlas/prepare.py
python -m unittest discover -s tools/kinelab-anatomy-offline/reference-atlas -p 'test_prepare.py' -v
```

The default output is `pack/assets/anatomy/bodyparts3d-4-0/` in this folder, outside
`apps/kinelab-motion`, because static hosts publish everything in that one. `serve.py
--anatomy-dev` and the cloud-preview build read it from here. The hyphenated runtime path
is intentional: the existing asset loader accepts slug segments, not dots.
The scientific dataset release remains **4.0**.

The generator writes exactly the selected GLBs and `asset-metadata.json`; it
preserves the checked-in `CREDITS.md`. Runtime release and independent review
pins are maintained separately by the application. Generating new files does
not approve or enable them automatically.

## Refresh source evidence

Run in a fresh review workspace. Set ATLAS to the absolute path of this tools directory.
The fetcher creates source-review and refuses to overwrite a prior acquisition.
The converter creates prepared separately from the installed assets.

```sh
python "$ATLAS/fetch_source.py"
python "$ATLAS/prepare.py" --review
```

For an offline refresh, place isa_BP3D_4.0_obj_99.zip, isa_parts_list_e.txt
and isa_element_parts.txt in the workspace and run the fetcher with
`--archive --metadata-cache`. Without these switches the fetcher uses the
official metadata and ZIP byte ranges. The former path arguments have
been retired. Review source hashes, geometry and licensing before
changing any checked-in inputs or independent admission pins.

## Coordinate and geometry contract

- Every source OBJ explicitly states `Bounds(mm)`; the converter checks it.
- The rigid conversion is `[x, y, z] → [x, z, -y] / 1000`, keeping the source origin.
- Source-labelled left structures retain positive X; right structures negative X.
- Each GLB has one structure, mesh primitive and material. There are no external
  URIs, textures, glTF extensions, compression plugins, skeletal animations or IK.
- All source triangles and vertices are retained. New normals and simple display
  materials affect appearance only. No additional smoothing or decimation occurs.
- Every output is assigned `metersPerUnit: 1`; the region viewer supplies the
  centering/fit matrix using the reported common-frame bounds.
- No functional joint centres or clinical coordinate systems are invented.
  `liveJointFrame` is null for every asset. These assets are reference-only until
  a separately qualified anatomical registration is supplied.

Some source muscle headers differ slightly from their own supplied reduced-mesh
bounds. The largest observed discrepancy is **0.5065 mm**. The converter records
both header and actual vertex bounds, accepts only the reviewed discrepancy
range (up to 1 mm), and never changes the mesh to make the header agree. This is
an internal source consistency check, **not an anatomical error bound**.

## Verified engineering results

| Region | Structures | GLB bytes | Vertices | Triangles |
|---|---:|---:|---:|---:|
| Left elbow | 8 | 311,084 | 9,121 | 13,608 |
| Right elbow | 8 | 315,744 | 9,316 | 13,598 |
| Left knee | 8 | 534,544 | 15,205 | 26,528 |
| Right knee | 8 | 532,644 | 15,153 | 26,412 |
| Total | 32 | 1,694,016 | 48,795 | 80,146 |

Largest individual GLB: 136,860 bytes. Geometry buffer total: 1,651,956 bytes
(excluding runtime renderer/resource overhead). No degenerate source triangles
were found. Maximum source-to-float32 position rounding is approximately
`5.999e-8 m`; this says nothing about anatomical, camera or clinical accuracy.

Six tests verify real source identity/units/side, exact triangle retention,
position conversion, self-contained bounded GLBs, deterministic regeneration,
and rejection of modified source archives, label tables or source identities.

`qa/regional-source-preview.png` is an engineering visual comparison of the four
source-derived regions. It confirms gross placement and rendering readability;
it is not an anatomical-expert review, a screenshot of the application, or a
clinical validation result. Browser rendering and physical-camera performance
must be qualified separately.

## Review state

Public-licence and source/geometry engineering checks are recorded. Independent
anatomical-expert review, patient registration, muscle mechanics, clinical ROM
accuracy and clinical suitability are **not established**. The source coverage
is deliberately limited; muscle activation and force are not measured.
