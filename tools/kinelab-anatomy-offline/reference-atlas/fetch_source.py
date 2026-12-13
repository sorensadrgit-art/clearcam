#!/usr/bin/env python3
"""Fetch a pinned, redistributable BodyParts3D subset, without a full archive download.

Uses HTTP byte ranges and ZIP CRCs, then records per-source-file SHA-256. This is
source acquisition, not anatomical or clinical approval. Only official archive
URLs are used; no model, credential or user data is sent to a service.
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import io
import json
from pathlib import Path
import struct
from urllib.request import Request, urlopen
import zipfile
import zlib

BASE = "https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/"
ARCHIVE = "isa_BP3D_4.0_obj_99.zip"
HERE = Path(__file__).resolve().parent


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def request(url: str, interval: str | None = None) -> tuple[bytes, dict]:
    headers = {"Range": interval} if interval else {}
    with urlopen(Request(url, headers=headers), timeout=90) as response:
        if interval and response.status != 206:
            raise ValueError("Server must honor byte ranges; refusing whole-archive fallback")
        raw = response.read()
        return raw, dict(response.headers)


def central_directory(tail: bytes, archive_url: str) -> dict[str, dict]:
    end = tail.rfind(b"PK\x05\x06")
    if end < 0 or end + 22 > len(tail):
        raise ValueError("Missing ZIP end record")
    fields = struct.unpack_from("<4s4H2IH", tail, end)
    _, disk, cd_disk, disk_count, total_count, cd_bytes, cd_offset, comment = fields
    if disk or cd_disk or disk_count != total_count or end + 22 + comment != len(tail):
        raise ValueError("Unsupported multipart/ZIP64 archive")
    central, _ = request(archive_url, f"bytes={cd_offset}-{cd_offset + cd_bytes - 1}")
    rows: dict[str, dict] = {}
    offset = 0
    while offset < len(central):
        h = struct.unpack_from("<4s6H3I5H2I", central, offset)
        if h[0] != b"PK\x01\x02":
            raise ValueError("Invalid central directory signature")
        name_len, extra_len, comment_len = h[10:13]
        name = central[offset + 46:offset + 46 + name_len].decode("utf-8")
        if name in rows:
            raise ValueError("Duplicate archive filename")
        rows[name] = {"flags": h[3], "method": h[4], "crc32": h[7],
                      "compressedBytes": h[8], "bytes": h[9], "offset": h[16]}
        offset += 46 + name_len + extra_len + comment_len
    if len(rows) != total_count:
        raise ValueError("Central directory entry count differs")
    return rows


def fetch_entry(url: str, name: str, entry: dict) -> bytes:
    if entry["flags"] & 1 or entry["method"] not in (0, 8) or entry["bytes"] > 16 * 1024 * 1024:
        raise ValueError("Unsupported or oversized source entry")
    offset = entry["offset"]
    header, _ = request(url, f"bytes={offset}-{offset + 29}")
    h = struct.unpack("<4s5H3I2H", header)
    if h[0] != b"PK\x03\x04":
        raise ValueError("Invalid local header")
    variable, _ = request(url, f"bytes={offset + 30}-{offset + 29 + h[9] + h[10] + entry['compressedBytes']}")
    if variable[:h[9]].decode("utf-8") != name:
        raise ValueError("Local filename differs from directory")
    compressed = variable[h[9] + h[10]:]
    raw = zlib.decompress(compressed, -15) if entry["method"] == 8 else compressed
    if len(raw) != entry["bytes"] or zlib.crc32(raw) & 0xFFFFFFFF != entry["crc32"]:
        raise ValueError("Source entry size or CRC mismatch")
    return raw


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--metadata-cache", action="store_true",
                        help="Read the original metadata from the current working directory")
    parser.add_argument("--archive", action="store_true",
                        help="Use the official complete ISA ZIP in the current working directory")
    args = parser.parse_args()
    output = Path.cwd() / "source-review"
    if (output / "source-lock.json").exists():
        raise SystemExit("Source lock already exists; use a new output directory for refresh review")
    output.mkdir()
    selection = json.loads((HERE / "selection.json").read_text())
    concepts = {s["conceptId"] for s in selection["structures"]}
    sources: dict[str, dict] = {}
    texts: dict[str, bytes] = {}
    for name in ("isa_parts_list_e.txt", "isa_element_parts.txt"):
        cached = Path.cwd() / name if args.metadata_cache else None
        raw = cached.read_bytes() if cached and cached.exists() else request(BASE + name)[0]
        texts[name] = raw
        sources[name] = {"url": BASE + name, "sha256": sha256(raw), "bytes": len(raw)}
    catalogue = list(csv.DictReader(io.StringIO(texts["isa_parts_list_e.txt"].decode()), delimiter="\t"))
    elements = list(csv.DictReader(io.StringIO(texts["isa_element_parts.txt"].decode()), delimiter="\t"))
    selected_catalogue = [r for r in catalogue if r["concept id"] in concepts]
    selected_elements = [r for r in elements if r["concept id"] in concepts]
    if {r["concept id"] for r in selected_catalogue} != concepts or {r["concept id"] for r in selected_elements} != concepts:
        raise ValueError("Selection references missing source concepts")
    element_ids = sorted({r["element file id"] for r in selected_elements})
    local_path = Path.cwd() / ARCHIVE
    local_archive = zipfile.ZipFile(local_path) if args.archive else None
    if local_archive:
        entries = {info.filename: {"crc32": info.CRC} for info in local_archive.infolist()}
        archive_bytes = local_path.stat().st_size
        archive_hash = sha256(local_path.read_bytes())
    else:
        tail, headers = request(BASE + ARCHIVE, "bytes=-131072")
        entries = central_directory(tail, BASE + ARCHIVE)
        archive_bytes = int(headers.get("Content-Range", headers.get("content-range", "")).rsplit("/", 1)[-1])
        archive_hash = None
    raw_meshes = {}
    meshes = []
    for number, element in enumerate(element_ids, 1):
        names = [n for n in entries if n.rsplit("/", 1)[-1] == element + ".obj"]
        if len(names) != 1:
            raise ValueError(f"Expected one source mesh for {element}, got {names}")
        name = names[0]
        raw = local_archive.read(name) if local_archive else fetch_entry(BASE + ARCHIVE, name, entries[name])
        raw_meshes[element + ".obj"] = raw
        meshes.append({"elementId": element, "archivePath": name,
                       "sha256": sha256(raw), "bytes": len(raw), "crc32": entries[name]["crc32"]})
        print(f"Fetched {number}/{len(element_ids)}: {element} ({len(raw)} bytes)", flush=True)
    if local_archive:
        local_archive.close()
    archive_path = output / "source-meshes.zip"
    with zipfile.ZipFile(archive_path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as selected:
        for name, raw in sorted(raw_meshes.items()):
            info = zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o100644 << 16
            selected.writestr(info, raw)
    for name, rows, keys in (("catalogue.tsv", selected_catalogue, ["concept id", "representation id", "en"]),
                              ("elements.tsv", selected_elements, ["concept id", "name", "element file id"])):
        with (output / name).open("w", encoding="utf-8", newline="") as file:
            writer = csv.DictWriter(file, keys, delimiter="\t", lineterminator="\n")
            writer.writeheader(); writer.writerows(sorted(rows, key=lambda r: tuple(r.values())))
    lock = {"version": 1, "dataset": "BodyParts3D", "release": "4.0", "sourceArchiveUrl": BASE + ARCHIVE,
            "sourceArchiveBytes": archive_bytes,
            "sourceArchiveHash": archive_hash,
            "acquisition": ("Official complete ZIP verified and hashed; selected source entry CRCs and SHA-256 verified." if local_archive else
                            "Official ZIP byte ranges; local/central names, decompressed length and CRC verified. Per-source-mesh SHA-256 pinned. Whole archive not retained or hashed."),
            "selectionSha256": sha256((HERE / "selection.json").read_bytes()),
            "metadataSources": sources, "meshes": meshes,
            "subsetFiles": {name: {"sha256": sha256((output / name).read_bytes()), "bytes": (output / name).stat().st_size}
                            for name in ("catalogue.tsv", "elements.tsv")},
            "subsetArchiveSha256": sha256(archive_path.read_bytes()),
            "subsetArchiveBytes": archive_path.stat().st_size}
    (output / "source-lock.json").write_text(json.dumps(lock, indent=2, sort_keys=True) + "\n")
    print(f"Wrote {len(meshes)} exact source meshes to {archive_path}")


if __name__ == "__main__":
    main()
