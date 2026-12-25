"""Checks for run-live-heavy.sh.  python tools/kinelab-pc-check/test_run_live_heavy.py
Made-up clips in a temporary folder and a stand-in for Python. No browser, model or real clip. Needs bash and Node."""
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
HEAVY = re.search("modelSha256: '([0-9a-f]{64})'", (HERE / 'score-pbl.mjs').read_text(encoding='utf-8'))[1]
CLIPS = [f'P0{p}/{t}_{c}' for p in range(1, 10) for t in ('squats1', 'squatsAsym1') for c in ('Cam0', 'Cam4')]

# Answers "-c" as the real Python, and "live_clip_run.py run" with a believable result. TOLD holds what is said about each run.
STAND_IN = """#!{python}
import json, os, subprocess, sys
if sys.argv[1] == '-c':
    sys.exit(subprocess.call([sys.executable, *sys.argv[1:]]))
sys.path.insert(0, 'tools/kinelab-pc-check')
import live_clip_run as lab
clip, out = sys.argv[4], sys.argv[5]
told = json.loads(os.environ.get('TOLD', '{{}}'))
if told.get('fail') and told['fail'] in clip:
    sys.exit('asked for heavy, but the run used full. The run does not count')
ran = {{'model': 'heavy', 'delegate': 'GPU'}}
json.dump({{'format': 'kinelab-motion.paired-clip-bench/1', 'source': {{'durationSec': 9}}, 'schedule': {{'sampleFps': 30, 'durationSec': told.get('ran', 8.9)}},
            'runtime': ran, 'passes': [{{'preset': 'adaptive', **ran, 'frames': []}}, {{'preset': 'direct', **ran, 'frames': []}}],
            'lab': {{'exercise': 'squat', 'clipSha256': lab.sha256(open(clip, 'rb').read()), 'modelSha256': ['{heavy}'], 'codeSha256': lab.code_digest()}}}}, open(out, 'w'))
"""


@unittest.skipUnless(shutil.which('bash') and shutil.which('node') and os.name == 'posix', 'needs bash, Node and a stand-in that can be run as a program')
class HeavyBatch(unittest.TestCase):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp()) / 'a folder'
        self.data, self.ready = self.dir / 'data', self.dir / 'data' / 'opencap-prepared'
        self.out, runs = self.data / 'opencap-runs' / 'live-heavy', self.data / 'opencap-runs'
        for name in CLIPS:
            (self.ready / name).parent.mkdir(parents=True, exist_ok=True)
            (self.ready / f'{name}.mp4').write_bytes(name.encode())
        self.lists()
        runs.mkdir()
        (runs / 'ref.mot').write_text('x')
        for name, trials in (('squat-both', ('squats1', 'squatsAsym1')), ('squats1', ('squats1',)), ('squatsAsym1', ('squatsAsym1',))):
            for cam in ('Cam0', 'Cam4'):
                (runs / f'manifest-{name}-{cam}.json').write_text(json.dumps({'trials': [
                    {'person': f'P0{p}', 'app': f'live-full/P0{p}/{t}_{cam}.json', 'ref': 'ref.mot'} for p in range(1, 10) for t in trials]}))
        self.python = self.dir / 'python'
        self.python.write_text(STAND_IN.format(python=sys.executable, heavy=HEAVY))
        self.python.chmod(0o755)

    def lists(self, between='  ', end='\n', skip=None):
        (self.ready / 'SHA256SUMS.txt').write_bytes(''.join(f'{hashlib.sha256(n.encode()).hexdigest()}{between}{n}.mp4{end}' for n in CLIPS).encode())
        (self.ready / 'durations.tsv').write_bytes(''.join(f'{n}.mp4\t30/1,270{end}' for n in CLIPS if n != skip).encode())

    def go(self, limit='36', python=None, data=None, **told):
        env = {**os.environ, 'KINELAB_DATA': str(data or self.data), 'TOLD': json.dumps(told)}
        done = subprocess.run(['bash', str(HERE / 'run-live-heavy.sh'), str(HERE.parents[1]), str(python or self.python), limit],
                              env=env, capture_output=True, text=True, timeout=120)
        return done.returncode, done.stdout + done.stderr

    def results(self):
        return sorted(self.out.glob('P*/*.json'))

    def refused(self, answer, pattern, results):
        self.assertEqual(answer[0], 1, answer[1])
        self.assertRegex(answer[1], pattern)
        self.assertEqual(len(self.results()), results)

    def test_one_clip_first_then_the_rest_and_finished_clips_are_kept(self):
        self.assertEqual(self.go('1')[0], 0)
        first = self.results()
        self.assertEqual(len(first), 1)
        before = first[0].stat().st_mtime_ns
        code, text = self.go()
        self.assertEqual(code, 0, text)
        self.assertRegex(text, 'new 35 results 36 of 36')
        self.assertEqual(first[0].stat().st_mtime_ns, before)

    def test_both_ways_to_write_the_lists(self):
        for between, end in (('  ', '\r\n'), (' *', '\n'), (' *', '\r\n')):
            self.lists(between, end)
            code, text = self.go('1')
            self.assertEqual(code, 0, text)
        self.assertEqual(len(self.results()), 3)

    def test_paths_with_backslashes(self):
        code, text = self.go('1', str(self.python).replace('/', '\\'), str(self.data).replace('/', '\\'))
        self.assertEqual(code, 0, text)
        self.assertEqual(len(self.results()), 1)

    def test_nothing_starts_when_a_later_clip_could_not_run(self):
        self.lists(skip=CLIPS[-1])
        self.refused(self.go('1'), 'durations.tsv', 0)
        self.lists()
        (self.ready / f'{CLIPS[-1]}.mp4').write_bytes(b'changed')
        self.refused(self.go('1'), 'missing or changed', 0)

    def test_nothing_starts_without_what_the_score_needs(self):
        (self.data / 'opencap-runs' / 'ref.mot').unlink()
        self.refused(self.go('1'), 'ref.mot', 0)

    def test_a_number_of_clips_that_is_not_a_number_is_not_all_clips(self):
        self.refused(self.go('one'), 'MAX_NEW_CLIPS', 0)

    def test_a_python_that_is_not_there(self):
        self.refused(self.go('1', '/nowhere/python'), 'Python', 0)

    def test_a_finished_file_that_cannot_be_scored_stops_the_batch_before_it_starts(self):
        self.go('2')
        good = self.results()[1].read_text()
        for bad, reason in ((good[:200], 'JSON'), (good.replace('"model": "heavy"', '"model": "full"'), 'model full'),
                            (re.sub('"codeSha256": "[0-9a-f]+"', f'"codeSha256": "{"c" * 64}"', good), 'another version of the code')):
            self.results()[1].write_text(bad)
            self.refused(self.go(), f'P01/squats1_Cam4: .*{reason}', 2)
            self.assertEqual(self.results()[1].read_text(), bad, 'left for the owner to look at')

    def test_a_failed_clip_stops_the_batch_and_keeps_the_others(self):
        self.refused(self.go(fail='P01/squatsAsym1_Cam0'), 'STOPPED at P01/squatsAsym1_Cam0: asked for heavy', 2)

    def test_a_run_that_would_not_count_is_noticed_at_once(self):
        self.refused(self.go(ran=5), 'STOPPED at P01/squats1_Cam0(.|\n)*ran 5 of 9 s', 1)


if __name__ == '__main__':
    unittest.main()
