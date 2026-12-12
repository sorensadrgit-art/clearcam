import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { solveJaw } from '../src/anatomy/head-rig.mjs';
import { createObservation } from '../src/anatomy/observation.mjs';
import { createProjection } from '../src/anatomy/projection.mjs';
import { ANGLE_DEFINITIONS } from '../src/biomechanics/angle-calculations.mjs';
import { SessionRecorder } from '../src/sessions/session-recorder.mjs';
import { applyFixtureHeadFit } from '../src/anatomy/dev-fixture-fit.mjs';
import { applyFixtureJaw } from '../src/anatomy/dev-fixture-jaw.mjs';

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
const PIVOT = Object.freeze([0.125, -0.0625, 0.03125]);
const MARKER = [0.125, -0.0625, 0.15625];
const RIG = Object.freeze({
  unit: 'm', axes: 'x-right-y-up-z-toward-viewer', pivot: PIVOT, maxOpenRadians: 1.0471975511965976,
});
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

function point(m, [x, y, z]) {
  return [0, 4, 8].map(i => m[i] * x + m[i + 1] * y + m[i + 2] * z + m[i + 3]);
}

function multiply(parent, child) {
  return Array.from({ length: 16 }, (_, i) => {
    const row = i - i % 4, col = i % 4;
    return parent[row] * child[col] + parent[row + 1] * child[4 + col] +
      parent[row + 2] * child[8 + col] + parent[row + 3] * child[12 + col];
  });
}

function apply(overrides = {}) {
  return applyFixtureJaw({
    observation: observation(),
    fit: { ...CFG, poseFor },
    projection: projection(),
    calibration: FITTED,
    jaw: { ...RIG, jawOpen: 0.5 },
    ...overrides,
  });
}

test('T18 fitted Head compose solveJaw places the authored local hinge in scene space', () => {
  const obs = observation();
  const view = projection();
  const fit = { ...CFG, poseFor };
  const jaw = { ...RIG, jawOpen: 0.5 };
  const result = applyFixtureJaw({ observation: obs, fit, projection: view, calibration: FITTED, jaw });
  const head = applyFixtureHeadFit({ observation: obs, fit, projection: view, calibration: FITTED });
  const hinge = solveJaw(0.5, RIG);
  const rest = applyFixtureJaw({
    observation: obs, fit, projection: view, calibration: FITTED, jaw: { ...RIG, jawOpen: 0 },
  });
  assert.equal(result.visible, true);
  assert.equal(head.visible, true);
  assert.equal(hinge.visible, true);
  assert.deepEqual(result.matrix, multiply(head.matrix, hinge.matrix));
  assert.equal(rest.visible, true);
  assert.deepEqual(rest.matrix, head.matrix);
  assert.notDeepEqual(result.matrix, rest.matrix);
  assert.notDeepEqual(result.matrix, head.matrix);
  const pivotOnJaw = point(result.matrix, PIVOT);
  const pivotOnHead = point(head.matrix, PIVOT);
  for (let axis = 0; axis < 3; axis++) {
    assert.ok(Number.isFinite(pivotOnJaw[axis]) && Math.abs(pivotOnJaw[axis] - pivotOnHead[axis]) <= 1e-6);
  }
  assert.ok(Math.hypot(...point(result.matrix, MARKER).map((value, i) => value - point(head.matrix, MARKER)[i])) > 1e-6);
});

test('hidden Head fit hides the jaw even when the hinge is valid', () => {
  assert.doesNotThrow(() => {
    assert.deepEqual(apply({
      calibration: { scale: 0.25, offsetXCssPx: 0, offsetYCssPx: 0 },
    }), HIDDEN);
    assert.deepEqual(apply({
      fit: { ...CFG, poseFor, inputConvention: 'sdk-column-major' },
    }), HIDDEN);
    assert.deepEqual(applyFixtureJaw(null), HIDDEN);
  });
});

test('invalid hinge hides without throwing when Head fit is visible', () => {
  const cases = [
    { jaw: { ...RIG, jawOpen: Number.NaN } },
    { jaw: { ...RIG, jawOpen: 0.5, axes: 'sdk' } },
    { jaw: { ...RIG, jawOpen: 0.5, pivot: [0, Number.NaN, 0] } },
    { jaw: { ...RIG, jawOpen: 0.5, maxOpenRadians: Math.PI } },
    { jaw: { ...RIG, jawOpen: -0.1 } },
    { jaw: undefined },
  ];
  for (const overrides of cases) {
    assert.doesNotThrow(() => {
      const head = applyFixtureHeadFit({
        observation: observation(),
        fit: { ...CFG, poseFor },
        projection: projection(),
        calibration: FITTED,
      });
      assert.equal(head.visible, true);
      assert.deepEqual(apply(overrides), HIDDEN);
    });
  }
});

test('applying the fixture jaw does not mutate observation, ANGLE_DEFINITIONS, or the session recorder', () => {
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
  const result = applyFixtureJaw({
    observation: obs,
    fit: { ...CFG, poseFor },
    projection: projection(),
    calibration: FITTED,
    jaw: { ...RIG, jawOpen: 1 },
  });
  assert.equal(result.visible, true);
  assert.strictEqual(obs.landmarks, beforeLandmarks);
  assert.deepEqual(obs, beforeClone);
  assert.deepEqual(ANGLE_DEFINITIONS, angleSnapshot);
  assert.equal(writes, 0);
  assert.equal(recorder.frames.length, 0);
  assert.equal(recorder.isRecording, true);
});

test('dev-fixture-jaw only composes applyFixtureHeadFit and solveJaw', () => {
  const source = readFileSync(new URL('../src/anatomy/dev-fixture-jaw.mjs', import.meta.url), 'utf8');
  assert.match(source, /applyFixtureHeadFit/);
  assert.match(source, /solveJaw/);
  assert.doesNotMatch(source, /app\.mjs|\bPose\b|\.glb|skull/i);
  const imports = [...source.matchAll(/from\s+'(\.[^']+)'/g)].map(match => match[1]);
  assert.deepEqual(imports.sort(), ['./dev-fixture-fit.mjs', './head-rig.mjs'].sort());
});
