"""Checks for the parts of pc_check.py that need no PBL and no GPU.  python tools/kinelab-pc-check/test_pc_check.py"""
import hashlib
import math
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import pc_check  # noqa: E402

NAMES = ['pelvis_tx', 'hip_adduction_r', 'knee_angle_r', 'hip_adduction_l', 'knee_angle_l']
SETTINGS = {'iterations': 10000, 'confidence': 'ones', 'tilt': False, 'lens': 'galaxy-s20'}


def report(qpos, found=None, times=None, **kw):
    times = times if times is not None else [i / 30 for i in range(len(qpos))]
    found = found if found is not None else [True] * len(qpos)
    args = dict(times=times, qpos=qpos, joint_names=NAMES, found=found, clip_sha256='ab' * 32, fps=30.0,
                engine_commit='118de08f5cfc91ba8eb02de53aa21f76cba6b75e', settings=SETTINGS, capture_id='P01-squat-1')
    args.update(kw)
    return pc_check.build_report(**args)


class Angles(unittest.TestCase):
    def test_knee_flexion_is_positive_degrees_from_pbls_negative_radians(self):
        r = report([[0, 0, -1.0, 0, -0.5]])
        self.assertAlmostEqual(r['angles']['rightKneeFlexionDeg'][0][1], math.degrees(1.0), places=3)
        self.assertAlmostEqual(r['angles']['leftKneeFlexionDeg'][0][1], math.degrees(0.5), places=3)

    def test_hip_adduction_keeps_pbls_sign(self):
        r = report([[0, 0.2, 0, -0.1, 0]])
        self.assertAlmostEqual(r['angles']['rightHipAdductionDeg'][0][1], math.degrees(0.2), places=3)
        self.assertAlmostEqual(r['angles']['leftHipAdductionDeg'][0][1], math.degrees(-0.1), places=3)

    def test_each_point_is_time_then_angle(self):
        r = report([[0, 0, -1.0, 0, 0], [0, 0, -1.1, 0, 0]])
        self.assertEqual([p[0] for p in r['angles']['rightKneeFlexionDeg']], [0.0, round(1 / 30, 4)])

    def test_a_frame_with_no_person_is_left_out_not_guessed(self):
        r = report([[0, 0, -1.0, 0, 0], [0, 0, -9.9, 0, 0], [0, 0, -1.2, 0, 0]], found=[True, False, True])
        self.assertEqual(len(r['angles']['rightKneeFlexionDeg']), 2)
        self.assertEqual(r['quality']['framesUsed'], round(2 / 3, 4))

    def test_a_joint_pbl_does_not_have_stops_the_run(self):
        with self.assertRaises(ValueError):
            report([[0, 0, 0, 0]], joint_names=NAMES[:4])

    def test_a_value_that_is_not_a_number_stops_the_run(self):
        with self.assertRaises(ValueError):
            report([[0, 0, float('nan'), 0, 0]])


class FitWeights(unittest.TestCase):
    def test_a_frame_with_no_person_weighs_nothing_in_the_fit(self):
        # Its keypoints are zeros: at weight 1 they are a body at the origin. Left out is not enough.
        c = pc_check.fit_weights([True, False, True], 4)
        self.assertEqual(c, [[1.0] * 4, [0.0] * 4, [1.0] * 4])

    def test_a_frame_with_a_person_weighs_one_as_before(self):
        self.assertEqual(pc_check.fit_weights([True, True], 3), [[1.0] * 3, [1.0] * 3])


class Envelope(unittest.TestCase):
    def test_the_fields_of_the_plans_format(self):
        r = report([[0, 0, -1.0, 0, 0]], pbl_reprojection=72.2)
        self.assertEqual(r['format'], 'kinelab-detective.pc-check/1')
        self.assertEqual((r['engine'], r['engineCommit']), ('pbl', '118de08f5cfc91ba8eb02de53aa21f76cba6b75e'))
        self.assertEqual(r['settings'], SETTINGS)
        self.assertEqual((r['captureId'], r['clipSha256'], r['fps']), ('P01-squat-1', 'ab' * 32, 30.0))
        self.assertEqual(r['quality']['pblMeanReprojectionRaw'], 72.2)

    def test_the_checksum_is_of_the_clip_as_given_not_of_a_converted_copy(self):
        import tempfile
        with tempfile.TemporaryDirectory() as d:
            clip = Path(d) / 'clip.mp4'
            clip.write_bytes(b'original bytes')
            self.assertEqual(pc_check.file_sha256(clip), hashlib.sha256(b'original bytes').hexdigest())

    def test_settings_must_say_all_four_things(self):
        with self.assertRaises(ValueError):
            report([[0, 0, -1.0, 0, 0]], settings={'iterations': 10000})


if __name__ == '__main__':
    unittest.main()
