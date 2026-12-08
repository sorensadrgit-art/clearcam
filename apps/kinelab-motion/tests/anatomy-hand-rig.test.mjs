import assert from 'node:assert/strict';
import test from 'node:test';
import { solveHandRig } from '../src/anatomy/hand-rig.mjs';
import { createHandTracker } from '../src/anatomy/hand-tracker.mjs';
import { createObservation } from '../src/anatomy/observation.mjs';
import { associateHand } from '../src/anatomy/subject-association.mjs';
import { LANDMARKS } from '../src/biomechanics/landmark-indices.mjs';

// Input and pixel literals from T17-S01/S02/S05, A01–A07, P01/P02 and M01.
// The added pivots, axes markers and stress cases are authored toy geometry only.
const STAMP = Object.freeze({ sessionToken: 17, frameId: 8, timeMs: 1000, width: 640, height: 320, quality: 'good' });
const EARLIER = Object.freeze({ frameId: 7, timeMs: 999 });
const VIEW = Object.freeze({ width: 512, height: 384 });
const AXES = 'x-along-segment-y-neutral-z-toward-viewer';
const EXTENDED = [[0.25, 0.5], [0.375, 0.5], [0.453125, 0.5], [0.53125, 0.5]];
const BENT = [[0.25, 0.5], [0.375, 0.5], [0.421875, 0.625], [0.375, 0.75]];
const RIGHT = [[0.75, 0.5], [0.625, 0.5], [0.578125, 0.625], [0.625, 0.75]];
const JOINTS = [0, 5, 6, 7];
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
  return { unit: 'm', axes: AXES, side, segments };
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

function assertEmpty(result, label) {
  assert.deepEqual(result, [], label);
  assert.ok(Object.isFrozen(result), 'rejection is immutable');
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

const LEFT_IDS = ['wrist-ray', 'finger-near', 'finger-far'];
const RIGHT_IDS = ['right-ray', 'right-near', 'right-far'];

function placeCss(matrix, [x, y, z], [cx, cy] = [256, 192]) {
  // Consumers use row-major Matrix4.set. The T11 center is composed into
  // translation before applying the child matrix, and CSS Y is down.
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

test('S01 extended reference links match authored CSS endpoints with nonzero pivots', () => {
  const row = candidate('left', EXTENDED);
  const options = request(row);
  const result = solveHandRig(row.observation, options);
  assertRows(result, 'left', LEFT_IDS);
  assertEnds(result, options.rig, [[128, 192], [192, 192], [232, 192], [272, 192]]);
  assertMarker(result[0], [0.25, 0.5, 0.125], [128, 160, 0]);
  assertMarker(result[0], [0.25, -1.5, 0.125], [128, 224, 0]);
  assertMarker(result[0], [0.25, -0.5, 1.125], [128, 192, 32]);
});

test('S02 bent links use CSS rather than normalized directions and a flat neutral transverse frame', () => {
  const row = candidate();
  const options = request(row);
  const result = solveHandRig(row.observation, options);
  assertRows(result, 'left', LEFT_IDS);
  assertEnds(result, options.rig, [[128, 192], [192, 192], [216, 224], [192, 256]]);
  assertMarker(result[1], [-0.75, 1.5, -0.25], [208, 180, 0]);
  assertMarker(result[1], [-0.75, -0.5, -0.25], [176, 204, 0]);
  assertMarker(result[1], [-0.75, 0.5, 0.75], [192, 192, 20]);
  assertMarker(result[2], [0.375, 0.75, 0.75], [224, 230, 0]);
  assertMarker(result[2], [0.375, -1.25, 0.75], [208, 218, 0]);
});

test('S05/P01 mirror reflects both signed off-axis markers once without replacing the left rig', () => {
  const left = candidate();
  const options = request(left, { view: { ...VIEW, mirrored: true } });
  const reflected = solveHandRig(left.observation, options);
  assertRows(reflected, 'left', LEFT_IDS);
  const pixels = [[384, 192], [320, 192], [296, 224], [320, 256]];
  assertEnds(reflected, options.rig, pixels);
  assertMarker(reflected[1], [-0.75, 1.5, -0.25], [304, 180, 0]);
  assertMarker(reflected[1], [-0.75, -0.5, -0.25], [336, 204, 0]);
  assertMarker(reflected[1], [-0.75, 0.5, 0.75], [320, 192, 20]);
  assertMarker(reflected[2], [0.375, 0.75, 0.75], [288, 230, 0]);
  assertMarker(reflected[2], [0.375, -1.25, 0.75], [304, 218, 0]);

  const right = candidate('right', RIGHT);
  const rightOptions = request(right);
  const rightResult = solveHandRig(right.observation, rightOptions);
  assertRows(rightResult, 'right', RIGHT_IDS);
  assertEnds(rightResult, rightOptions.rig, pixels);
  assertMarker(rightResult[1], [0.125, 0.25, 0.5], [328, 198, 0]);
  assertMarker(rightResult[1], [0.125, -1.75, 0.5], [312, 186, 0]);
  assertEmpty(solveHandRig(left.observation, { ...options, rig: rightOptions.rig }));
});

test('P01 cover retains unclipped authored CSS endpoints in both display directions', () => {
  const row = candidate();
  const options = request(row, { view: { ...VIEW, fit: 'cover' } });
  const result = solveHandRig(row.observation, options);
  assertRows(result, 'left', LEFT_IDS);
  assertEnds(result, options.rig, [[64, 192], [160, 192], [196, 240], [160, 288]]);
  const edge = candidate('left', [[0.125, 0.375], ...BENT.slice(1)]);
  for (const [mirrored, pixels] of [
    [false, [[-32, 144], [160, 192], [196, 240], [160, 288]]],
    [true, [[544, 144], [352, 192], [316, 240], [352, 288]]],
  ]) {
    const edgeOptions = request(edge, { body: bodyAt({}, 0.125, 0.75, 0.375), view: { ...VIEW, fit: 'cover', mirrored } });
    const edgeResult = solveHandRig(edge.observation, edgeOptions);
    assertRows(edgeResult, 'left', LEFT_IDS);
    assertEnds(edgeResult, edgeOptions.rig, pixels);
  }
});

test('M01 authored rest span changes scale, while image Z and world evidence do not change placement', () => {
  const row = candidate();
  const image = handImage(BENT).map((p, i) => ({ ...p, z: (i - 10) * 1e15 }));
  const world = image.map((_, i) => point(200 - i, -400 + i, { z: i }));
  const noisy = candidate('left', BENT, { image, world });
  const options = request(row);
  const result = solveHandRig(row.observation, options);
  assertRows(result, 'left', LEFT_IDS);
  assert.deepEqual(solveHandRig(noisy.observation, request(noisy)), result);
  assert.equal(noisy.observation.landmarks.image[0].z, -1e16);
  assert.equal(noisy.observation.landmarks.world[0].x, 200);
  options.rig.segments[1].spanM = 4;
  const rescaled = solveHandRig(row.observation, options);
  assertRows(rescaled, 'left', LEFT_IDS);
  assertEnds(rescaled, options.rig, [[128, 192], [192, 192], [216, 224], [192, 256]]);
  assertMarker(rescaled[1], [-0.75, 1.5, -0.25], [200, 186, 0]);
  assertMarker(rescaled[1], [-0.75, -0.5, -0.25], [184, 198, 0]);
  assertMarker(rescaled[1], [-0.75, 0.5, 0.75], [192, 192, 10]);
});

test('S03 loss of a joint hides its links and declared dependents but leaves an independent sibling', () => {
  const rig = rigFor();
  rig.segments.push(segment('dependent', 5, 7, [0, 0, 0], 2, 'finger-near'), segment('sibling', 0, 8, [0, 0, 0], 2));
  const ids = [...LEFT_IDS, 'dependent', 'sibling'];
  const prior = candidate('left', BENT, { stamp: EARLIER });
  const earlierOptions = request(prior, { body: bodyAt(EARLIER), nowMs: 999, rig });
  const previous = associateHand(earlierOptions.hand, earlierOptions.body);
  assert.equal(previous?.observation, prior.observation);
  assertRows(solveHandRig(prior.observation, earlierOptions), 'left', ids);
  for (const [mid, supports] of [
    [point(0.421875, 0.625, { visibility: 0.5, presence: 0.5 }), true],
    [point(0.421875, 0.625, { visibility: 0.499 }), false],
    [point(0.421875, 0.625, { presence: 0.499 }), false],
    [point(-0.01, 0.625), false], [point(0.421875, 1.01), false],
  ]) {
    const image = handImage(BENT);
    image[6] = mid;
    const row = candidate('left', BENT, { stamp: { quality: 'partial' }, image });
    const result = solveHandRig(row.observation, { ...request(row, { rig }), previous });
    assertRows(result, 'left', ids, [true, supports, supports, supports, true]);
    assertMarker(result[4], [2, 0, 0], [256, 128, 0]);
  }
});

test('S04 coincident endpoints hide only the zero-span link', () => {
  const row = candidate('left', [...BENT.slice(0, 3), BENT[2]]);
  const result = solveHandRig(row.observation, request(row));
  assertRows(result, 'left', LEFT_IDS, [true, true, false]);
  assertMarker(result[1], [1.25, 0.5, -0.25], [216, 224, 0]);
  const rig = { ...rigFor(), segments: [segment('far', 6, 7, [0, 0, 0], 2)] };
  assertRows(solveHandRig(row.observation, request(row, { rig })), 'left', ['far'], [false]);
  const collapsed = candidate('left', [[0.125, 0.5], [0.12500000000000003, 0.5], ...BENT.slice(2)]);
  assertStressHidden(collapsed, request(collapsed, { body: bodyAt({}, 0.125), rig: stressRig([0, 0, 0], 1) }));
});

function stressRig(pivot, spanM) {
  return { ...rigFor(), segments: [
    segment('stress', 0, 5, pivot, spanM),
    segment('dependent', 5, 7, [0, 0, 0], 2, 'stress'),
    segment('sibling', 5, 7, [0.25, 0, -0.25], 2),
  ] };
}
const STRESS_IDS = ['stress', 'dependent', 'sibling'];

function assertStressHidden(row, options) {
  const result = solveHandRig(row.observation, options);
  assertRows(result, 'left', STRESS_IDS, [false, false, true]);
  return result[2];
}

test('representable tiny and large rest spans retain authored endpoints', () => {
  const row = candidate('left', EXTENDED);
  for (const spanM of [1e-30, 2 ** 127]) {
    const rig = stressRig([0, 0, 0], spanM);
    const result = solveHandRig(row.observation, request(row, { rig }));
    assertRows(result, 'left', STRESS_IDS);
    assert.ok(Math.fround(result[0].matrix[10]) > 0);
    assertMarker(result[0], [0, 0, 0], [128, 192, 0]);
    assertMarker(result[0], [spanM, 0, 0], [192, 192, 0]);
  }
});

test('unrepresentable rest endpoints, scales and coefficients fail per link', () => {
  const row = candidate('left', EXTENDED);
  for (const [pivot, spanM] of [
    [[2 ** 53, 0, 0], 0.25], // model +X endpoint rounds into the pivot
    [[Number.MAX_VALUE, 0, 0], Number.MAX_VALUE], // model +X endpoint overflows
    [[0, 0, 0], Number.MIN_VALUE], // non-finite binary64 scale
    [[0, 0, 0], 1e-38], // finite binary64 scale, binary32 overflow
    [[0, 0, 0], 1e100], // binary32 rounds the scale to zero
    [[0, 1e38, 0], 2], // finite scale, a translation overflows binary32
    [[0, Number.MAX_VALUE, 0], 2], // intermediate dot product overflows binary64
  ]) {
    const sibling = assertStressHidden(row, request(row, { rig: stressRig(pivot, spanM) }));
    assertMarker(sibling, [2.25, 0, -0.25], [272, 192, 0]);
  }
});

test('recomposition must preserve the tip, not only the pivot', () => {
  const row = candidate('left', EXTENDED);
  // 2^53 + 3 rounds to 2^53 + 4. The translated pivot still fits, but the tip misses by 32 px.
  assertStressHidden(row, request(row, { rig: stressRig([2 ** 53, 0, 0], 3) }));
});

test('recomposition also checks the centered T11 lease', () => {
  const row = candidate('left', [[0.5, 0.5], [0.5, 0.75], ...BENT.slice(2)]);
  const options = request(row, { body: bodyAt({}, 0.5), view: { width: 512.5, height: 384 },
    rig: stressRig([0, 2 ** 60, 0], 64.0625) });
  // Center-relative X is zero at both endpoints; the 256.25px lease center loses .25px when added to -2^60.
  assertStressHidden(row, options);
});

test('T17-R2-binary64-only-span-collapses-evaluating-float32-model-view', () => {
  const row = candidate('left', [[0.5, 0.5], [0.5000000000000001, 0.5000000000000002], ...BENT.slice(2)]);
  const body = bodyAt({}, 0.5);
  assertStressHidden(row, request(row, { body, rig: stressRig([0, 2 ** 60, 0], 1) }));
  const distinctCss = [256.00000000000006, 192.00000000000006];
  assert.notDeepEqual(distinctCss, [256, 192]);
  assert.deepEqual(distinctCss.map(Math.fround), [256, 192]);
  assertStressHidden(row, request(row, { body, rig: stressRig([0, 0, 0], 1) }));
});

test('T17-R2-a-representable-sub-epsilon-span-is-not-arbitrarily-hidden', () => {
  const row = candidate('left', [[0.5, 0.5], [0.5 + 2 ** -24, 0.5], ...BENT.slice(2)]);
  const view = { width: 8, height: 6 };
  const rig = stressRig([0, 0, 0], 1);
  const visible = solveHandRig(row.observation, request(row, { body: bodyAt({}, 0.5), view, rig }));
  assertRows(visible, 'left', STRESS_IDS);
  assert.deepEqual(placeCss(visible[0].matrix, [0, 0, 0], [4, 3]), [4, 3, 0]);
  assert.deepEqual(placeCss(visible[0].matrix, [1, 0, 0], [4, 3]), [4 + 2 ** -21, 3, 0]);
  assert.ok(0 < 2 ** -21 && 2 ** -21 < 1e-6);
});

test('P02 local view rejects follow, coerced values and unrepresentable axes', () => {
  const row = candidate();
  const options = request(row);
  for (const badView of [
    null, [], { ...VIEW, width: '512' }, { ...VIEW, height: Infinity }, { ...VIEW, width: 4096.0001 },
    { ...VIEW, height: 0 }, { ...VIEW, width: Number.MIN_VALUE }, { ...VIEW, mirrored: 1 },
    { ...VIEW, fit: null }, { ...VIEW, fit: 'fill' }, { ...VIEW, follow: undefined },
    { ...VIEW, follow: { scale: 1, translateX: 1e20, translateY: 0 } },
    { ...VIEW, follow: { scale: 1.25, translateX: 24, translateY: -16 } },
    Object.assign(Object.create({ follow: {} }), VIEW),
  ]) assertEmpty(solveHandRig(row.observation, { ...options, view: badView }));
  const capped = solveHandRig(row.observation, { ...options, view: { width: 4096, height: 4096, fit: undefined, mirrored: undefined } });
  assertRows(capped, 'left', LEFT_IDS);
  assertMarker(capped[0], [0.25, -0.5, 0.125], [1024, 2048, 0], [2048, 2048]);
});

test('the solver rejects a whole malformed catalog, including unused bad rows', () => {
  const row = candidate();
  const options = request(row);
  const { rig } = options;
  const [first, second] = rig.segments;
  for (const malformed of [
    null, { ...rig, unit: 'cm' }, { ...rig, axes: 'x-right-y-up-z-toward-viewer' }, { ...rig, side: 'Left' },
    { ...rig, segments: [] }, { ...rig, segments: Array(28).fill(first) }, { ...rig, segments: [first, , second] },
    ...[null, [], { ...second, id: '' }, { ...second, id: 'FingerNear' }, { ...second, id: 'test_1' },
      { ...second, id: 'a\n' }, { ...second, id: 'a'.repeat(65) }, { ...second, id: first.id },
      { ...second, from: second.to }, { ...second, from: '5' }, { ...second, from: 5.5 },
      { ...second, from: -1 }, { ...second, to: 21 }, { ...second, spanM: '2' }, { ...second, spanM: 0 },
      { ...second, spanM: -1 }, { ...second, spanM: Infinity }, { ...second, pivot: [0, NaN, 0] },
      { ...second, pivot: [0, 0, '0'] }, { ...second, pivot: [0, , 0] }, { ...second, pivot: [0, 0] },
      { ...second, pivot: new Float64Array(3) }, { ...second, supportParent: undefined },
      { ...second, supportParent: 'absent' }, { ...second, supportParent: second.id },
    ].map(badRow => ({ ...rig, segments: [first, badRow] })),
    { ...rig, segments: [second, first] },
    { ...rig, segments: [{ ...first, supportParent: second.id }, second] },
  ]) assertEmpty(solveHandRig(row.observation, { ...options, rig: malformed }));
  assertRows(solveHandRig(row.observation, options), 'left', LEFT_IDS);
});

test('rig, view and option validation do not invoke slot or field accessors', () => {
  const row = candidate();
  const options = request(row);
  const { rig } = options;
  const [first, second] = rig.segments;
  let reads = 0;
  const getter = (target, key, value) => Object.defineProperty(target, key, { get() { reads++; return value; } });
  const revoked = Proxy.revocable({}, {});
  revoked.revoke();
  class CustomArray extends Array {}
  for (const badOptions of [null, [], revoked.proxy,
    getter({ ...options }, 'hand', options.hand), getter({ ...options }, 'previous', null),
    Object.assign(Object.create({ previous: null }), options),
    { ...options, view: getter({ ...VIEW }, 'width', VIEW.width) },
    { ...options, view: getter({ ...VIEW }, 'mirrored', false) },
    { ...options, view: getter({ ...VIEW }, 'follow', undefined) },
    { ...options, view: Object.assign(Object.create({ fit: 'contain' }), VIEW) },
    { ...options, view: Object.assign(Object.create({ width: 512 }), { height: 384 }) },
    { ...options, rig: getter({ ...rig }, 'side', 'left') },
    { ...options, rig: { ...rig, segments: new CustomArray(first, second) } },
    { ...options, rig: { ...rig, segments: getter([first, second], '1', second) } },
    { ...options, rig: { ...rig, segments: [first, Object.create(second)] } },
    { ...options, rig: { ...rig, segments: [first, getter({ ...second }, 'supportParent', first.id)] } },
    { ...options, rig: { ...rig, segments: [first, { ...second, pivot: getter([0, 0, 0], '2', 0) }] } },
  ]) assertEmpty(solveHandRig(row.observation, badOptions));
  assert.equal(reads, 0);
  assertRows(solveHandRig(row.observation, options), 'left', LEFT_IDS);
});

test('27 explicitly authored rows may share an axis; support order is not matrix composition', () => {
  const row = candidate('left', EXTENDED);
  const ids = ['a'.repeat(64), ...Array.from({ length: 26 }, (_, i) => `link-${i}`)];
  const segments = ids.map((id, i) => Object.freeze(segment(id, 0, 5, Object.freeze([0.25, -0.5, 0.125]), 2, ids[i - 1] ?? null)));
  const rig = Object.freeze({ ...rigFor(), segments: Object.freeze(segments) });
  const options = request(row, { rig });
  Object.freeze(options.hand.candidates);
  Object.freeze(options.hand);
  Object.freeze(options.body);
  const result = solveHandRig(row.observation, Object.freeze(options));
  assertRows(result, 'left', ids);
  for (const transform of result) assertMarker(transform, [2.25, -0.5, 0.125], [192, 192, 0]);
  assertEmpty(solveHandRig(row.observation, { ...options, rig: { ...rig, segments: [...segments, segment('overflow', 0, 5, [0, 0, 0], 2)] } }));
});

const crossingBody = (stamp) => bodyAt(stamp, 0.75, 0.25);
const crossed = (side, x, extra = {}) => candidate(side, [[x, 0.5], ...(side === 'left' ? BENT : RIGHT).slice(1)], extra);
const crossedLeft = (extra) => crossed('left', 0.734375, extra);
const crossedRight = (extra) => crossed('right', 0.265625, { score: 0.9375, ...extra });

test('A01/A04 crossed wrist labels survive mirroring and current age is inclusive only to 250 ms', () => {
  const left = crossedLeft();
  const right = crossedRight();
  for (const candidates of [[right, left], [left, right]]) {
    for (const [row, ids, plainX, mirrorX] of [[left, LEFT_IDS, 376, 136], [right, RIGHT_IDS, 136, 376]]) {
      for (const [mirrored, x] of [[false, plainX], [true, mirrorX]]) {
        const options = request(row, { candidates, body: crossingBody(), nowMs: 1250, view: { ...VIEW, mirrored } });
        const result = solveHandRig(row.observation, options);
        assertRows(result, row.handedness, ids);
        assertMarker(result[0], options.rig.segments[0].pivot, [x, 192, 0]);
        for (const nowMs of [1251, 999, '1250', undefined]) {
          assertEmpty(solveHandRig(row.observation, { ...options, hand: { ...options.hand, nowMs } }));
        }
      }
    }
  }
});

test('A02/A06 report labels alone cannot repair misassociation or supply a unique subject', () => {
  const swapped = [crossed('left', 0.265625), crossed('right', 0.734375, { score: 0.9375 })];
  for (const row of swapped) {
    assertEmpty(solveHandRig(row.observation, request(row, { candidates: swapped, body: crossingBody() })));
  }
  const left = crossedLeft();
  const right = crossedRight();
  for (const subjectCount of [null, 2, '1']) {
    for (const row of [left, right]) {
      assertEmpty(solveHandRig(row.observation, request(row, { candidates: [left, right], body: { ...crossingBody(), subjectCount } })));
    }
  }
  assertRows(solveHandRig(left.observation, request(left, { candidates: [right, left], body: crossingBody() })), 'left', LEFT_IDS);
});

test('A03/A07 a competing row vetoes the complete batch in both orders even with a prior match', () => {
  const left = crossedLeft();
  const right = crossedRight();
  const prior = crossedLeft({ stamp: EARLIER });
  const body = crossingBody();
  const previous = associateHand({ side: 'left', candidates: [prior], nowMs: 999 }, crossingBody(EARLIER));
  assert.equal(previous?.observation, prior.observation);
  for (const other of [
    crossed('right', 0.765625, { score: 0.9375 }),
    crossedRight({ stamp: EARLIER }),
    Object.freeze({ ...right, observation: Object.freeze({ ...right.observation }) }),
    crossedRight({ image: handImage(RIGHT).map((p, i) => i === 6 ? null : p) }),
  ]) {
    for (const candidates of [[left, other], [other, left]]) {
      assertEmpty(solveHandRig(left.observation, { ...request(left, { candidates, body }), previous }));
    }
  }
  const staleBatch = [left, crossedRight({ stamp: EARLIER })];
  assertEmpty(solveHandRig(left.observation, request(left, { candidates: staleBatch, body, nowMs: 1250 })));
  assertRows(solveHandRig(left.observation, { ...request(left, { body }), previous }), 'left', LEFT_IDS);
});

test('the previous match must be T16-issued and current; no fallback when it expires', () => {
  const left = crossedLeft();
  const prior = crossedLeft({ stamp: EARLIER });
  const previous = associateHand({ side: 'left', candidates: [prior], nowMs: 999 }, crossingBody(EARLIER));
  assert.equal(previous?.observation, prior.observation);
  const options = request(left, { body: crossingBody(), nowMs: 1249 });
  assertEmpty(solveHandRig(left.observation, { ...options, previous: Object.freeze({ ...previous }) }));
  const at250 = { ...options, hand: { ...options.hand, nowMs: 1250 } };
  assertEmpty(solveHandRig(left.observation, { ...at250, previous }));
  assertRows(solveHandRig(left.observation, { ...options, previous }), 'left', LEFT_IDS);
  assertRows(solveHandRig(left.observation, { ...at250, previous: null }), 'left', LEFT_IDS);
});

test('only the exact elected T05 observation instance can place a hand', () => {
  const left = candidate();
  const right = candidate('right', RIGHT);
  const options = request(left, { candidates: [right, left] });
  const match = associateHand(options.hand, options.body);
  assert.equal(match?.observation, left.observation);
  const equalValue = candidate().observation;
  assert.deepEqual(equalValue, left.observation);
  assert.notEqual(equalValue, left.observation);
  for (const bad of [null, match, { ...left.observation }, equalValue, right.observation]) {
    assertEmpty(solveHandRig(bad, options));
  }
  assertEmpty(solveHandRig(left.observation, { view: VIEW, rig: options.rig }));
  assertRows(solveHandRig(left.observation, options), 'left', LEFT_IDS);
});

test('A05 real tracker batches reject the 42-point carrier, clear on loss, then reacquire current evidence', async () => {
  function raw(rows) {
    return { landmarks: rows.map(([points]) => handImage(points)),
      handedness: rows.map(([, categoryName]) => [{ categoryName, score: 0.875 }]) };
  }
  // Only the injected provider is a local fixture; tracker, T05 copies, batches and election are real.
  const packets = [raw([[BENT, 'Left'], [RIGHT, 'Right']]), raw([]), raw([[EXTENDED, 'Left']])];
  const tracker = createHandTracker({
    load: () => ({ fileset: {}, module: { HandLandmarker: { createFromOptions: () => ({
      detectForVideo: () => packets.shift(), close() {},
    }) } } }),
  }, { modelAssetBuffer: new Uint8Array([1]) });
  try {
    assert.equal(await tracker.init(), true);
    const body = bodyAt();
    const carrier = await tracker.detect({ frame: {}, body: body.observation }, 1000);
    const candidates = tracker.handsFor(carrier);
    assert.equal(carrier.landmarks.image.length, 42);
    assert.ok(Object.isFrozen(candidates) && Object.isFrozen(candidates[0]));
    const options = request(candidates[0], { candidates, body });
    const previous = associateHand(options.hand, body);
    assert.equal(previous?.observation, candidates[0].observation);
    assertEmpty(solveHandRig(carrier, options));
    assertRows(solveHandRig(candidates[0].observation, options), 'left', LEFT_IDS);

    const lossBody = bodyAt({ frameId: 9, timeMs: 1010 });
    const loss = await tracker.detect({ frame: {}, body: lossBody.observation }, 1010);
    const lostBatch = tracker.handsFor(loss);
    assert.equal(loss.quality, 'lost');
    assert.deepEqual(lostBatch, []);
    const lossOptions = request(candidates[0], { candidates: lostBatch, nowMs: 1010, body: lossBody });
    assertEmpty(solveHandRig(loss, { ...lossOptions, previous }));
    assertEmpty(solveHandRig(previous.observation, { ...lossOptions, previous }));

    const nextBody = bodyAt({ frameId: 10, timeMs: 1020 });
    const next = await tracker.detect({ frame: {}, body: nextBody.observation }, 1020);
    const nextBatch = tracker.handsFor(next);
    assert.equal(next, nextBatch[0].observation, 'one-candidate carrier may itself be elected');
    const nextOptions = request(nextBatch[0], { candidates: nextBatch, nowMs: 1020, body: nextBody });
    assertEmpty(solveHandRig(previous.observation, nextOptions));
    const reacquired = solveHandRig(next, nextOptions);
    assertRows(reacquired, 'left', LEFT_IDS);
    assertEnds(reacquired, nextOptions.rig, [[128, 192], [192, 192], [232, 192], [272, 192]]);
  } finally {
    tracker.close();
  }
});

test('T17-R2-collapsed-uploaded-vertices', () => {
  const pivot = [2 ** 30, 0, 0];
  const span = 1;
  const tip = [pivot[0] + span, 0, 0];
  assert.ok(tip[0] !== pivot[0]);
  assert.ok(Math.fround(tip[0]) === Math.fround(pivot[0]));
  const row = candidate('left', [[133 / 512, 0.5], [197 / 512, 0.5], [0.453125, 0.5], [0.53125, 0.5]]);
  const sibling = assertStressHidden(row, request(row, { body: bodyAt({}, 133 / 512), rig: stressRig(pivot, span) }));
  assertMarker(sibling, [0.25, 0, -0.25], [197, 192, 0]);
  assertMarker(sibling, [2.25, 0, -0.25], [272, 192, 0]);
});

test('T17-R2-distinct-uploaded-vertices-shift', () => {
  const pivot = [2 ** 14, 0, 0];
  const span = 2 ** -8;
  const tip = [pivot[0] + span, 0, 0];
  assert.ok(tip[0] !== pivot[0]);
  assert.ok(Math.fround(pivot[0]) === pivot[0]);
  assert.ok(Math.fround(tip[0]) === tip[0]);
  const row = candidate('left', [[133 / 512, 0.5], [197 / 512, 0.5], [0.453125, 0.5], [0.53125, 0.5]]);
  const sibling = assertStressHidden(row, request(row, { body: bodyAt({}, 133 / 512), rig: stressRig(pivot, span) }));
  assertMarker(sibling, [0.25, 0, -0.25], [197, 192, 0]);
  assertMarker(sibling, [2.25, 0, -0.25], [272, 192, 0]);
});

test('T17-R2-nonfinite-uploaded-tip', () => {
  const pivot = [0, 0, 0];
  const span = 1e40;
  const tip = [pivot[0] + span, 0, 0];
  assert.ok(Number.isFinite(tip[0]));
  assert.ok(!Number.isFinite(Math.fround(tip[0])));
  const row = candidate('left', [[133 / 512, 0.5], [197 / 512, 0.5], [0.453125, 0.5], [0.53125, 0.5]]);
  const sibling = assertStressHidden(row, request(row, { body: bodyAt({}, 133 / 512), rig: stressRig(pivot, span) }));
  assertMarker(sibling, [0.25, 0, -0.25], [197, 192, 0]);
  assertMarker(sibling, [2.25, 0, -0.25], [272, 192, 0]);
});

test('T17-R2-fractional-oblique-mirroring-control', () => {
  const row = candidate('left', [[133.1 / 512, 0.5], [197.1 / 512, 0.625], ...BENT.slice(2)]);
  const rig = stressRig([0.25, -0.5, 0.125], 2);
  const rows = solveHandRig(row.observation, request(row, {
    body: bodyAt({}, 133.1 / 512), view: { ...VIEW, mirrored: true }, rig,
  }));
  assertRows(rows, 'left', STRESS_IDS);
  assertMarker(rows[0], [0.25, -0.5, 0.125], [378.9, 192, 0]);
  assertMarker(rows[0], [2.25, -0.5, 0.125], [314.9, 224, 0]);
});

test('T17-R2-finite-subnormal-coefficient-native-control', () => {
  const row = candidate('left', [[133 / 512, 0.5], [134 / 512, 0.5], ...EXTENDED.slice(2)]);
  const rig = stressRig([0, 0, 0], 2 ** 127);
  const rows = solveHandRig(row.observation, request(row, { body: bodyAt({}, 133 / 512), rig }));
  assertRows(rows, 'left', STRESS_IDS);
  assert.equal(Math.fround(rows[0].matrix[0]), 2 ** -127);
  assert.equal(Math.fround(2 ** 127), 2 ** 127);
  assertMarker(rows[0], [0, 0, 0], [133, 192, 0]);
  assertMarker(rows[0], [2 ** 127, 0, 0], [134, 192, 0]);
});

function assertTransport({ source: [width, height], view, from, to, pivot, span, visible, parentCss, childCss }) {
  const stamp = { width, height };
  const row = candidate('left', [from, to, [0.5, 0.5625], [0.5, 0.6875]], { stamp });
  const rig = { ...rigFor(), segments: [
    segment('stress', 0, 5, pivot, span),
    segment('dependent', 6, 7, [0, 0, 0], 1, 'stress'),
    segment('sibling', 6, 7, [0, 0, 0], 1),
  ] };
  const body = bodyAt(stamp, from[0], from[0] < 0.5 ? 0.875 : 0.125, from[1]);
  const result = solveHandRig(row.observation, request(row, { body, view, rig }));
  assertRows(result, 'left', STRESS_IDS, [visible, visible, true]);
  const center = [view.width / 2, view.height / 2];
  const ends = (r, a, b, [cssA, cssB]) => {
    assertMarker(r, a, [...cssA, 0], center);
    assertMarker(r, b, [...cssB, 0], center);
  };
  ends(result[2], [0, 0, 0], [1, 0, 0], childCss);
  if (visible) {
    const [x, y, z] = pivot;
    ends(result[0], pivot, [x + span, y, z], parentCss);
    ends(result[1], [0, 0, 0], [1, 0, 0], childCss);
  }
}

test('T17-R2-S-I1 oblique paired endpoints keep the independently positioned dependent', () => {
  // Across policies the X intervals touch, but each paired X and Y delta is 2^-19 CSS px.
  assertTransport({
    source: [32, 32], view: { width: 32, height: 32 },
    from: [15 / 16 + 2 ** -24, 7 / 8], to: [15 / 16 + 2 ** -23, 7 / 8 + 2 ** -24],
    pivot: [-1, 1 / 8, 0], span: 2 ** -20, visible: true,
    parentCss: [[30.000001907348633, 28], [30.000003814697266, 28.000001907348633]],
    childCss: [[16, 18], [16, 22]],
  });
});

for (const [mirrored, x, endX] of [[false, 0.75, 24.000000715255737], [true, 0.25, 23.999999284744263]]) {
  test(`T17-R2-Q-I1 the minor axis alone preserves paired span (mirrored=${mirrored})`, () => {
    assertTransport({
      source: [256, 64], view: { width: 32, height: 8, mirrored },
      from: [x, 0.25], to: [x + 3 * 2 ** -27, 0.25 + 2 ** -24],
      pivot: [0, 0, 0], span: 1, visible: true,
      parentCss: [[24, 2], [endX, 2.000000476837158]], childCss: [[16, 4.5], [16, 5.5]],
    });
  });
}

for (const [size, parentCss, childCss] of [
  [8, [[4.250000238418579, 6.5], [4.250000713393092, 6.500000178813934]], [[4, 4.5], [4, 5.5]]],
  [512, [[272.00001525878906, 416], [272.0000456571579, 416.0000114440918]], [[256, 288], [256, 352]]],
]) {
  test(`T17-R2-Q-I1 overlapping X ranges come from different paired evaluations (${size}px)`, () => {
    assertTransport({
      source: [256, 256], view: { width: size, height: size },
      from: [0.5312500298023224, 0.8125], to: [0.5312500891741365, 0.8125000223517418],
      pivot: [0, 1.3333346843719482, 0], span: 2 ** -20, visible: true, parentCss, childCss,
    });
  });
}

const NEAR_PROJECTION_TIE = {
  source: [640, 320], view: { width: 511.9998779297166, height: 384 },
  from: [4.4703469370682324e-8, 0.5], to: [4.470348358154043e-8, 0.5],
  pivot: [0, 0, 0], span: 2 ** -37, childCss: [[255.9999389648583, 207.99999618530364], [255.9999389648583, 239.99998855591093]],
};

test('T17-R2-Q-I2 exact contracted projection can collapse at the CSS origin', () => {
  // Exact clip X stays below the midpoint at both ends; the rounded binary64 sum lands on the tie at B.
  assertTransport({ ...NEAR_PROJECTION_TIE, visible: false });
});

test('T17-R2-Q-I2 exact contracted projection can collapse a legal off-canvas cover span', () => {
  assertTransport({
    source: [2 ** 52, 1], view: { width: 8 / 3, height: 128, fit: 'cover' },
    from: [0.8750000298023224, 0.5], to: [0.8750000596046448, 0.5],
    pivot: [0, 0, 0], span: 2 ** 34, visible: false, childCss: [[4 / 3, 72], [4 / 3, 88]],
  });
});

test('T17-R3 adjacent projection input crosses the exact rounding boundary', () => {
  assertTransport({
    ...NEAR_PROJECTION_TIE, to: [4.4703487134254953e-8, 0.5], span: 2 ** -37 + 2 ** -39, visible: true,
    parentCss: [[2.2888170860824175e-5, 192], [2.2888179955771193e-5, 192]],
  });
});

const MODEL_VIEW_TIE = {
  source: [256, 256], view: { width: 8, height: 8 },
  from: [0.5312500596046448, 0.8125], to: [0.5312500894069672, 0.8124999999995453],
  childCss: [[4, 4.5], [4, 5.5]],
};

test('T17-R2-Q-I2 a contracted model-view product plus translation can collapse', () => {
  // B's exact X product is 2^-22 - 2^-66; at odd t, binary64 erases the residual and f32 rounds up.
  assertTransport({ ...MODEL_VIEW_TIE, to: [MODEL_VIEW_TIE.to[0], 0.8125],
    pivot: [0, 0, 0], span: 1 - 2 ** -22, visible: false });
});

test('T17-R2-Q-I2 only the single-round three-term model-view sum collapses this pair', () => {
  // p+t alone is above the X tie; the nonzero transverse product brings the exact p+q+t below it.
  assertTransport({ ...MODEL_VIEW_TIE, pivot: [0, 2 ** -19, 0], span: 0.5002990961074829, visible: false });
});

test('T17-R2-Q-I2 rounding just the first product can also collapse the contracted sum', () => {
  // The raw p+q+t is above the tie. With RN32(p), the remaining negative q tips it below.
  assertTransport({ ...MODEL_VIEW_TIE, pivot: [0, 2 ** -23, 0], span: 0.5002990961074829, visible: false });
});

test('T17-R3 the adjacent transverse product preserves separation with either product policy', () => {
  assertTransport({
    ...MODEL_VIEW_TIE, pivot: [0, -(2 ** -23), 0], span: 0.5002990961074829, visible: true,
    parentCss: [[4.250000476837158, 6.5], [4.250000715255737, 6.499999999996362]],
  });
});

test('T17-R3 finite input must still transport neutral depth without staged overflow', () => {
  const common = {
    source: [640, 320], view: VIEW, from: [133 / 512, 0.5], to: [197 / 512, 0.5],
    parentCss: [[133, 192], [197, 192]], childCss: [[256, 208], [256, 240]],
  };
  assertTransport({ ...common, pivot: [0, 0, 2 ** 24], span: 64, visible: true });
  assertTransport({ ...common, pivot: [0, 0, 2 ** 32], span: 64, visible: false });
  assertTransport({ ...common, pivot: [0, 0, (1 - 2 ** -25) * 2 ** 127], span: 64 / (2 - 2 ** -25), visible: false });
});
