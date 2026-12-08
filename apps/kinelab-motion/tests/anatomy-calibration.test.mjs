import test from 'node:test';
import assert from 'node:assert/strict';
import { applyVisualFit, createFitCalibration, resetFit } from '../src/anatomy/calibration.mjs';
import { solveHeadTransform } from '../src/anatomy/head-rig.mjs';
import { createObservation } from '../src/anatomy/observation.mjs';
import { createProjection } from '../src/anatomy/projection.mjs';
import { computeFrameAngles } from '../src/biomechanics/frame-angles.mjs';
import { LANDMARKS } from '../src/biomechanics/landmark-indices.mjs';

const NEUTRAL = { scale: 1, offsetXCssPx: 0, offsetYCssPx: 0 };
const ALL_NEUTRAL = { head: NEUTRAL, hand: NEUTRAL, body: NEUTRAL };
const FIT = { scale: 1.25, offsetXCssPx: 12, offsetYCssPx: -8 };
const SIZE = { sourceWidth: 640, sourceHeight: 320, viewportWidth: 512, viewportHeight: 384 };
const obsMeta = { sessionToken: 17, frameId: 5, timeMs: 42, width: 640, height: 320, quality: 'good' };

function activeFit() {
  const cal = createFitCalibration();
  assert.equal(cal.setSource('toy-camera-A', 17), true);
  const ticket = cal.ticket();
  assert.ok(ticket && Object.isFrozen(ticket));
  return [cal, ticket];
}

test('calibration owns independent immutable snapshots and replaces only the selected region', () => {
  const [cal, ticket] = activeFit();
  const raw = { ...FIT };
  const before = cal.snapshot();
  assert.ok(Object.isFrozen(before));
  assert.equal(cal.apply('head', raw, ticket), true);
  raw.scale = 0.8;
  assert.equal(cal.apply('hand', { scale: 0.25, offsetXCssPx: -99 }, ticket), true);
  assert.equal(cal.apply('body', { scale: 9, offsetYCssPx: 33 }, ticket), true);
  const current = cal.snapshot();
  assert.deepEqual(before, ALL_NEUTRAL);
  assert.deepEqual(current, {
    head: FIT,
    hand: { scale: 0.5, offsetXCssPx: -32, offsetYCssPx: 0 },
    body: { scale: 2, offsetXCssPx: 0, offsetYCssPx: 32 },
  });
  assert.ok(Object.isFrozen(current) && Object.values(current).every(Object.isFrozen));
  assert.equal(cal.setSource('toy-camera-A', 17), true);
  assert.equal(cal.ticket(), ticket);
  assert.deepEqual(cal.snapshot(), current);
  assert.equal(cal.apply('head', { scale: NaN }, ticket), true);
  assert.deepEqual(cal.snapshot().head, NEUTRAL);
  assert.deepEqual(cal.snapshot().hand, current.hand);
  assert.deepEqual(current.head, FIT);
});

test('reset retires its ticket even for an already-neutral active epoch', () => {
  const [cal, first] = activeFit();
  assert.equal(cal.apply('hand', FIT, first), true);
  assert.deepEqual(cal.reset(), ALL_NEUTRAL);
  const second = cal.ticket();
  assert.notEqual(first, second);
  assert.deepEqual(cal.reset(), ALL_NEUTRAL);
  assert.notEqual(second, cal.ticket());
  assert.equal(cal.apply('hand', FIT, first), false);
  assert.equal(cal.apply('hand', FIT, second), false);
  assert.equal(cal.apply('hand', FIT, cal.ticket()), true);
  assert.deepEqual(cal.snapshot(), { ...ALL_NEUTRAL, hand: FIT });
});

test('camera, same-camera generation, disconnect and ABA never revive an earlier ticket', () => {
  const [cal, first] = activeFit();
  assert.equal(cal.apply('head', FIT, first), true);
  assert.equal(cal.setSource('toy-camera-B', 17), true);
  const second = cal.ticket();
  assert.deepEqual(cal.snapshot(), ALL_NEUTRAL);
  assert.equal(cal.apply('head', FIT, first), false);
  assert.equal(cal.apply('body', FIT, second), true);
  assert.equal(cal.setSource('toy-camera-B', 18), true);
  const third = cal.ticket();
  assert.deepEqual(cal.snapshot(), ALL_NEUTRAL);
  assert.equal(cal.apply('body', FIT, second), false);
  assert.equal(cal.setSource('toy-camera-A', 17), true);
  assert.equal(cal.apply('head', FIT, first), false);
  assert.equal(cal.apply('body', FIT, third), false);
  assert.equal(cal.apply('body', FIT, cal.ticket()), true);
  assert.equal(cal.setSource('', 17), false);
  assert.equal(cal.ticket(), null);
  assert.deepEqual(cal.snapshot(), ALL_NEUTRAL);
  assert.equal(cal.apply('head', FIT, null), false);
  assert.equal(cal.setSource('toy-camera-A', -1), false);
});

test('wrong region and stale, fabricated or other-store tickets do not inspect raw input', () => {
  const [cal, ticket] = activeFit();
  const [, other] = activeFit();
  let inspected = 0;
  const raw = new Proxy({}, { getPrototypeOf() { ++inspected; return Object.prototype; },
    getOwnPropertyDescriptor() { ++inspected; return undefined; } });
  assert.equal(cal.apply('__proto__', raw, ticket), false);
  assert.equal(cal.apply('head', raw, other), false);
  assert.equal(cal.apply('head', raw, Object.freeze({})), false);
  cal.reset();
  assert.equal(cal.apply('head', raw, ticket), false);
  assert.equal(inspected, 0);
  assert.deepEqual(cal.snapshot(), ALL_NEUTRAL);
});

test('an epoch invalidated during input reflection cannot publish its previous fit', () => {
  const [cal, ticket] = activeFit();
  let resetCount = 0;
  const raw = new Proxy({ ...FIT }, { getOwnPropertyDescriptor(target, key) {
    if (key === 'scale') {
      ++resetCount;
      cal.reset();
    }
    return Reflect.getOwnPropertyDescriptor(target, key);
  } });
  assert.equal(cal.apply('head', raw, ticket), false);
  assert.equal(resetCount, 1);
  assert.notEqual(cal.ticket(), ticket);
  assert.deepEqual(cal.snapshot(), ALL_NEUTRAL);
});

test('CSS point transform is finite, neutral on extreme coordinates and does not call getters', () => {
  const max = Number.MAX_VALUE;
  assert.deepEqual(applyVisualFit({ x: max, y: -max }, { x: -max, y: max }, resetFit()), { x: max, y: -max });
  assert.equal(applyVisualFit({ x: max, y: 1 }, { x: -max, y: 0 }, { scale: 2 }), null);
  assert.equal(applyVisualFit({ x: 0, y: Infinity }, { x: 0, y: 0 }, FIT), null);
  let reads = 0;
  assert.equal(applyVisualFit({ get x() { ++reads; return 0; }, y: 8 }, { x: 0, y: 0 }, FIT), null);
  assert.equal(reads, 0);
  const result = applyVisualFit({ x: -64, y: 600 }, { x: 0, y: 0 }, FIT);
  assert.deepEqual(result, { x: -68, y: 742 });
  assert.ok(Object.isFrozen(result));
});

test('real T06 marker fit moves CSS only; T05 identities and stock knee angle survive', () => {
  const point = (x, y) => ({ x, y, z: 0, visibility: 0.99, presence: 0.99 });
  const source = Array.from({ length: 33 }, () => point(0.5, 0.5));
  for (const [name, x, y] of [
    ['LEFT_WRIST', 0.25, 0.5], ['LEFT_INDEX', 0.421875, 0.625],
    ['LEFT_HIP', 0.5, 0.2], ['LEFT_KNEE', 0.5, 0.5], ['LEFT_ANKLE', 0.8, 0.5],
  ]) source[LANDMARKS[name]] = point(x, y);
  const observation = createObservation({ ...obsMeta, source: 'body', landmarks: { image: source } });
  assert.ok(observation);
  const { image, world } = observation.landmarks;
  const rawBefore = structuredClone(observation.landmarks);
  const measure = () => computeFrameAngles({ landmarks: image, worldLandmarks: world,
    width: 640, height: 320, threshold: 0.55, mode: '2d' });
  const before = measure();
  assert.equal(before.angles.leftKnee, 90);
  for (const [mirrored, rawX, fittedX] of [[false, 216, 250], [true, 296, 286]]) {
    const p = createProjection({ ...SIZE, mirrored });
    const wrist = p.imageToDisplay(image[LANDMARKS.LEFT_WRIST]);
    const marker = p.imageToDisplay(image[LANDMARKS.LEFT_INDEX]);
    assert.deepEqual(marker, { x: rawX, y: 224 });
    assert.deepEqual(applyVisualFit(marker, wrist, FIT), { x: fittedX, y: 224 });
    assert.strictEqual(observation.landmarks.image, image);
    assert.strictEqual(observation.landmarks.world, world);
    assert.deepEqual(observation.landmarks, rawBefore);
    assert.deepEqual(measure(), before);
  }
});

test('normalized head fit reaches the authored T13 matrix once, without changing the reference input', () => {
  const observation = createObservation({ ...obsMeta, source: 'face', landmarks: { image: [
    { x: 0.375, y: 0.625, z: 0 }, { x: 0.375, y: 0.5, z: 0 }, { x: 0.625, y: 0.5, z: 0 },
  ] } });
  const rotation = [1, 0, 0, 7, 0, 1, 0, -11, 0, 0, 1, 13, 0, 0, 0, 1];
  const face = { observation, sessionToken: 17, nowMs: 42, poseFor(input) {
    assert.strictEqual(input, observation);
    return { matrix: rotation };
  } };
  const cfg = { inputConvention: 'authored-row-major-x-right-y-up-z-toward-viewer', anchorIndex: 0, spanIndices: [1, 2],
    model: { unit: 'm', axes: 'x-right-y-up-z-toward-viewer', pivot: [0.125, -0.0625, 0.03125], spanM: 0.5 } };
  const [cal, ticket] = activeFit();
  assert.equal(cal.apply('head', FIT, ticket), true);
  const draw = (mirrored, s) => {
    const r = solveHeadTransform(face, { ...cfg, scale: s.scale, offsetX: s.offsetXCssPx, offsetY: s.offsetYCssPx },
      createProjection({ ...SIZE, mirrored }));
    assert.equal(r.visible, true);
    const m = r.matrix;
    return [cfg.model.pivot, [0.25, -0.0625, 0.03125]].map(([x, y, z]) =>
      [256 + m[0] * x + m[1] * y + m[2] * z + m[3], 192 - (m[4] * x + m[5] * y + m[6] * z + m[7])]);
  };
  assert.deepEqual(draw(false, cal.snapshot().head), [[204, 216], [244, 216]]);
  assert.deepEqual(draw(true, cal.snapshot().head), [[332, 216], [292, 216]]);
  assert.deepEqual(draw(false, cal.reset().head), [[192, 224], [224, 224]]);
  assert.deepEqual(rotation, [1, 0, 0, 7, 0, 1, 0, -11, 0, 0, 1, 13, 0, 0, 0, 1]);
});

test('throwing and revoked reflection goes neutral without escaping the visual boundary', async () => {
  const { validateFit } = await import('../src/anatomy/calibration.mjs');
  const p = new Proxy({}, { getPrototypeOf() { throw new Error('unreadable record'); } });
  const revocable = Proxy.revocable({}, {});
  revocable.revoke();
  for (const raw of [p, revocable.proxy]) {
    assert.doesNotThrow(() => assert.deepEqual(validateFit(raw), NEUTRAL));
    assert.doesNotThrow(() => assert.equal(applyVisualFit(raw, { x: 0, y: 0 }, FIT), null));
    assert.doesNotThrow(() => assert.equal(applyVisualFit({ x: 1, y: 1 }, raw, FIT), null));
    assert.deepEqual(applyVisualFit({ x: 1, y: 2 }, { x: 0, y: 0 }, raw), { x: 1, y: 2 });
  }
});

test('failed own-descriptor read defaults that field without discarding valid siblings', async () => {
  const { validateFit } = await import('../src/anatomy/calibration.mjs');
  const good = Object.assign(Object.create(null), { scale: 1.5, offsetXCssPx: -8, offsetYCssPx: 9 });
  const raw = new Proxy(good, { getOwnPropertyDescriptor(target, key) {
    if (key === 'offsetXCssPx') throw new Error('unreadable field');
    return Reflect.getOwnPropertyDescriptor(target, key);
  } });
  assert.deepEqual(validateFit(good), { scale: 1.5, offsetXCssPx: -8, offsetYCssPx: 9 });
  assert.deepEqual(validateFit(raw), { scale: 1.5, offsetXCssPx: 0, offsetYCssPx: 9 });
});

test('neutral visual fit preserves signed-zero coordinates in a fresh frozen point', () => {
  const pivot = { x: Number.MAX_VALUE, y: -Number.MAX_VALUE };
  for (const point of [{ x: -0, y: 0 }, { x: 0, y: -0 }, { x: -0, y: -0 }]) {
    for (const fit of [resetFit(), { offsetXCssPx: -0 }, { scale: 0 }]) {
      const actual = applyVisualFit(point, pivot, fit);
      assert.deepStrictEqual(actual, point);
      assert.notStrictEqual(actual, point);
      assert.ok(Object.isFrozen(actual));
    }
  }
});

test('accessor descriptors cannot supply an inherited value to a fit or CSS point', () => {
  const [cal, ticket] = activeFit();
  let inputReads = 0;
  let descriptorReads = 0;
  const raw = { get scale() { inputReads += 1; return 2; }, offsetXCssPx: 7 };
  const point = { get x() { inputReads += 1; return 2; }, y: 10 };
  const pivot = { x: 0, y: 0 };
  const neutral = resetFit();
  assert.equal(Object.hasOwn(Object.prototype, 'value'), false);
  let result;
  // In this isolated test worker only; restore before assertions or yielding.
  Object.defineProperty(Object.prototype, 'value', {
    __proto__: null, configurable: true, get() { descriptorReads += 1; return 1.5; },
  });
  try {
    result = {
      accepted: cal.apply('hand', raw, ticket),
      hand: cal.snapshot().hand,
      invalidPoint: applyVisualFit(point, pivot, neutral),
      validPoint: applyVisualFit({ x: 2, y: 3 }, pivot, { scale: 2 }),
    };
  } finally {
    delete Object.prototype.value;
  }
  assert.deepStrictEqual({ ...result, inputReads, descriptorReads }, {
    accepted: true, hand: { scale: 1, offsetXCssPx: 7, offsetYCssPx: 0 },
    invalidPoint: null, validPoint: { x: 4, y: 6 }, inputReads: 0, descriptorReads: 0,
  });
});
