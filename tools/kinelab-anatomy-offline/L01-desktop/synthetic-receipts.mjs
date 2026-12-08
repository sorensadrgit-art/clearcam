// In-memory stand-ins for the pinned probe's receipt shape. No receipt files are used.
export const leftPair = Object.freeze({ leftHip: 92, leftKnee: 105 });
export const rightPair = Object.freeze({ rightHip: 88, rightKnee: 102 });

export function syntheticReceipt(angles = [leftPair, leftPair, leftPair]) {
  const motionFrames = angles.map((row, index) => ({
    index, timestampMs: index * 33, clock: 'synthetic-frame-clock',
    angles: { ...row }, quality: 'good', reps: 0, phase: null,
  }));
  return {
    format: 'kinelab-t01-device-probe/1',
    source: 'camera-request', // Synthetic field value, not an actual camera request.
    hardwareEligible: true,
    qualifications: [],
    environment: {
      ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/136.0.0.0 Safari/537.36',
      android: false, secureContext: true,
    },
    inference: { attempts: 4, detected33: 3 },
    settings: { exercise: { activeExercise: 'squat' }, tracking: { angleDimension: 'auto' } },
    motionCoverage: { total: motionFrames.length, valid: motionFrames.length },
    motionFrames,
    stages: [
      { stage: 'detectForVideo', clock: 'interval', n: 4, p50Ms: 4, p95Ms: 6 },
      { stage: 'overlay', clock: 'synthetic-frame-clock', n: 3, p50Ms: 8, p95Ms: 12 },
    ],
    cleanup: { allTracksEnded: true, startAvailable: true },
  };
}

export function syntheticScenarios() {
  const free = syntheticReceipt([]);
  free.settings.exercise.activeExercise = 'free';
  free.hardwareEligible = false;
  free.qualifications = ['Free Tracking diagnostic only.'];
  free.freeTracking = { overlaySnapshots: 3 };

  const replay = syntheticReceipt();
  replay.source = 'replay-smoke';
  replay.hardwareEligible = false;
  replay.qualifications = ['Replay smoke, not hardware evidence.'];

  const cleanupIncomplete = syntheticReceipt();
  cleanupIncomplete.cleanup.allTracksEnded = false;
  cleanupIncomplete.hardwareEligible = false;
  cleanupIncomplete.qualifications = ['Stock Stop did not end every track; the probe requested cleanup.'];

  return [
    syntheticReceipt([{}, {}, {}]), // Prior timing-only shape: quality counts, but no finite hip/knee angles.
    syntheticReceipt([{ leftHip: 90, rightKnee: 100 }, { rightHip: 80 }]), // Partial, no same-side pair.
    syntheticReceipt([leftPair, rightPair, leftPair]), // Every row is paired, but the side changes each time.
    syntheticReceipt([leftPair, leftPair, {}, rightPair]), // One observable run; gaps remain visible.
    syntheticReceipt(),
    cleanupIncomplete,
    free,
    replay,
  ];
}
