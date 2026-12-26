#!/usr/bin/env python3
"""Deterministically convert reviewed BodyParts3D source triangles to GLB2.

Python standard library only. This converter preserves all source vertices and
triangles; it does not smooth, repair, decimate, fit a person or infer joint axes.
Source files explicitly declare millimetres. [x,y,z] becomes [x,z,-y]/1000, a
right-handed rigid rotation and unit conversion, retaining the source origin.
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import io
import json
import math
from pathlib import Path
import re
import struct
import zipfile

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[2]
# Not under apps/kinelab-motion: static hosts publish that folder, and this pack is held.
DEFAULT_OUTPUT = HERE / "pack/assets/anatomy/bodyparts3d-4-0"
ATTRIBUTION = "BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International"
LICENSE_URL = "https://dbarchive.biosciencedbc.jp/en/bodyparts3d/lic.html"
NOTICE_URL = "https://dbarchive.biosciencedbc.jp/update_histories/180"
MAX_GLB_BYTES = 5 * 1024 * 1024


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def bounds(points: list[tuple[float, float, float]]) -> dict:
    return {"min": [min(v[i] for v in points) for i in range(3)],
            "max": [max(v[i] for v in points) for i in range(3)]}


def transformed(point: tuple[float, float, float]) -> tuple[float, float, float]:
    x, y, z = point
    return x / 1000, z / 1000, -y / 1000


def parse_obj(raw: bytes, element_id: str, concept_id: str) -> tuple[list, list, dict]:
    text = raw.decode("utf-8")
    if not re.search(r"^#\s*File ID\s*:\s*" + re.escape(element_id) + r"\s*$", text, re.M):
        raise ValueError(f"Source file identity differs: {element_id}")
    if not re.search(r"^#\s*Concept ID\s*:\s*" + re.escape(concept_id) + r"\s*$", text, re.M):
        raise ValueError(f"Source concept differs: {concept_id}")
    if "# Bounds(mm):" not in text:
        raise ValueError("Source must explicitly declare millimetre bounds")
    vertices, triangles = [], []
    for line in text.splitlines():
        words = line.strip().split()
        if not words or words[0].startswith("#"):
            continue
        if words[0] == "v":
            if len(words) != 4:
                raise ValueError("Only 3D Cartesian source vertices are supported")
            v = tuple(float(x) for x in words[1:])
            if not all(math.isfinite(x) for x in v):
                raise ValueError("Non-finite source vertex")
            vertices.append(v)
        elif words[0] == "f":
            if len(words) != 4:
                raise ValueError("Only original triangular source faces are accepted")
            indices = []
            for item in words[1:]:
                index = int(item.split("/", 1)[0])
                if index == 0:
                    raise ValueError("OBJ indices must not be zero")
                index = index - 1 if index > 0 else len(vertices) + index
                if not 0 <= index < len(vertices):
                    raise ValueError("Source face index is out of bounds")
                indices.append(index)
            triangles.append(tuple(indices))
    if not vertices or not triangles:
        raise ValueError("Empty source geometry")
    declared = re.search(r"# Bounds\(mm\):\s*\(([^)]+)\)-\(([^)]+)\)", text)
    if not declared:
        raise ValueError("Missing source bounds")
    declared_bounds = {"min": list(map(float, declared[1].split(","))),
                       "max": list(map(float, declared[2].split(",")))}
    observed = bounds(vertices)
    discrepancy = max(abs(observed[k][i] - declared_bounds[k][i]) for k in ("min", "max") for i in range(3))
    # Some original muscle headers describe slightly different bounds from the
    # supplied reduced vertices (observed maximum in this pinned pack: 0.5065 mm).
    # Retain and report the discrepancy; never rescale or reshape geometry to
    # manufacture agreement with a header. A larger mismatch requires review.
    if discrepancy > 1.0:
        raise ValueError("Source header/vertex bounds differ by more than the reviewed 1 mm import tolerance")
    observed["declaredHeaderBounds"] = declared_bounds
    observed["maxHeaderDiscrepancyMillimetres"] = discrepancy
    return vertices, triangles, observed


def vertex_normals(vertices: list, triangles: list) -> tuple[list, int]:
    sums = [[0.0, 0.0, 0.0] for _ in vertices]
    degenerate = 0
    for a, b, c in triangles:
        p, q, r = vertices[a], vertices[b], vertices[c]
        u, v = [q[i] - p[i] for i in range(3)], [r[i] - p[i] for i in range(3)]
        n = (u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0])
        if math.hypot(*n) <= 1e-20:
            degenerate += 1
        for index in (a, b, c):
            for axis in range(3):
                sums[index][axis] += n[axis]
    normals = []
    for n in sums:
        length = math.hypot(*n)
        normals.append(tuple(value / length for value in n) if length > 1e-20 else (0.0, 1.0, 0.0))
    return normals, degenerate


def pad4(data: bytes, value: bytes = b"\0") -> bytes:
    return data + value * (-len(data) % 4)


def build_glb(asset: dict, vertices: list, triangles: list) -> tuple[bytes, dict]:
    positions = [transformed(v) for v in vertices]
    # All visible positions are the directly converted source positions, rounded
    # only to the float32 format required by the GLB POSITION accessor.
    positions = [struct.unpack("<3f", struct.pack("<3f", *p)) for p in positions]
    normals, degenerate = vertex_normals(positions, triangles)
    position_bytes = b"".join(struct.pack("<3f", *p) for p in positions)
    normal_bytes = b"".join(struct.pack("<3f", *n) for n in normals)
    index_code, component_type = ("H", 5123) if len(vertices) <= 65535 else ("I", 5125)
    indices = [i for triangle in triangles for i in triangle]
    index_bytes = struct.pack("<" + index_code * len(indices), *indices)
    bin_chunk = pad4(position_bytes) + pad4(normal_bytes) + pad4(index_bytes)
    mesh_bounds = bounds(positions)
    color = [0.91, 0.85, 0.69, 1.0] if asset["kind"] == "bone" else [0.76, 0.23, 0.31, 1.0]
    doc = {
        "asset": {"version": "2.0", "generator": "KineLab BodyParts3D reference converter 1",
                  "copyright": ATTRIBUTION},
        "scene": 0, "scenes": [{"nodes": [0]}],
        "nodes": [{"name": asset["id"], "mesh": 0,
                   "extras": {"conceptId": asset["conceptId"], "label": asset["title"],
                              "kind": asset["kind"], "side": asset["side"], "referenceOnly": True}}],
        "meshes": [{"name": asset["id"], "primitives": [{"attributes": {"POSITION": 0, "NORMAL": 1},
                                                            "indices": 2, "material": 0, "mode": 4}]}],
        "materials": [{"name": asset["kind"], "pbrMetallicRoughness": {"baseColorFactor": color,
                          "metallicFactor": 0.0, "roughnessFactor": 0.82}, "doubleSided": True}],
        "buffers": [{"byteLength": len(bin_chunk)}],
        "bufferViews": [{"buffer": 0, "byteOffset": 0, "byteLength": len(position_bytes), "target": 34962},
                        {"buffer": 0, "byteOffset": len(pad4(position_bytes)), "byteLength": len(normal_bytes), "target": 34962},
                        {"buffer": 0, "byteOffset": len(pad4(position_bytes)) + len(pad4(normal_bytes)),
                         "byteLength": len(index_bytes), "target": 34963}],
        "accessors": [{"bufferView": 0, "componentType": 5126, "count": len(vertices), "type": "VEC3", **mesh_bounds},
                      {"bufferView": 1, "componentType": 5126, "count": len(vertices), "type": "VEC3"},
                      {"bufferView": 2, "componentType": component_type, "count": len(indices), "type": "SCALAR"}],
    }
    json_chunk = pad4(json.dumps(doc, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False).encode(), b" ")
    total = 12 + 8 + len(json_chunk) + 8 + len(bin_chunk)
    glb = struct.pack("<3I", 0x46546C67, 2, total) + struct.pack("<2I", len(json_chunk), 0x4E4F534A) + json_chunk
    glb += struct.pack("<2I", len(bin_chunk), 0x004E4942) + bin_chunk
    if total > MAX_GLB_BYTES:
        raise ValueError("Asset exceeds the initial 5 MiB transfer budget")
    error = max(math.dist(p, transformed(v)) for p, v in zip(positions, vertices))
    if error > 5e-7:
        raise ValueError("Float32 conversion exceeds geometric preservation tolerance")
    qa = {"bounds": mesh_bounds, "vertices": len(vertices), "triangles": len(triangles),
          "degenerateTriangles": degenerate, "maxPositionRoundingErrorMetres": error,
          "decodedGeometryBytes": len(position_bytes) + len(normal_bytes) + len(index_bytes),
          "primitiveCount": 1, "materialCount": 1}
    return glb, qa


def prepare(source_dir: Path, output: Path, selection_path: Path = HERE / "selection.json") -> dict:
    selection_bytes = selection_path.read_bytes()
    selection = json.loads(selection_bytes)
    lock = json.loads((source_dir / "source-lock.json").read_text())
    if sha256(selection_bytes) != lock["selectionSha256"]:
        raise ValueError("Selection differs from the acquired source lock")
    archive_bytes = (source_dir / "source-meshes.zip").read_bytes()
    if sha256(archive_bytes) != lock["subsetArchiveSha256"]:
        raise ValueError("Subset archive differs from its source lock")
    for name in ("catalogue.tsv", "elements.tsv"):
        raw = (source_dir / name).read_bytes()
        pin = lock["subsetFiles"][name]
        if sha256(raw) != pin["sha256"] or len(raw) != pin["bytes"]:
            raise ValueError("Selected source table differs from its source lock")
    catalogue = {r["concept id"]: r for r in csv.DictReader(io.StringIO((source_dir / "catalogue.tsv").read_text(encoding="utf-8")), delimiter="\t")}
    elements = {}
    for row in csv.DictReader(io.StringIO((source_dir / "elements.tsv").read_text(encoding="utf-8")), delimiter="\t"):
        elements.setdefault(row["concept id"], []).append(row["element file id"])
    source_meshes = {row["elementId"]: row for row in lock["meshes"]}
    output.mkdir(parents=True, exist_ok=True)
    assets = []
    with zipfile.ZipFile(io.BytesIO(archive_bytes)) as archive:
        for selected in selection["structures"]:
            asset = dict(selected)
            concept = catalogue[asset["conceptId"]]
            ids = elements[asset["conceptId"]]
            # This reviewed first pack uses atomic one-element concepts. Do not
            # silently combine structures with ambiguous local/source identities.
            if len(ids) != 1:
                raise ValueError("First release requires exactly one verified element per structure")
            element = ids[0]
            raw = archive.read(element + ".obj")
            pin = source_meshes[element]
            if sha256(raw) != pin["sha256"] or len(raw) != pin["bytes"]:
                raise ValueError("Individual source mesh differs from its pinned bytes")
            asset.update(title=concept["en"], representationId=concept["representation id"], sourceElementId=element)
            vertices, triangles, original_bounds = parse_obj(raw, element, asset["conceptId"])
            glb, qa = build_glb(asset, vertices, triangles)
            if asset["side"] == "left" and qa["bounds"]["min"][0] <= 0 or asset["side"] == "right" and qa["bounds"]["max"][0] >= 0:
                raise ValueError("Source side label and common-frame laterality disagree")
            name = asset["id"] + ".glb"
            (output / name).write_bytes(glb)
            asset.update(path="assets/anatomy/bodyparts3d-4-0/" + name, sha256=sha256(glb), bytes=len(glb),
                         metersPerUnit=1, parent=None, lod=0,
                         source={"url": lock["sourceArchiveUrl"], "version": "4.0 (2013-06-19), ISA obj_99",
                                 "assetId": asset["conceptId"] + "/" + concept["representation id"] + "/" + element,
                                 "path": pin["archivePath"]},
                         license={"id": "CC-BY-4.0", "attribution": ATTRIBUTION,
                                  "changes": "Converted original OBJ triangles to self-contained GLB2; rotated to Y-up metres; generated normals and display materials. No added decimation or patient fitting."},
                         sourceSha256=pin["sha256"], sourceBytes=pin["bytes"], sourceBoundsMillimetres=original_bounds,
                         liveJointFrame=None, **qa)
            assets.append(asset)
    regions = []
    for id in ("left-elbow", "right-elbow", "left-knee", "right-knee"):
        chosen = [a for a in assets if a["region"] == id]
        regions.append({"id": id, "joint": id.split("-")[1], "side": id.split("-")[0],
                        "assetIds": [a["id"] for a in chosen],
                        "bounds": {"min": [min(a["bounds"]["min"][i] for a in chosen) for i in range(3)],
                                   "max": [max(a["bounds"]["max"][i] for a in chosen) for i in range(3)]},
                        "bytes": sum(a["bytes"] for a in chosen), "triangles": sum(a["triangles"] for a in chosen),
                        "vertices": sum(a["vertices"] for a in chosen),
                        "decodedGeometryBytes": sum(a["decodedGeometryBytes"] for a in chosen)})
    report = {"version": 1, "dataset": "BodyParts3D", "release": "4.0", "licenseUrl": LICENSE_URL,
              "licenseClarificationUrl": NOTICE_URL, "sourceLockSha256": sha256((source_dir / "source-lock.json").read_bytes()),
              "selectionSha256": sha256(selection_bytes), "converterSha256": sha256(Path(__file__).read_bytes()),
              "coordinates": {"sourceUnits": "millimetres, explicitly declared in every source OBJ Bounds(mm) header",
                              "sourceToViewer": "[x, y, z] -> [x, z, -y] / 1000", "outputUnits": "metres",
                              "origin": "Unchanged source origin; region centering is a renderer transform",
                              "laterality": "Source-labelled left remains +X and right remains -X; no new mirroring",
                              "jointFrames": "Not calibrated or supplied; live retargeting unavailable for this pack"},
              "review": {"engineering": "Source identity, licence evidence, hashes, side, bounds, topology and float32 conversion checked",
                         "anatomicalExpertReview": "pending", "clinicalValidation": "not performed",
                         "patientRegistration": "not performed", "originalPublisherReduction": "obj_99 archive retained without further decimation"},
              "regions": regions, "assets": assets}
    (output / "asset-metadata.json").write_text(json.dumps(report, indent=2, sort_keys=True, ensure_ascii=False, allow_nan=False) + "\n", encoding="utf-8", newline="\n")
    return report


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--review", action="store_true",
                        help="Use source-review and prepared in the current working directory")
    args = parser.parse_args()
    if args.review:
        source = Path.cwd() / "source-review"
        output = Path.cwd() / "prepared"
        if source.resolve() != source:
            parser.error("Expected a local source-review directory")
        output.mkdir()
        result = prepare(source, output)
    else:
        result = prepare(HERE / "input", DEFAULT_OUTPUT)
    print(json.dumps({"assets": len(result["assets"]), "bytes": sum(a["bytes"] for a in result["assets"]),
                      "regions": [{k: r[k] for k in ("id", "bytes", "vertices", "triangles")} for r in result["regions"]]}, indent=2))


if __name__ == "__main__":
    main()
