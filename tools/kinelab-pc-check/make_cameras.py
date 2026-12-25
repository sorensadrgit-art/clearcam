"""Turn OpenCap's own camera calibration into the camera files pc_check.py --recipe paper needs.

    <PBL>/.venv/bin/python make_cameras.py /mnt/c/kinelab-data/opencap/LabValidation_withVideos /mnt/c/kinelab-data/opencap-prepared

Writes P01/Cam0.camera.json and so on. Reads calibration files only, never a knee angle.
Lens: the phone's measured matrix and distortion. Tilt: from the calibration board, which hangs on the wall. A phone in
use would get the same thing from its own motion sensor. If the board hung slightly off plumb, the tilt is off by as much.
"""
import json
import pickle
import re
import sys
from pathlib import Path

SUBJECTS = [2, 3, 4, 5, 7, 8, 9, 10, 11]  # P01 to P09, as fixed in PROTOCOL.md
CAMERAS = ['Cam0', 'Cam4']
ALLOWED = {('numpy.core.multiarray', '_reconstruct'), ('numpy._core.multiarray', '_reconstruct'),
           ('numpy', 'ndarray'), ('numpy', 'dtype'), ('_codecs', 'encode')}


class PlainArrays(pickle.Unpickler):
    """A pickle can run code. These should hold only numpy arrays, so anything else is refused."""

    def find_class(self, module, name):
        if (module, name) not in ALLOWED:
            raise pickle.UnpicklingError(f'refused {module}.{name}')
        return super().find_class(module, name)


def camera_from_opencap(calibration, phone):
    """The board's y axis points down the wall, so up in the camera's frame is minus the rotation's second column."""
    height, width = (int(row[0]) for row in calibration['imageSize'])
    return {'format': 'kinelab-detective.camera/1', 'lens': phone, 'width': width, 'height': height,
            'matrix': calibration['intrinsicMat'], 'distortion': calibration['distortion'][0],
            'up': [-row[1] for row in calibration['rotation']]}


def main(source, out):
    for i, subject in enumerate(SUBJECTS):
        folder = Path(source) / f'subject{subject}'
        phones = dict(re.findall(r'(Cam\d): (\S+)', (folder / 'sessionMetadata.yaml').read_text(encoding='utf-8')))
        for cam in CAMERAS:
            with open(folder / 'VideoData' / 'Session0' / cam / 'cameraIntrinsicsExtrinsics.pickle', 'rb') as f:
                calibration = {k: v.tolist() for k, v in PlainArrays(f).load().items()}
            target = Path(out) / f'P{i + 1:02d}' / f'{cam}.camera.json'
            camera = camera_from_opencap(calibration, phones[cam])
            target.write_text(json.dumps(camera), encoding='utf-8')
            print(target, camera['lens'], 'up', [round(c, 3) for c in camera['up']])


if __name__ == '__main__':
    sys.exit(main(*sys.argv[1:]))
