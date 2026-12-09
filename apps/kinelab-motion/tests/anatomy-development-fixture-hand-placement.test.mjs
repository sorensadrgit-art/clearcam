import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { solveHandRig } from '../src/anatomy/hand-rig.mjs';
import { createObservation } from '../src/anatomy/observation.mjs';
import { LANDMARKS } from '../src/biomechanics/landmark-indices.mjs';
import { ANGLE_DEFINITIONS } from '../src/biomechanics/angle-calculations.mjs';
import { SessionRecorder } from '../src/sessions/session-recorder.mjs';
import { applyFixtureHandPlacement } from '../src/anatomy/dev-fixture-hand-placement.mjs';

const STAMP = Object.freeze({ sessionToken: 17, frameId: 8, timeMs: 1000, width: 640, height: 320, quality: 'good' });
const VIEW = Object.freeze({ width: 512, height: 384 });
const HAND_AXES = 'x-along-segment-y-neutral-z-toward-viewer';
const EXTENDED = [[0.25, 0.5], [0.375, 0.5], [0.453125, 0.5], [0.53125, 0.5]];
const BENT = [[0.25, 0.5], [0.375, 0.5], [0.421875, 0.625], [0.375, 0.75]];
const RIGHT = [[0.75, 0.5], [0.625, 0.5], [0.578125, 0.625], [0.625, 0.75]];
const JOINTS = [0, 5, 6, 7];
const PLACEMENT = Object.freeze({ axes: HAND_AXES });
const HIDDEN = { visible: false };
const LEFT_IDS = ['wrist-ray', 'finger-near', 'finger-far'];
const RIGHT_IDS = ['right-ray', 'right-near', 'right-far'];
const point = (x, y = 0.5, extra = {}) => ({ x, y, z: 0, ...extra });
const segment = (id, from, to, pivot, spanM, supportParent = null) => ({ id, from, to, pivot, spanM, supportParent });

function rigFor(side = 'left') {
  const segments = side === 'left' ? [
    segment('wrist-ray', 0, 5, [0.25, -0.5, 0.125], 2),
    segment('finger-near', 5, 6, [-0.75, 0.5, -0.25], 2, 'wrist-ray'),
    segment('finger-far', 6, 7, [0.375, -0.25, 0.75], 4, 'finger-near'),
  ] : [
    segment('right-ray', 0, 5, [-0.5, 0.125, -0.25], 1),
    segment('right-near', 5, 6, [0.125, -0.75, 0.5], 4, 'right-ray'),
    segment('right-far', 6, 7, [-0.25, 0.375, 0.625], 2, 'right-near'),
  ];
  return { unit: 'm', axes: HAND_AXES, side, segments };
}

function observe(source, image, stamp, world = null) {
  const observation = createObservation({ ...STAMP, ...stamp, source, landmarks: { image, world } });
  assert.ok(observation, 'fixture must create a real T05 snapshot');
  return observation;
}

function bodyAt(stamp = {}, left = 0.25, right = 0.75, leftY = 0.5) {
  const image = Array(33).fill(null);
  image[LANDMARKS.LEFT_WRIST] = point(left, leftY, { visibility: 1, presence: 1 });
  image[LANDMARKS.RIGHT_WRIST] = point(right, 0.5, { visibility: 1, presence: 1 });
  return { observation: observe('body', image, stamp), subjectCount: 1 };
}

function handImage(points) {
  const image = Array.from({ length: 21 }, () => point(0.5, 0.25));
  JOINTS.forEach((index, i) => { image[index] = point(...points[i]); });
  return image;
}

function candidate(side = 'left', points = BENT, { stamp, image = handImage(points), world, score = 0.875 } = {}) {
  return Object.freeze({ observation: observe('hand', image, stamp, world), handedness: side, score });
}

function request(row, { candidates = [row], body = bodyAt(), nowMs = 1000, view = VIEW, rig = rigFor(row.handedness) } = {}) {
  return { hand: { side: row.handedness, candidates, nowMs }, body, view, rig };
}

function assertRows(result, side, ids, visibility = ids.map(() => true)) {
  assert.deepEqual(result.map(row => [row.id, row.side, row.visible]),
    ids.map((id, i) => [id, side, visibility[i]]), 'authored row order, elected side, and current support');
  assert.ok(Object.isFrozen(result), 'result is immutable');
  for (const row of result) {
    assert.ok(Object.isFrozen(row));
    assert.deepEqual(Object.keys(row).sort(), ['id', 'matrix', 'side', 'visible']);
    if (!row.visible) {
      assert.equal(row.matrix, null);
      continue;
    }
    assert.ok(Object.isFrozen(row.matrix));
    assert.equal(row.matrix.length, 16);
    assert.deepEqual(row.matrix.slice(12), [0, 0, 0, 1]);
    for (const coefficient of row.matrix) assert.ok(Number.isFinite(coefficient) && Number.isFinite(Math.fround(coefficient)));
  }
}

function placeCss(matrix, [x, y, z], [cx, cy] = [256, 192]) {
  return [matrix[0] * x + matrix[1] * y + matrix[2] * z + (matrix[3] + cx),
    -(matrix[4] * x + matrix[5] * y + matrix[6] * z + (matrix[7] - cy)),
    matrix[8] * x + matrix[9] * y + matrix[10] * z + matrix[11]];
}

function assertMarker(row, model, expected, center) {
  const actual = placeCss(row.matrix, model, center);
  assert.ok(actual.every((value, i) => Math.abs(value - expected[i]) <= 1e-6),
    `${row.id} model [${model}]: CSS/scene-z [${actual}] != [${expected}]`);
}

function assertEnds(rows, rig, css, center) {
  for (let i = 0; i < rows.length; i++) {
    const { pivot, spanM } = rig.segments[i];
    const [x, y, z] = pivot;
    assertMarker(rows[i], pivot, [...css[i], 0], center);
    assertMarker(rows[i], [x + spanM, y, z], [...css[i + 1], 0], center);
  }
}

function assertPlanar(rows) {
  for (const row of rows) {
    if (!row.visible) continue;
    const m = row.matrix;
    assert.equal(m[2], 0);
    assert.equal(m[6], 0);
    assert.equal(m[8], 0);
    assert.equal(m[9], 0);
  }
}

function apply(overrides = {}) {
  const row = candidate();
  return applyFixtureHandPlacement({
    observation: row.observation,
    calibration: request(row),
    placement: PLACEMENT,
    ...overrides,
  });
}

test('visible fixture Hand placement matches the authored planar convention', () => {
  const row = candidate('left', EXTENDED);
  const calibration = request(row);
  const result = applyFixtureHandPlacement({
    observation: row.observation, calibration, placement: PLACEMENT,
  });
  const solved = solveHandRig(row.observation, calibration);
  assert.deepEqual(result, solved);
  assertRows(result, 'left', LEFT_IDS);
  assertEnds(result, calibration.rig, [[128, 192], [192, 192], [232, 192], [272, 192]]);
  assertPlanar(result);

  const bent = candidate();
  const bentCalibration = request(bent);
  const bentResult = applyFixtureHandPlacement({
    observation: bent.observation, calibration: bentCalibration, placement: PLACEMENT,
  });
  assert.deepEqual(bentResult, solveHandRig(bent.observation, bentCalibration));
  assertRows(bentResult, 'left', LEFT_IDS);
  assertEnds(bentResult, bentCalibration.rig, [[128, 192], [192, 192], [216, 224], [192, 256]]);
  assertPlanar(bentResult);
});

test('mirror stays planar and does not replace the left rig', () => {
  const left = candidate();
  const options = request(left, { view: { ...VIEW, mirrored: true } });
  const reflected = applyFixtureHandPlacement({
    observation: left.observation, calibration: options, placement: PLACEMENT,
  });
  assert.deepEqual(reflected, solveHandRig(left.observation, options));
  assertRows(reflected, 'left', LEFT_IDS);
  const pixels = [[384, 192], [320, 192], [296, 224], [320, 256]];
  assertEnds(reflected, options.rig, pixels);
  assertPlanar(reflected);
  assertMarker(reflected[1], [-0.75, 0.5, 0.75], [320, 192, 20]);

  const right = candidate('right', RIGHT);
  const rightOptions = request(right);
  const rightResult = applyFixtureHandPlacement({
    observation: right.observation, calibration: rightOptions, placement: PLACEMENT,
  });
  assertRows(rightResult, 'right', RIGHT_IDS);
  assertEnds(rightResult, rightOptions.rig, pixels);
  assertPlanar(rightResult);
  assert.deepEqual(applyFixtureHandPlacement({
    observation: left.observation, calibration: { ...options, rig: rightOptions.rig }, placement: PLACEMENT,
  }), HIDDEN);
});

test('hidden or invalid observation or axis mismatch hides without throwing', () => {
  const row = candidate();
  const calibration = request(row);
  const collapsed = candidate('left', [...BENT.slice(0, 3), BENT[2]]);
  const cases = [
    { placement: { axes: 'sdk-column-major' } },
    { placement: { axes: 'x-right-y-up-z-toward-viewer' } },
    { placement: undefined },
    {
      observation: row.observation,
      calibration: { ...calibration, rig: { ...calibration.rig, axes: 'sdk-column-major' } },
    },
    { observation: null },
  ];
  for (const overrides of cases) {
    assert.doesNotThrow(() => {
      assert.deepEqual(apply(overrides), HIDDEN);
    });
  }
  assert.doesNotThrow(() => {
    assert.deepEqual(applyFixtureHandPlacement(null), HIDDEN);
  });
  assert.doesNotThrow(() => {
    const hiddenSpan = apply({
      observation: collapsed.observation,
      calibration: request(collapsed),
    });
    assertRows(hiddenSpan, 'left', LEFT_IDS, [true, true, false]);
  });
});

test('applying fixture Hand placement does not mutate observation, ANGLE_DEFINITIONS, or the session recorder', () => {
  const row = candidate('left', EXTENDED);
  const obs = row.observation;
  const beforeLandmarks = obs.landmarks;
  const beforeClone = structuredClone(obs);
  const angleSnapshot = structuredClone(ANGLE_DEFINITIONS);
  const recorder = new SessionRecorder();
  recorder.start({ exerciseId: 'squat' });
  const originalRecord = recorder.recordFrame.bind(recorder);
  let writes = 0;
  recorder.recordFrame = (...args) => {
    writes += 1;
    return originalRecord(...args);
  };
  const result = applyFixtureHandPlacement({
    observation: obs,
    calibration: request(row),
    placement: PLACEMENT,
  });
  assertRows(result, 'left', LEFT_IDS);
  assert.strictEqual(obs.landmarks, beforeLandmarks);
  assert.deepEqual(obs, beforeClone);
  assert.deepEqual(ANGLE_DEFINITIONS, angleSnapshot);
  assert.equal(writes, 0);
  assert.equal(recorder.frames.length, 0);
  assert.equal(recorder.isRecording, true);
});

test('dev-fixture-hand-placement composes solveHandRig and the authored axes without assets', () => {
  const source = readFileSync(new URL('../src/anatomy/dev-fixture-hand-placement.mjs', import.meta.url), 'utf8');
  assert.match(source, /solveHandRig/);
  assert.match(source, /x-along-segment-y-neutral-z-toward-viewer/);
  assert.doesNotMatch(source, /app\.mjs|\bPose\b|\.glb|fetch|manifest/i);
  const imports = [...source.matchAll(/from\s+'(\.[^']+)'/g)].map(match => match[1]);
  assert.deepEqual(imports, ['./hand-rig.mjs']);
});
