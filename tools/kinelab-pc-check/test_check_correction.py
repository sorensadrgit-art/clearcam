"""python -I tools/kinelab-pc-check/test_check_correction.py"""
import json
import math
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import check_correction as cc  # noqa: E402

REPS, LENGTH = 3, 72


def lab_angle(i, depth):
    return 180 - depth / 2 * (1 - math.cos(2 * math.pi * (i - 30) / LENGTH)) if 30 <= i < 30 + REPS * LENGTH else 180.0


class CheckCorrection(unittest.TestCase):
    def make(self, folder, wrong, unusable=None, no_right=False, lost=0):
        clips = []
        for p in range(1, 5):
            for view in ('side', 'half'):
                name = f'X{p}_{view}'
                lab = [lab_angle(i, 80 + 3 * p) for i in range(60 + REPS * LENGTH)]
                ok = [unusable is None or not 30 + unusable * LENGTH <= i < 30 + (unusable + 1) * LENGTH for i in range(len(lab))]
                rows = [f'{i / 30:.6f},{v:.3f},{v:.3f},' + (f'{v:.3f},{v:.3f}' if ok[i] else ',') for i, v in enumerate(lab)]
                (folder / f'{name}.csv').write_text('time (s),knee_r,knee_l,knee_r_ok,knee_l_ok\n' + '\n'.join(rows) + '\n')
                frames = [{'mediaTimeSec': i / 30, 'angles': {'rightKnee': None if view == 'side' or no_right else wrong(v), 'leftKnee': wrong(v)}} for i, v in enumerate(lab)][lost:]
                (folder / f'{name}.json').write_text(json.dumps({'passes': [{'frames': frames}]}))
                clips.append({'name': name, 'person': f'R{p}', 'view': view})
        (folder / 'clips.json').write_text(json.dumps(clips))
        return cc.check(folder, folder)

    def test_a_known_straight_line_error_is_found_and_removed(self):
        with tempfile.TemporaryDirectory() as t:
            rows, line = self.make(Path(t), lambda v: 20 + 0.9 * v)
        self.assertEqual(set(rows), {'side leftKnee', 'half rightKnee', 'half leftKnee'})
        for r in rows.values():
            self.assertEqual((r['people'], r['reps']), (4, 12))
            self.assertGreater(r['before'], 9)
            # Not zero: the person left out can lie outside the fitted range, where only the shift at its edge is used.
            self.assertLess(r['after'], 0.5)
        self.assertAlmostEqual(line[1], 1 / 0.9, places=3)
        self.assertAlmostEqual(line[0], -20 / 0.9, places=1)

    def test_a_squat_the_labels_rule_out_is_not_counted(self):
        with tempfile.TemporaryDirectory() as t:
            rows, _ = self.make(Path(t), lambda v: v - 5, unusable=1)
        self.assertTrue(all(r['reps'] == 8 for r in rows.values()))

    def test_a_row_without_any_angle_is_reported_and_does_not_stop_the_others(self):
        with tempfile.TemporaryDirectory() as t:
            rows, _ = self.make(Path(t), lambda v: v - 5, no_right=True)
        self.assertEqual(rows['half rightKnee'], {'people': 0, 'reps': 0, 'before': None, 'after': None})
        self.assertAlmostEqual(rows['half leftKnee']['before'], 5, places=2)
        self.assertEqual(cc.degrees(None), 'unmeasured')

    def test_frames_are_placed_by_their_time_not_their_number(self):
        with tempfile.TemporaryDirectory() as t:
            rows, _ = self.make(Path(t), lambda v: v - 5, lost=40)
        for r in rows.values():
            self.assertEqual(r['reps'], 12)
            self.assertAlmostEqual(r['before'], 5, places=2)


if __name__ == '__main__':
    unittest.main()
