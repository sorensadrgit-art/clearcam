import test from 'node:test';
import assert from 'node:assert/strict';
import { buildOverlayCommands } from './educational-overlays.mjs';

const PARENT_IDS = [
  'left-upper-arm', 'right-upper-arm',
  'left-forearm', 'right-forearm',
  'left-thigh', 'right-thigh',
  'left-shank', 'right-shank'
];

function makeTransform(id, overrides = {}) {
  return {
    id,
    visible: true,
    origin: { x: 1, y: 2, z: 3 },
    rotation: [0, 0, 0, 1],
    bindLength: 0.3,
    ...overrides
  };
}

function allTransforms() {
  return PARENT_IDS.map((id) => makeTransform(id));
}

function makeBindings() {
  return [
    { id: 'fixture-overlay-1', parentId: 'left-shank', side: 'left' },
    { id: 'fixture-overlay-2', parentId: 'right-forearm', side: 'right' }
  ];
}

function allBindings() {
  return PARENT_IDS.map((id, i) => ({
    id: 'fixture-overlay-' + i,
    parentId: id,
    side: id.startsWith('left-') ? 'left' : 'right'
  }));
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}

test('off unless enabled === true', () => {
  for (const enabled of [false, undefined, 1, 'true', null]) {
    assert.deepEqual(buildOverlayCommands({ enabled, transforms: allTransforms(), bindings: makeBindings() }), []);
  }
  assert.deepEqual(buildOverlayCommands(), []);
  assert.deepEqual(buildOverlayCommands(null), []);
});

test('commands follow binding order with exact shape and copied fields', () => {
  const transforms = allTransforms();
  const cmds = buildOverlayCommands({ enabled: true, transforms, bindings: makeBindings() });
  assert.deepEqual(cmds, [
    { id: 'fixture-overlay-1', parentId: 'left-shank', side: 'left', origin: { x: 1, y: 2, z: 3 }, rotation: [0, 0, 0, 1], bindLength: 0.3, angleDeg: null },
    { id: 'fixture-overlay-2', parentId: 'right-forearm', side: 'right', origin: { x: 1, y: 2, z: 3 }, rotation: [0, 0, 0, 1], bindLength: 0.3, angleDeg: null }
  ]);
  assert.notEqual(cmds[0].origin, transforms[6].origin);
  assert.notEqual(cmds[0].rotation, transforms[6].rotation);
  cmds[0].origin.x = 999;
  cmds[0].rotation[0] = 999;
  assert.equal(transforms[6].origin.x, 1);
  assert.equal(transforms[6].rotation[0], 0);
});

test('invalid binding ids return empty', () => {
  for (const id of ['overlay-1', 42, 'fixture-', null]) {
    const bindings = [{ id, parentId: 'left-shank', side: 'left' }];
    assert.deepEqual(buildOverlayCommands({ enabled: true, transforms: allTransforms(), bindings }), []);
  }
});

test('duplicate binding ids return empty', () => {
  const bindings = [
    { id: 'fixture-overlay-1', parentId: 'left-shank', side: 'left' },
    { id: 'fixture-overlay-1', parentId: 'right-forearm', side: 'right' }
  ];
  assert.deepEqual(buildOverlayCommands({ enabled: true, transforms: allTransforms(), bindings }), []);
});

test('invalid parent returns empty', () => {
  const bindings = [{ id: 'fixture-overlay-1', parentId: 'left-hand', side: 'left' }];
  assert.deepEqual(buildOverlayCommands({ enabled: true, transforms: allTransforms(), bindings }), []);
});

test('side mismatch or invalid side returns empty', () => {
  for (const side of ['right', 'midline', undefined]) {
    const bindings = [{ id: 'fixture-overlay-1', parentId: 'left-thigh', side }];
    assert.deepEqual(buildOverlayCommands({ enabled: true, transforms: allTransforms(), bindings }), []);
  }
});

test('missing parent omits only its bindings', () => {
  const transforms = [makeTransform('left-shank')];
  const cmds = buildOverlayCommands({ enabled: true, transforms, bindings: makeBindings() });
  assert.deepEqual(cmds.map((c) => c.id), ['fixture-overlay-1']);
});

test('hidden parent omits only its bindings', () => {
  const transforms = allTransforms();
  transforms[6] = { id: 'left-shank', visible: false };
  const cmds = buildOverlayCommands({ enabled: true, transforms, bindings: makeBindings() });
  assert.deepEqual(cmds.map((c) => c.id), ['fixture-overlay-2']);
});

test('invalid parent entries omit only their bindings', () => {
  const badEntries = [
    makeTransform('left-shank', { origin: { x: NaN, y: 2, z: 3 } }),
    makeTransform('left-shank', { origin: null }),
    makeTransform('left-shank', { rotation: [0, 0, 0, 2] }),
    makeTransform('left-shank', { rotation: [0, 0, 0] }),
    makeTransform('left-shank', { rotation: [0, 0, 0, NaN] }),
    makeTransform('left-shank', { bindLength: 0 }),
    makeTransform('left-shank', { bindLength: -1 }),
    makeTransform('left-shank', { bindLength: '0.3' })
  ];
  for (const bad of badEntries) {
    const transforms = allTransforms();
    transforms[6] = bad;
    const cmds = buildOverlayCommands({ enabled: true, transforms, bindings: makeBindings() });
    assert.deepEqual(cmds.map((c) => c.id), ['fixture-overlay-2']);
  }
});

test('ambiguous parent omits only its bindings', () => {
  const transforms = allTransforms();
  transforms.push(makeTransform('left-shank'));
  const cmds = buildOverlayCommands({ enabled: true, transforms, bindings: makeBindings() });
  assert.deepEqual(cmds.map((c) => c.id), ['fixture-overlay-2']);
});

test('unit quaternion tolerance is 1e-9', () => {
  const ok = allTransforms();
  ok[6] = makeTransform('left-shank', { rotation: [0, 0, 0, 1 + 5e-10] });
  assert.equal(buildOverlayCommands({ enabled: true, transforms: ok, bindings: makeBindings() }).length, 2);
  const bad = allTransforms();
  bad[6] = makeTransform('left-shank', { rotation: [0, 0, 0, 1 + 1e-8] });
  const cmds = buildOverlayCommands({ enabled: true, transforms: bad, bindings: makeBindings() });
  assert.deepEqual(cmds.map((c) => c.id), ['fixture-overlay-2']);
});

test('angleDeg uses same-side stock readouts only when showAngles === true', () => {
  const angles = { leftShoulder: 0, rightShoulder: 20, leftElbow: 30, rightElbow: 40, leftHip: 50, rightHip: 60, leftKnee: 70, rightKnee: 180 };
  const args = { enabled: true, transforms: allTransforms(), bindings: allBindings(), showAngles: true, angles };
  const cmds = buildOverlayCommands(args);
  assert.deepEqual(cmds.map((c) => c.angleDeg), [0, 20, 30, 40, 50, 60, 70, 180]);
  const off = buildOverlayCommands({ ...args, showAngles: false });
  assert.ok(off.every((c) => c.angleDeg === null));
  const missingFlag = buildOverlayCommands({ enabled: true, transforms: allTransforms(), bindings: allBindings(), angles });
  assert.ok(missingFlag.every((c) => c.angleDeg === null));
});

test('angleDeg is null for missing, nonnumeric or out-of-range readouts', () => {
  const angles = { leftKnee: 180.1, leftHip: -1, rightElbow: NaN, rightHip: '45' };
  const bindings = [
    { id: 'fixture-overlay-1', parentId: 'left-shank', side: 'left' },
    { id: 'fixture-overlay-2', parentId: 'left-thigh', side: 'left' },
    { id: 'fixture-overlay-3', parentId: 'right-forearm', side: 'right' },
    { id: 'fixture-overlay-4', parentId: 'right-thigh', side: 'right' },
    { id: 'fixture-overlay-5', parentId: 'left-upper-arm', side: 'left' }
  ];
  const cmds = buildOverlayCommands({ enabled: true, transforms: allTransforms(), bindings, showAngles: true, angles });
  assert.equal(cmds.length, 5);
  assert.ok(cmds.every((c) => c.angleDeg === null));
  const noAngles = buildOverlayCommands({ enabled: true, transforms: allTransforms(), bindings, showAngles: true, angles: null });
  assert.ok(noAngles.every((c) => c.angleDeg === null));
});

test('frozen inputs are not mutated and output is deterministic', () => {
  const args = deepFreeze({
    enabled: true,
    transforms: allTransforms(),
    bindings: makeBindings(),
    showAngles: true,
    angles: { leftKnee: 70, rightElbow: 40 }
  });
  const before = structuredClone(args);
  const first = buildOverlayCommands(args);
  const second = buildOverlayCommands(args);
  assert.deepEqual(first, second);
  assert.deepEqual(args, before);
});

test('empty bindings yield empty commands', () => {
  assert.deepEqual(buildOverlayCommands({ enabled: true, transforms: allTransforms(), bindings: [] }), []);
});

test('non-array bindings return empty', () => {
  for (const bindings of [null, 'x', {}]) {
    assert.deepEqual(buildOverlayCommands({ enabled: true, transforms: allTransforms(), bindings }), []);
  }
});

test('non-array transforms omit all bindings', () => {
  assert.deepEqual(buildOverlayCommands({ enabled: true, transforms: null, bindings: makeBindings() }), []);
});
