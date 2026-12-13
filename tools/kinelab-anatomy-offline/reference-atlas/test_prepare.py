"""Meaningful source-preservation and admission checks for the real atlas pack."""
import importlib.util
import io
import json
import math
from pathlib import Path
import shutil
import struct
import subprocess
import sys
import tempfile
import unittest
import zipfile

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("prepare_atlas", HERE / "prepare.py")
prepare = importlib.util.module_from_spec(spec)
spec.loader.exec_module(prepare)


def glb_data(raw):
    magic, version, length = struct.unpack_from("<III", raw)
    assert (magic, version, length) == (0x46546C67, 2, len(raw))
    count, kind = struct.unpack_from("<II", raw, 12)
    assert kind == 0x4E4F534A
    doc = json.loads(raw[20:20 + count])
    bin_size, bin_kind = struct.unpack_from("<II", raw, 20 + count)
    assert bin_kind == 0x004E4942
    binary = raw[28 + count:]
    assert len(binary) == bin_size
    return doc, binary


class AtlasCommands(unittest.TestCase):
    def test_review_inputs_stay_in_workspace(self):
        with tempfile.TemporaryDirectory() as folder:
            workspace = Path(folder)
            shutil.copytree(HERE / "input", workspace / "source-review")
            subprocess.run([sys.executable, str(HERE / "prepare.py"), "--review"],
                           cwd=workspace, check=True, capture_output=True)
            report = json.loads((workspace / "prepared" / "asset-metadata.json").read_bytes())
            self.assertEqual(len(report["assets"]), 32)
            self.assertEqual(report["converterSha256"], prepare.sha256((HERE / "prepare.py").read_bytes()))
            result = subprocess.run([sys.executable, str(HERE / "fetch_source.py"), "--archive"],
                                    cwd=workspace, capture_output=True)
            self.assertIn(b"Source lock already exists", result.stderr)


class ActualSourcePreservation(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory()
        cls.out = Path(cls.temp.name) / "output"
        cls.report = prepare.prepare(HERE / "input", cls.out)
        cls.meshes = zipfile.ZipFile(HERE / "input/source-meshes.zip")

    @classmethod
    def tearDownClass(cls):
        cls.meshes.close()
        cls.temp.cleanup()

    def test_generated_metadata_matches_the_release_inventory(self):
        inventory = json.loads((HERE / "runtime-files.json").read_bytes())
        pin = next(row for row in inventory["files"] if row["path"].endswith("/asset-metadata.json"))
        generated = (self.out / "asset-metadata.json").read_bytes()
        self.assertEqual(prepare.sha256(generated), pin["sha256"])
        self.assertEqual(len(generated), pin["bytes"])
        self.assertEqual(generated, (prepare.DEFAULT_OUTPUT / "asset-metadata.json").read_bytes())

    def test_real_structures_have_matching_source_ids_units_side_and_geometry(self):
        self.assertEqual(len(self.report["assets"]), 32)
        self.assertEqual({r["id"] for r in self.report["regions"]},
                         {"left-elbow", "right-elbow", "left-knee", "right-knee"})
        for asset in self.report["assets"]:
            with self.subTest(asset=asset["id"]):
                obj = self.meshes.read(asset["sourceElementId"] + ".obj")
                source, triangles, _ = prepare.parse_obj(obj, asset["sourceElementId"], asset["conceptId"])
                raw = (self.out / (asset["id"] + ".glb")).read_bytes()
                self.assertEqual(prepare.sha256(raw), asset["sha256"])
                self.assertEqual(len(raw), asset["bytes"])
                doc, binary = glb_data(raw)
                accessor = doc["accessors"][0]
                start = doc["bufferViews"][accessor["bufferView"]]["byteOffset"]
                observed = list(struct.iter_unpack("<3f", binary[start:start + len(source) * 12]))
                self.assertEqual(len(source), accessor["count"])
                self.assertEqual(len(triangles), asset["triangles"])
                for actual, original in zip(observed, source):
                    self.assertLess(math.dist(actual, prepare.transformed(original)), 5e-7)
                indices = doc["accessors"][2]
                view = doc["bufferViews"][indices["bufferView"]]
                code = "H" if indices["componentType"] == 5123 else "I"
                index_values = [v[0] for v in struct.iter_unpack("<" + code,
                                binary[view["byteOffset"]:view["byteOffset"] + view["byteLength"]])]
                self.assertEqual(index_values, [i for t in triangles for i in t])
                self.assertTrue(all(v[0] > 0 for v in observed) if asset["side"] == "left"
                                else all(v[0] < 0 for v in observed))
                self.assertIsNone(asset["liveJointFrame"])

    def test_glbs_are_self_contained_without_extensions_and_with_bounded_draw_cost(self):
        for asset in self.report["assets"]:
            with self.subTest(asset=asset["id"]):
                doc, _ = glb_data((self.out / (asset["id"] + ".glb")).read_bytes())
                pending = [doc]
                while pending:
                    item = pending.pop()
                    if isinstance(item, dict):
                        self.assertFalse(set(item) & {"uri", "extensions", "extensionsUsed", "extensionsRequired"})
                        pending.extend(item.values())
                    elif isinstance(item, list):
                        pending.extend(item)
                self.assertEqual(len(doc["meshes"]), 1)
                self.assertEqual(len(doc["meshes"][0]["primitives"]), 1)
                self.assertLessEqual(asset["bytes"], prepare.MAX_GLB_BYTES)
        for region in self.report["regions"]:
            self.assertEqual(len(region["assetIds"]), 8)
            self.assertLessEqual(region["bytes"], 5 * 1024 * 1024)

    def test_regeneration_is_byte_identical(self):
        second = Path(self.temp.name) / "second"
        result = prepare.prepare(HERE / "input", second)
        self.assertEqual(self.report, result)
        for asset in self.report["assets"]:
            name = asset["id"] + ".glb"
            self.assertEqual((self.out / name).read_bytes(), (second / name).read_bytes())

    def test_tampered_source_package_is_rejected(self):
        altered = Path(self.temp.name) / "altered"
        shutil.copytree(HERE / "input", altered)
        with (altered / "source-meshes.zip").open("ab") as file:
            file.write(b"unreviewed bytes")
        with self.assertRaisesRegex(ValueError, "source lock"):
            prepare.prepare(altered, Path(self.temp.name) / "rejected")

    def test_wrong_source_identity_or_units_are_rejected(self):
        asset = self.report["assets"][0]
        raw = self.meshes.read(asset["sourceElementId"] + ".obj")
        with self.assertRaisesRegex(ValueError, "identity"):
            prepare.parse_obj(raw, "FJ-invented", asset["conceptId"])
        with self.assertRaisesRegex(ValueError, "concept"):
            prepare.parse_obj(raw, asset["sourceElementId"], "FMA-invented")
        with self.assertRaisesRegex(ValueError, "millimetre"):
            prepare.parse_obj(raw.replace(b"Bounds(mm)", b"Bounds(?)"), asset["sourceElementId"], asset["conceptId"])

    def test_edited_anatomical_label_table_is_rejected(self):
        altered = Path(self.temp.name) / "altered-labels"
        shutil.copytree(HERE / "input", altered)
        file = altered / "catalogue.tsv"
        file.write_text(file.read_text().replace("humerus", "invented-label"))
        with self.assertRaisesRegex(ValueError, "source table"):
            prepare.prepare(altered, Path(self.temp.name) / "rejected-labels")


if __name__ == "__main__":
    unittest.main()
