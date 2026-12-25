"""The PC check: re-measure one saved clip with PBL and write a kinelab-detective.pc-check/1 file.

Run inside PBL's own environment, from PBL's folder (PBL is not in this repo and must stay out of it):
    PYTHONPATH=. .venv/bin/python <repo>/tools/kinelab-pc-check/pc_check.py CLIP --capture-id P01-squat-1 --out out.json

Two recipes. `demo` (the default) is PBL's demo as shipped (main.py). `paper` restores the published settings as far
as PBL's released code and one saved clip allow, and needs --camera, a file from make_cameras.py. The report says which.
What `paper` restores, and what it cannot, is in docs/detective/PROTOCOL.md (amendment of 2026-12-24).
"""
import argparse
import hashlib
import json
import math
import subprocess
import sys
from pathlib import Path

FORMAT = 'kinelab-detective.pc-check/1'
CAMERA_FORMAT = 'kinelab-detective.camera/1'
SETTING_KEYS = {'iterations', 'confidence', 'tilt', 'lens'}
# Paper: Peiffer et al., PMC13562619, Methods. Demo: main.py at the pinned commit.
VIEWS = 10            # augmented versions of each frame
HALF_CONFIDENCE_MM = 30
CONFIDENCE_WIDTH_MM = 10
PAPER_SAMPLES = 300   # time points per step
PAPER_LR_END = 1e-6
XML = 'monocular_demos/biomechanics_mjx/data/humanoid/humanoid_torque.xml'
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


def spread_to_confidence(mm):
    """The paper's sigmoid: one half at 30 mm of spread, 10 mm wide."""
    return 1 / (1 + math.exp(min((mm - HALF_CONFIDENCE_MM) / CONFIDENCE_WIDTH_MM, 700)))  # 700: exp's limit


def view_confidence(views):
    """views[view][keypoint] = (x, y, z) in mm, one frame. One confidence per keypoint.

    As in the authors' own pipeline (PosePipeline, wrappers/bridging.py): bring every view to the same overall
    scale, then take the root of the summed x, y and z variances across views.
    """
    power = [sum(c * c for point in v for c in point) for v in views]
    mean_power = sum(power) / len(power)
    scale = [math.sqrt(mean_power / p) for p in power]
    out = []
    for k in range(len(views[0])):
        variance = 0.0
        for axis in range(3):
            values = [v[k][axis] * f for v, f in zip(views, scale)]
            mean = sum(values) / len(values)
            variance += sum((x - mean) ** 2 for x in values) / len(values)
        out.append(spread_to_confidence(math.sqrt(variance)))
    return out


def tilt_rotvec(up):
    """`up` is the direction away from the ground, in the camera's frame (x right, y down, z forward).

    Returns PBL's phone attitude: the camera-to-world rotation as a rotation vector, world z up. One picture says
    nothing about compass heading, so the camera is said to look along world x. PBL's model faces along x at rest,
    so left-side and right-side cameras start equally far from the answer.
    """
    n = math.sqrt(sum(c * c for c in up))
    z = [c / n for c in up]
    level = math.sqrt(max(0.0, 1 - z[2] ** 2))
    if level < 0.1:
        raise ValueError('the camera points almost straight up or down, so its heading is undefined')
    x = [(f - z[2] * c) / level for f, c in zip((0.0, 0.0, 1.0), z)]
    y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]]
    m = [x, y, z]  # rows: the world axes written in the camera's frame, so m turns camera into world
    angle = math.acos(max(-1.0, min(1.0, (m[0][0] + m[1][1] + m[2][2] - 1) / 2)))
    if math.sin(angle) < 1e-3:
        raise ValueError('camera rotation too close to 0 or 180 degrees to write as a rotation vector')
    f = angle / (2 * math.sin(angle))
    return [f * (m[2][1] - m[1][2]), f * (m[0][2] - m[2][0]), f * (m[1][0] - m[0][1])]


def check_camera(camera, width, height):
    missing = {'format', 'lens', 'width', 'height', 'matrix', 'distortion', 'up'} - set(camera)
    if missing or camera['format'] != CAMERA_FORMAT:
        raise ValueError(f'not a {CAMERA_FORMAT} file (missing: {sorted(missing)})')
    if (camera['width'], camera['height']) != (width, height):
        raise ValueError(f"the lens is for {camera['width']}x{camera['height']}, the clip is {width}x{height}")
    return camera


def settings_for(recipe, steps, camera):
    if recipe == 'paper':
        if camera is None:
            raise ValueError('the paper recipe needs --camera')
        return {'iterations': steps or 25000, 'confidence': f'std-of-{VIEWS}-views', 'tilt': True,
                'lens': camera['lens']}
    if camera is not None:
        raise ValueError('the demo recipe uses its built-in lens and takes no --camera')
    return {'iterations': steps or 10000, 'confidence': 'ones', 'tilt': False, 'lens': 'galaxy-s20'}


def build_report(times, qpos, joint_names, found, clip_sha256, fps, engine_commit, settings, capture_id,
                 pbl_reprojection=None, recipe=None, tool_sha256=None):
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
    out = {'format': FORMAT, 'engine': 'pbl', 'engineCommit': engine_commit, 'settings': settings,
           'captureId': capture_id, 'clipSha256': clip_sha256, 'fps': fps, 'angles': angles, 'quality': quality}
    if recipe is not None:
        out['recipe'] = recipe
    if tool_sha256 is not None:
        out['toolSha256'] = tool_sha256
    return out


def setup_pbl():
    """Imports PBL, so it only runs in PBL's environment."""
    from monocular_demos.utils import jax_memory_limit, tensorflow_memory_limit
    tensorflow_memory_limit()
    jax_memory_limit()
    import jax
    jax.config.update('jax_enable_x64', True)


def clip_info(clip):
    import cv2
    cap = cv2.VideoCapture(clip)
    fps = cap.get(cv2.CAP_PROP_FPS)  # average frame rate, as PBL's demo uses
    size = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH)), int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    cap.release()
    return float(fps), size


def detect(clip, views=None):
    """2D and 3D keypoints per frame, with one weight per keypoint. `views` is None for the demo's detector call."""
    import numpy as np
    from monocular_demos.utils import load_metrabs, video_reader
    detector = load_metrabs()
    extra = {} if views is None else {'num_aug': views, 'average_aug': False}
    frames, _ = video_reader(clip, batch_size=2)
    kp3, kp2, found, weights = [], [], [], []
    for batch in frames:
        pred = detector.detect_poses_batched(batch, skeleton='bml_movi_87', **extra)
        for i in range(len(batch)):
            ok = len(pred['boxes'][i]) > 0  # PBL follows only the first person found
            found.append(ok)
            p3 = pred['poses3d'][i][0].numpy() if ok else np.zeros((87, 3))
            p2 = pred['poses2d'][i][0].numpy() if ok else np.zeros((87, 2))
            if ok and views is not None:
                if p3.shape != (views, 87, 3):
                    raise ValueError(f'expected {views} views of 87 keypoints, got {p3.shape}')
                weights.append(view_confidence(p3.tolist()))
                p3, p2 = p3.mean(axis=0), p2.mean(axis=0)
            else:
                weights += fit_weights([ok], 87)
            kp3.append(p3)
            kp2.append(p2)
    return dict(kp3=np.stack(kp3), kp2=np.stack(kp2), found=found, weights=np.asarray(weights))


def fit(kp3, kp2, weights, times, steps, camera=None):
    """PBL's fit. Without a camera: the demo's call. With one: the paper's, using that camera's lens and tilt."""
    import mujoco
    import numpy as np
    from monocular_demos.biomechanics_mjx.monocular_trajectory import fit_model, get_model
    from monocular_demos.dataset import MonocularDataset, get_samsung_calibration
    from monocular_demos.utils import joint_names
    lens, data_extra, model_extra, fit_extra = get_samsung_calibration(), {'phone_attitude': None}, {}, {}
    if camera is not None:
        import cv2
        k = np.asarray(camera['matrix'], dtype=float)
        # PBL's projection uses only the first distortion term. Straightening the 2D keypoints with the full lens
        # model, then projecting without distortion, is exact.
        kp2 = cv2.undistortPoints(kp2.reshape(-1, 1, 2).astype(float), k, np.asarray(camera['distortion'], dtype=float),
                                  P=k).reshape(kp2.shape)
        lens = {**lens, 'mtx': np.array([[k[0, 0], k[1, 1], k[0, 2], k[1, 2]]]) / 1000, 'dist': np.zeros((1, 5))}
        attitude = np.column_stack([times, np.tile(tilt_rotvec(camera['up']), (len(times), 1))])
        data_extra = {'phone_attitude': [attitude], 'sample_length': PAPER_SAMPLES}
        model_extra, fit_extra = {'nextra': 3}, {'lr_end_value': PAPER_LR_END}
    data = MonocularDataset(timestamps=[times.copy()], keypoints_2d=[kp2[None]], keypoints_3d=[kp3[None]],
                            # PBL wants (cameras, times, keypoints) arrays (dataset.py), hence the [None].
                            keypoint_confidence=[weights[None]], camera_params=lens, **data_extra)
    model = get_model(data, xml_path=XML, joint_names=joint_names, **model_extra)
    model, metrics = fit_model(model, data, lr_init_value=1e-3, max_iters=steps, **fit_extra)
    _, (qpos, _, _), _ = model(data.get_all_timestamps(0), trajectory_selection=0, steps=0, skip_action=True,
                               fast_inference=True, check_constraints=False)
    m = mujoco.MjModel.from_xml_path(XML)
    names = [None] * m.nq
    for j in range(m.njnt):
        names[m.jnt_qposadr[j]] = mujoco.mj_id2name(m, mujoco.mjtObj.mjOBJ_JOINT, j)
    qpos = np.asarray(qpos)
    if qpos.shape != (len(times), m.nq):
        raise ValueError(f'PBL returned qpos of shape {qpos.shape}, expected {(len(times), m.nq)}')
    return dict(qpos=qpos.tolist(), joint_names=names,
                pbl_reprojection=round(float(np.mean(np.asarray(metrics['mean_reprojection_raw']))), 3))


def measure(clip, steps, camera=None):
    import numpy as np
    fps, size = clip_info(clip)
    if camera:
        check_camera(camera, *size)
    setup_pbl()
    d = detect(clip, VIEWS if camera else None)
    times = np.arange(len(d['found'])) / fps
    fitted = fit(d['kp3'], d['kp2'], d['weights'], times, steps, camera)
    return dict(times=times.tolist(), found=d['found'], fps=fps, **fitted)


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument('clip')
    p.add_argument('--capture-id', required=True, help='a code such as P01-squat-1, never a name')
    p.add_argument('--out', required=True)
    p.add_argument('--recipe', choices=['demo', 'paper'], default='demo')
    p.add_argument('--camera', help='camera file from make_cameras.py; the paper recipe needs it')
    p.add_argument('--steps', type=int, help='default: 10000 for demo, 25000 for paper')
    a = p.parse_args(argv)
    commit = subprocess.run(['git', 'rev-parse', 'HEAD'], capture_output=True, text=True, check=True).stdout.strip()
    camera = json.loads(Path(a.camera).read_text(encoding='utf-8')) if a.camera else None
    settings = settings_for(a.recipe, a.steps, camera)
    report = build_report(clip_sha256=file_sha256(a.clip), engine_commit=commit, settings=settings,
                          capture_id=a.capture_id, recipe=a.recipe, tool_sha256=file_sha256(__file__),
                          **measure(a.clip, settings['iterations'], camera))
    Path(a.out).write_text(json.dumps(report), encoding='utf-8')
    knee = [v for _, v in report['angles']['rightKneeFlexionDeg']]
    print(f"wrote {a.out}: {len(knee)} frames, framesUsed={report['quality']['framesUsed']}, "
          f"right knee {min(knee):.1f} to {max(knee):.1f} deg")


if __name__ == '__main__':
    sys.exit(main())
