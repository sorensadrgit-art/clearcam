"""Task 2.5: one scoring manifest per camera and movement. Paths are relative to this folder."""
import json
SUBJECTS = [2, 3, 4, 5, 7, 8, 9, 10, 11]  # P01..P09, protocol amendment 2026-12-24
SETS = {'squat-both': ('squat', ['squats1', 'squatsAsym1']), 'squats1': ('squat', ['squats1']), 'squatsAsym1': ('squat', ['squatsAsym1']),
        'STS1': ('sit_to_stand', ['STS1']), 'STSweakLegs1': ('sit_to_stand', ['STSweakLegs1'])}
for cam in ['Cam0', 'Cam4', 'Cam1', 'Cam3']:
    for name, (exercise, trials) in SETS.items():
        m = {'exercise': exercise, 'source': 'live', 'joints': ['knee_angle_r:rightKnee:flexion', 'knee_angle_l:leftKnee:flexion'],
             'trials': [{'person': f'P{i + 1:02d}', 'app': f'live-full/P{i + 1:02d}/{t}_{cam}.json',
                         'ref': f'../opencap/LabValidation_withVideos/subject{s}/OpenSimData/Mocap/IK/{t}.mot'}
                        for i, s in enumerate(SUBJECTS) for t in trials]}
        json.dump(m, open(f'manifest-{name}-{cam}.json', 'w'), indent=1)
print('manifests', 4 * len(SETS))
