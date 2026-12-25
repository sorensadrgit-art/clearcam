"""Task 2.8: REHAB24-6 squats as clips plus knee references, for FITTING the correction only (never for scoring).

  python rehab_prepare.py REHAB_DIR OUT_DIR

Reads videos.zip, 3d_joints.zip and Segmentation.csv from REHAB_DIR. Each recording is cut into one clip per
unbroken stretch in one direction, so a clip has one view and stays under the clip runner's 3600 frames:
  facing camera 17  ->  camera 18 sees the side           (view "side")
  half-profile      ->  both cameras see the half-profile (view "half")
Camera 17's front view is not used: the gate is not judged on a front view.
Beside each clip goes a .csv: time, both knee angles (180 = straight), and the same two again with everything
blank except the usable repetitions ("_ok"). clips.json lists them. Everything stays outside the repo.
Needs numpy and ffmpeg.
"""
import csv
import hashlib
import io
import json
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

import numpy as np

FPS = 30
PAD = 30         # frames kept before the first and after the last repetition of a direction
MARGIN = 15      # frames around a usable repetition that stay readable: the app's rep window is not the label's
MAX_EXTRA = 1    # extra_person above this (a noticeable part of someone else in the picture) is left out
KNEES = {'knee_r': (21, 22, 23), 'knee_l': (16, 17, 18)}  # UpLeg, Leg, Foot in joints_names.txt


def knee_angles(joints):
    """{column: interior angle per frame}. joints: frames x 26 x (x, y, z[, 1])."""
    if joints.ndim != 3 or joints.shape[1] != 26 or joints.shape[2] not in (3, 4):
        raise ValueError(f'unexpected joint array {joints.shape}')
    if joints.shape[2] == 4 and not np.allclose(joints[..., 3], 1):
        raise ValueError('the fourth value of a joint is not 1, so x, y, z cannot be assumed')
    out = {}
    for name, (hip, knee, ankle) in KNEES.items():
        u, v = joints[:, hip, :3] - joints[:, knee, :3], joints[:, ankle, :3] - joints[:, knee, :3]
        cos = (u * v).sum(1) / (np.linalg.norm(u, axis=1) * np.linalg.norm(v, axis=1))
        out[name] = np.degrees(np.arccos(np.clip(cos, -1, 1)))
    return out


def plan_clips(rows):
    """One entry per clip from the Segmentation.csv rows of the squat (exercise 6).

    A clip is an unbroken stretch in one direction. A person may turn back to a direction they
    had before (PM_105 does); that is a second clip, not a longer one.
    """
    stretches = []
    for r in sorted((r for r in rows if r['exercise_id'] == '6'), key=lambda r: (r['video_id'], int(r['first_frame']))):
        key = (r['video_id'], r['person_id'], r['cam17_orientation'])
        if stretches and stretches[-1][0] == key:
            stretches[-1][1].append(r)
            continue
        if stretches and stretches[-1][0][0] == key[0] and int(r['first_frame']) <= max(int(q['last_frame']) for q in stretches[-1][1]):
            raise ValueError(f'{key[0]}: repetitions in two directions overlap in time, so they cannot be cut apart')
        stretches.append((key, [r]))
    clips = []
    for (video, person, facing), reps in stretches:
        cameras = {'front': [('18', 'side')], 'half-profile': [('17', 'half'), ('18', 'half')]}.get(facing)
        if cameras is None:
            raise ValueError(f'{video}: unexpected direction {facing}')
        for camera, view in cameras:
            name = f'{video}_c{camera}_{view}'
            again = sum(c['name'].split('-')[0] == name for c in clips)
            ok = [r for r in reps if r['mocap_erroneous'] == '0' and int(r[f'extra_person_in_cam{camera}']) <= MAX_EXTRA]
            clips.append({'name': f'{name}-{again + 1}' if again else name, 'video': video, 'person': f'R{int(person):02d}', 'camera': camera, 'view': view,
                          'span': (int(reps[0]['first_frame']), max(int(r['last_frame']) for r in reps)), 'reps': len(reps),
                          'usable': [(int(r['first_frame']), int(r['last_frame'])) for r in ok]})
    return clips


def reference_csv(knees, start, stop, usable):
    """The reference for frames start..stop-1, with time 0 at the clip's first frame."""
    keep = np.zeros(stop, bool)
    for first, last in usable:
        keep[max(start, first - MARGIN):last + MARGIN + 1] = True
    lines = ['time (s),knee_r,knee_l,knee_r_ok,knee_l_ok']
    for i in range(start, stop):
        values = [f'{knees[k][i]:.3f}' for k in ('knee_r', 'knee_l')]
        lines.append(','.join([f'{(i - start) / FPS:.6f}', *values, *(values if keep[i] else ['', ''])]))
    return '\n'.join(lines) + '\n'


def member(archive, ending):
    found = [n for n in archive.namelist() if n.endswith(ending)]
    if len(found) != 1:
        raise ValueError(f'{ending}: {len(found)} files in the zip, expected 1')
    return found[0]


def frame_count(path):
    return int(subprocess.run(['ffprobe', '-v', 'error', '-count_packets', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_packets', '-of', 'csv=p=0', str(path)],
                              check=True, capture_output=True, text=True).stdout.strip().strip(','))


def clip_range(span, video_frames, joint_frames):
    """(first frame, frame after the last). Both start together; six of the nine videos end one frame before the joints."""
    if abs(video_frames - joint_frames) > 1:
        raise ValueError(f'the video has {video_frames} frames and the joints {joint_frames}, so they may not line up')
    return max(0, span[0] - PAD), min(video_frames, joint_frames, span[1] + PAD + 1)


def main(rehab, out):
    rehab, out = Path(rehab), Path(out)
    out.mkdir(parents=True, exist_ok=True)
    with open(rehab / 'Segmentation.csv', newline='') as f:
        clips = plan_clips(list(csv.DictReader(f, delimiter=';')))
    with zipfile.ZipFile(rehab / 'videos.zip') as videos, zipfile.ZipFile(rehab / '3d_joints.zip') as joints, tempfile.TemporaryDirectory() as tmp:
        for clip in clips:
            knees = knee_angles(np.load(io.BytesIO(joints.read(member(joints, f'Ex6/{clip["video"]}-30fps.npy'))), allow_pickle=False))
            suffix = 'Camera17-30fps.mp4' if clip['camera'] == '17' else 'Camera18-30fps-transposed.mp4'
            source = Path(tmp) / f'{clip["video"]}-{clip["camera"]}.mp4'
            if not source.exists():
                source.write_bytes(videos.read(member(videos, f'Ex6/{clip["video"]}-{suffix}')))
            start, stop = clip_range(clip['span'], frame_count(source), len(knees['knee_r']))
            target = out / f'{clip["name"]}.mp4'
            subprocess.run(['ffmpeg', '-nostdin', '-v', 'error', '-y', '-i', str(source), '-an', '-vf', f'trim=start_frame={start}:end_frame={stop},setpts=PTS-STARTPTS,fps={FPS}',
                            '-c:v', 'libx264', '-crf', '16', str(target)], check=True)
            count = frame_count(target)
            if count != stop - start:
                raise ValueError(f'{clip["name"]}: the clip has {count} frames, the reference {stop - start}')
            (out / f'{clip["name"]}.csv').write_text(reference_csv(knees, start, stop, clip['usable']))
            clip.update(frames=stop - start, firstFrame=start, sha256=hashlib.sha256(target.read_bytes()).hexdigest(), usable=len(clip['usable']))
            del clip['span']
            print(f'{clip["name"]} {clip["person"]}: {clip["frames"]} frames, {clip["usable"]} of {clip["reps"]} repetitions usable', flush=True)
    (out / 'clips.json').write_text(json.dumps(clips, indent=1))
    print(f'REHAB-PREPARED clips {len(clips)}')


if __name__ == '__main__':
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    main(*sys.argv[1:])
