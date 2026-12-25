"""Does the paper recipe's lens and tilt handling give back knee angles we already know?  No clip and no detector.

Run inside PBL's environment, from PBL's folder:  PYTHONPATH=. .venv/bin/python <repo>/tools/kinelab-pc-check/check_paper_fit.py CAMERA.json
Poses PBL's own body model in a made-up squat, 3 m away and turned 110 degrees from the camera, works out what that
camera would see, and fits it with pc_check.fit. A wrong axis, sign or lens shows up as a wrong knee. It says nothing
about accuracy on video: the made-up keypoints have no noise.
"""
import json
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import pc_check  # noqa: E402

LIMIT_DEG = 1.0


def main(camera_file, steps=25000):
    camera = json.loads(Path(camera_file).read_text(encoding='utf-8'))
    pc_check.check_camera(camera, camera['width'], camera['height'])
    pc_check.setup_pbl()
    import cv2
    import mujoco
    import numpy as np
    from monocular_demos.utils import joint_names
    m = mujoco.MjModel.from_xml_path(pc_check.XML)
    d = mujoco.MjData(m)
    q = {mujoco.mj_id2name(m, mujoco.mjtObj.mjOBJ_JOINT, j): m.jnt_qposadr[j] for j in range(m.njnt)}
    sites = [mujoco.mj_name2id(m, mujoco.mjtObj.mjOBJ_SITE, n) for n in joint_names]
    to_camera = cv2.Rodrigues(np.asarray(pc_check.tilt_rotvec(camera['up'])))[0].T
    times = np.arange(300) / 30
    bend = (1 - np.cos(2 * np.pi * times / 3)) / 2  # 0 to 1, a squat every 3 s
    knee = {'knee_angle_r': np.radians(5 + 95 * bend), 'knee_angle_l': np.radians(10 + 75 * bend)}  # unequal on purpose
    kp3, kp2 = [], []
    for i in range(len(times)):
        d.qpos[:] = 0
        d.qpos[q['pelvis_tx']], d.qpos[q['pelvis_ty']] = 3.0, -1.4 - 0.4 * bend[i]
        d.qpos[q['pelvis_rotation']] = np.radians(110)
        for side in 'rl':
            d.qpos[q[f'knee_angle_{side}']] = -knee[f'knee_angle_{side}'][i]
            d.qpos[q[f'hip_flexion_{side}']] = 0.8 * knee[f'knee_angle_{side}'][i]
            d.qpos[q[f'ankle_angle_{side}']] = 0.3 * knee[f'knee_angle_{side}'][i]
        mujoco.mj_forward(m, d)
        seen = d.site_xpos[sites] @ to_camera.T * 1000
        kp3.append(seen)
        kp2.append(cv2.projectPoints(seen, np.zeros(3), np.zeros(3), np.asarray(camera['matrix'], dtype=float),
                                     np.asarray(camera['distortion'], dtype=float))[0][:, 0])
    kp3, kp2 = np.stack(kp3), np.stack(kp2)
    print(f"made-up person in the picture: x {kp2[..., 0].min():.0f} to {kp2[..., 0].max():.0f} of {camera['width']}, "
          f"y {kp2[..., 1].min():.0f} to {kp2[..., 1].max():.0f} of {camera['height']}")
    start = time.time()
    out = pc_check.fit(kp3, kp2, np.full(kp2.shape[:2], pc_check.spread_to_confidence(0)), times, int(steps), camera)
    qpos, worst = np.asarray(out['qpos']), 0.0
    for name, truth in knee.items():
        error = np.degrees(-qpos[:, out['joint_names'].index(name)] - truth)
        worst = max(worst, float(np.abs(error).mean()))
        print(f'{name}: mean error {error.mean():+.2f}, mean absolute {np.abs(error).mean():.2f}, '
              f'largest {np.abs(error).max():.2f} deg')
    print(f"{'PASS' if worst <= LIMIT_DEG else 'FAIL'} (limit {LIMIT_DEG} deg mean absolute), fit took {time.time() - start:.0f} s")
    return 0 if worst <= LIMIT_DEG else 1


if __name__ == '__main__':
    sys.exit(main(*sys.argv[1:]))
