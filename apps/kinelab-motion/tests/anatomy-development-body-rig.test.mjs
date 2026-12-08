import assert from 'node:assert/strict';
import test from 'node:test';
import { solveBodyRig } from '../src/anatomy/body-rig.mjs';
import { createObservation } from '../src/anatomy/observation.mjs';
import { createOptionalBudget } from '../src/anatomy/optional-budget.mjs';

function observation(worldLandmarks, overrides = {}) {
  const world = Array(33).fill(null);
  for (const [index, [x, y, z, visibility]] of Object.entries(worldLandmarks)) {
    world[index] = { x, y, z, visibility };
  }
  const image = Array(33).fill(null);
  image[11] = { x: 0.25, y: 0.25, z: 0 };
  return createObservation({
    sessionToken: 1, frameId: 1, timeMs: 100, source: 'body', quality: 'good',
    width: 640, height: 480, landmarks: { image, world }, ...overrides,
  });
}

const current = { sessionToken: 1, nowMs: 110 };
const byId = (rig, id) => rig.find(entry => entry.id === id);

test('fixed limb IDs and bind lengths survive view changes and strictly antiparallel swing', () => {
  const a = observation({ 11: [0.25, 1.5, 0], 13: [0.75, 1.5, 0], 12: [-0.25, 1.5, 0], 14: [-0.75, 1.5, 0] });
  const b = observation({ 11: [-0.25, 1.5, 0], 13: [-0.25, 1.5, 0.125] });
  const front = solveBodyRig(a, current);
  const side = byId(solveBodyRig(b, current), 'left-upper-arm');
  const left = byId(front, 'left-upper-arm');
  assert.equal(front.length, 8);
  assert.deepEqual(left, {
    id: 'left-upper-arm', visible: true, origin: { x: 0.25, y: 1.5, z: 0 },
    rotation: [0, 0, 0, 1], bindLength: 0.31,
  });
  assert.notStrictEqual(left.origin, a.landmarks.world[11]);
  assert.deepEqual(byId(front, 'right-upper-arm').rotation, [0, 0, 1, 0]);
  assert.equal(side.bindLength, left.bindLength);
  assert.ok(Math.abs(side.rotation[1] + Math.SQRT1_2) < 1e-10);
  assert.ok(Math.abs(side.rotation[3] - Math.SQRT1_2) < 1e-10);
});

test('world rig hides only missing, degenerate and low-confidence limbs', () => {
  const pose = observation({
    11: [0, 1, 0], 13: [0.25, 1, 0], 15: [0.25, 1, 0],
    23: [0, 0, 0], 25: [0, -0.25, 0, 0.1], 27: [0, -0.5, 0],
  }, { quality: 'partial' });
  const result = solveBodyRig(pose, current);
  assert.deepEqual(result.filter(entry => entry.visible).map(entry => entry.id), ['left-upper-arm']);
  assert.deepEqual(byId(result, 'left-forearm'), { id: 'left-forearm', visible: false });
});

test('world rig refuses non-owned, stale, wrong-generation, and lost samples', () => {
  const pose = observation({ 11: [0, 0, 0], 13: [0, 1, 0] });
  for (const [sample, options] of [
    [{ ...pose }, current], [pose, { ...current, nowMs: 351 }], [pose, { ...current, sessionToken: 2 }],
    [observation({}, { quality: 'lost' }), current], [observation({}, { source: 'face' }), current],
  ]) {
    assert.ok(solveBodyRig(sample, options).every(entry => !entry.visible));
  }
});

test('optional budget counts only finite, strictly ordered samples in the active generation', () => {
  const budget = createOptionalBudget();
  assert.equal(budget.current().tier, 'off');
  const initial = budget.begin(12, 'standard');
  assert.ok(Object.isFrozen(initial));
  assert.equal(budget.observe(12, 1, 13).tier, 'standard');
  for (const values of [[12, 1, 13], [13, 2, 13], [12, 2, Infinity], [12, 2, -1]]) {
    assert.strictEqual(budget.observe(...values), initial);
  }
  assert.equal(budget.observe(12, 2, 12).tier, 'standard'); // Boundary resets the streak.
  assert.equal(budget.observe(12, 3, 13).tier, 'standard');
  assert.equal(budget.observe(12, 4, 13).tier, 'standard');
  assert.equal(budget.observe(12, 5, 13).tier, 'low');
  assert.equal(budget.stop(11).tier, 'low');
  assert.equal(budget.stop(12).tier, 'off');
  assert.equal(budget.begin(12, 'auto').tier, 'off');
  assert.equal(budget.begin(13, 'low').tier, 'low');
  assert.equal(budget.observe(13, 1, 13).tier, 'low');
  assert.equal(budget.observe(13, 2, 13).tier, 'low');
  assert.equal(budget.observe(13, 3, 13).tier, 'suspended');
  assert.equal(budget.observe(13, 4, 0).tier, 'suspended');
});
