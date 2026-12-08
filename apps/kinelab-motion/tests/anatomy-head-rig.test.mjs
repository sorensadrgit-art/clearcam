import test from 'node:test';
import assert from 'node:assert/strict';
import { createObservation } from '../src/anatomy/observation.mjs';
import { createProjection } from '../src/anatomy/projection.mjs';
import { solveHeadTransform } from '../src/anatomy/head-rig.mjs';

const CLOCK = { sessionToken: 7, frameId: 13, timeMs: 100.25 };
const IMAGE = [
  { x: 0.375, y: 0.625, z: 0.01 },
  { x: 0.375, y: 0.5, z: -0.02 },
  { x: 0.625, y: 0.5, z: 0.03 },
];
const VIEW = { sourceWidth: 640, sourceHeight: 480, viewportWidth: 480, viewportHeight: 480 };
const PROJECT = createProjection(VIEW);
const MODEL = { unit: 'm', axes: 'x-right-y-up-z-toward-viewer', pivot: [0.125, -0.0625, 0.03125], spanM: 0.25 };
const FIT = {
  inputConvention: 'authored-row-major-x-right-y-up-z-toward-viewer',
  model: MODEL, anchorIndex: 0, spanIndices: [1, 2],
};
const NEUTRAL = [1, 0, 0, 7, 0, 1, 0, -11, 0, 0, 1, 13, 0, 0, 0, 1];
const YAW = [0.8, 0, 0.6, 7, 0, 1, 0, -11, -0.6, 0, 0.8, 13, 0, 0, 0, 1];
const ROLL = [0.8, -0.6, 0, 7, 0.6, 0.8, 0, -11, 0, 0, 1, 13, 0, 0, 0, 1];
const MARKERS = [
  [0.125, -0.0625, 0.03125], // pivot
  [0.25, -0.0625, 0.03125],  // +X
  [0.125, 0.0625, 0.03125],  // +Y
  [0.125, -0.0625, 0.15625], // +Z
];
const HIDDEN = { visible: false, matrix: null };

function observe(changes = {}) {
  return createObservation({
    ...CLOCK, width: 640, height: 480, source: 'face', quality: 'good', landmarks: { image: IMAGE }, ...changes,
  });
}

function faceFor(matrix = NEUTRAL, observation = observe()) {
  const poses = new WeakMap([[observation, { matrix }]]);
  return { observation, sessionToken: CLOCK.sessionToken, nowMs: CLOCK.timeMs, poseFor: poses.get.bind(poses) };
}

function expectMarkers(result, [centerX, centerY], expected) {
  assert.equal(result.visible, true, 'an admitted authored face with a valid fit and pose is visible');
  const m = result.matrix;
  for (let i = 0; i < MARKERS.length; i++) {
    const [x, y, z] = MARKERS[i];
    // Trace the row-major root matrix through the centered T11 lease back to canvas CSS pixels.
    const actual = [
      centerX + (m[0] * x + m[1] * y + m[2] * z + m[3]),
      centerY - (m[4] * x + m[5] * y + m[6] * z + m[7]),
      m[8] * x + m[9] * y + m[10] * z + m[11],
    ];
    for (let axis = 0; axis < 3; axis++) {
      const want = expected[i][axis];
      assert.ok(Math.abs(actual[axis] - want) <= 1e-6, `marker ${i}, axis ${axis}: ${actual[axis]} vs ${want}`);
    }
  }
}

const CENTER = [240, 240];
const NEUTRAL_MARKERS = [[180, 285, 0], [240, 285, 0], [180, 225, 0], [180, 285, 60]];
// Literal canvas x/y and scene z from the independent authored geometry oracle.
for (const [name, pose, view, fit, center, expected] of [
  ['neutral contain ignores pose translation', NEUTRAL, {}, {}, CENTER, NEUTRAL_MARKERS],
  ['mirrored cover can have off-canvas probes', NEUTRAL, { fit: 'cover', mirrored: true }, {}, CENTER,
    [[320, 300, 0], [240, 300, 0], [320, 220, 0], [320, 300, 80]]],
  ['row-major signed yaw', YAW, {}, {}, CENTER,
    [[180, 285, 0], [228, 285, -36], [180, 225, 0], [216, 285, 48]]],
  ['mirrored yaw flips scene X but not depth', YAW, { mirrored: true }, {}, CENTER,
    [[300, 285, 0], [252, 285, -36], [300, 225, 0], [264, 285, 48]]],
  ['row-major signed roll', ROLL, {}, {}, CENTER,
    [[180, 285, 0], [228, 249, 0], [144, 237, 0], [180, 285, 60]]],
  ['mirrored roll preserves the scene Y component', ROLL, { mirrored: true }, {}, CENTER,
    [[300, 285, 0], [252, 249, 0], [336, 237, 0], [300, 285, 60]]],
  ['manual scale and CSS offsets apply at the pivot', ROLL, {}, { scale: 1.5, offsetX: 19, offsetY: -23 }, CENTER,
    [[199, 262, 0], [271, 208, 0], [145, 190, 0], [199, 262, 90]]],
  ['landscape cover scales differently from contain', YAW, { fit: 'cover', viewportWidth: 840, viewportHeight: 360 },
    {}, [420, 180], [[315, 258.75, 0], [399, 258.75, -63], [315, 153.75, 0], [378, 258.75, 84]]],
]) {
  test(name, () => {
    expectMarkers(solveHeadTransform(faceFor(pose), { ...FIT, ...fit }, createProjection({ ...VIEW, ...view })),
      center, expected);
  });
}

test('uses both axes of the selected diagonal span and applies offsets after mirroring', () => {
  const image = [null, { x: 0, y: 1, z: 2 }, { x: 0.075, y: 0.1, z: 3 }, { x: 0, y: 0, z: 4 }, { x: -1, y: 2, z: 0 }];
  const observation = observe({ width: 400, height: 400, landmarks: { image } });
  const projection = createProjection({ sourceWidth: 400, sourceHeight: 400, viewportWidth: 400, viewportHeight: 400,
    mirrored: true, follow: { translateX: 31, translateY: -17 } });
  const fit = { ...FIT, anchorIndex: 1, spanIndices: [3, 2], offsetX: 10, offsetY: 15 };
  // The projected span is (30, 40) px, so one 0.125 m axis end is 25 px from the pivot.
  expectMarkers(solveHeadTransform(faceFor(NEUTRAL, observation), fit, projection), [231, 183],
    [[441, 398, 0], [416, 398, 0], [441, 373, 0], [441, 398, 25]]);
});

test('manual scale accepts both limits without moving the pivot', () => {
  const face = faceFor();
  expectMarkers(solveHeadTransform(face, { ...FIT, scale: 0.5 }, PROJECT), CENTER,
    [[180, 285, 0], [210, 285, 0], [180, 255, 0], [180, 285, 30]]);
  expectMarkers(solveHeadTransform(face, { ...FIT, scale: 2 }, PROJECT), CENTER,
    [[180, 285, 0], [300, 285, 0], [180, 165, 0], [180, 285, 120]]);
});

test('returns only a frozen visible flag and dense finite affine matrix', () => {
  const pose = [...NEUTRAL];
  const result = solveHeadTransform(faceFor(pose), FIT, PROJECT);
  assert.equal(result.visible, true);
  assert.deepEqual(Object.keys(result).sort(), ['matrix', 'visible']);
  assert.ok(Object.isFrozen(result));
  assert.ok(Object.isFrozen(result.matrix));
  assert.equal(Object.getPrototypeOf(result.matrix), Array.prototype);
  assert.equal(result.matrix.length, 16);
  for (let i = 0; i < 16; i++) {
    assert.ok(Object.hasOwn(result.matrix, i) && Number.isFinite(result.matrix[i]));
  }
  assert.deepEqual(result.matrix.slice(12), [0, 0, 0, 1]);
  pose.fill(NaN);
  expectMarkers(result, CENTER, NEUTRAL_MARKERS);
});

test('admits observations at both ends of the caller-clock freshness window', () => {
  const face = faceFor();
  for (const nowMs of [100.25, 350.25]) {
    assert.equal(solveHeadTransform({ ...face, nowMs }, FIT, PROJECT).visible, true, `nowMs=${nowMs}`);
  }
});

test('rejects inadmissible T05 snapshots before querying a pose', () => {
  const observation = observe();
  let calls = 0;
  const face = { ...faceFor(NEUTRAL, observation), poseFor() { calls++; return { matrix: NEUTRAL }; } };
  for (const [reason, input] of [
    ['missing snapshot', { observation: undefined }],
    ['lookalike without T05 brand', { observation: Object.freeze({ ...observation }) }],
    ['body', { observation: observe({ source: 'body' }) }],
    ['hand', { observation: observe({ source: 'hand' }) }],
    ['partial', { observation: observe({ quality: 'partial' }) }],
    ['lost', { observation: observe({ quality: 'lost' }) }],
    ['bad dimensions', { observation: observe({ width: 0 }) }],
    ['different generation', { sessionToken: 8 }],
    ['missing generation', { sessionToken: undefined }],
    ['generation is not coerced', { sessionToken: '7' }],
    ['future frame', { nowMs: 100.249 }],
    ['stale frame', { nowMs: 350.251 }],
    ['missing time', { nowMs: undefined }],
    ['non-finite time', { nowMs: Infinity }],
    ['negative clock', { nowMs: -1 }],
    ['time is not coerced', { nowMs: '100.25' }],
  ]) {
    assert.deepEqual(solveHeadTransform({ ...face, ...input }, FIT, PROJECT), HIDDEN, reason);
  }
  assert.deepEqual(solveHeadTransform(null, FIT, PROJECT), HIDDEN);
  assert.equal(calls, 0);
});

test('looks up the exact admitted identity once and never reads jawOpen', () => {
  const first = observe();
  const sameFields = observe();
  const queried = [];
  let jawReads = 0;
  const binds = new WeakMap([[first, { matrix: YAW, get jawOpen() { jawReads++; throw new Error('unused'); } }]]);
  const face = { ...faceFor(YAW, first), poseFor(observation) { queried.push(observation); return binds.get(observation); } };
  assert.equal(solveHeadTransform(face, FIT, PROJECT).visible, true);
  assert.equal(queried.length, 1);
  assert.equal(queried[0], first);
  assert.deepEqual(solveHeadTransform({ ...face, observation: sameFields }, FIT, PROJECT), HIDDEN);
  assert.equal(queried.length, 2);
  assert.equal(queried[1], sameFields);
  assert.equal(jawReads, 0);
});

test('loss, staleness and an unavailable pose never reuse a previous visible transform', () => {
  const first = observe();
  const pose = new WeakMap([[first, { matrix: NEUTRAL }]]);
  const face = { ...faceFor(NEUTRAL, first), poseFor: pose.get.bind(pose) };
  assert.equal(solveHeadTransform(face, FIT, PROJECT).visible, true);
  const lost = observe({ quality: 'lost', frameId: 14, timeMs: 101.25 });
  assert.deepEqual(solveHeadTransform({ ...face, observation: lost, nowMs: 101.25 }, FIT, PROJECT), HIDDEN);
  assert.deepEqual(solveHeadTransform({ ...face, nowMs: 351.25 }, FIT, PROJECT), HIDDEN);
  pose.delete(first);
  assert.deepEqual(solveHeadTransform(face, FIT, PROJECT), HIDDEN);
});

test('rejects malformed or unsupported fit values instead of correcting them', () => {
  const face = faceFor();
  for (const [label, fit] of [
    ['no fit', undefined],
    ['no convention', { ...FIT, inputConvention: undefined }],
    ['wrong convention', { ...FIT, inputConvention: 'column-major' }],
    ['no model', { ...FIT, model: null }],
    ['no unit', { ...FIT, model: { ...MODEL, unit: undefined } }],
    ['wrong unit', { ...FIT, model: { ...MODEL, unit: 'cm' } }],
    ['wrong axes', { ...FIT, model: { ...MODEL, axes: 'x-right-y-down-z-toward-viewer' } }],
    ['short pivot', { ...FIT, model: { ...MODEL, pivot: [0, 0] } }],
    ['sparse pivot', { ...FIT, model: { ...MODEL, pivot: new Array(3) } }],
    ['non-finite pivot', { ...FIT, model: { ...MODEL, pivot: [0, 0, NaN] } }],
    ...[0, -1, Infinity, '0.25'].map(spanM => [`spanM=${spanM}`, { ...FIT, model: { ...MODEL, spanM } }]),
    ...[0.499, 2.001, Infinity, null, '1'].map(scale => [`scale=${scale}`, { ...FIT, scale }]),
    ['non-finite X offset', { ...FIT, offsetX: Infinity }],
    ['non-numeric Y offset', { ...FIT, offsetY: '0' }],
    ...[-1, 1, 1.5, 3, '0', Number.MAX_SAFE_INTEGER + 1].map(anchorIndex => [`anchorIndex=${anchorIndex}`, { ...FIT, anchorIndex }]),
    ['same span index', { ...FIT, spanIndices: [1, 1] }],
    ['same index as anchor', { ...FIT, spanIndices: [1, 0] }],
    ['out-of-bounds span index', { ...FIT, spanIndices: [1, 3] }],
    ['sparse span indices', { ...FIT, spanIndices: new Array(2) }],
    ['extra span index', { ...FIT, spanIndices: [1, 2, 0] }],
  ]) {
    assert.deepEqual(solveHeadTransform(face, fit, PROJECT), HIDDEN, label);
  }
});

test('selected face points must exist and be inside normalized image space', () => {
  for (let i = 0; i < IMAGE.length; i++) {
    for (const point of [null, { ...IMAGE[i], x: -0.001 }, { ...IMAGE[i], y: 1.001 }]) {
      const observation = observe({ landmarks: { image: IMAGE.with(i, point) } });
      assert.ok(observation, 'T05 permits missing and out-of-image points without demoting the observation');
      assert.deepEqual(solveHeadTransform(faceFor(NEUTRAL, observation), FIT, PROJECT), HIDDEN, `point ${i}`);
    }
  }
});

test('allows a rotation within the squared-length, dot and determinant tolerances', () => {
  const pose = NEUTRAL.with(0, 1.0000004).with(1, 0.0000008);
  expectMarkers(solveHeadTransform(faceFor(pose), FIT, PROJECT), CENTER,
    [[180, 285, 0], [240.000024, 285, 0], [180.000048, 225, 0], [180, 285, 60]]);
});

test('rejects non-rigid, sparse and non-numeric poses', () => {
  const sparse = NEUTRAL.slice();
  delete sparse[3];
  const inherited = NEUTRAL.slice();
  delete inherited[0];
  Object.setPrototypeOf(inherited, { __proto__: Array.prototype, 0: 1 });
  for (const [label, matrix] of [
    ['typed array', new Float64Array(NEUTRAL)],
    ['array-like', { ...NEUTRAL, length: 16 }],
    ['wrong length', NEUTRAL.slice(1)],
    ['sparse translation', sparse],
    ['inherited element', inherited],
    ['coerced entry', NEUTRAL.with(5, '1')],
    ['non-finite translation', NEUTRAL.with(3, Infinity)],
    ['perspective below the rotation tolerance', NEUTRAL.with(12, 1e-8)],
    ['wrong homogeneous weight', NEUTRAL.with(15, 0.99999999)],
    ['reflection', NEUTRAL.with(0, -1)],
    ['row squared length outside tolerance', NEUTRAL.with(0, 1.0000006)],
    ['row dot outside tolerance', NEUTRAL.with(1, 0.0000011)],
    ['determinant outside tolerance despite each row passing', NEUTRAL.with(0, 1.0000004).with(5, 1.0000004).with(10, 1.0000004)],
  ]) {
    assert.deepEqual(solveHeadTransform(faceFor(matrix), FIT, PROJECT), HIDDEN, label);
  }
});

test('unavailable, malformed or throwing pose lookups hide', () => {
  const face = faceFor();
  const throws = () => { throw new Error('unavailable'); };
  for (const poseFor of [null, 7, () => null, () => ({}), throws, () => ({ get matrix() { return throws(); } })]) {
    assert.deepEqual(solveHeadTransform({ ...face, poseFor }, FIT, PROJECT), HIDDEN);
  }
});

test('rejects invalid dimensions and projections, including bad horizontal probes', () => {
  const face = faceFor();
  const project = point => PROJECT.imageToDisplay(point);
  for (const [reason, projection] of [
    ['zero viewport dimension', createProjection({ ...VIEW, viewportWidth: 0 })],
    ['non-finite source dimension', createProjection({ ...VIEW, sourceHeight: NaN })],
    ['missing method', {}],
    ['missing center', { imageToDisplay: p => p.x === 0.5 ? null : project(p) }],
    ['non-finite probe Y', { imageToDisplay: p => p.x === 1 ? { x: 480, y: NaN } : project(p) }],
    ['collapsed horizontal probes', { imageToDisplay: p => p.x === 1 ? project({ ...p, x: 0 }) : project(p) }],
    ['overflowing probe difference', { imageToDisplay: p => p.x === 0 || p.x === 1 ?
      { x: p.x === 0 ? -Number.MAX_VALUE : Number.MAX_VALUE, y: 240 } : project(p) }],
    ['throwing projection', { imageToDisplay() { throw new Error('projection error'); } }],
  ]) {
    assert.deepEqual(solveHeadTransform(face, FIT, projection), HIDDEN, reason);
  }
});

test('collapsed spans and non-finite scale or output translation hide', () => {
  const coincident = observe({ landmarks: { image: IMAGE.with(2, { ...IMAGE[1], z: 99 }) } });
  assert.deepEqual(solveHeadTransform(faceFor(NEUTRAL, coincident), FIT, PROJECT), HIDDEN);
  const face = faceFor();
  const tiny = createProjection({ ...VIEW, viewportWidth: 1e-20, viewportHeight: 1e-20 });
  assert.ok(tiny.imageToDisplay(IMAGE[2]).x > tiny.imageToDisplay(IMAGE[1]).x, 'projection itself does not collapse');
  assert.deepEqual(solveHeadTransform(face, { ...FIT, model: { ...MODEL, spanM: Number.MAX_VALUE } }, tiny), HIDDEN);
  assert.deepEqual(solveHeadTransform(face, { ...FIT, model: { ...MODEL, spanM: Number.MIN_VALUE } }, PROJECT), HIDDEN);
  assert.deepEqual(solveHeadTransform(face, { ...FIT, model: { ...MODEL, pivot: [Number.MAX_VALUE, 0, 0] } }, PROJECT), HIDDEN);
});

function pivotPlacements(matrix, [x, y, z], [centerX, centerY]) {
  const dot = i => matrix[i] * x + matrix[i + 1] * y + matrix[i + 2] * z;
  return {
    relative: [dot(0) + matrix[3], dot(4) + matrix[7], dot(8) + matrix[11]],
    // Compose the T11 parent's scene translation into the matrix before applying it to the point.
    parentFirst: [dot(0) + (matrix[3] + centerX), -(dot(4) + (matrix[7] - centerY)), dot(8) + matrix[11]],
  };
}

function expectHiddenPivot(result, pivot, center, target) {
  const got = result.visible ? pivotPlacements(result.matrix, pivot, center) : null;
  assert.equal(result.visible, false, `unsafe pivot placement: ${JSON.stringify(got)}; wanted ${JSON.stringify(target)}`);
  assert.equal(result.matrix, null);
}

test('ordinary and high but representable gain place the pivot in both evaluation orders', () => {
  const face = faceFor();
  for (const spanM of [0.25, 2 ** -16]) {
    const result = solveHeadTransform(face, { ...FIT, model: { ...MODEL, spanM } }, PROJECT);
    assert.equal(result.visible, true, `spanM=${spanM}`);
    assert.deepEqual(pivotPlacements(result.matrix, MODEL.pivot, CENTER),
      { relative: [-60, -45, 0], parentFirst: [180, 285, 0] });
  }
});

for (const [name, offsets, target] of [
  ['hides a finite affine matrix that loses the pivot in both orders', {},
    { relative: [-60, -45, 0], parentFirst: [180, 285, 0] }],
  ['hides a finite affine matrix that loses only the center-relative pivot', { offsetX: -180, offsetY: -285 },
    { relative: [-240, 240, 0], parentFirst: [0, 0, 0] }],
  ['hides a finite affine matrix that loses only the T11 parent-first pivot', { offsetX: 60, offsetY: -45 },
    { relative: [0, 0, 0], parentFirst: [240, 240, 0] }],
]) {
  test(name, () => {
    const fit = { ...FIT, model: { ...MODEL, spanM: 2 ** -60 }, ...offsets };
    expectHiddenPivot(solveHeadTransform(faceFor(), fit, PROJECT), MODEL.pivot, CENTER, target);
  });
}

test('the absolute pixel tolerance uses the direct projected anchor and offset as the world target', () => {
  // The left-edge anchor projects to x = 0. A tiny offset must not be lost in the expected value
  // by subtracting and re-adding the huge projected center.
  const size = 2 ** 60;
  const center = [2 ** 59, 2 ** 59];
  const projection = createProjection({ sourceWidth: 512, sourceHeight: 512, viewportWidth: size, viewportHeight: size });
  const observation = observe({ width: 512, height: 512,
    landmarks: { image: IMAGE.with(0, { x: 0, y: 0.5, z: 0 }) } });
  const face = faceFor(NEUTRAL, observation);
  const pivot = [0, 0, 0];
  const fit = { ...FIT, model: { ...MODEL, pivot } };
  const atLimit = solveHeadTransform(face, { ...fit, offsetX: 1e-6 }, projection);
  assert.equal(atLimit.visible, true, 'a one-micro-pixel world error is allowed');
  const relative = [-center[0], 0, 0];
  assert.deepEqual(pivotPlacements(atLimit.matrix, pivot, center), { relative, parentFirst: [0, center[1], 0] });
  expectHiddenPivot(solveHeadTransform(face, { ...fit, offsetX: 2e-6 }, projection), pivot, center,
    { relative, parentFirst: [2e-6, center[1], 0] });
});
