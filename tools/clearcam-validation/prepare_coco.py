"""Prepare the fixed, single-person, fully visible lower-body COCO 2017 val cohort."""
import collections
import concurrent.futures
import hashlib
import json
from pathlib import Path
import sys
import urllib.request

BASE = "https://huggingface.co/datasets/merve/coco/resolve/main/"


def fetch(url):
    with urllib.request.urlopen(BASE + url, timeout=25) as response:
        return response.read()


def prepare(root):
    output = Path(root)
    for folder in ("images/val", "labels/val"):
        (output / folder).mkdir(parents=True, exist_ok=True)
    path = output / "keypoints.json"
    if not path.exists():
        path.write_bytes(fetch("annotations/person_keypoints_val2017.json"))
    raw = path.read_bytes()
    if hashlib.sha256(raw).hexdigest() != "788e2dae83c86bd547be7fab269d6399df5671063d29a61360cdb2cc370d2b14":
        raise ValueError("COCO validation label digest changed")
    data = json.loads(raw)
    images = {item["id"]: item for item in data["images"]}
    people = collections.Counter(a["image_id"] for a in data["annotations"])
    cohort = [a for a in data["annotations"] if people[a["image_id"]] == 1
              and a["keypoints"][35::3] == [2] * 6]
    if len(cohort) != 316:
        raise ValueError("Unexpected COCO validation cohort")

    ids = sorted(a["image_id"] for a in cohort)
    (output / "cohort.json").write_text(json.dumps(ids))

    def save(a):
        image = images[a["image_id"]]
        name = f"{image['id']:012d}"
        jpg = output / "images/val" / (name + ".jpg")
        if not jpg.exists():
            raw = fetch("val2017/" + jpg.name)
            if not raw.startswith(b"\xff\xd8"):
                raise ValueError(name)
            jpg.write_bytes(raw)
        w, h = image["width"], image["height"]
        x, y, bw, bh = a["bbox"]
        values = [0, (x + bw / 2) / w, (y + bh / 2) / h, bw / w, bh / h]
        values.extend(v / (w, h, 1)[i % 3] for i, v in enumerate(a["keypoints"]))
        (output / "labels/val" / (name + ".txt")).write_text(" ".join(map(str, values)))

    with concurrent.futures.ThreadPoolExecutor(max_workers=5) as pool:
        list(pool.map(save, cohort))


if __name__ == "__main__":
    prepare(sys.argv[1])
