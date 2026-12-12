import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createObservation } from '../src/anatomy/observation.mjs';
import { createProjection } from '../src/anatomy/projection.mjs';
import { ANGLE_DEFINITIONS } from '../src/biomechanics/angle-calculations.mjs';
import { SessionRecorder } from '../src/sessions/session-recorder.mjs';
import { applyFixtureHeadFit } from '../src/anatomy/dev-fixture-fit.mjs';
import { applyFixtureHeadPlacement } from '../src/anatomy/dev-fixture-head-placement.mjs';

const SIZE = { sourceWidth: 640, sourceHeight: 320, viewportWidth: 512, viewportHeight: 384 };
const META = { sessionToken: 17, frameId: 5, timeMs: 42, width: 640, height: 320, quality: 'good' };
const IDENTITY = Object.freeze([1, 0, 0, 7, 0, 1, 0, -11, 0, 0, 1, 13, 0, 0, 0, 1]);
const YAW = Object.freeze([0.8, 0, 0.6, 7, 0, 1, 0, -11, -0.6, 0, 0.8, 13, 0, 0, 0, 1]);
const ROLL = Object.freeze([0.8, -0.6, 0, 7, 0.6, 0.8, 0, -11, 0, 0, 1, 13, 0, 0, 0, 1]);
const AUTHORED = 'authored-row-major-x-right-y-up-z-toward-viewer';
const CFG = Object.freeze({
  inputConvention: AUTHORED,
  anchorIndex: 0,
  spanIndices: Object.freeze([1, 2]),
  model: Object.freeze({
    unit: 'm',
    axes: 'x-right-y-up-z-toward-viewer',
    pivot: Object.freeze([0.125, -0.0625, 0.03125]),
    spanM: 0.5,
  }),
});
const FITTED = Object.freeze({ scale: 1.25, offsetXCssPx: 12, offsetYCssPx: -8 });
const PLACEMENT = Object.freeze({ inputConvention: AUTHORED });
const HIDDEN = { visible: false, matrix: null };

function observation() {
  return createObservation({
    ...META,
    source: 'face',
    landmarks: { image: [
      { x: 0.375, y: 0.625, z: 0 }, { x: 0.375, y: 0.5, z: 0 }, { x: 0.625, y: 0.5, z: 0 },
    ] },
  });
}

function poseFor(matrix) {
  return input => {
    assert.ok(input);
    return { matrix };
  };
}

function projection(mirrored = false) {
  return createProjection({ ...SIZE, mirrored });
}

function markers(result) {
  assert.equal(result.visible, true);
  const m = result.matrix;
  return [[0.125, -0.0625, 0.03125], [0.25, -0.0625, 0.03125]].map(([x, y, z]) => [
    256 + m[0] * x + m[1] * y + m[2] * z + m[3],
    192 - (m[4] * x + m[5] * y + m[6] * z + m[7]),
  ]);
}

function apply(overrides = {}) {
  return applyFixtureHeadPlacement({
    observation: observation(),
    fit: { ...CFG, poseFor: poseFor(IDENTITY) },
    projection: projection(),
    calibration: FITTED,
    placement: PLACEMENT,
    ...overrides,
  });
}

test('visible fixture Head placement matches the authored row-major T18 fit', () => {
  const obs = observation();
  const view = projection();
  const fit = { ...CFG, poseFor: poseFor(IDENTITY) };
  const result = applyFixtureHeadPlacement({
    observation: obs, fit, projection: view, calibration: FITTED, placement: PLACEMENT,
  });
  const head = applyFixtureHeadFit({ observation: obs, fit, projection: view, calibration: FITTED });
  assert.equal(result.visible, true);
  assert.equal(head.visible, true);
  assert.deepEqual(result.matrix, head.matrix);
  assert.deepEqual(result.matrix.slice(12), [0, 0, 0, 1]);
  assert.deepEqual(markers(result), [[204, 216], [244, 216]]);
});

test('mirror and signed rotation stay row-major, not column-major', () => {
  const obs = observation();
  const fitYaw = { ...CFG, poseFor: poseFor(YAW) };
  const fitRoll = { ...CFG, poseFor: poseFor(ROLL) };
  const yaw = applyFixtureHeadPlacement({
    observation: obs, fit: fitYaw, projection: projection(), calibration: FITTED, placement: PLACEMENT,
  });
  const yawFit = applyFixtureHeadFit({
    observation: obs, fit: fitYaw, projection: projection(), calibration: FITTED,
  });
  const roll = applyFixtureHeadPlacement({
    observation: obs, fit: fitRoll, projection: projection(), calibration: FITTED, placement: PLACEMENT,
  });
  const mirrored = applyFixtureHeadPlacement({
    observation: obs, fit: fitRoll, projection: projection(true), calibration: FITTED, placement: PLACEMENT,
  });
  assert.equal(yaw.visible, true);
  assert.deepEqual(yaw.matrix, yawFit.matrix);
  assert.notEqual(yaw.matrix[2], yaw.matrix[8], 'row-major yaw keeps m02 distinct from m20');
  assert.ok(roll.matrix[1] < 0 && roll.matrix[4] > 0, 'row-major roll stores -sin at m01 and +sin at m10');
  assert.notEqual(roll.matrix[1], roll.matrix[4]);
  assert.equal(mirrored.visible, true);
  assert.ok(mirrored.matrix[1] > 0 && mirrored.matrix[4] > 0, 'mirror flips scene X of the same row-major roll');
  assert.deepEqual(markers(applyFixtureHeadPlacement({
    observation: obs, fit: { ...CFG, poseFor: poseFor(IDENTITY) }, projection: projection(true),
    calibration: FITTED, placement: PLACEMENT,
  })), [[332, 216], [292, 216]]);
});

test('hidden fit or sdk-column-major axis mismatch hides without throwing', () => {
  const cases = [
    { calibration: { scale: 0.25, offsetXCssPx: 0, offsetYCssPx: 0 } },
    { placement: { inputConvention: 'sdk-column-major' } },
    { fit: { ...CFG, poseFor: poseFor(IDENTITY), inputConvention: 'sdk-column-major' } },
    { placement: undefined },
  ];
  for (const overrides of cases) {
    assert.doesNotThrow(() => {
      assert.deepEqual(apply(overrides), HIDDEN);
    });
  }
  assert.doesNotThrow(() => {
    assert.deepEqual(applyFixtureHeadPlacement(null), HIDDEN);
  });
});

test('applying fixture Head placement does not mutate observation, ANGLE_DEFINITIONS, or the session recorder', () => {
  const obs = observation();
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
  const result = applyFixtureHeadPlacement({
    observation: obs,
    fit: { ...CFG, poseFor: poseFor(IDENTITY) },
    projection: projection(),
    calibration: FITTED,
    placement: PLACEMENT,
  });
  assert.equal(result.visible, true);
  assert.strictEqual(obs.landmarks, beforeLandmarks);
  assert.deepEqual(obs, beforeClone);
  assert.deepEqual(ANGLE_DEFINITIONS, angleSnapshot);
  assert.equal(writes, 0);
  assert.equal(recorder.frames.length, 0);
  assert.equal(recorder.isRecording, true);
});

test('dev-fixture-head-placement composes T18 fit and the authored axis without assets', () => {
  const source = readFileSync(new URL('../src/anatomy/dev-fixture-head-placement.mjs', import.meta.url), 'utf8');
  assert.match(source, /applyFixtureHeadFit/);
  assert.match(source, /authored-row-major-x-right-y-up-z-toward-viewer/);
  assert.doesNotMatch(source, /app\.mjs|\bPose\b|\.glb|fetch|manifest|skull/i);
  const imports = [...source.matchAll(/from\s+'(\.[^']+)'/g)].map(match => match[1]);
  assert.deepEqual(imports, ['./dev-fixture-fit.mjs']);
});
