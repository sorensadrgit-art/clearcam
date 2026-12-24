"""The PC check: re-measure one saved clip with PBL and write a kinelab-detective.pc-check/1 file.

Run inside PBL's own environment, from PBL's folder (PBL is not in this repo and must stay out of it):
    PYTHONPATH=. .venv/bin/python <repo>/tools/kinelab-pc-check/pc_check.py CLIP --capture-id P01-squat-1 --out out.json

Settings are PBL's demo settings (main.py), not the paper's; the file says so in "settings".
"""
import argparse
import hashlib
import json
import math
import subprocess
import sys
from pathlib import Path

FORMAT = 'kinelab-detective.pc-check/1'
SETTING_KEYS = {'iterations', 'confidence', 'tilt', 'lens'}
# series name -> (PBL joint, sign). PBL's knee angle is negative in flexion (range -2.79 to 0.17 rad).
SERIES = {
    'rightKneeFlexionDeg': ('knee_angle_r', -1), 'leftKneeFlexionDeg': ('knee_angle_l', -1),
    'rightHipAdductionDeg': ('hip_adduction_r', 1), 'leftHipAdductionDeg': ('hip_adduction_l', 1),
}


def file_sha256(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for block in iter(lambda: f.read(1 << 20), b''):
            h.update(block)
    return h.hexdigest()


def fit_weights(found, n_keypoints):
    """One weight per keypoint of each frame: 1 where a person was found, 0 where none was.

    PBL multiplies each keypoint's error by this weight (monocular_trajectory.py), so the zeros put
    in place of a missing person pull on the fit not at all. At weight 1 they count as real
    observations at the origin, and move the fitted pose of the frames around them.
    """
    return [[1.0 if ok else 0.0] * n_keypoints for ok in found]


def build_report(times, qpos, joint_names, found, clip_sha256, fps, engine_commit, settings, capture_id,
                 pbl_reprojection=None):
    """Plain lists in, the report dict out. A frame where no person was found is left out, never filled in."""
    if set(settings) != SETTING_KEYS:
        raise ValueError(f'settings must have exactly {sorted(SETTING_KEYS)}')
    missing = [j for j, _ in SERIES.values() if j not in joint_names]
    if missing:
        raise ValueError(f'PBL output has no joint {missing}')
    angles = {}
    for name, (joint, sign) in SERIES.items():
        col = joint_names.index(joint)
        points = [[round(float(t), 4), round(sign * math.degrees(row[col]), 3)]
                  for t, row, ok in zip(times, qpos, found) if ok]
        if any(not math.isfinite(v) for _, v in points):
            raise ValueError(f'{name} has a value that is not a number')
        angles[name] = points
    quality = {'framesUsed': round(sum(map(bool, found)) / len(found), 4)}
    if pbl_reprojection is not None:
        quality['pblMeanReprojectionRaw'] = pbl_reprojection  # PBL's own loss term; its unit is not verified
    return {'format': FORMAT, 'engine': 'pbl', 'engineCommit': engine_commit, 'settings': settings,
            'captureId': capture_id, 'clipSha256': clip_sha256, 'fps': fps, 'angles': angles, 'quality': quality}


def measure(clip, steps):
    """Detection and fit with the demo's settings. Imports PBL, so it only runs in PBL's environment."""
    from monocular_demos.utils import jax_memory_limit, tensorflow_memory_limit
    tensorflow_memory_limit()
    jax_memory_limit()
    import cv2
    import jax
    import numpy as np
    from monocular_demos.biomechanics_mjx.monocular_trajectory import fit_model, get_model
    from monocular_demos.dataset import MonocularDataset, get_samsung_calibration
    from monocular_demos.utils import joint_names, load_metrabs, video_reader
    jax.config.update('jax_enable_x64', True)

    detector = load_metrabs()
    frames, _ = video_reader(clip, batch_size=2)
    kp3, kp2, found = [], [], []
    for batch in frames:
        pred = detector.detect_poses_batched(batch, skeleton='bml_movi_87')
        for i in range(len(batch)):
            ok = len(pred['boxes'][i]) > 0  # PBL follows only the first person found
            found.append(ok)
            kp3.append(pred['poses3d'][i][0].numpy() if ok else np.zeros((87, 3)))
            kp2.append(pred['poses2d'][i][0].numpy() if ok else np.zeros((87, 2)))
    kp3, kp2 = np.stack(kp3), np.stack(kp2)
    cap = cv2.VideoCapture(clip)
    fps = cap.get(cv2.CAP_PROP_FPS)  # average frame rate, as PBL's demo uses
    cap.release()
    times = np.arange(len(kp3)) / fps
    data = MonocularDataset(timestamps=[times], keypoints_2d=[kp2[None]], keypoints_3d=[kp3[None]],
                            # PBL wants (cameras, times, keypoints) arrays (dataset.py), hence the array and [None].
                            keypoint_confidence=[np.asarray(fit_weights(found, kp2.shape[1]))[None]],
                            camera_params=get_samsung_calibration(), phone_attitude=None)
    model = get_model(data, xml_path='monocular_demos/biomechanics_mjx/data/humanoid/humanoid_torque.xml',
                      joint_names=joint_names)
    model, metrics = fit_model(model, data, lr_init_value=1e-3, max_iters=steps)
    _, (qpos, _, _), _ = model(data.get_all_timestamps(0), trajectory_selection=0, steps=0, skip_action=True,
                               fast_inference=True, check_constraints=False)
    import mujoco
    m = mujoco.MjModel.from_xml_path('monocular_demos/biomechanics_mjx/data/humanoid/humanoid_torque.xml')
    names = [None] * m.nq
    for j in range(m.njnt):
        names[m.jnt_qposadr[j]] = mujoco.mj_id2name(m, mujoco.mjtObj.mjOBJ_JOINT, j)
    qpos = np.asarray(qpos)
    if qpos.shape != (len(times), m.nq):
        raise ValueError(f'PBL returned qpos of shape {qpos.shape}, expected {(len(times), m.nq)}')
    return dict(times=times.tolist(), qpos=qpos.tolist(), joint_names=names, found=found, fps=float(fps),
                pbl_reprojection=round(float(np.mean(np.asarray(metrics['mean_reprojection_raw']))), 3))


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument('clip')
    p.add_argument('--capture-id', required=True, help='a code such as P01-squat-1, never a name')
    p.add_argument('--out', required=True)
    p.add_argument('--steps', type=int, default=10000)
    a = p.parse_args(argv)
    commit = subprocess.run(['git', 'rev-parse', 'HEAD'], capture_output=True, text=True, check=True).stdout.strip()
    settings = {'iterations': a.steps, 'confidence': 'ones', 'tilt': False, 'lens': 'galaxy-s20'}
    report = build_report(clip_sha256=file_sha256(a.clip), engine_commit=commit, settings=settings,
                          capture_id=a.capture_id, **measure(a.clip, a.steps))
    Path(a.out).write_text(json.dumps(report), encoding='utf-8')
    knee = [v for _, v in report['angles']['rightKneeFlexionDeg']]
    print(f"wrote {a.out}: {len(knee)} frames, framesUsed={report['quality']['framesUsed']}, "
          f"right knee {min(knee):.1f} to {max(knee):.1f} deg")


if __name__ == '__main__':
    sys.exit(main())
