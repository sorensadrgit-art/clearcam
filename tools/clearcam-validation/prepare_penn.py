"""Prepare first three test clips per action. Requires duckdb and opencv-python."""
from pathlib import Path
import json
import sys
import urllib.request

import cv2
import duckdb

root = Path(sys.argv[1])
offset = int(sys.argv[2]) if len(sys.argv)>2 else 0
root.mkdir(exist_ok=True, parents=True)
base = 'https://huggingface.co/datasets/dronefreak/Penn-Action/resolve/main/'


def fetch(name, source):
    path = root / name
    if not path.exists():
        urllib.request.urlretrieve(base + source, path)
    return str(path)


db = duckdb.read_parquet(fetch('penn.parquet', 'annotations/test.parquet'))
records = []
for action in ['squat', 'jumping_jacks', 'clean_and_jerk']:
    for row in db.filter(f"action='{action}'").order('sequence_id').limit(3,offset).fetchall():
        clip = dict(zip(db.columns, row))
        name = clip['sequence_id']
        video = cv2.VideoCapture(fetch('penn'+name+'.mp4', 'data/test/'+name+'.mp4'))
        for i in range(clip['num_frames']):
            ok, frame = video.read()
            if not ok:
                raise ValueError((name, i))
            frame = frame[:clip['height'], :clip['width']]
            if not cv2.imwrite(str(root / f'{name}-{i}.png'), frame):
                raise IOError(name)
        if video.read()[0]:
            raise ValueError('extra frames')
        video.release()
        records.append(clip)
(root / 'penn.json').write_text(json.dumps(records))
