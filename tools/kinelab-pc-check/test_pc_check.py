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

    def test_the_recipe_and_tool_checksum_are_written_when_given(self):
        r = report([[0, 0, -1.0, 0, 0]], recipe='paper', tool_sha256='cd' * 32)
        self.assertEqual((r['recipe'], r['toolSha256']), ('paper', 'cd' * 32))
        self.assertNotIn('recipe', report([[0, 0, -1.0, 0, 0]]))

    def test_settings_must_say_all_four_things(self):
        with self.assertRaises(ValueError):
            report([[0, 0, -1.0, 0, 0]], settings={'iterations': 10000})


def view(scale=1.0, shift=0.0):
    """One view of a three-keypoint body, in mm."""
    return [[scale * 100 + shift, scale * 200, scale * 3000], [scale * -100, scale * 900, scale * 3100],
            [0.0, scale * -700, scale * 2900]]


class ViewConfidence(unittest.TestCase):
    def test_no_spread_gives_the_top_of_the_papers_curve(self):
        for c in pc_check.view_confidence([view()] * 10):
            self.assertAlmostEqual(c, 1 / (1 + math.exp(-3)), places=6)

    def test_a_30_mm_spread_gives_one_half_and_40_mm_gives_the_next_step_down(self):
        self.assertAlmostEqual(pc_check.spread_to_confidence(30), 0.5)
        self.assertAlmostEqual(pc_check.spread_to_confidence(40), 1 / (1 + math.e))
        self.assertLess(pc_check.spread_to_confidence(1e6), 1e-9)

    def test_only_the_keypoint_that_moves_between_views_loses_confidence(self):
        # +-60 mm on one coordinate of the first keypoint: spread 60 mm.
        c = pc_check.view_confidence([view(shift=60), view(shift=-60)] * 5)
        self.assertLess(c[0], 0.06)
        self.assertGreater(c[1], 0.9)
        self.assertGreater(c[2], 0.9)

    def test_a_view_that_only_differs_in_size_is_not_spread(self):
        # The authors match the views' scale before measuring the spread.
        for c in pc_check.view_confidence([view(1.0), view(1.1)] * 5):
            self.assertGreater(c, 0.95)


def rotate(rotvec, v):
    """Rodrigues, written out here so the test does not lean on the code it checks."""
    a = math.sqrt(sum(x * x for x in rotvec))
    k = [x / a for x in rotvec]
    cross = [k[1] * v[2] - k[2] * v[1], k[2] * v[0] - k[0] * v[2], k[0] * v[1] - k[1] * v[0]]
    dot = sum(x * y for x, y in zip(k, v))
    return [v[i] * math.cos(a) + cross[i] * math.sin(a) + k[i] * dot * (1 - math.cos(a)) for i in range(3)]


class Tilt(unittest.TestCase):
    """PBL wants camera-to-world with world z up; the camera is x right, y down, z forward."""

    def close(self, a, b):
        for x, y in zip(a, b):
            self.assertAlmostEqual(x, y, places=9)

    def test_a_level_camera_looks_along_x_with_its_down_pointing_down(self):
        r = pc_check.tilt_rotvec([0, -1, 0])
        self.close(rotate(r, [0, 0, 1]), [1, 0, 0])
        self.close(rotate(r, [0, 1, 0]), [0, 0, -1])
        self.close(rotate(r, [1, 0, 0]), [0, -1, 0])

    def test_a_tilted_and_rolled_camera_still_finds_up(self):
        up = [0.053, -0.9924, -0.1107]  # OpenCap P01 Cam0, rounded: looks about 6 degrees down
        r = pc_check.tilt_rotvec(up)
        n = math.sqrt(sum(x * x for x in up))
        self.close(rotate(r, [x / n for x in up]), [0, 0, 1])
        forward = rotate(r, [0, 0, 1])
        self.assertAlmostEqual(math.degrees(math.asin(-forward[2])), 6.35, places=1)
        self.assertAlmostEqual(forward[1], 0, places=9)
        self.assertGreater(forward[0], 0.99)

    def test_a_camera_pointing_straight_down_is_refused(self):
        with self.assertRaises(ValueError):
            pc_check.tilt_rotvec([0, 0, -1])


CAMERA = {'format': 'kinelab-detective.camera/1', 'lens': 'iPhone13,3', 'width': 720, 'height': 1280,
          'matrix': [[913.2, 0, 366.5], [0, 913.5, 638.5], [0, 0, 1]], 'distortion': [0.128, -0.284, 0, 0, 0.213],
          'up': [0.053, -0.992, -0.111]}


class Camera(unittest.TestCase):
    def test_the_lens_must_belong_to_the_clips_size(self):
        # The demo's lens is for 1080x1920; used on a 720x1280 clip it puts the centre 180 and 320 px off.
        self.assertEqual(pc_check.check_camera(CAMERA, 720, 1280), CAMERA)
        with self.assertRaises(ValueError):
            pc_check.check_camera(CAMERA, 1080, 1920)

    def test_a_missing_field_stops_the_run(self):
        for key in CAMERA:
            with self.assertRaises(ValueError):
                pc_check.check_camera({k: v for k, v in CAMERA.items() if k != key}, 720, 1280)

    def test_opencaps_calibration_becomes_a_camera_file(self):
        import make_cameras
        # Board on the wall, y down: up in the camera is minus the rotation's second column.
        cam = make_cameras.camera_from_opencap(
            {'intrinsicMat': CAMERA['matrix'], 'distortion': [CAMERA['distortion']], 'imageSize': [[1280.0], [720.0]],
             'rotation': [[0.366, -0.053, -0.929], [-0.084, 0.992, -0.090], [0.927, 0.111, 0.359]]}, 'iPhone13,3')
        self.assertEqual(cam, {**CAMERA, 'distortion': [0.128, -0.284, 0, 0, 0.213]})
        self.assertEqual(pc_check.check_camera(cam, 720, 1280), cam)


class Recipes(unittest.TestCase):
    def test_the_demo_recipe_is_what_the_36_scored_files_say(self):
        self.assertEqual(pc_check.settings_for('demo', None, None), SETTINGS)

    def test_the_paper_recipe_states_all_four_restored_settings(self):
        self.assertEqual(pc_check.settings_for('paper', None, CAMERA),
                         {'iterations': 25000, 'confidence': 'std-of-10-views', 'tilt': True, 'lens': 'iPhone13,3'})

    def test_the_paper_recipe_needs_a_camera_and_the_demo_takes_none(self):
        with self.assertRaises(ValueError):
            pc_check.settings_for('paper', None, None)
        with self.assertRaises(ValueError):
            pc_check.settings_for('demo', None, CAMERA)


if __name__ == '__main__':
    unittest.main()
