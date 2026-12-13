import test from 'node:test';
import assert from 'node:assert/strict';
import { ExerciseRegistry, defaultExerciseRegistry } from '../src/exercises/exercise-registry.mjs';
import { SquatExercise } from '../src/exercises/squat-exercise.mjs';
import { SitToStandExercise } from '../src/exercises/sit-to-stand-exercise.mjs';
import { LungeExercise } from '../src/exercises/lunge-exercise.mjs';
import { ShoulderAbductionExercise } from '../src/exercises/shoulder-abduction-exercise.mjs';
import { ShoulderFlexionExercise } from '../src/exercises/shoulder-flexion-exercise.mjs';
import { SingleLegBalanceExercise } from '../src/exercises/balance-exercise.mjs';
import { getJointAngles } from '../src/biomechanics/angle-calculations.mjs';

const point = (x, y, vis = 0.95) => ({ x, y, visibility: vis, presence: vis });
const blankPose = () => Array.from({ length: 33 }, () => point(0.5, 0.5));

test('ExerciseRegistry registers and discovers the 5 core exercises', () => {
  const reg = defaultExerciseRegistry;
  assert.equal(reg.has('squat'), true);
  assert.equal(reg.has('sit_to_stand'), true);
  assert.equal(reg.has('sit-to-stand'), true);
  assert.equal(reg.has('lunge'), true);
  assert.equal(reg.has('shoulder_abduction'), true);
  assert.equal(reg.has('shoulder-abduction'), true);
  assert.equal(reg.has('single_leg_balance'), true);
  assert.equal(reg.has('single-leg-balance'), true);
  assert.ok(reg.get('sit-to-stand'));
  assert.equal(reg.get('sit-to-stand').id, 'sit_to_stand');
  assert.equal(reg.getAll().length >= 5, true);
});

test('SquatExercise counts rep after controlled down and return to extension', () => {
  const squat = new SquatExercise();
  let state = squat.createState();

  const anglesSeq = [
    { leftKnee: 170, rightKnee: 170, time: 0 },
    { leftKnee: 110, rightKnee: 110, time: 100 },
    { leftKnee: 105, rightKnee: 105, time: 200 },
    { leftKnee: 100, rightKnee: 100, time: 450 },
    { leftKnee: 160, rightKnee: 160, time: 800 },
    { leftKnee: 165, rightKnee: 165, time: 900 },
  ];

  for (const item of anglesSeq) {
    state = squat.update(state, {
      angles: { leftKnee: item.leftKnee, rightKnee: item.rightKnee },
      timestampMs: item.time,
      trackingQuality: 'good',
    });
  }

  assert.equal(state.reps, 1);
  assert.equal(state.phase, 'ready');
  assert.ok(squat.getFeedback(state).includes('Repetition counted'));
});

test('SitToStandExercise tracks transition from seated to standing and back', () => {
  const sts = new SitToStandExercise();
  let state = sts.createState();

  // 1. Initial seated position: knee ~90 deg, hip ~90 deg
  state = sts.update(state, {
    angles: { leftKnee: 90, rightKnee: 90, leftHip: 90, rightHip: 90 },
    timestampMs: 0,
    trackingQuality: 'good',
  });
  assert.equal(state.phase, 'seated');

  // 2. Rising
  state = sts.update(state, {
    angles: { leftKnee: 135, rightKnee: 135, leftHip: 130, rightHip: 130 },
    timestampMs: 200,
    trackingQuality: 'good',
  });
  assert.equal(state.phase, 'rising');

  // 3. Standing: knees and hips extended >= 155 deg for 2 frames
  state = sts.update(state, {
    angles: { leftKnee: 165, rightKnee: 165, leftHip: 165, rightHip: 165 },
    timestampMs: 400,
    trackingQuality: 'good',
  });
  state = sts.update(state, {
    angles: { leftKnee: 165, rightKnee: 165, leftHip: 165, rightHip: 165 },
    timestampMs: 500,
    trackingQuality: 'good',
  });
  assert.equal(state.phase, 'standing');

  // 4. Sitting back down
  state = sts.update(state, {
    angles: { leftKnee: 125, rightKnee: 125, leftHip: 125, rightHip: 125 },
    timestampMs: 700,
    trackingQuality: 'good',
  });
  assert.equal(state.phase, 'sitting');

  // 5. Returned to seat
  state = sts.update(state, {
    angles: { leftKnee: 92, rightKnee: 92, leftHip: 90, rightHip: 90 },
    timestampMs: 900,
    trackingQuality: 'good',
  });
  state = sts.update(state, {
    angles: { leftKnee: 90, rightKnee: 90, leftHip: 90, rightHip: 90 },
    timestampMs: 1000,
    trackingQuality: 'good',
  });

  assert.equal(state.reps, 1);
  assert.equal(state.phase, 'seated');
});

test('SitToStandExercise drops incomplete repetition when tracking is lost mid-stand', () => {
  const sts = new SitToStandExercise();
  let state = sts.createState();

  // Rising
  state = sts.update(state, {
    angles: { leftKnee: 135, rightKnee: 135, leftHip: 130, rightHip: 130 },
    timestampMs: 100,
    trackingQuality: 'good',
  });

  // Tracking drops mid-movement
  state = sts.update(state, {
    angles: {},
    timestampMs: 200,
    trackingQuality: 'lost',
  });

  assert.equal(state.status, 'tracking-lost');
  assert.equal(state.reps, 0);
  assert.equal(state.phase, 'seated');
});

test('LungeExercise tracks lead-leg depth and standing recovery', () => {
  const lunge = new LungeExercise();
  let state = lunge.createState();

  // Standing upright
  state = lunge.update(state, {
    angles: { leftKnee: 170, rightKnee: 170 },
    timestampMs: 0,
    trackingQuality: 'good',
  });
  assert.equal(state.phase, 'standing');

  // Stepping forward into lunge: left knee flexes
  state = lunge.update(state, {
    angles: { leftKnee: 125, rightKnee: 155 },
    timestampMs: 200,
    trackingQuality: 'good',
  });
  assert.equal(state.phase, 'descending');
  assert.equal(state.leadLeg, 'left');

  // Reaching deep lunge position (<= 105 deg) for 2 frames
  state = lunge.update(state, {
    angles: { leftKnee: 95, rightKnee: 110 },
    timestampMs: 400,
    trackingQuality: 'good',
  });
  state = lunge.update(state, {
    angles: { leftKnee: 92, rightKnee: 108 },
    timestampMs: 500,
    trackingQuality: 'good',
  });
  assert.equal(state.phase, 'deep_lunge');

  // Recovering back to standing
  state = lunge.update(state, {
    angles: { leftKnee: 135, rightKnee: 140 },
    timestampMs: 700,
    trackingQuality: 'good',
  });
  assert.equal(state.phase, 'recovering');

  // Returned to upright standing >= 150 deg for 2 frames
  state = lunge.update(state, {
    angles: { leftKnee: 165, rightKnee: 165 },
    timestampMs: 950,
    trackingQuality: 'good',
  });
  state = lunge.update(state, {
    angles: { leftKnee: 168, rightKnee: 168 },
    timestampMs: 1100,
    trackingQuality: 'good',
  });

  assert.equal(state.reps, 1);
  assert.equal(state.phase, 'standing');
});

test('ShoulderAbductionExercise tracks overhead arm elevation and lowering', () => {
  const abd = new ShoulderAbductionExercise();
  let state = abd.createState();

  // Arms at side: ~30 deg
  state = abd.update(state, {
    angles: { leftShoulder: 30, rightShoulder: 30 },
    timestampMs: 0,
    trackingQuality: 'good',
  });
  assert.equal(state.phase, 'rest');

  // Raising arms
  state = abd.update(state, {
    angles: { leftShoulder: 90, rightShoulder: 92 },
    timestampMs: 200,
    trackingQuality: 'good',
  });
  assert.equal(state.phase, 'elevating');

  // Peak overhead reach (>= 140 deg for 2 frames)
  state = abd.update(state, {
    angles: { leftShoulder: 155, rightShoulder: 150 },
    timestampMs: 450,
    trackingQuality: 'good',
  });
  state = abd.update(state, {
    angles: { leftShoulder: 160, rightShoulder: 155 },
    timestampMs: 550,
    trackingQuality: 'good',
  });
  assert.equal(state.phase, 'peak');

  // Lowering arms
  state = abd.update(state, {
    angles: { leftShoulder: 95, rightShoulder: 90 },
    timestampMs: 750,
    trackingQuality: 'good',
  });
  assert.equal(state.phase, 'lowering');

  // Returned to rest (<= 45 deg for 2 frames)
  state = abd.update(state, {
    angles: { leftShoulder: 35, rightShoulder: 32 },
    timestampMs: 950,
    trackingQuality: 'good',
  });
  state = abd.update(state, {
    angles: { leftShoulder: 32, rightShoulder: 30 },
    timestampMs: 1050,
    trackingQuality: 'good',
  });

  assert.equal(state.reps, 1);
  assert.equal(state.phase, 'rest');
});

test('SingleLegBalanceExercise tracks timed hold and touchdown', () => {
  const bal = new SingleLegBalanceExercise();
  let state = bal.createState();

  const pose = blankPose();
  // Two feet down: left and right ankles at y = 0.8
  pose[27] = point(0.4, 0.8); // left ankle
  pose[28] = point(0.6, 0.8); // right ankle

  state = bal.update(state, {
    landmarks: pose,
    timestampMs: 0,
    trackingQuality: 'good',
  });
  assert.equal(state.phase, 'two_feet');

  // Lift left foot up (ankle moves to y = 0.7, diff = 0.8 - 0.7 = 0.1 > 0.055)
  // Stance leg is RIGHT
  pose[27] = point(0.4, 0.7);
  state = bal.update(state, {
    landmarks: pose,
    timestampMs: 100,
    trackingQuality: 'good',
  });
  assert.equal(state.phase, 'holding');
  assert.equal(state.stanceLeg, 'right');

  // Hold for 3.0 seconds, observed every 100 ms (unobserved time is never credited).
  for (let t = 200; t <= 3100; t += 100) {
    state = bal.update(state, {
      landmarks: pose,
      timestampMs: t,
      trackingQuality: 'good',
    });
  }
  assert.equal(state.phase, 'holding');
  assert.equal(state.currentHoldSec, 3.0);
  assert.equal(state.bestHoldSec, 3.0);

  // Touch left foot down
  pose[27] = point(0.4, 0.8);
  state = bal.update(state, {
    landmarks: pose,
    timestampMs: 3200,
    trackingQuality: 'good',
  });
  assert.equal(state.phase, 'touchdown');
  assert.equal(state.bestHoldSec, 3.0);
});

// Tracking-validity regressions (reviewed finding A2): a repetition counts only after its start
// posture was observed, and more than MAX_REP_TRACKING_GAP_MS without a valid frame (loss or stall)
// requires observing it again. Brief dropouts keep the counted-but-flagged behavior tested in
// rep-analysis.test.mjs.
const knees = deg => ({ leftKnee: deg, rightKnee: deg });
function feed(exercise, frames) {
  let state = exercise.createState();
  for (const [timestampMs, angles, trackingQuality = 'good'] of frames) {
    state = exercise.update(state, { angles, landmarks: null, timestampMs, trackingQuality });
  }
  return state;
}
const series = (from, count, angles, quality, step = 100) =>
  Array.from({ length: count }, (_, i) => [from + i * step, angles, quality]);

test('SquatExercise does not count a rep without an observed standing start', () => {
  const state = feed(new SquatExercise(), [
    ...series(0, 5, knees(100)),
    [500, knees(100), 'lost'],
    ...series(600, 15, knees(100)),
    ...series(2100, 5, knees(170)),
  ]);
  assert.equal(state.reps, 0);
});

test('SquatExercise needs a new observed stand after a long tracking loss or a stalled feed', () => {
  const afterLongLoss = feed(new SquatExercise(), [
    ...series(0, 3, knees(170)),
    ...series(300, 5, knees(100)),
    ...series(800, 13, knees(100), 'lost'),
    ...series(2100, 5, knees(100)),
    ...series(2600, 5, knees(170)),
    ...series(3100, 5, knees(100)),
    ...series(3600, 5, knees(170)),
  ]);
  assert.equal(afterLongLoss.reps, 1, 'only the squat that began from an observed stand counts');
  const afterStall = feed(new SquatExercise(), [
    ...series(0, 3, knees(170)),
    ...series(300, 5, knees(100)),
    ...series(2100, 5, knees(100)),
    ...series(2600, 5, knees(170)),
  ]);
  assert.equal(afterStall.reps, 0, 'a frozen feed does not complete the unobserved squat');
});

test('SquatExercise keeps an observed squat through a brief dropout', () => {
  const state = feed(new SquatExercise(), [
    ...series(0, 3, knees(170)),
    ...series(300, 3, knees(100)),
    [600, knees(100), 'lost'],
    ...series(700, 3, knees(100)),
    ...series(1000, 5, knees(170)),
  ]);
  assert.equal(state.reps, 1);
});

test('SquatExercise still counts a complete squat from a standing start', () => {
  const state = feed(new SquatExercise(), [
    ...series(0, 3, knees(170)),
    ...series(300, 5, knees(100)),
    ...series(800, 5, knees(170)),
  ]);
  assert.equal(state.reps, 1);
});

test('LungeExercise does not count a rep held through a tracking loss', () => {
  const state = feed(new LungeExercise(), [
    ...series(0, 3, knees(170)),
    ...series(300, 3, { leftKnee: 95, rightKnee: 150 }),
    ...series(600, 12, knees(95), 'lost'),
    ...series(1800, 6, { leftKnee: 95, rightKnee: 150 }),
    ...series(2400, 6, knees(170)),
  ]);
  assert.equal(state.reps, 0);
});

test('LungeExercise counts a lunge started from an observed stand after a loss', () => {
  const state = feed(new LungeExercise(), [
    [0, knees(95), 'lost'],
    ...series(100, 3, knees(170)),
    ...series(400, 6, { leftKnee: 95, rightKnee: 150 }),
    ...series(1000, 6, knees(170)),
  ]);
  assert.equal(state.reps, 1);
});

test('LungeExercise uses the selected upright threshold to arm a rep', () => {
  const countFrom = (sensitivity, startAngle) => feed(new LungeExercise({ sensitivity }), [
    ...series(0, 3, knees(startAngle)),
    ...series(300, 6, { leftKnee: 95, rightKnee: 150 }),
    ...series(900, 6, knees(170)),
  ]).reps;
  assert.equal(countFrom('forgiving', 144), 1);
  for (const sensitivity of ['normal', 'strict']) {
    assert.equal(countFrom(sensitivity, 149), 0, sensitivity);
    assert.equal(countFrom(sensitivity, 150), 1, sensitivity);
  }
});

test('ShoulderAbductionExercise does not count a rep when arms were raised through a loss', () => {
  const arms = deg => ({ leftShoulder: deg, rightShoulder: deg });
  const blocked = feed(new ShoulderAbductionExercise(), [
    ...series(0, 3, arms(160)),
    ...series(300, 12, arms(160), 'lost'),
    ...series(1500, 6, arms(160)),
    ...series(2100, 6, arms(20)),
  ]);
  assert.equal(blocked.reps, 0, 'arms raised before and through a long loss');
  const neverLowered = feed(new ShoulderAbductionExercise(), [...series(0, 6, arms(160)), ...series(600, 6, arms(20))]);
  assert.equal(neverLowered.reps, 0, 'no arms-down start was observed');
  const counted = feed(new ShoulderAbductionExercise(), [
    ...series(0, 3, arms(20)),
    ...series(300, 6, arms(160)),
    ...series(900, 6, arms(20)),
  ]);
  assert.equal(counted.reps, 1);
});

test('ShoulderAbductionExercise cannot borrow an observed start from the other arm', () => {
  const rightOnly = angle => ({ rightShoulder: angle });
  const frames = [
    ...series(0, 3, { leftShoulder: 20 }),
    ...series(300, 6, rightOnly(160)),
    ...series(900, 6, rightOnly(20)),
  ];
  assert.equal(feed(new ShoulderAbductionExercise(), frames).reps, 0);
  assert.equal(feed(new ShoulderAbductionExercise(), [
    ...frames,
    ...series(1500, 6, rightOnly(160)), ...series(2100, 6, rightOnly(20)),
  ]).reps, 1, 'the newly observed right-arm start enables its own subsequent cycle');
});

test('ShoulderAbductionExercise cannot count a peak on one arm and a return on the other', () => {
  const state = feed(new ShoulderAbductionExercise(), [
    ...series(0, 3, { leftShoulder: 20, rightShoulder: 20 }),
    ...series(300, 6, { leftShoulder: 160, rightShoulder: 20 }),
    ...series(900, 6, { rightShoulder: 20 }),
  ]);
  assert.equal(state.reps, 0);
});

test('ShoulderAbductionExercise invalidates one arm’s start when only the other remains visible', () => {
  const state = feed(new ShoulderAbductionExercise(), [
    ...series(0, 3, { leftShoulder: 20, rightShoulder: 20 }),
    ...series(300, 15, { leftShoulder: 20 }),
    ...series(1800, 6, { leftShoulder: 20, rightShoulder: 160 }),
    ...series(2400, 6, { leftShoulder: 20, rightShoulder: 20 }),
  ]);
  assert.equal(state.reps, 0);
});

test('ShoulderAbductionExercise counts an asynchronous bilateral raise only once', () => {
  const state = feed(new ShoulderAbductionExercise(), [
    [0, { leftShoulder: 20, rightShoulder: 20 }],
    [100, { leftShoulder: 110, rightShoulder: 105 }],
    ...series(200, 4, { leftShoulder: 160, rightShoulder: 160 }),
    ...series(600, 7, { leftShoulder: 20, rightShoulder: 160 }),
    [1300, { leftShoulder: 20, rightShoulder: 100 }],
    ...series(1400, 5, { leftShoulder: 20, rightShoulder: 20 }),
  ]);
  assert.equal(state.reps, 1);
});

test('ShoulderAbductionExercise confirms the arm that reaches the peak, not the initial lead', () => {
  const pairs = [[20, 20], [75, 65], [80, 155], [78, 160], [70, 155], [60, 150], [50, 100], [40, 20], [20, 20], [20, 20]];
  const state = feed(new ShoulderAbductionExercise(), pairs.map(([leftShoulder, rightShoulder], i) =>
    [100 * i, { leftShoulder, rightShoulder }]));
  assert.equal(state.reps, 1);
});

test('ShoulderAbductionExercise does not complete a legacy cycle without a recorded peak side', () => {
  const exercise = new ShoulderAbductionExercise();
  const { arms, activeSide, ...base } = exercise.createState();
  const legacy = { ...base, reps: 2, phase: 'lowering', enteredPeakAt: 300, restFrames: 1, lastRepAt: 0 };
  const state = exercise.update(legacy, {
    angles: { rightShoulder: 20 }, timestampMs: 700, trackingQuality: 'good',
  });
  assert.equal(state.reps, 2);
});

for (const Exercise of [ShoulderAbductionExercise, ShoulderFlexionExercise]) {
  test(`${Exercise.name} bridges a brief missing peak sample regardless of the other arm`, () => {
    for (const missing of [{}, { leftShoulder: 20 }]) {
      const state = feed(new Exercise(), [
        [0, { leftShoulder: 20, rightShoulder: 20 }],
        [100, { leftShoulder: 20, rightShoulder: 95 }],
        [200, { leftShoulder: 20, rightShoulder: 160 }],
        [300, missing],
        [400, { leftShoulder: 20, rightShoulder: 160 }],
        ...series(500, 7, { leftShoulder: 20, rightShoulder: 20 }),
      ]);
      assert.equal(state.reps, 1, JSON.stringify(missing));
    }
  });

  test(`${Exercise.name} requires fresh peak evidence after full tracking loss`, () => {
    const frames = peakFrameCount => [
      [0, { rightShoulder: 20 }], [100, { rightShoulder: 95 }],
      [200, { rightShoulder: 160 }], [300, {}, 'lost'],
      ...series(400, peakFrameCount, { rightShoulder: 160 }),
      ...series(800, 8, { rightShoulder: 20 }),
    ];
    assert.equal(feed(new Exercise({ sensitivity: 'strict' }), frames(2)).reps, 0);
    assert.equal(feed(new Exercise({ sensitivity: 'strict' }), frames(3)).reps, 1);
  });
}

// Reviewed finding A3: a single-leg hold credits only observed time after an observed two-foot start.
function balancePose(leftAnkleY, rightAnkleY = 0.8) {
  const pose = blankPose();
  pose[23] = point(0.45, 0.5);
  pose[24] = point(0.55, 0.5);
  pose[27] = point(0.4, leftAnkleY);
  pose[28] = point(0.6, rightAnkleY);
  return pose;
}
function feedBalance(frames) {
  const bal = new SingleLegBalanceExercise();
  let state = bal.createState();
  for (const [timestampMs, landmarks, trackingQuality = 'good'] of frames) {
    state = bal.update(state, { landmarks, timestampMs, trackingQuality });
  }
  return state;
}

test('SingleLegBalanceExercise needs an observed two-foot start and never credits a stall', () => {
  const raised = balancePose(0.7);
  const state = feedBalance([[0, raised], [100, raised], [5100, raised, 'partial']]);
  assert.equal(state.phase, 'two_feet');
  assert.ok(state.bestHoldSec <= 0.1, `bestHoldSec ${state.bestHoldSec}`);
});

test('SingleLegBalanceExercise ends a hold at a gap and credits only the observed part', () => {
  const down = balancePose(0.8);
  const raised = balancePose(0.7);
  const state = feedBalance([
    [0, down], [100, raised], [200, raised], [300, raised], [1300, raised], [1400, raised],
  ]);
  assert.equal(state.bestHoldSec, 0.2);
  assert.notEqual(state.phase, 'holding', 'a raised pose after a gap needs a new two-foot start');
});

test('SingleLegBalanceExercise does not resume a hold after a loss or a leg switch without feet down', () => {
  const down = balancePose(0.8);
  const leftUp = balancePose(0.7);
  const rightUp = balancePose(0.8, 0.7);
  const afterLoss = feedBalance([[0, down], [100, leftUp], [200, leftUp], [300, null, 'lost'], [400, leftUp], [500, leftUp]]);
  assert.notEqual(afterLoss.phase, 'holding');
  const afterSwitch = feedBalance([[0, down], [100, leftUp], [200, rightUp], [300, rightUp]]);
  assert.notEqual(afterSwitch.phase, 'holding');
  const resumed = feedBalance([[0, down], [100, leftUp], [200, null, 'lost'], [300, down], [400, leftUp], [500, leftUp]]);
  assert.equal(resumed.phase, 'holding');
});

// Independent review of the A2/A3 fix: real hip/ankle landmarks (the live path), gap restarts after an
// observed start, and balance partial-tracking and stall accounting.
function squatPose(hipY, kneeAngle) {
  const pose = blankPose();
  const ankleY = 0.9;
  const halfSpan = (ankleY - hipY) / 2;
  const kneeOffset = halfSpan * Math.tan((180 - kneeAngle) * Math.PI / 360);
  for (const [i, x] of [[0, 0.45], [1, 0.55]]) {
    pose[23 + i] = point(x, hipY);
    pose[25 + i] = point(x + kneeOffset, hipY + halfSpan);
    pose[27 + i] = point(x, ankleY);
  }
  return pose;
}
function feedSquatPoses(frames) {
  const squat = new SquatExercise();
  let state = squat.createState();
  for (const [timestampMs, knee, hipY, trackingQuality = 'good'] of frames) {
    const landmarks = trackingQuality === 'lost' ? null : squatPose(hipY, knee);
    const angles = landmarks ? getJointAngles(landmarks, 1000, 1000) : {};
    state = squat.update(state, { angles, landmarks, timestampMs, trackingQuality });
  }
  return state;
}
const poseSeries = (from, count, knee, hipY, quality, step = 100) =>
  Array.from({ length: count }, (_, i) => [from + i * step, knee, hipY, quality]);
const descentFromMid = from => [
  ...poseSeries(from, 2, 130, 0.6), ...poseSeries(from + 200, 5, 95, 0.64), ...poseSeries(from + 700, 5, 170, 0.5),
];
const fullSquat = from => [
  ...poseSeries(from, 3, 170, 0.5), ...poseSeries(from + 300, 5, 95, 0.64), ...poseSeries(from + 800, 5, 170, 0.5),
];

test('SquatExercise with landmarks does not arm from a depth reference set on a mid-descent first frame', () => {
  const state = feedSquatPoses(descentFromMid(0));
  assert.equal(state.reps, 0);
  assert.equal(feedSquatPoses([...descentFromMid(0), ...fullSquat(1200)]).reps, 1);
});

test('SquatExercise with landmarks does not re-arm mid-descent after a long loss decays the reference', () => {
  const state = feedSquatPoses([
    ...poseSeries(0, 3, 170, 0.5),
    ...poseSeries(300, 20, null, null, 'lost', 1000),
    ...descentFromMid(20300),
  ]);
  assert.equal(state.reps, 0);
});

test('SquatExercise does not treat two shallow descent frames as an observed standing start', () => {
  const state = feedSquatPoses([
    [0, 151, 0.53], [100, 149, 0.535],
    ...poseSeries(200, 5, 95, 0.64), ...poseSeries(700, 5, 170, 0.5),
  ]);
  assert.equal(state.reps, 0);
});

test('SquatExercise cannot re-arm from a near-standing depth ratio following a long gap', () => {
  const state = feedSquatPoses([
    ...poseSeries(0, 3, 170, 0.5),
    [20300, 150, 0.5304],
    ...poseSeries(20400, 5, 95, 0.64), ...poseSeries(20900, 5, 170, 0.5),
  ]);
  assert.equal(state.reps, 0);
});

test('SquatExercise still uses the hip cue to finish after a new stand at a different camera distance', () => {
  const state = feedSquatPoses([
    ...poseSeries(0, 3, 170, 0.5),
    ...poseSeries(1800, 3, 170, 0.7),
    ...poseSeries(2100, 5, 95, 0.76),
    ...poseSeries(2600, 5, 150, 0.7),
  ]);
  assert.equal(state.reps, 1);
});

test('ShoulderAbductionExercise restarts disarmed when arms stay raised through a long loss', () => {
  const arms = deg => ({ leftShoulder: deg, rightShoulder: deg });
  const state = feed(new ShoulderAbductionExercise(), [
    ...series(0, 3, arms(20)),
    ...series(300, 3, arms(160)),
    ...series(600, 12, arms(160), 'lost'),
    ...series(1800, 6, arms(160)),
    ...series(2400, 6, arms(20)),
  ]);
  assert.equal(state.reps, 0);
});

test('SingleLegBalanceExercise needs feet down again after partial tracking, and a stall credits only observed time', () => {
  const down = balancePose(0.8);
  const raised = balancePose(0.7);
  const hidden = balancePose(0.8);
  hidden[27] = point(0.4, 0.8, 0.1);
  const afterPartial = feedBalance([[0, down], [100, hidden], [200, raised], [300, raised]]);
  assert.notEqual(afterPartial.phase, 'holding');
  const stalled = feedBalance([[0, down], [100, raised], [200, raised], [300, raised], [1300, raised], [1400, down]]);
  assert.equal(stalled.totalHoldSec, 0.2);
  const idleGap = feedBalance([[0, down], [1000, raised], [1100, raised]]);
  assert.notEqual(idleGap.phase, 'holding', 'feet must be seen down again after any gap');
});
