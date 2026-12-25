"""python -I tools/kinelab-pc-check/test_rtm_check.py   (no RTMPose needed)"""
import math
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import rtm_check  # noqa: E402


def person(right_bend, left_bend):
    """26 points: straight thighs up, shanks turned by the bend."""
    points = [[0.0, 0.0] for _ in range(26)]
    for (hip, knee, ankle), bend in (((12, 14, 16), right_bend), ((11, 13, 15), left_bend)):
        points[knee] = [100.0, 200.0]
        points[hip] = [100.0, 100.0]
        points[ankle] = [100 + 90 * math.sin(math.radians(bend)), 200 + 90 * math.cos(math.radians(bend))]
    return points


class RtmCheck(unittest.TestCase):
    def test_bend(self):
        for bend in (0, 5, 90, 130):
            p = person(bend, 0)
            self.assertAlmostEqual(rtm_check.knee_bend(p[12], p[14], p[16]), bend, places=4)
        self.assertIsNone(rtm_check.knee_bend([1, 1], [1, 1], [2, 2]))

    def test_follows_the_largest_box(self):
        self.assertEqual(rtm_check.largest_box([[0, 0, 10, 10], [5, 5, 50, 90], [0, 0, 99, 2]]), [5, 5, 50, 90])
        self.assertIsNone(rtm_check.largest_box([]))

    def test_report_keeps_sides_apart_and_leaves_out_empty_frames(self):
        r = rtm_check.build_report([person(30, 60), None, person(40, 70)], 30.0, [1, 0, 3], recipe='rtmpose')
        self.assertEqual(r['angles']['rightKneeFlexionDeg'], [[0.0, 30.0], [0.0667, 40.0]])
        self.assertEqual(r['angles']['leftKneeFlexionDeg'], [[0.0, 60.0], [0.0667, 70.0]])
        self.assertEqual(r['quality'], {'framesUsed': 0.6667, 'framesWithSeveralPeople': 1})
        self.assertEqual((r['format'], r['engine'], r['recipe']), ('kinelab-detective.pc-check/1', 'rtmpose', 'rtmpose'))


if __name__ == '__main__':
    unittest.main()
