import assert from 'node:assert/strict';

// Hand-built persisted legacy session, shaped by sessions.test.mjs and the
// recorder/storage source. No recorder, replay, media, or storage is used.
function legacySession() {
  return {
    id: 't32_synthetic_legacy',
    recordedAt: '2000-01-01T00:00:00.000Z',
    exerciseId: 'squat',
    frameCount: 2,
    durationMs: 523,
    finalReps: 1,
    frames: [
      {
        timeMs: 0,
        landmarks: null,
        angles: {
          leftKnee: 91.5, rightKnee: 94, leftHip: 102.5, rightHip: 0,
          leftElbow: 167, rightElbow: 166, leftShoulder: 18, rightShoulder: 19,
        },
        rawAngles: { leftKnee: 93, rightKnee: null },
        phase: 'down',
        status: 'rise',
        reps: 0,
      },
      {
        timeMs: 523,
        landmarks: Array.from({ length: 33 }, (_, i) => i === 23 ? [0.42, 0.62, -0.03, 0.91] : null),
        angles: { leftKnee: 170, rightKnee: 168, leftHip: null, rightHip: 151, rightShoulder: 16 },
        phase: 'ready',
        status: 'completed',
        reps: 1,
      },
    ],
    hasVideo: false,
    videoMimeType: null,
  };
}

export function separatedFixture() {
  return {
    session: legacySession(),
    // Invented sidecar field names, coordinates, and markers, not a schema.
    visualSidecar: {
      marker: 'T32_FAKE_VISUAL_ONLY',
      frames: [{
        timeMs: 0,
        rawFaceLandmarks: [{ x: 0.12, y: 0.34, marker: 'T32_FAKE_FACE_ONLY' }],
        rawHandLandmarks: [{ x: 0.56, y: 0.78, marker: 'T32_FAKE_HAND_ONLY' }],
      }],
    },
  };
}

export function embeddedFixture() {
  const { session, visualSidecar } = separatedFixture();
  const { rawFaceLandmarks, rawHandLandmarks } = visualSidecar.frames[0];
  // Probe a top-level sidecar and extra frame properties independently.
  const [first, ...rest] = session.frames;
  return {
    ...session,
    visualSidecar,
    frames: [{ ...first, rawFaceLandmarks, rawHandLandmarks }, ...rest],
  };
}

const syntheticTokens = [
  'visualSidecar', 'rawFaceLandmarks', 'rawHandLandmarks',
  'T32_FAKE_VISUAL_ONLY', 'T32_FAKE_FACE_ONLY', 'T32_FAKE_HAND_ONLY',
];

export function assertFixtureHasSidecar(input) {
  const serialized = JSON.stringify(input);
  for (const token of syntheticTokens) {
    assert.ok(serialized.includes(token), `Invalid fixture: missing ${token}`);
  }
}

export function assertNoSyntheticSidecar(output) {
  const leaked = syntheticTokens.filter(token => output.includes(token));
  assert.deepEqual(leaked, [], 'default output contains synthetic sidecar fields or markers');
}
