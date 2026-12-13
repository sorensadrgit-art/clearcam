import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


class VisionLock(unittest.TestCase):
    def test_ci_tracks_runtime_pins(self):
        lines = (ROOT / "requirements.txt").read_text().splitlines()
        lock = (ROOT / ".github/requirements-vision-ci.txt").read_text().splitlines()
        pins = [line.split()[0] for line in lock if line and not line.startswith("#")]
        self.assertCountEqual(pins, lines[1:])
        workflow = (ROOT / ".github/workflows/ci.yml").read_text()
        self.assertIn("ref: " + lines[0].split("@")[-1], workflow)
        self.assertIn("--only-binary :all: --require-hashes -r .github/requirements-vision-ci.txt", workflow)


if __name__ == "__main__":
    unittest.main()
