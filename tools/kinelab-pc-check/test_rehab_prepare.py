"""python -I tools/kinelab-pc-check/test_rehab_prepare.py   (needs numpy; the last test also needs ffmpeg)"""
import contextlib
import io
import json
import math
import shutil
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).parent))
import rehab_prepare as rp  # noqa: E402

HEADER = 'video_id;repetition_number;exercise_id;person_id;first_frame;last_frame;cam17_orientation;mocap_erroneous;exercise_subtype;lights_on;extra_person_in_cam17;extra_person_in_cam18;correctness'


def row(first, last, facing='front', error=0, extra17=0, extra18=0, exercise=6, video='PM_900'):
    return dict(zip(HEADER.split(';'), map(str, (video, 1, exercise, 7, first, last, facing, error, '', 1, extra17, extra18, 1))))


def skeleton(right, left):
    """frames x 26 x 4: thighs straight up, shanks turned by the bend."""
    joints = np.zeros((len(right), 26, 4))
    joints[..., 3] = 1
    for (hip, knee, ankle), bend in ((rp.KNEES['knee_r'], right), (rp.KNEES['knee_l'], left)):
        joints[:, hip, 1] = 40
        joints[:, ankle, 0] = 40 * np.sin(np.radians(bend))
        joints[:, ankle, 1] = -40 * np.cos(np.radians(bend))
    return joints


class RehabPrepare(unittest.TestCase):
    def test_knee_angles_keep_the_sides_apart(self):
        knees = rp.knee_angles(skeleton([0, 30, 90], [0, 60, 120]))
        np.testing.assert_allclose(knees['knee_r'], [180, 150, 90], atol=1e-6)
        np.testing.assert_allclose(knees['knee_l'], [180, 120, 60], atol=1e-6)

    def test_an_unknown_joint_layout_is_refused(self):
        with self.assertRaises(ValueError):
            rp.knee_angles(np.zeros((5, 25, 3)))
        bad = skeleton([0], [0])
        bad[..., 3] = 0.4
        with self.assertRaises(ValueError):
            rp.knee_angles(bad)

    def test_one_clip_per_direction_and_only_side_or_half_views(self):
        rows = [row(100, 150), row(151, 200, error=1), row(201, 260, extra18=2), row(400, 450, 'half-profile', extra17=2), row(10, 20, exercise=1)]
        clips = {c['name']: c for c in rp.plan_clips(rows)}
        self.assertEqual(sorted(clips), ['PM_900_c17_half', 'PM_900_c18_half', 'PM_900_c18_side'])
        self.assertEqual(clips['PM_900_c18_side']['usable'], [(100, 150)])
        self.assertEqual(clips['PM_900_c18_side']['span'], (100, 260))
        self.assertEqual((clips['PM_900_c17_half']['usable'], clips['PM_900_c18_half']['usable']), ([], [(400, 450)]))
        self.assertEqual(clips['PM_900_c18_side']['person'], 'R07')

    def test_turning_back_to_an_earlier_direction_starts_a_new_clip(self):
        clips = rp.plan_clips([row(100, 150), row(400, 450, 'half-profile'), row(700, 750), row(751, 800)])
        self.assertEqual([(c['name'], c['span'], c['reps']) for c in clips],
                         [('PM_900_c18_side', (100, 150), 1), ('PM_900_c17_half', (400, 450), 1), ('PM_900_c18_half', (400, 450), 1), ('PM_900_c18_side-2', (700, 800), 2)])

    def test_overlapping_directions_are_refused(self):
        with self.assertRaises(ValueError):
            rp.plan_clips([row(100, 160), row(151, 200, 'half-profile')])

    def test_the_reference_starts_at_zero_and_hides_what_is_not_usable(self):
        text = rp.reference_csv({'knee_r': np.arange(100.0), 'knee_l': np.arange(100.0)}, 10, 90, [(40, 50)])
        lines = text.strip().split('\n')
        self.assertEqual(len(lines), 81)
        self.assertEqual(lines[1], '0.000000,10.000,10.000,,')
        shown = [i + 10 for i, l in enumerate(lines[1:]) if not l.endswith(',,')]
        self.assertEqual((shown[0], shown[-1], len(shown)), (25, 65, 41))

    def test_a_clip_ends_where_the_shorter_of_video_and_joints_ends(self):
        self.assertEqual(rp.clip_range((1470, 2740), 2757, 2758), (1440, 2757))   # PM_022: the video is one frame short
        self.assertEqual(rp.clip_range((10, 480), 3288, 3288), (0, 511))
        with self.assertRaises(ValueError):
            rp.clip_range((10, 480), 3286, 3288)

    @unittest.skipUnless(shutil.which('ffmpeg'), 'needs ffmpeg')
    def test_a_made_up_recording_goes_all_the_way_through(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=64x64:rate=30:duration=14.0', str(tmp / 'v.mp4')], check=True)
            (tmp / 'Segmentation.csv').write_text('\n'.join([HEADER, *(';'.join(r.values()) for r in (row(100, 150), row(380, 410, 'half-profile')))]))
            joints = io.BytesIO()
            np.save(joints, skeleton(np.linspace(0, 100, 421), np.zeros(421)))  # one frame more than the video, as in the real set
            with zipfile.ZipFile(tmp / '3d_joints.zip', 'w') as z:
                z.writestr('Ex6/PM_900-30fps.npy', joints.getvalue())
            with zipfile.ZipFile(tmp / 'videos.zip', 'w') as z:
                z.write(tmp / 'v.mp4', 'Ex6/PM_900-Camera17-30fps.mp4')
                z.write(tmp / 'v.mp4', 'Ex6/PM_900-Camera18-30fps-transposed.mp4')
            with contextlib.redirect_stdout(io.StringIO()):
                rp.main(tmp, tmp / 'out')
            clips = json.loads((tmp / 'out' / 'clips.json').read_text())
            self.assertEqual([(c['name'], c['frames'], c['firstFrame'], c['usable']) for c in clips],
                             [('PM_900_c18_side', 111, 70, 1), ('PM_900_c17_half', 70, 350, 1), ('PM_900_c18_half', 70, 350, 1)])
            first = (tmp / 'out' / 'PM_900_c18_side.csv').read_text().split('\n')[1].split(',')
            self.assertTrue(math.isclose(float(first[1]), 180 - 70 * 100 / 420, abs_tol=0.001))


if __name__ == '__main__':
    unittest.main()
