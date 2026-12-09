import assert from 'node:assert/strict';
import test from 'node:test';
import { BODY_CHAIN, BODY_SEGMENTS, TORSO_REFERENCE, solveBodyChain, solveBodyRig } from '../src/anatomy/body-rig.mjs';
import { createObservation } from '../src/anatomy/observation.mjs';
import { encodeVisualFrame } from '../src/anatomy/visual-frame.mjs';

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
const byId = (rows, id) => rows.find(entry => entry.id === id);
const FULL_WORLD = {
  11: [0.25, 1.5, 0], 12: [-0.25, 1.5, 0],
  13: [0.75, 1.5, 0], 14: [-0.75, 1.5, 0],
  15: [1, 1.5, 0], 16: [-1, 1.5, 0],
  23: [0.2, 0, 0], 24: [-0.2, 0, 0],
  25: [0.2, -0.4, 0], 26: [-0.2, -0.4, 0],
  27: [0.2, -0.8, 0], 28: [-0.2, -0.8, 0],
};

test('BODY_CHAIN is a frozen schematic pelvis and shoulder-girdle hierarchy', () => {
  assert.equal(Object.isFrozen(BODY_CHAIN), true);
  assert.deepEqual(BODY_CHAIN.map(({ id, parentId, from, to }) => ({ id, parentId, from, to })), [
    { id: 'pelvis', parentId: null, from: 23, to: 24 },
    { id: 'left-thigh', parentId: 'pelvis', from: 23, to: 25 },
    { id: 'left-shank', parentId: 'left-thigh', from: 25, to: 27 },
    { id: 'right-thigh', parentId: 'pelvis', from: 24, to: 26 },
    { id: 'right-shank', parentId: 'right-thigh', from: 26, to: 28 },
    { id: 'shoulder-girdle', parentId: null, from: 11, to: 12 },
    { id: 'left-upper-arm', parentId: 'shoulder-girdle', from: 11, to: 13 },
    { id: 'left-forearm', parentId: 'left-upper-arm', from: 13, to: 15 },
    { id: 'right-upper-arm', parentId: 'shoulder-girdle', from: 12, to: 14 },
    { id: 'right-forearm', parentId: 'right-upper-arm', from: 14, to: 16 },
  ]);
  for (const node of BODY_CHAIN) assert.equal(Object.isFrozen(node), true);
});

test('solveBodyChain lists every node with copied origins and null root parents', () => {
  const pose = observation(FULL_WORLD);
  const chain = solveBodyChain(pose, current);
  assert.equal(chain.length, BODY_CHAIN.length);
  assert.deepEqual(chain.map(({ id, parentId, visible }) => [id, parentId, visible]),
    BODY_CHAIN.map(({ id, parentId }) => [id, parentId, true]));
  const pelvis = byId(chain, 'pelvis');
  assert.deepEqual(pelvis, {
    id: 'pelvis', parentId: null, visible: true,
    origin: { x: 0.2, y: 0, z: 0 }, rotation: [0, 0, 1, 0],
  });
  assert.notStrictEqual(pelvis.origin, pose.landmarks.world[23]);
  const leftArm = byId(chain, 'left-upper-arm');
  assert.deepEqual(leftArm.origin, { x: 0.25, y: 1.5, z: 0 });
  assert.deepEqual(leftArm.rotation, [0, 0, 0, 1]);
  assert.equal(Object.hasOwn(leftArm, 'bindLength'), false);
});

test('visible limb chain nodes match independent solveBodyRig origin and rotation', () => {
  const pose = observation(FULL_WORLD);
  const rig = solveBodyRig(pose, current);
  const chain = solveBodyChain(pose, current);
  assert.equal(rig.length, 8);
  assert.deepEqual(rig.map(entry => entry.id), BODY_SEGMENTS.map(segment => segment.id));
  for (const row of rig) {
    const node = byId(chain, row.id);
    assert.equal(node.visible, true);
    assert.deepEqual(node.origin, row.origin);
    assert.deepEqual(node.rotation, row.rotation);
  }
});

test('parent loss hides descendants without matrix leakage while solveBodyRig stays independent', () => {
  const pose = observation({
    ...FULL_WORLD,
    25: [0.2, 0, 0],
  });
  const chain = solveBodyChain(pose, current);
  const rig = solveBodyRig(pose, current);
  assert.deepEqual(byId(chain, 'left-thigh'), { id: 'left-thigh', parentId: 'pelvis', visible: false });
  assert.deepEqual(byId(chain, 'left-shank'), { id: 'left-shank', parentId: 'left-thigh', visible: false });
  assert.equal(byId(chain, 'pelvis').visible, true);
  assert.equal(byId(chain, 'right-thigh').visible, true);
  assert.equal(byId(chain, 'right-shank').visible, true);
  assert.equal(byId(chain, 'left-upper-arm').visible, true);
  assert.equal(byId(rig, 'left-thigh').visible, false);
  assert.equal(byId(rig, 'left-shank').visible, true);
  assert.deepEqual(byId(rig, 'left-shank').origin, { x: 0.2, y: 0, z: 0 });
});

test('a missing pelvis endpoint hides both legs and leaves the shoulder chain visible', () => {
  const world = { ...FULL_WORLD };
  delete world[23];
  const chain = solveBodyChain(observation(world), current);
  assert.equal(byId(chain, 'pelvis').visible, false);
  assert.equal(byId(chain, 'left-thigh').visible, false);
  assert.equal(byId(chain, 'left-shank').visible, false);
  assert.equal(byId(chain, 'right-thigh').visible, false);
  assert.equal(byId(chain, 'right-shank').visible, false);
  assert.equal(byId(chain, 'shoulder-girdle').visible, true);
  assert.equal(byId(chain, 'right-forearm').visible, true);
  for (const id of ['pelvis', 'left-thigh', 'left-shank', 'right-thigh', 'right-shank']) {
    const node = byId(chain, id);
    assert.equal(Object.hasOwn(node, 'origin'), false);
    assert.equal(Object.hasOwn(node, 'rotation'), false);
  }
});

test('solveBodyChain refuses non-owned, stale, wrong-generation, and lost samples', () => {
  const pose = observation(FULL_WORLD);
  for (const [sample, options] of [
    [{ ...pose }, current], [pose, { ...current, nowMs: 351 }], [pose, { ...current, sessionToken: 2 }],
    [observation({}, { quality: 'lost' }), current], [observation({}, { source: 'face' }), current],
  ]) {
    const chain = solveBodyChain(sample, options);
    assert.equal(chain.length, BODY_CHAIN.length);
    assert.ok(chain.every(entry => entry.visible === false && !Object.hasOwn(entry, 'origin')));
  }
});

test('TORSO_REFERENCE and chain roots never enter replay v1', () => {
  const grant = { consent: true, manualRecording: true, timeMs: 100, quality: 'good' };
  const translation = [0, 0, 0];
  const rotation = [0, 0, 0, 1];
  for (const id of [...TORSO_REFERENCE.map(row => row.id), 'pelvis', 'shoulder-girdle']) {
    assert.equal(encodeVisualFrame({
      ...grant, rigTransforms: [{ id, translation, rotation }],
    }, 110), null, id);
  }
  assert.ok(encodeVisualFrame({
    ...grant, rigTransforms: [{ id: 'left-thigh', translation, rotation }],
  }, 110));
});
