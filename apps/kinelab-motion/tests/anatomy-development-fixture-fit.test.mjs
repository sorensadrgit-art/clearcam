import test from 'node:test';
import assert from 'node:assert/strict';
import { createFitCalibration, resetFit } from '../src/anatomy/calibration.mjs';
import { solveHeadTransform } from '../src/anatomy/head-rig.mjs';
import { createObservation } from '../src/anatomy/observation.mjs';
import { createProjection } from '../src/anatomy/projection.mjs';
import { ANGLE_DEFINITIONS } from '../src/biomechanics/angle-calculations.mjs';
import { SessionRecorder } from '../src/sessions/session-recorder.mjs';
import { applyFixtureHeadFit } from '../src/anatomy/dev-fixture-fit.mjs';

const SIZE = { sourceWidth: 640, sourceHeight: 320, viewportWidth: 512, viewportHeight: 384 };
const META = { sessionToken: 17, frameId: 5, timeMs: 42, width: 640, height: 320, quality: 'good' };
const ROTATION = Object.freeze([1, 0, 0, 7, 0, 1, 0, -11, 0, 0, 1, 13, 0, 0, 0, 1]);
const CFG = Object.freeze({
  inputConvention: 'authored-row-major-x-right-y-up-z-toward-viewer',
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

function poseFor(input) {
  assert.ok(input);
  return { matrix: ROTATION };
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
  return applyFixtureHeadFit({
    observation: observation(),
    fit: { ...CFG, poseFor },
    projection: projection(),
    calibration: FITTED,
    ...overrides,
  });
}

test('scale and CSS offsets change the T13 fixture Head matrix', () => {
  const obs = observation();
  const view = projection();
  const fitted = applyFixtureHeadFit({
    observation: obs, fit: { ...CFG, poseFor }, projection: view, calibration: FITTED,
  });
  const def = applyFixtureHeadFit({
    observation: obs, fit: { ...CFG, poseFor }, projection: view, calibration: resetFit(),
  });
  const expected = solveHeadTransform(
    { observation: obs, sessionToken: META.sessionToken, nowMs: META.timeMs, poseFor },
    { ...CFG, scale: FITTED.scale, offsetX: FITTED.offsetXCssPx, offsetY: FITTED.offsetYCssPx },
    view,
  );
  assert.equal(fitted.visible, true);
  assert.equal(def.visible, true);
  assert.deepEqual(fitted.matrix, expected.matrix);
  assert.notDeepEqual(fitted.matrix, def.matrix);
  assert.deepEqual(markers(fitted), [[204, 216], [244, 216]]);
  assert.deepEqual(markers(def), [[192, 224], [224, 224]]);
  assert.deepEqual(markers(applyFixtureHeadFit({
    observation: obs, fit: { ...CFG, poseFor }, projection: projection(true), calibration: FITTED,
  })), [[332, 216], [292, 216]]);
});

test('out-of-range scale, non-finite offsets, or wrong convention hide without throwing', () => {
  const cases = [
    { calibration: { scale: 0.25, offsetXCssPx: 0, offsetYCssPx: 0 } },
    { calibration: { scale: 2.1, offsetXCssPx: 0, offsetYCssPx: 0 } },
    { calibration: { scale: 1, offsetXCssPx: Infinity, offsetYCssPx: 0 } },
    { calibration: { scale: 1, offsetXCssPx: 0, offsetYCssPx: Number.NaN } },
    { fit: { ...CFG, poseFor, inputConvention: 'sdk-column-major' }, calibration: FITTED },
  ];
  for (const overrides of cases) {
    assert.doesNotThrow(() => {
      assert.deepEqual(apply(overrides), HIDDEN);
    });
  }
});

test('reset defaults match the default fit fixture matrix', () => {
  const obs = observation();
  const view = projection();
  const fit = { ...CFG, poseFor };
  const store = createFitCalibration();
  assert.equal(store.setSource('fixture-head', META.sessionToken), true);
  assert.equal(store.apply('head', FITTED, store.ticket()), true);
  const afterReset = store.reset();
  const resetResult = applyFixtureHeadFit({
    observation: obs, fit, projection: view, calibration: afterReset.head,
  });
  const defaultResult = applyFixtureHeadFit({
    observation: obs, fit, projection: view, calibration: resetFit(),
  });
  const fixtureDefault = applyFixtureHeadFit({
    observation: obs, fit, projection: view,
  });
  assert.equal(resetResult.visible, true);
  assert.deepEqual(resetResult.matrix, defaultResult.matrix);
  assert.deepEqual(resetResult.matrix, fixtureDefault.matrix);
  assert.deepEqual(markers(resetResult), [[192, 224], [224, 224]]);
});

test('applying fit does not mutate observation, ANGLE_DEFINITIONS, or the session recorder', () => {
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
  const result = applyFixtureHeadFit({
    observation: obs, fit: { ...CFG, poseFor }, projection: projection(), calibration: FITTED,
  });
  assert.equal(result.visible, true);
  assert.strictEqual(obs.landmarks, beforeLandmarks);
  assert.deepEqual(obs, beforeClone);
  assert.strictEqual(ANGLE_DEFINITIONS, ANGLE_DEFINITIONS);
  assert.deepEqual(ANGLE_DEFINITIONS, angleSnapshot);
  assert.equal(writes, 0);
  assert.equal(recorder.frames.length, 0);
  assert.equal(recorder.isRecording, true);
});
