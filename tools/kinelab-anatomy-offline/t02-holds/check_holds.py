"""Check the frozen T02 HOLD snapshot. This checker cannot admit assets."""

import argparse
import csv
import json
import sys
from collections import Counter
from pathlib import Path

INPUT = Path(__file__).resolve().parent / "input"
EXPECTED_IDS = tuple("""
eyes cerebrum hindbrain muscles cranium jaw skin
hand_b_10_11 hand_b_11_12 hand_b_13_14 hand_b_14_15 hand_b_15_16
hand_b_17_18 hand_b_18_19 hand_b_19_20 hand_b_1_2 hand_b_2_3 hand_b_3_4
hand_b_5_6 hand_b_6_7 hand_b_7_8 hand_b_9_10 hand_palm
""".split())
PACKAGE = {
    "upstream_repo": "Hashem-Al-Ghaili/xray-mirror",
    "upstream_commit": "ffc9ead78c09e2d63493645d001616285d968569",
    "source_file": "index.html",
    "source_git_blob": "7aeaa3644e51d97b50f92f78b4d312aee2b31828",
    "upstream_pack_license_claim": "CC BY-SA 2.1 Japan",
}
PER_MESH_FIELDS = ("original_source_id", "original_dataset_release", "per_mesh_sha256")
HEADER = (
    "embedded_mesh_name", "vertices_as_declared", "indices_as_declared",
    *PACKAGE, *PER_MESH_FIELDS, "redistribution_status",
)
HOLD = "HOLD: exact source mapping and output hash not reviewed"


def read_candidates(path: Path) -> list[dict[str, str]]:
    with path.open(encoding="utf-8", newline="") as stream:
        reader = csv.DictReader(stream, strict=True)
        if tuple(reader.fieldnames or ()) != HEADER:
            raise ValueError("candidate CSV header differs from the frozen schema")
        rows = []
        for row in reader:
            if None in row or None in row.values():
                raise ValueError(f"malformed candidate CSV row at line {reader.line_num}")
            rows.append(row)
    return rows


def unique_object(pairs: list[tuple[str, object]]) -> dict[str, object]:
    result: dict[str, object] = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f"duplicate manifest JSON key: {key!r}")
        result[key] = value
    return result


def check_snapshot(rows: list[dict[str, str]], manifest: object) -> None:
    ids = tuple(row["embedded_mesh_name"] for row in rows)
    counts = Counter(ids)
    missing = [name for name in EXPECTED_IDS if name not in counts]
    unexpected = sorted(counts.keys() - set(EXPECTED_IDS))
    duplicates = sorted(name for name, count in counts.items() if count > 1)
    issues = []
    for label, names in (
        ("missing candidate IDs", missing),
        ("unexpected candidate IDs", unexpected),
        ("duplicate candidate IDs", duplicates),
    ):
        if names:
            issues.append(f"{label}: {', '.join(names)}")
    if issues:
        raise ValueError("; ".join(issues))
    if ids != EXPECTED_IDS:
        raise ValueError("candidate ID order differs from the frozen snapshot")

    for row in rows:
        name = row["embedded_mesh_name"]
        if row["redistribution_status"] != HOLD:
            raise ValueError(f"{name}: exact HOLD status differs")
        for key, value in PACKAGE.items():
            if row[key] != value:
                raise ValueError(f"{name}: package handle or claim differs ({key})")
    populated = {field: sum(row[field] != "" for row in rows) for field in PER_MESH_FIELDS}
    if any(populated.values()):
        raise ValueError(f"per-mesh fields changed; manual re-audit required: {populated}")

    if not isinstance(manifest, dict) or manifest.keys() != {"version", "assets"}:
        raise ValueError("manifest must have exactly fields version and assets")
    version = manifest["version"]
    if type(version) is not int or version != 1:
        raise ValueError("manifest version must be integer 1")
    assets = manifest["assets"]
    if not isinstance(assets, list):
        raise ValueError("manifest assets must be a list")
    if assets:
        raise ValueError(f"manifest assets must be empty (found {len(assets)})")

    holds = sum(row["redistribution_status"] == HOLD for row in rows)
    print("PASS: frozen HOLD snapshot; no assets admitted")
    print(f"rows={len(rows)} unique_ids={len(counts)} holds={holds}")
    print(f"manifest_version={version} manifest_assets={len(assets)}")
    print("populated: " + " ".join(f"{k}={v}/{len(rows)}" for k, v in populated.items()))
    print("per_mesh_terms_attribution=not_in_csv_schema")
    print("upstream_package_only: " + "; ".join(f"{k}={v}" for k, v in PACKAGE.items()))


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--negative-control",
        choices=("missing-row", "unexpected-manifest-entry"),
        help="test an in-memory mutation; immutable files are never written",
    )
    control = parser.parse_args().negative_control
    try:
        rows = read_candidates(INPUT / "asset-candidates.csv")
        manifest = json.loads(
            (INPUT / "manifest.json").read_text(encoding="utf-8"),
            object_pairs_hook=unique_object,
        )
        if control == "missing-row":
            rows = [row for row in rows if row["embedded_mesh_name"] != "hand_palm"]
        elif control == "unexpected-manifest-entry" and isinstance(manifest, dict):
            if isinstance(manifest.get("assets"), list):
                manifest["assets"].append({"id": "synthetic-control-not-an-asset"})
        check_snapshot(rows, manifest)
    except (OSError, ValueError, csv.Error) as exc:
        prefix = f" ({control})" if control else ""
        print(f"FAIL{prefix}: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
