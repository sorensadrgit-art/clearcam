"""Prepare local reverse and still detections for projected-lunge.mjs using MediaPipe Full.

Run without arguments from the dataset root containing all-clips.json,
full.task and the videos. Writes stills/*.still.json for the --stills pass.
Requires mediapipe and opencv-python.
"""
import hashlib
import json
from pathlib import Path
import re
import sys

import cv2
import mediapipe as mp
from mediapipe.tasks.python import vision, BaseOptions


def local_file(path):
    if path.resolve() != path.absolute():
        raise ValueError("Expected a local dataset file")
    return path


def extract(label):
    clip = label["clip"]
    if not re.fullmatch(r"[a-zA-Z0-9_-]+", clip):
        raise ValueError(clip)
    video = local_file(Path(clip + ".mp4"))
    with video.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    if digest != label["sha256"]:
        raise ValueError(f"Clip mismatch {clip}")
    targets = {a["frame"] + i for a in label["anchors"] for i in range(-2, 3)}
    capture = cv2.VideoCapture(str(video))
    rows = {}
    try:
        fps = capture.get(cv2.CAP_PROP_FPS)
        options = vision.PoseLandmarkerOptions(
            base_options=BaseOptions(model_asset_path=str(local_file(Path("full.task")))),
            running_mode=vision.RunningMode.IMAGE, num_poses=2)
        with vision.PoseLandmarker.create_from_options(options) as detector:
            for i in range(max(targets) + 1):
                if not capture.grab():
                    raise ValueError(f"Missing frame {clip} {i}")
                if i not in targets:
                    continue
                ok, image = capture.retrieve()
                if not ok:
                    raise ValueError(f"Decode error {clip} {i}")
                height, width = image.shape[:2]
                rgb = cv2.cvtColor(image, cv2.COLOR_BGR2RGB)
                poses = detector.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)).pose_landmarks
                if len(poses) == 1:
                    points = [dict(x=p.x, y=p.y, visibility=p.visibility, presence=p.presence)
                              for p in poses[0]]
                    rows[i] = dict(i=i, t=round(1000*i/fps), image=points)
    finally:
        capture.release()
    # Run backwards with a one-second lead to cross brief occlusions from
    # the opposite temporal direction. Read in blocks to bound memory.
    backward = {}
    capture = cv2.VideoCapture(str(video))
    try:
        end = min(int(capture.get(cv2.CAP_PROP_FRAME_COUNT)), max(targets) + round(fps) + 1)
        options = vision.PoseLandmarkerOptions(
            base_options=BaseOptions(model_asset_path=str(local_file(Path("full.task")))),
            running_mode=vision.RunningMode.VIDEO, num_poses=1)
        with vision.PoseLandmarker.create_from_options(options) as detector:
            for stop in range(end, min(targets), -16):
                start = max(min(targets), stop - 16)
                if not capture.set(cv2.CAP_PROP_POS_FRAMES, start):
                    raise ValueError(f"Cannot seek {clip}")
                block = [capture.read() for _ in range(stop - start)]
                for i, (ok, image) in reversed(list(enumerate(block, start))):
                    if not ok:
                        raise ValueError(f"Decode error {clip} {i}")
                    rgb = cv2.cvtColor(image, cv2.COLOR_BGR2RGB)
                    poses = detector.detect_for_video(
                        mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb),
                        round(1000*(end-1-i)/fps)).pose_landmarks
                    if i in targets and len(poses) == 1:
                        points = [dict(x=p.x, y=p.y, visibility=p.visibility, presence=p.presence)
                                  for p in poses[0]]
                        backward[i] = dict(i=i, t=round(1000*i/fps), image=points)
    finally:
        capture.release()
    data = dict(backward=backward, sha256=digest, fps=fps, width=width, height=height, rows=rows)
    local_file(Path("stills") / (clip + ".still.json")).write_text(json.dumps(data), encoding="utf-8")


if __name__ == "__main__":
    if len(sys.argv) != 1:
        raise SystemExit("Run without arguments from the dataset directory")
    labels = local_file(Path("all-clips.json"))
    local_file(Path("stills")).mkdir(exist_ok=True)
    for label in json.loads(labels.read_text(encoding="utf-8-sig")):
        if label["id"] == "lunge":
            extract(label)
