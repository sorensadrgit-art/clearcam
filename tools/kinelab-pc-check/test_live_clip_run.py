"""Checks for the parts of live_clip_run.py that need no browser.  python tools/kinelab-pc-check/test_live_clip_run.py"""
import hashlib
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import live_clip_run as lab  # noqa: E402


def run(knee=170.0, ms=3.0, created='2026-12-23T00:00:00Z'):
    frame = {'id': 0, 'mediaTimeSec': 0.0, 'angles': {'rightKnee': knee}, 'landmarks': [{'x': 0.5, 'y': 0.5, 'z': 0.0}],
             'inferenceMs': ms, 'analysisMs': ms}
    return {'createdAt': created, 'timing': {'meanMs': ms}, 'passes': [{'preset': 'adaptive', 'frames': [frame]}]}


class NumbersDigest(unittest.TestCase):
    def test_timing_and_dates_do_not_count_but_a_measured_value_does(self):
        self.assertEqual(lab.numbers_digest(run()), lab.numbers_digest(run(ms=9.0, created='2027-01-01T00:00:00Z')))
        self.assertNotEqual(lab.numbers_digest(run()), lab.numbers_digest(run(knee=170.001)))


class SavedFiles(unittest.TestCase):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp())
        (self.dir / 'a.bin').write_bytes(b'tracker')
        self.entry = {'url': 'https://example.test/a.bin', 'file': 'a.bin', 'bytes': 7,
                      'sha256': hashlib.sha256(b'tracker').hexdigest(), 'contentType': 'application/octet-stream'}

    def write(self, **changes):
        (self.dir / lab.MANIFEST).write_text(json.dumps({'format': lab.FORMAT, 'files': [{**self.entry, **changes}]}))

    def test_a_saved_file_is_served_by_its_address(self):
        self.write()
        self.assertEqual(lab.load_saved(self.dir)['https://example.test/a.bin']['body'], b'tracker')

    def test_a_file_that_changed_on_disk_is_refused(self):
        self.write()
        (self.dir / 'a.bin').write_bytes(b'tampered')
        with self.assertRaisesRegex(SystemExit, 'checksum'):
            lab.load_saved(self.dir)

    def test_an_unknown_list_format_is_refused(self):
        (self.dir / lab.MANIFEST).write_text(json.dumps({'format': 'other/9', 'files': []}))
        with self.assertRaisesRegex(SystemExit, 'format'):
            lab.load_saved(self.dir)


if __name__ == '__main__':
    unittest.main()
