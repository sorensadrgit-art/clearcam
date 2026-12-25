"""Checks for live_clip_run.py.  python tools/kinelab-pc-check/test_live_clip_run.py
The last class drives the real page with a made-up tracker, and is skipped without Playwright. No real model is loaded."""
import contextlib
import hashlib
import io
import json
import re
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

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


def export(*models, delegate='GPU'):
    return {'runtime': {'model': models[0], 'delegate': delegate}, 'passes': [{'model': m, 'delegate': delegate} for m in models]}


class ModelUsed(unittest.TestCase):
    def test_the_model_asked_for_in_every_pass_is_fine(self):
        self.assertEqual(lab.run_problems(export('heavy', 'heavy'), 'heavy', 'GPU'), [])

    def test_a_fallback_to_a_smaller_model_is_named(self):
        for used in (export('full', 'full'), export('heavy', 'lite')):
            self.assertRegex(' '.join(lab.run_problems(used, 'heavy')), 'asked for heavy')

    def test_the_processor_only_matters_when_one_is_asked_for(self):
        self.assertEqual(lab.run_problems(export('full', 'full', delegate='CPU'), 'full'), [])
        self.assertRegex(' '.join(lab.run_problems(export('heavy', 'heavy', delegate='CPU'), 'heavy', 'GPU')), 'asked for GPU')


class NoOverwriting(unittest.TestCase):
    def test_a_result_that_exists_is_never_replaced(self):
        folder = Path(tempfile.mkdtemp())
        clip, out = folder / 'clip.mp4', folder / 'out.json'
        clip.write_bytes(b'clip')
        out.write_text('{"earlier": true}')
        with self.assertRaisesRegex(SystemExit, 'already'):
            lab.main(['run', str(folder), str(clip), str(out)])
        self.assertEqual(out.read_text(), '{"earlier": true}')


class CodeDigest(unittest.TestCase):
    def tree(self, newline, extra=''):
        folder = Path(tempfile.mkdtemp())
        for name in ('tool.py', 'app/bench/clip-runner.html', 'app/bench/a.mjs', 'app/src/deep/b.mjs'):
            (folder / name).parent.mkdir(parents=True, exist_ok=True)
            (folder / name).write_bytes(newline.join(['one', 'two', extra]).encode())
        with mock.patch.object(lab, '__file__', str(folder / 'tool.py')), mock.patch.object(lab, 'APP', folder / 'app'):
            return lab.code_digest()

    def test_windows_line_endings_are_not_another_version_but_changed_code_is(self):
        self.assertEqual(self.tree('\n'), self.tree('\r\n'))
        self.assertNotEqual(self.tree('\n'), self.tree('\n', 'three'))


try:
    import playwright  # noqa: F401
except ImportError:
    playwright = None

# Stands in for the tracker library. The "model" is text; one that says "broken" cannot be loaded, on any processor.
LIBRARY = """
export const FilesetResolver = { forVisionTasks: async () => ({}) };
export const PoseLandmarker = { createFromOptions: async (files, options) => {
  if (new TextDecoder().decode(options.baseOptions.modelAssetBuffer).includes('broken')) throw new Error('cannot load');
  return { detectForVideo: () => ({ landmarks: [], worldLandmarks: [] }), close() {} };
} };
"""


@unittest.skipUnless(playwright, 'needs Playwright and its Chromium')
class InTheBrowser(unittest.TestCase):
    CLIP = Path(__file__).resolve().parents[2] / 'test' / 'videos' / 'MOT16-03.mp4'

    def run_clip(self, heavy, *options):
        source = (lab.APP / 'src' / 'tracking' / 'mediapipe-runner.mjs').read_text(encoding='utf-8')
        version = re.search(r"SDK_VERSION = '([^']+)'", source)[1]
        bodies = {f'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@{version}/+esm': LIBRARY}
        for url in re.findall(r"'(https://storage[^']+\.task)'", source):
            bodies[url] = heavy if 'heavy' in url else 'works: ' + url
        folder = Path(tempfile.mkdtemp())
        files = []
        for i, (url, body) in enumerate(bodies.items()):
            (folder / str(i)).write_bytes(body.encode())
            files.append({'url': url, 'file': str(i), 'sha256': lab.sha256(body.encode()), 'contentType': 'text/javascript' if i == 0 else 'application/octet-stream'})
        (folder / lab.MANIFEST).write_text(json.dumps({'format': lab.FORMAT, 'files': files}))
        self.out = folder / 'out.json'
        with contextlib.redirect_stdout(io.StringIO()):
            lab.main(['run', str(folder), str(self.CLIP), str(self.out), '--seconds', '0.2', *options])
        return json.loads(self.out.read_text())

    def test_heavy_reaches_the_tracker_and_the_result_says_what_made_it(self):
        result = self.run_clip('works', '--model', 'heavy', '--delegate', 'GPU')
        self.assertEqual([result['runtime']['model'], *(p['model'] for p in result['passes'])], ['heavy'] * 3)
        self.assertEqual(result['lab']['modelSha256'], [lab.sha256(b'works')])
        self.assertEqual(result['lab']['clipSha256'], lab.sha256(self.CLIP.read_bytes()))
        self.assertEqual((result['lab']['requestedModel'], result['lab']['exercise']), ('heavy', 'squat'))
        self.assertRegex(result['lab']['codeSha256'], '^[0-9a-f]{64}$')

    def test_a_result_is_never_left_half_written(self):
        with mock.patch.object(lab.os, 'replace', side_effect=KeyboardInterrupt), self.assertRaises(KeyboardInterrupt):
            self.run_clip('works', '--model', 'heavy')
        self.assertFalse(self.out.exists())

    def test_a_result_another_run_saved_meanwhile_is_kept(self):
        def meanwhile(*_):
            self.out.write_text('{"earlier": true}')
            return []
        with mock.patch.object(lab, 'run_problems', meanwhile), self.assertRaisesRegex(SystemExit, 'already'):
            self.run_clip('works', '--model', 'heavy')
        self.assertEqual(self.out.read_text(), '{"earlier": true}')

    def test_full_is_still_what_runs_when_no_model_is_named(self):
        self.assertEqual(self.run_clip('works')['runtime']['model'], 'full')

    def test_a_fallback_from_heavy_to_full_stops_the_run_and_saves_nothing(self):
        with self.assertRaisesRegex(SystemExit, 'asked for heavy'):
            self.run_clip('broken', '--model', 'heavy')
        self.assertFalse(self.out.exists())


if __name__ == '__main__':
    unittest.main()
