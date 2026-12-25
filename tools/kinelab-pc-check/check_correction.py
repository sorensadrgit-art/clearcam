"""Task 2.8: works the correction out a second way, without the scorer or the app's rep rules.

  python check_correction.py PREPARED_DIR LIVE_DIR [CORRECTION.json]

A squat is a stretch where the lab knee is bent past halfway between the clip's straightest and deepest angle.
Its deepest lab bend is compared with the deepest app bend in the same stretch, half a second wider on each side
(the two clocks differ by less). No lag is estimated. Written before any REHAB24-6 error was computed.
It will not match the scorer exactly; a difference of more than about 1 degree in a row needs an explanation.
"""
import csv
import json
import sys
from pathlib import Path

FPS = 30
SLACK = 15  # frames, half a second
JUDGED = {'side': ['leftKnee'], 'half': ['rightKnee', 'leftKnee']}
COLUMN = {'rightKnee': 'knee_r', 'leftKnee': 'knee_l'}


def squats(lab, usable, app):
    """[(deepest lab angle, deepest app angle)] for the squats whose lab samples all count."""
    half, out, start = (max(lab) + min(lab)) / 2, [], None
    for i, v in enumerate([*lab, 999.0]):
        if v < half and start is None:
            start = i
        elif v >= half and start is not None:
            window = [a for a in app[max(0, start - SLACK):i + SLACK] if isinstance(a, (int, float))]
            if all(usable[start:i]) and window:
                out.append((min(lab[start:i]), min(window)))
            start = None
    return out


def fit(people):
    """app = c + d * lab, every person weighing the same, turned round to lab = a + b * app."""
    pts = [(lab, app, 1 / len(reps) / len(people)) for reps in people.values() for lab, app in reps]
    mx, my = sum(w * x for x, _, w in pts), sum(w * y for _, y, w in pts)
    d = sum(w * (x - mx) * (y - my) for x, y, w in pts) / sum(w * (x - mx) ** 2 for x, _, w in pts)
    return mx - my / d, 1 / d, min(y for _, y, _ in pts), max(y for _, y, _ in pts)


def shifted(line, app):
    a, b, low, high = line
    x = min(high, max(low, app))
    return app + a + b * x - x


def mae(people, line_for):
    each = [sum(abs(line_for(p)(app) - lab) for lab, app in reps) / len(reps) for p, reps in people.items() if reps]
    return sum(each) / len(each) if each else None


def degrees(value):
    return 'unmeasured' if value is None else f'{value:.1f}'


def check(prepared, live):
    rows = {}
    for clip in json.loads((Path(prepared) / 'clips.json').read_text()):
        with open(Path(prepared) / f'{clip["name"]}.csv', newline='') as f:
            lab = list(csv.DictReader(f))
        frames = json.loads((Path(live) / f'{clip["name"]}.json').read_text())['passes'][0]['frames']
        at = {round(x['mediaTimeSec'] * FPS): x.get('angles') or {} for x in frames}
        for knee in JUDGED[clip['view']]:
            col = COLUMN[knee]
            found = squats([float(r[col]) for r in lab], [r[f'{col}_ok'] != '' for r in lab], [at.get(i, {}).get(knee) for i in range(len(lab))])
            rows.setdefault(f'{clip["view"]} {knee}', {}).setdefault(clip['person'], []).extend(found)
    everyone = {}
    for people in rows.values():
        for p, reps in people.items():
            everyone.setdefault(p, []).extend(reps)
    everyone = {p: r for p, r in everyone.items() if r}
    without = {p: fit({q: r for q, r in everyone.items() if q != p}) for p in everyone}
    result = {row: {'people': sum(bool(r) for r in people.values()), 'reps': sum(map(len, people.values())),
                    'before': mae(people, lambda p: lambda a: a), 'after': mae(people, lambda p: lambda a: shifted(without[p], a))}
              for row, people in rows.items()}
    return result, fit(everyone)


if __name__ == '__main__':
    if len(sys.argv) not in (3, 4):
        sys.exit(__doc__)
    result, line = check(*sys.argv[1:3])
    scorer = {t['row']: t for t in json.loads(Path(sys.argv[3]).read_text())['table']} if len(sys.argv) == 4 else {}
    for row, r in result.items():
        s = scorer.get(row)
        print(f'{row}: {r["people"]} people, {r["reps"]} reps, before {degrees(r["before"])}, after {degrees(r["after"])}'
              + (f'   scorer: {s["before"]["people"]} people, {s["before"]["reps"]} reps, before {degrees(s["before"]["maeDeg"])}, after {degrees(s["after"]["maeDeg"])}' if s else ''))
    print(f'line {line[0]:.2f} + {line[1]:.3f} x app')
