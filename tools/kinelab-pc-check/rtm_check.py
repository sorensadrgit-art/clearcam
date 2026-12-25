"""One clip in, both knees' bend over time out, from RTMPose (task 2.7). Same file format as pc_check.py.

Run in the RTMPose environment on the owner's PC:  rtm_check.py CLIP --capture-id P01-squats1-Cam0 --out FILE.json
The knee angle is the angle between thigh and shank in the picture (2D), from the hip, knee and ankle points.
"""
import argparse
import hashlib
import json
import math
import sys
from pathlib import Path

FORMAT = 'kinelab-detective.pc-check/1'
KNEES = {'rightKneeFlexionDeg': (12, 14, 16), 'leftKneeFlexionDeg': (11, 13, 15)}  # hip, knee, ankle in Halpe26
SETTINGS = {'mode': 'performance', 'person': 'largest-box', 'angle': '2d', 'scoreThreshold': None}


def file_sha256(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for block in iter(lambda: f.read(1 << 20), b''):
            h.update(block)
    return h.hexdigest()


def largest_box(boxes):
    """The person followed: the largest box in this frame. None when nobody was found."""
    return max(boxes, key=lambda b: (b[2] - b[0]) * (b[3] - b[1])) if len(boxes) else None


def knee_bend(hip, knee, ankle):
    """0 is a straight leg. None when two of the points fall on each other."""
    u, v = (hip[0] - knee[0], hip[1] - knee[1]), (ankle[0] - knee[0], ankle[1] - knee[1])
    size = math.hypot(*u) * math.hypot(*v)
    if size < 1e-9:
        return None
    return 180 - math.degrees(math.acos(max(-1.0, min(1.0, (u[0] * v[0] + u[1] * v[1]) / size))))


def build_report(frames, fps, people, **about):
    """frames: per video frame, the followed person's 26 points, or None. A frame without a person is left out."""
    angles = {}
    for name, ids in KNEES.items():
        series = [(i / fps, knee_bend(*(points[j] for j in ids))) for i, points in enumerate(frames) if points is not None]
        angles[name] = [[round(t, 4), round(b, 3)] for t, b in series if b is not None]
    quality = {'framesUsed': round(sum(p is not None for p in frames) / len(frames), 4),
               'framesWithSeveralPeople': sum(n > 1 for n in people)}
    return {'format': FORMAT, 'engine': 'rtmpose', **about, 'fps': fps, 'angles': angles, 'quality': quality}


def track(clip):
    import cv2
    from rtmlib import BodyWithFeet
    body = BodyWithFeet(mode='performance', backend='onnxruntime', device='cuda')
    models = {}
    for part in (body.det_model, body.pose_model):
        if part.session.get_providers()[0] != 'CUDAExecutionProvider':
            raise RuntimeError('a model is not on the graphics card; source rtm-env.sh first')
        models[Path(part.onnx_model).name] = file_sha256(part.onnx_model)
    cap = cv2.VideoCapture(clip)
    fps, frames, people = float(cap.get(cv2.CAP_PROP_FPS)), [], []
    while True:
        ok, image = cap.read()
        if not ok:
            break
        # Not body(image): with nobody found, rtmlib guesses a skeleton from the whole picture.
        boxes = body.det_model(image)
        box = largest_box(boxes)
        people.append(len(boxes))
        frames.append(None if box is None else body.pose_model(image, bboxes=[box])[0][0].tolist())
    cap.release()
    if not frames:
        raise ValueError(f'no frames in {clip}')
    return frames, fps, people, models


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument('clip')
    p.add_argument('--capture-id', required=True, help='a code such as P01-squats1-Cam0, never a name')
    p.add_argument('--out', required=True)
    a = p.parse_args(argv)
    from importlib.metadata import version
    frames, fps, people, models = track(a.clip)
    report = build_report(frames, fps, people, recipe='rtmpose', engineCommit=f"rtmlib {version('rtmlib')}",
                          settings=SETTINGS, modelSha256=models, captureId=a.capture_id,
                          clipSha256=file_sha256(a.clip), toolSha256=file_sha256(__file__))
    Path(a.out).write_text(json.dumps(report), encoding='utf-8')
    q = report['quality']
    print(f"wrote {a.out}: {len(frames)} frames, framesUsed={q['framesUsed']}, several people in {q['framesWithSeveralPeople']}")


if __name__ == '__main__':
    sys.exit(main())
