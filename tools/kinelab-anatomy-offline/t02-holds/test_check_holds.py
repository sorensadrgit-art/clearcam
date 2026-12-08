"""CLI checks for the local T02 snapshot and its in-memory negative controls."""

import subprocess
import sys
import unittest
from pathlib import Path

LANE = Path(__file__).resolve().parent


def run_checker(*args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, "-I", "-S", "-B", str(LANE / "check_holds.py"), *args],
        cwd=LANE,
        capture_output=True,
        encoding="utf-8",
        timeout=10,
    )


class HoldCheckTests(unittest.TestCase):
    def test_snapshot_preserves_holds_and_empty_manifest(self) -> None:
        result = run_checker()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("rows=23 unique_ids=23 holds=23", result.stdout)
        self.assertIn("manifest_version=1 manifest_assets=0", result.stdout)
        self.assertIn("original_source_id=0/23", result.stdout)
        self.assertIn("original_dataset_release=0/23", result.stdout)
        self.assertIn("per_mesh_sha256=0/23", result.stdout)
        self.assertIn("per_mesh_terms_attribution=not_in_csv_schema", result.stdout)

    def test_rejects_missing_candidate(self) -> None:
        result = run_checker("--negative-control", "missing-row")
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertIn("missing candidate IDs: hand_palm", result.stderr)

    def test_rejects_unexpected_manifest_entry(self) -> None:
        result = run_checker("--negative-control", "unexpected-manifest-entry")
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertIn("manifest assets must be empty (found 1)", result.stderr)


if __name__ == "__main__":
    unittest.main()
