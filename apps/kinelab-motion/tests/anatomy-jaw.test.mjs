import test from 'node:test';
import assert from 'node:assert/strict';
import { createObservation } from '../src/anatomy/observation.mjs';
import { createProjection } from '../src/anatomy/projection.mjs';
import { solveHeadTransform, solveJaw } from '../src/anatomy/head-rig.mjs';

// Authored T14 point expectations, independent of the emitted matrix.
const PIVOT = Object.freeze([0.125, -0.0625, 0.03125]);
const MARKER = [0.125, -0.0625, 0.15625];
const EYE = [0.08, 0.1, 0.045];
const RIG = Object.freeze({
  unit: 'm', axes: 'x-right-y-up-z-toward-viewer', pivot: PIVOT, maxOpenRadians: 1.0471975511965976,
});
const CASES = [
  { name: 'rest', score: 0, local: [0.125, -0.0625, 0.15625],
    scene: [-60, -45, 60], mirrored: [60, -45, 60] },
  { name: 'half', score: 0.5, local: [0.125, -0.125, 0.13950317547305482],
    scene: [-42, -69, 51.96152422706631], mirrored: [42, -69, 51.96152422706631] },
  { name: 'full', score: 1, local: [0.125, -0.17075317547305482, 0.09375],
    scene: [-28.82308546376021, -86.56921938165306, 30], mirrored: [28.82308546376021, -86.56921938165306, 30] },
];
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const PIVOT_TOLERANCE_M = 1e-12;
const SCENE_TOLERANCE_PX = 1e-6;

function point(m, [x, y, z]) {
  return [0, 4, 8].map(i => m[i] * x + m[i + 1] * y + m[i + 2] * z + m[i + 3]);
}

function expectPoint(actual, expected, tolerance, label) {
  for (let axis = 0; axis < 3; axis++) {
    assert.ok(Number.isFinite(actual[axis]) && Math.abs(actual[axis] - expected[axis]) <= tolerance,
      `${label}, axis ${axis}: got ${actual[axis]}, expected ${expected[axis]} ± ${tolerance}`);
  }
}

function visibleMatrix(result) {
  assert.equal(result.visible, true, 'a representable authored jaw pose is visible');
  return result.matrix;
}

function expectHidden(result, label) {
  assert.deepEqual(result, { visible: false, matrix: null }, label);
  assert.ok(Object.isFrozen(result), label);
}

for (const {name, score, local} of CASES) {
  test(`authored jaw ${name} leaves its pivot fixed and places the +Z marker`, () => {
    const matrix = visibleMatrix(solveJaw(score, RIG));
    expectPoint(point(matrix, PIVOT), PIVOT, PIVOT_TOLERANCE_M, 'pivot');
    expectPoint(point(matrix, MARKER), local, PIVOT_TOLERANCE_M, '+Z marker');
  });
}

const SUBNORMAL_PIVOT = [0, 0, 2 ** 1023];

test('zero score and zero cap each return exact frozen rest identity', () => {
  for (const result of [
    solveJaw(0, RIG),
    solveJaw(1, { ...RIG, maxOpenRadians: 0 }),
    solveJaw(0, { ...RIG, pivot: SUBNORMAL_PIVOT, maxOpenRadians: Number.MIN_VALUE }),
    solveJaw(Number.MIN_VALUE, { ...RIG, pivot: SUBNORMAL_PIVOT, maxOpenRadians: 0 }),
  ]) {
    assert.deepEqual(result, { visible: true, matrix: IDENTITY });
    assert.ok(Object.isFrozen(result));
    assert.ok(Object.isFrozen(result.matrix));
  }
});

for (const [input, score, cap] of [
  ['cap', 0.5, Number.MIN_VALUE],
  ['score', Number.MIN_VALUE, 0.5],
]) {
  test(`positive subnormal ${input} whose product rounds to zero hides instead of resting`, () => {
    assert.ok(score > 0 && cap > 0);
    assert.equal(score * cap, 0);
    expectHidden(solveJaw(score, { ...RIG, pivot: SUBNORMAL_PIVOT, maxOpenRadians: cap }),
      'a rounded zero is not an authored zero');
  });
}

test('the least representable positive hinge angle remains visible', () => {
  const min = Number.MIN_VALUE;
  for (const [score, cap] of [[1, min], [min, 1], [0.5, 2 * min], [2 * min, 0.5]]) {
    assert.equal(score * cap, min);
    const result = solveJaw(score, { ...RIG, pivot: SUBNORMAL_PIVOT, maxOpenRadians: cap });
    const matrix = visibleMatrix(result);
    assert.ok(Object.isFrozen(result) && Object.isFrozen(matrix));
    assert.equal(matrix[6], -min);
    assert.equal(matrix[9], min);
    assert.equal(matrix[7], 2 ** -51, 'the large finite pivot makes the subnormal rotation observable');
    assert.deepEqual(point(matrix, SUBNORMAL_PIVOT), SUBNORMAL_PIVOT);
  }
});

test('the inclusive pi/2 cap rotates right-handed about local +X', () => {
  const matrix = visibleMatrix(solveJaw(1, { ...RIG, maxOpenRadians: Math.PI / 2 }));
  expectPoint(point(matrix, MARKER), [0.125, -0.1875, 0.03125], PIVOT_TOLERANCE_M, '+Z goes toward -Y');
  expectPoint(point(matrix, [0.125, 0.0625, 0.03125]), [0.125, -0.0625, 0.15625],
    PIVOT_TOLERANCE_M, '+Y goes toward +Z');
  expectPoint(point(matrix, [0.25, -0.0625, 0.03125]), [0.25, -0.0625, 0.03125],
    PIVOT_TOLERANCE_M, '+X hinge line does not move');
});

test('non-numeric, non-finite and out-of-range scores hide without clamping', () => {
  for (const score of [undefined, null, '0.5', false, [0.5], 1n, NaN, Infinity, -Infinity,
    -Number.MIN_VALUE, 1 + Number.EPSILON]) {
    expectHidden(solveJaw(score, RIG), `score ${String(score)}`);
    expectHidden(solveJaw(score, { ...RIG, maxOpenRadians: 0 }), 'zero cap still validates score');
  }
});

test('missing or malformed authored configuration hides even at rest', () => {
  const sparse = [0.125, , 0.03125];
  const inherited = Object.setPrototypeOf([0.125, , 0.03125], { __proto__: Array.prototype, 1: -0.0625 });
  for (const [label, config] of [
    ['no config', undefined], ['null config', null], ['non-record config', Object.assign([], RIG)],
    ['missing cap', { unit: RIG.unit, axes: RIG.axes, pivot: PIVOT }],
    ['missing pivot', { ...RIG, pivot: undefined }],
    ['missing unit', { ...RIG, unit: undefined }], ['wrong unit', { ...RIG, unit: 'cm' }],
    ['missing axes', { ...RIG, axes: undefined }], ['wrong axes', { ...RIG, axes: 'x-right-y-down-z-toward-viewer' }],
    ['short pivot', { ...RIG, pivot: PIVOT.slice(1) }], ['long pivot', { ...RIG, pivot: [...PIVOT, 0] }],
    ['sparse pivot', { ...RIG, pivot: sparse }], ['inherited coordinate', { ...RIG, pivot: inherited }],
    ['typed pivot', { ...RIG, pivot: Float64Array.from(PIVOT) }],
    ['string coordinate', { ...RIG, pivot: ['0.125', 0, 0] }],
    ['non-finite pivot', { ...RIG, pivot: [0, Infinity, 0] }],
    ['invalid pivot with zero cap', { ...RIG, pivot: [0, 0, NaN], maxOpenRadians: 0 }],
    ...[null, '1', NaN, Infinity, -Infinity, -Number.MIN_VALUE, Math.PI / 2 + Number.EPSILON]
      .map(maxOpenRadians => [`invalid cap ${String(maxOpenRadians)}`, { ...RIG, maxOpenRadians }]),
  ]) {
    for (const score of [0, 0.5]) expectHidden(solveJaw(score, config), `${label} at score ${score}`);
  }
});

test('throwing authored fields and pivot coordinates fail closed including at rest', () => {
  const unreadable = () => { throw new Error('unreadable authored value'); };
  const pivot = Object.defineProperty([...PIVOT], 1, { get: unreadable });
  for (const score of [0, 0.5]) {
    for (const key of ['unit', 'axes', 'pivot', 'maxOpenRadians']) {
      const config = Object.defineProperty({ ...RIG }, key, { get: unreadable });
      expectHidden(solveJaw(score, config), `unreadable ${key} at score ${score}`);
    }
    expectHidden(solveJaw(score, { ...RIG, pivot }), `unreadable pivot coordinate at score ${score}`);
  }
});

// Independent pi/3 rows with closed-form sin/cos and finite translations.
function piThirdReference(y, z) {
  const sin = 0.8660254037844386;
  return [
    1, 0, 0, 0,
    0, 0.5, -sin, 0.5 * y + sin * z,
    0, sin, 0.5, 0.5 * z - sin * y,
    0, 0, 0, 1,
  ];
}

test('hides finite coefficients that would lose the authored pivot to cancellation', () => {
  const pivot = [0.125, 1, 2 ** 60];
  const reference = piThirdReference(pivot[1], pivot[2]);
  assert.ok(reference.every(Number.isFinite), 'the reference coefficients are all finite');
  assert.deepEqual(point(reference, pivot), [0.125, 0, 2 ** 60], 'the affine evaluation erases the 1 m y anchor');
  expectHidden(solveJaw(1, { ...RIG, pivot }), 'a finite but unrepresentable pivot must hide');
});

test('keeps the representable lower-magnitude version of the same hinge', () => {
  const pivot = [0.125, 1, 2 ** 12];
  const matrix = visibleMatrix(solveJaw(1, { ...RIG, pivot }));
  expectPoint(point(matrix, pivot), [0.125, 1, 4096], PIVOT_TOLERANCE_M, 'high but representable pivot');
  expectPoint(point(matrix, [0.125, 1, 4096.125]), [0.125, 0.8917468245269452, 4096.0625],
    PIVOT_TOLERANCE_M, 'opening stays active');
});

test('uses an inclusive absolute 1e-12 metre tolerance on the emitted local transform', () => {
  const atLimit = [0.125, 1e-12, 2 ** 16];
  const overLimit = [0.125, 1.0001e-12, 2 ** 16];
  for (const pivot of [atLimit, overLimit]) {
    assert.deepEqual(point(piThirdReference(pivot[1], pivot[2]), pivot), [0.125, 0, 2 ** 16],
      'the reference loses only y, so the absolute error is the declared y');
  }
  const matrix = visibleMatrix(solveJaw(1, { ...RIG, pivot: atLimit }));
  expectPoint(point(matrix, atLimit), atLimit, PIVOT_TOLERANCE_M, 'one picometre is allowed');
  expectHidden(solveJaw(1, { ...RIG, pivot: overLimit }), 'just over one picometre hides at any depth');
});

test('hides overflow in an affine translation or in application to a finite pivot', () => {
  const max = Number.MAX_VALUE;
  const pivot = [0.125, max, max];
  assert.equal(max - (-max), Infinity, 'the pi/2 y translation would overflow');
  expectHidden(solveJaw(1, { ...RIG, pivot, maxOpenRadians: Math.PI / 2 }), 'non-finite y translation');

  const c = Math.SQRT1_2;
  const reference = [1, 0, 0, 0, 0, c, -c, max, 0, c, c, (1 - c) * max - c * max, 0, 0, 0, 1];
  assert.ok(reference.every(Number.isFinite), 'the pi/4 reference emits finite coefficients');
  assert.equal(point(reference, pivot)[2], Infinity, 'the linear z terms overflow before translation');
  expectHidden(solveJaw(1, { ...RIG, pivot, maxOpenRadians: Math.PI / 4 }), 'non-finite applied pivot');
});

test('returns only a frozen flag and a dense, ordinary finite affine matrix', () => {
  const pivot = [...PIVOT];
  const result = solveJaw(0.5, { ...RIG, pivot });
  const matrix = visibleMatrix(result);
  assert.deepEqual(Reflect.ownKeys(result).sort(), ['matrix', 'visible']);
  assert.ok(Object.isFrozen(result) && Object.isFrozen(matrix));
  assert.equal(Object.getPrototypeOf(matrix), Array.prototype);
  assert.equal(matrix.length, 16);
  for (let i = 0; i < 16; i++) assert.ok(Object.hasOwn(matrix, i) && Number.isFinite(matrix[i]));
  assert.deepEqual(matrix.slice(12), [0, 0, 0, 1]);
  assert.deepEqual(pivot, PIVOT, 'the authored pivot was not changed');
  pivot.fill(NaN);
  expectPoint(point(matrix, MARKER), CASES[1].local, PIVOT_TOLERANCE_M, 'published result is detached');
});

test('an invalid call does not retain an opening and valid calls recover to rest or full', () => {
  visibleMatrix(solveJaw(0.5, RIG));
  expectHidden(solveJaw(NaN, RIG), 'loss after a valid opening');
  assert.deepEqual(solveJaw(0, RIG), { visible: true, matrix: IDENTITY });
  const recovered = visibleMatrix(solveJaw(1, RIG));
  expectPoint(point(recovered, MARKER), CASES[2].local, PIVOT_TOLERANCE_M, 'recovered opening');
});

function authoredHead(mirrored) {
  const observation = createObservation({
    sessionToken: 7, frameId: 13, timeMs: 100.25, width: 640, height: 480, source: 'face', quality: 'good',
    landmarks: { image: [{ x: 0.375, y: 0.625, z: 0 }, { x: 0.375, y: 0.5, z: 0 }, { x: 0.625, y: 0.5, z: 0 }] },
  });
  const poses = new WeakMap([[observation, {
    matrix: [0.8, -0.6, 0, 7, 0.6, 0.8, 0, -11, 0, 0, 1, 13, 0, 0, 0, 1],
  }]]);
  return solveHeadTransform({
    observation, sessionToken: 7, nowMs: 100.25, poseFor: poses.get.bind(poses),
  }, {
    inputConvention: 'authored-row-major-x-right-y-up-z-toward-viewer',
    model: { unit: RIG.unit, axes: RIG.axes, pivot: PIVOT, spanM: 0.25 }, anchorIndex: 0, spanIndices: [1, 2],
  }, createProjection({ sourceWidth: 640, sourceHeight: 480, viewportWidth: 480, viewportHeight: 480, mirrored }));
}

function multiply(parent, child) {
  return Array.from({ length: 16 }, (_, i) => {
    const row = i - i % 4, col = i % 4;
    return parent[row] * child[col] + parent[row + 1] * child[4 + col] +
      parent[row + 2] * child[8 + col] + parent[row + 3] * child[12 + col];
  });
}

function orientation([a, b, c, , d, e, f, , g, h, i]) {
  return Math.sign(a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g));
}

// Eye positions are interpolated from the independent T13 roll basis probes at the T14 eye point.
for (const [mirrored, pivot, eye] of [
  [false, [-60, -45, 0], [-124.08, 4.44, 6.6]],
  [true, [60, -45, 0], [124.08, 4.44, 6.6]],
]) {
  test(`${mirrored ? 'mirrored' : 'unmirrored'} positive roll composes head × jaw only for the jaw`, () => {
    const head = authoredHead(mirrored);
    assert.equal(head.visible, true, 'the authored T13 head fixture is admitted');
    const handedness = mirrored ? -1 : 1;
    assert.equal(orientation(head.matrix), handedness);
    for (const fixture of CASES) {
      const jaw = visibleMatrix(solveJaw(fixture.score, RIG));
      assert.equal(orientation(jaw), 1, 'the jaw never reflects');
      const assembled = { jaw: multiply(head.matrix, jaw), eye: head.matrix };
      assert.equal(orientation(assembled.jaw), handedness, 'only the head may reflect');
      expectPoint(point(assembled.jaw, PIVOT), pivot, SCENE_TOLERANCE_PX, `${fixture.name} scene pivot`);
      expectPoint(point(assembled.jaw, MARKER), mirrored ? fixture.mirrored : fixture.scene,
        SCENE_TOLERANCE_PX, `${fixture.name} scene jaw marker`);
      expectPoint(point(assembled.eye, EYE), eye, SCENE_TOLERANCE_PX, `${fixture.name} head-only eye`);
      if (fixture.score > 0) {
        assert.ok(Math.abs(point(assembled.jaw, EYE)[2] - eye[2]) > 1, 'this eye would move if parented to the jaw');
      }
    }
  });
}
