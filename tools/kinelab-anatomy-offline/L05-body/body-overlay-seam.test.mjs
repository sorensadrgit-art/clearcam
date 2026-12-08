import assert from 'node:assert/strict';
import test from 'node:test';
import { solveBodyRig } from './input/body-rig.mjs';
import { joinFixtureFrame } from './body-overlay-seam.mjs';
import { makeFixture } from './body-overlay-witness.mjs';

const LABELS = { enabled: true, showAngles: true };

// Independent attachment oracle: command ID -> parent, side, proximal landmark,
// authored bind length, and precomputed label value. IDs are anatomical, not screen-relative.
const GROUPS = {
  'fixture-left-shoulder': ['left-upper-arm', 'left', 11, 0.31, 23],
  'fixture-right-shoulder': ['right-upper-arm', 'right', 12, 0.32, 71],
  'fixture-left-elbow': ['left-forearm', 'left', 13, 0.27, 101],
  'fixture-right-elbow': ['right-forearm', 'right', 14, 0.28, 143],
  'fixture-left-hip': ['left-thigh', 'left', 23, 0.42, 44],
  'fixture-right-hip': ['right-thigh', 'right', 24, 0.43, 56],
  'fixture-left-knee': ['left-shank', 'left', 25, 0.41, 78],
  'fixture-right-knee': ['right-shank', 'right', 26, 0.44, 97]
};

const AXES = {
  'front-standing': [
    [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, -1, 0],
    [0, -1, 0], [0, -2, 1], [0, -1, 0], [0, -1, 0]
  ],
  'side-seated': [
    [0, 0, -1], [0, 0, 1], [1, 0, 0], [0, -1, 0],
    [1, 0, 0], [1, 0, 0], [0, -1, 0], [0, -1, 0]
  ],
  'oblique-standing': [
    [-3, 0, -4], [3, 0, 4], [4, 0, -3], [0, -1, 0],
    [0, -1, 0], [4, -10, -3], [0, -1, 0], [0, -1, 0]
  ]
};

function assertGroupParents(commands) {
  assert.equal(commands.length, 8, 'all eight educational groups require the solved transforms');
  for (const [id, [parentId, side]] of Object.entries(GROUPS)) {
    const command = commands.find(c => c.id === id);
    assert.ok(command, `missing educational group ${id}`);
    assert.equal(command.parentId, parentId, `${id} must follow ${parentId}`);
    assert.equal(command.side, side, `${id} must use anatomical ${side}`);
  }
}

function assertAxis(rotation, ray, id) {
  const [x, y, z, w] = rotation;
  const actual = [1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w)];
  const length = Math.hypot(...ray);
  assert.equal(Math.abs(x), 0, `${id} must not add a local-X twist`);
  for (let axis = 0; axis < 3; axis++) {
    assert.ok(Math.abs(actual[axis] - ray[axis] / length) < 1e-12,
      `${id} must rotate local +X into the synthetic segment direction`);
  }
}

for (const [name, axes] of Object.entries(AXES)) {
  test(`T23/T24 source: ${name} drives same-side educational groups`, () => {
    const fixture = makeFixture(name);
    const source = solveBodyRig(fixture.observation, fixture.rigConfig);
    const frame = joinFixtureFrame(fixture, LABELS);
    assert.deepEqual(frame.transforms, source);
    assertGroupParents(frame.commands);

    const world = fixture.observation.landmarks.world;
    if (name === 'side-seated') assert.equal(world[11].x, world[12].x);
    if (name === 'oblique-standing') assert.ok(world[11].x < world[12].x);
    Object.entries(GROUPS).forEach(([id, [parentId, , proximal, bindLength, angleDeg]], i) => {
      const { origin, rotation, bindLength: authored, angleDeg: label } = frame.commands.find(c => c.id === id);
      const parent = frame.transforms.find(t => t.id === parentId);
      assert.equal(parent.visible, true);
      assert.deepEqual(origin, world[proximal], id);
      assert.deepEqual(origin, parent.origin, id);
      assert.deepEqual(rotation, parent.rotation, id);
      assert.notStrictEqual(origin, parent.origin, id);
      assert.notStrictEqual(rotation, parent.rotation, id);
      assert.equal(authored, bindLength, id);
      assert.equal(authored, parent.bindLength, id);
      assert.equal(label, angleDeg, id);
      assertAxis(rotation, axes[i], id);
    });
  });
}

test('T24 toggle: only group visibility and labels change; frozen inputs stay unchanged', () => {
  const fixture = makeFixture('front-standing');
  const before = structuredClone(fixture);
  const off = joinFixtureFrame(fixture, { enabled: false, showAngles: true });
  const groups = joinFixtureFrame(fixture, { enabled: true, showAngles: false });
  const labeled = joinFixtureFrame(fixture, LABELS);
  const offAgain = joinFixtureFrame(fixture, { enabled: false, showAngles: true });

  assert.deepEqual(off.commands, []);
  assert.equal(groups.commands.length, 8, 'layer-on must publish the eight groups');
  assert.equal(labeled.commands.length, 8, 'label toggle must keep the eight groups');
  assert.ok(groups.commands.every(c => c.angleDeg === null));
  assert.ok(labeled.commands.every(c => Number.isFinite(c.angleDeg)));
  assert.deepEqual(labeled.commands.map(c => ({ ...c, angleDeg: null })), groups.commands);
  assert.deepEqual(offAgain, off);
  for (const { commands, ...nonvisual } of [off, groups, labeled, offAgain]) {
    assert.deepEqual(nonvisual, { transforms: off.transforms, readouts: before.readouts });
    assert.strictEqual(nonvisual.readouts, fixture.readouts);
    assert.strictEqual(nonvisual.readouts.angles, fixture.readouts.angles);
    assert.strictEqual(nonvisual.readouts.reps, fixture.readouts.reps);
  }
  assert.deepEqual(fixture, before);
});

test('T24 labels consume only on-demand upstream angle values, never the rep state', () => {
  const fixture = makeFixture('front-standing');
  const angles = Object.freeze({ leftKnee: 17 });
  let angleReads = 0;
  let repReads = 0;
  const readouts = Object.freeze({
    get angles() { angleReads++; return angles; },
    get reps() { repReads++; return fixture.readouts.reps; }
  });
  const guardedFixture = { ...fixture, readouts };
  joinFixtureFrame(guardedFixture, { enabled: false, showAngles: true });
  joinFixtureFrame(guardedFixture, { enabled: true, showAngles: false });
  assert.equal(angleReads, 0);

  const { commands } = joinFixtureFrame(guardedFixture, LABELS);
  assert.deepEqual(commands.filter(c => c.angleDeg !== null).map(c => [c.id, c.angleDeg]), [
    ['fixture-left-knee', 17]
  ]);
  assert.equal(angleReads, 1);
  assert.equal(repReads, 0);
});

for (const [name, hidden] of [
  ['missing-left-knee', { 'left-thigh': 'fixture-left-hip', 'left-shank': 'fixture-left-knee' }],
  ['degenerate-right-shank', { 'right-shank': 'fixture-right-knee' }]
]) {
  test(`T23/T24 control: ${name} removes only the dependent groups and labels`, () => {
    const complete = joinFixtureFrame(makeFixture('front-standing'), LABELS);
    assertGroupParents(complete.commands);
    const partial = joinFixtureFrame(makeFixture(name), LABELS);
    assert.deepEqual(partial.transforms.filter(t => !t.visible),
      Object.keys(hidden).map(id => ({ id, visible: false })));
    assert.deepEqual(partial.commands, complete.commands.filter(c => !Object.hasOwn(hidden, c.parentId)));
    for (const id of Object.values(hidden)) assert.ok(!partial.commands.some(c => c.id === id), id);
    assert.strictEqual(partial.readouts, complete.readouts);
  });
}

test('T23/T24 control: a stale session clears groups rather than retaining the last pose', () => {
  const fixture = makeFixture('front-standing');
  assertGroupParents(joinFixtureFrame(fixture, LABELS).commands);
  const stale = joinFixtureFrame({
    ...fixture,
    rigConfig: { ...fixture.rigConfig, sessionToken: fixture.rigConfig.sessionToken + 1 }
  }, LABELS);
  assert.equal(stale.transforms.length, 8);
  assert.ok(stale.transforms.every(t => t.visible === false));
  assert.deepEqual(stale.commands, []);
  assert.strictEqual(stale.readouts, fixture.readouts);
});

test('T24 control: a mismatched declared side fails closed with all parents still visible', () => {
  const fixture = makeFixture('front-standing');
  const valid = joinFixtureFrame(fixture, LABELS);
  assertGroupParents(valid.commands);
  const bindings = fixture.bindings.map(b => b.id === 'fixture-left-knee' ? { ...b, side: 'right' } : b);
  const mismatched = joinFixtureFrame({ ...fixture, bindings }, LABELS);
  assert.deepEqual(mismatched.transforms, valid.transforms);
  assert.ok(mismatched.transforms.every(t => t.visible));
  assert.deepEqual(mismatched.commands, []);
});

test('T24 control: fixture oracle catches a valid same-side parent on the wrong joint', t => {
  const fixture = makeFixture('front-standing');
  assertGroupParents(joinFixtureFrame(fixture, LABELS).commands);
  const bindings = fixture.bindings.map(b => b.id === 'fixture-left-knee' ? { ...b, parentId: 'left-thigh' } : b);
  const misattached = joinFixtureFrame({ ...fixture, bindings }, LABELS);
  assert.equal(misattached.commands.length, 8, 'the stock overlay accepts the syntactically valid parent');
  assert.equal(misattached.commands.find(c => c.id === 'fixture-left-knee').angleDeg, 44,
    'a knee group incorrectly on a thigh receives the hip label');
  assert.throws(() => assertGroupParents(misattached.commands), {
    name: 'AssertionError', message: /fixture-left-knee must follow left-shank/
  });
  t.diagnostic('Deliberate left-knee -> left-thigh mutation rejected by the independent attachment oracle.');
});
