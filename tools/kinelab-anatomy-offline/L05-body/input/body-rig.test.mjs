import test from 'node:test';
import assert from 'node:assert/strict';
import { solveBodyRig } from './body-rig.mjs';

const IDS = [
  'left-upper-arm', 'right-upper-arm',
  'left-forearm', 'right-forearm',
  'left-thigh', 'right-thigh',
  'left-shank', 'right-shank'
];

const LENGTHS = {
  'left-upper-arm': 0.31,
  'right-upper-arm': 0.32,
  'left-forearm': 0.27,
  'right-forearm': 0.28,
  'left-thigh': 0.42,
  'right-thigh': 0.43,
  'left-shank': 0.41,
  'right-shank': 0.44
};

const TOKEN = 42;
const SQ = Math.SQRT1_2;
const Q_IDENTITY = [0, 0, 0, 1];
const Q_FLIP_Z = [0, 0, 1, 0];
const Q_DOWN = [0, 0, -SQ, SQ];
const Q_FORWARD = [0, -SQ, 0, SQ];
const Q_OBLIQUE_UP = [0, 0, Math.sin(Math.PI / 8), Math.cos(Math.PI / 8)];
const Q_OBLIQUE_DOWN = [0, 0, -Math.cos(Math.PI / 8), Math.sin(Math.PI / 8)];

function worldFrom(points) {
  const world = Array.from({ length: 33 }, () => null);
  for (const key of Object.keys(points)) world[Number(key)] = points[key];
  return world;
}

function makeObservation(points, overrides = {}) {
  return {
    source: 'body',
    quality: 'good',
    sessionToken: TOKEN,
    landmarks: { world: worldFrom(points) },
    ...overrides
  };
}

function options() {
  return { sessionToken: TOKEN, lengths: LENGTHS };
}

function allHidden() {
  return IDS.map((id) => ({ id, visible: false }));
}

function unit(v) {
  const n = Math.hypot(...v);
  return v.map((c) => c / n);
}

function expectedSwing(dx, dy, dz) {
  const t = Math.hypot(dy, dz);
  const half = Math.atan2(t, dx) / 2;
  const s = Math.sin(half);
  const w = Math.cos(half);
  return [0, (-dz / t) * s, (dy / t) * s, w];
}

function assertQuat(actual, expected, tol = 1e-12) {
  assert.equal(actual.length, 4);
  for (let i = 0; i < 4; i += 1) {
    assert.ok(Math.abs(actual[i] - expected[i]) <= tol,
      'quat component ' + i + ': got ' + actual[i] + ', want ' + expected[i]);
  }
}

function rotateXBy(q) {
  const [x, y, z, w] = q;
  return [1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w)];
}

function assertVisible(seg, id, origin, expectedQ, direction) {
  assert.equal(seg.id, id);
  assert.equal(seg.visible, true);
  assert.deepEqual(seg.origin, origin);
  assertQuat(seg.rotation, expectedQ);
  assert.equal(seg.bindLength, LENGTHS[id]);
  assert.ok(Math.abs(Math.hypot(...seg.rotation) - 1) <= 1e-12);
  const mapped = rotateXBy(seg.rotation);
  for (let i = 0; i < 3; i += 1) {
    assert.ok(Math.abs(mapped[i] - direction[i]) <= 1e-9,
      id + ' maps +X to ' + mapped.join(',') + ', want ' + direction.join(','));
  }
}

function assertHidden(seg, id) {
  assert.deepEqual(seg, { id, visible: false });
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}

const LEGS_STANDING = {
  23: { x: 0.1, y: 0.9, z: 0 }, 25: { x: 0.1, y: 0.5, z: 0 }, 27: { x: 0.1, y: 0.1, z: 0 },
  24: { x: -0.1, y: 0.9, z: 0 }, 26: { x: -0.1, y: 0.5, z: 0 }, 28: { x: -0.1, y: 0.1, z: 0 }
};

const FRONT_POINTS = {
  11: { x: 0.2, y: 1.4, z: 0 }, 13: { x: 0.6, y: 1.4, z: 0 }, 15: { x: 1.0, y: 1.4, z: 0 },
  12: { x: -0.2, y: 1.4, z: 0 }, 14: { x: -0.6, y: 1.4, z: 0 }, 16: { x: -1.0, y: 1.4, z: 0 },
  ...LEGS_STANDING
};

const SIDE_POINTS = {
  11: { x: 0.2, y: 1.4, z: 0 }, 13: { x: 0.2, y: 1.4, z: 0.4 }, 15: { x: 0.2, y: 1.4, z: 0.8 },
  12: { x: -0.2, y: 1.4, z: 0 }, 14: { x: -0.2, y: 1.4, z: 0.4 }, 16: { x: -0.2, y: 1.4, z: 0.8 },
  ...LEGS_STANDING
};

const OBLIQUE_POINTS = {
  11: { x: 0, y: 1.4, z: 0 }, 13: { x: 0.4, y: 1.8, z: 0 }, 15: { x: 0.8, y: 2.2, z: 0 },
  12: { x: -0.2, y: 1.4, z: 0 }, 14: { x: -0.6, y: 1.0, z: 0 }, 16: { x: -1.0, y: 0.6, z: 0 },
  ...LEGS_STANDING
};

const SEATED_POINTS = {
  11: { x: 0.2, y: 1.3, z: 0 }, 13: { x: 0.2, y: 0.9, z: 0 }, 15: { x: 0.2, y: 0.5, z: 0 },
  12: { x: -0.2, y: 1.3, z: 0 }, 14: { x: -0.2, y: 0.9, z: 0 }, 16: { x: -0.2, y: 0.5, z: 0 },
  23: { x: 0.1, y: 0.6, z: 0 }, 25: { x: 0.1, y: 0.6, z: 0.45 }, 27: { x: 0.1, y: 0.15, z: 0.45 },
  24: { x: -0.1, y: 0.6, z: 0 }, 26: { x: -0.1, y: 0.6, z: 0.45 }, 28: { x: -0.1, y: 0.15, z: 0.45 }
};

test('front standing pose: arms along +/-X, legs along -Y', () => {
  const rig = solveBodyRig(makeObservation(FRONT_POINTS), options());
  assert.deepEqual(rig.map((s) => s.id), IDS);
  assert.deepEqual(Object.keys(rig[0]).sort(), ['bindLength', 'id', 'origin', 'rotation', 'visible']);
  assertVisible(rig[0], IDS[0], FRONT_POINTS[11], Q_IDENTITY, [1, 0, 0]);
  assertVisible(rig[1], IDS[1], FRONT_POINTS[12], Q_FLIP_Z, [-1, 0, 0]);
  assertVisible(rig[2], IDS[2], FRONT_POINTS[13], Q_IDENTITY, [1, 0, 0]);
  assertVisible(rig[3], IDS[3], FRONT_POINTS[14], Q_FLIP_Z, [-1, 0, 0]);
  assertVisible(rig[4], IDS[4], FRONT_POINTS[23], Q_DOWN, [0, -1, 0]);
  assertVisible(rig[5], IDS[5], FRONT_POINTS[24], Q_DOWN, [0, -1, 0]);
  assertVisible(rig[6], IDS[6], FRONT_POINTS[25], Q_DOWN, [0, -1, 0]);
  assertVisible(rig[7], IDS[7], FRONT_POINTS[26], Q_DOWN, [0, -1, 0]);
});

test('side standing pose: arms forward +Z, legs down -Y', () => {
  const rig = solveBodyRig(makeObservation(SIDE_POINTS), options());
  assertVisible(rig[0], IDS[0], SIDE_POINTS[11], Q_FORWARD, [0, 0, 1]);
  assertVisible(rig[1], IDS[1], SIDE_POINTS[12], Q_FORWARD, [0, 0, 1]);
  assertVisible(rig[2], IDS[2], SIDE_POINTS[13], Q_FORWARD, [0, 0, 1]);
  assertVisible(rig[3], IDS[3], SIDE_POINTS[14], Q_FORWARD, [0, 0, 1]);
  assertVisible(rig[4], IDS[4], SIDE_POINTS[23], Q_DOWN, [0, -1, 0]);
  assertVisible(rig[5], IDS[5], SIDE_POINTS[24], Q_DOWN, [0, -1, 0]);
  assertVisible(rig[6], IDS[6], SIDE_POINTS[25], Q_DOWN, [0, -1, 0]);
  assertVisible(rig[7], IDS[7], SIDE_POINTS[26], Q_DOWN, [0, -1, 0]);
});

test('oblique standing pose: 45-degree and 135-degree swings about Z', () => {
  const rig = solveBodyRig(makeObservation(OBLIQUE_POINTS), options());
  assertVisible(rig[0], IDS[0], OBLIQUE_POINTS[11], Q_OBLIQUE_UP, [SQ, SQ, 0]);
  assertVisible(rig[2], IDS[2], OBLIQUE_POINTS[13], Q_OBLIQUE_UP, [SQ, SQ, 0]);
  assertVisible(rig[1], IDS[1], OBLIQUE_POINTS[12], Q_OBLIQUE_DOWN, [-SQ, -SQ, 0]);
  assertVisible(rig[3], IDS[3], OBLIQUE_POINTS[14], Q_OBLIQUE_DOWN, [-SQ, -SQ, 0]);
  assertVisible(rig[4], IDS[4], OBLIQUE_POINTS[23], Q_DOWN, [0, -1, 0]);
  assertVisible(rig[5], IDS[5], OBLIQUE_POINTS[24], Q_DOWN, [0, -1, 0]);
  assertVisible(rig[6], IDS[6], OBLIQUE_POINTS[25], Q_DOWN, [0, -1, 0]);
  assertVisible(rig[7], IDS[7], OBLIQUE_POINTS[26], Q_DOWN, [0, -1, 0]);
});

test('seated pose: thighs forward +Z, shanks down -Y, arms down -Y', () => {
  const rig = solveBodyRig(makeObservation(SEATED_POINTS), options());
  assertVisible(rig[0], IDS[0], SEATED_POINTS[11], Q_DOWN, [0, -1, 0]);
  assertVisible(rig[1], IDS[1], SEATED_POINTS[12], Q_DOWN, [0, -1, 0]);
  assertVisible(rig[2], IDS[2], SEATED_POINTS[13], Q_DOWN, [0, -1, 0]);
  assertVisible(rig[3], IDS[3], SEATED_POINTS[14], Q_DOWN, [0, -1, 0]);
  assertVisible(rig[4], IDS[4], SEATED_POINTS[23], Q_FORWARD, [0, 0, 1]);
  assertVisible(rig[5], IDS[5], SEATED_POINTS[24], Q_FORWARD, [0, 0, 1]);
  assertVisible(rig[6], IDS[6], SEATED_POINTS[25], Q_DOWN, [0, -1, 0]);
  assertVisible(rig[7], IDS[7], SEATED_POINTS[26], Q_DOWN, [0, -1, 0]);
});

test('antiparallel: exact -X uses the +Z 180-degree swing, no NaN', () => {
  const points = { 12: { x: 0.5, y: 1, z: 0 }, 14: { x: 0.1, y: 1, z: 0 } };
  const rig = solveBodyRig(makeObservation(points), options());
  assertVisible(rig[1], IDS[1], points[12], Q_FLIP_Z, [-1, 0, 0]);
  for (const i of [0, 2, 3, 4, 5, 6, 7]) assertHidden(rig[i], IDS[i]);
});

test('exact axial directions use identity and +Z fallback only', () => {
  const points = {
    11: { x: 0, y: 0, z: 0 }, 13: { x: 1, y: 0, z: 0 },
    12: { x: 0, y: 0, z: 0 }, 14: { x: -1, y: 0, z: 0 }
  };
  const rig = solveBodyRig(makeObservation(points), options());
  assert.deepEqual(rig[0].rotation, [0, 0, 0, 1]);
  assert.deepEqual(rig[1].rotation, [0, 0, 1, 0]);
});

test('near-axis +X: finite transverse components keep a signed shortest swing', () => {
  const points = { 11: { x: 0, y: 0, z: 0 }, 13: { x: 1, y: 1e-6, z: -5e-7 } };
  const rig = solveBodyRig(makeObservation(points), options());
  const expectedQ = expectedSwing(1, 1e-6, -5e-7);
  assertVisible(rig[0], IDS[0], points[11], expectedQ, unit([1, 1e-6, -5e-7]));
  assert.ok(rig[0].rotation[1] > 0, 'qy must keep the sign of -uz');
  assert.ok(rig[0].rotation[2] > 0, 'qz must keep the sign of uy');
  assert.notDeepEqual(rig[0].rotation, Q_IDENTITY);
  for (const i of [1, 2, 3, 4, 5, 6, 7]) assertHidden(rig[i], IDS[i]);
});

test('near-axis -X: finite transverse components keep a signed shortest swing', () => {
  const points = { 12: { x: 0, y: 0, z: 0 }, 14: { x: -1, y: 1e-6, z: -5e-7 } };
  const rig = solveBodyRig(makeObservation(points), options());
  const expectedQ = expectedSwing(-1, 1e-6, -5e-7);
  assertVisible(rig[1], IDS[1], points[12], expectedQ, unit([-1, 1e-6, -5e-7]));
  assert.ok(rig[1].rotation[1] > 0, 'qy must keep the sign of -uz');
  assert.ok(rig[1].rotation[2] > 0, 'qz must keep the sign of uy');
  assert.ok(rig[1].rotation[3] >= 0 && rig[1].rotation[3] < 1e-6, 'w stays small and nonnegative');
  assert.notDeepEqual(rig[1].rotation, Q_FLIP_Z);
  for (const i of [0, 2, 3, 4, 5, 6, 7]) assertHidden(rig[i], IDS[i]);
});

test('missing landmarks: null wrists hide forearms only', () => {
  const points = { ...FRONT_POINTS, 15: null, 16: null };
  const rig = solveBodyRig(makeObservation(points), options());
  assertHidden(rig[2], IDS[2]);
  assertHidden(rig[3], IDS[3]);
  for (const i of [0, 1, 4, 5, 6, 7]) assert.equal(rig[i].visible, true);
});

test('missing landmarks: null knee hides thigh and shank on that side', () => {
  const points = { ...FRONT_POINTS, 25: null };
  const rig = solveBodyRig(makeObservation(points), options());
  assertHidden(rig[4], IDS[4]);
  assertHidden(rig[6], IDS[6]);
  for (const i of [0, 1, 2, 3, 5, 7]) assert.equal(rig[i].visible, true);
});

test('nonfinite coordinates hide affected segments', () => {
  const points = {
    ...FRONT_POINTS,
    13: { x: NaN, y: 1.4, z: 0 },
    16: { x: -1.0, y: Infinity, z: 0 }
  };
  const rig = solveBodyRig(makeObservation(points), options());
  assertHidden(rig[0], IDS[0]);
  assertHidden(rig[2], IDS[2]);
  assertHidden(rig[3], IDS[3]);
  for (const i of [1, 4, 5, 6, 7]) assert.equal(rig[i].visible, true);
});

test('degenerate: coincident endpoints hide only that segment', () => {
  const points = { ...FRONT_POINTS, 14: { ...FRONT_POINTS[12] } };
  const rig = solveBodyRig(makeObservation(points), options());
  assertHidden(rig[1], IDS[1]);
  for (const i of [0, 2, 3, 4, 5, 6, 7]) assert.equal(rig[i].visible, true);
});

test('overflowing span is hidden, never NaN', () => {
  const points = { 11: { x: -1e308, y: 0, z: 0 }, 13: { x: 1e308, y: 0, z: 0 } };
  const rig = solveBodyRig(makeObservation(points), options());
  assert.deepEqual(rig, allHidden());
});

test('stale integer token returns all eight hidden transforms', () => {
  const obs = makeObservation(FRONT_POINTS, { sessionToken: TOKEN + 1 });
  assert.deepEqual(solveBodyRig(obs, options()), allHidden());
});

test('token 0 is canonical and shows bones', () => {
  const obs = makeObservation(FRONT_POINTS, { sessionToken: 0 });
  const rig = solveBodyRig(obs, { sessionToken: 0, lengths: LENGTHS });
  assert.equal(rig.filter((s) => s.visible).length, 8);
});

test('string observation token does not coerce to the integer token', () => {
  const obs = makeObservation(FRONT_POINTS, { sessionToken: String(TOKEN) });
  assert.deepEqual(solveBodyRig(obs, options()), allHidden());
});

test('lost quality returns all eight hidden transforms', () => {
  const obs = makeObservation(FRONT_POINTS, { quality: 'lost' });
  assert.deepEqual(solveBodyRig(obs, options()), allHidden());
});

test('partial quality shows bones', () => {
  const obs = makeObservation(FRONT_POINTS, { quality: 'partial' });
  const rig = solveBodyRig(obs, options());
  assert.equal(rig.filter((s) => s.visible).length, 8);
});

test('other quality values return all eight hidden transforms', () => {
  for (const quality of ['degraded', undefined, 'GOOD']) {
    const obs = makeObservation(FRONT_POINTS, { quality });
    assert.deepEqual(solveBodyRig(obs, options()), allHidden());
  }
});

test('other source returns all hidden without image fallback', () => {
  const obs = makeObservation(FRONT_POINTS, { source: 'image' });
  obs.landmarks.image = obs.landmarks.world;
  assert.deepEqual(solveBodyRig(obs, options()), allHidden());
});

test('missing world returns all hidden without image fallback', () => {
  const obs = makeObservation(FRONT_POINTS);
  obs.landmarks = { image: obs.landmarks.world };
  assert.deepEqual(solveBodyRig(obs, options()), allHidden());
});

test('wrong-length world returns all eight hidden transforms', () => {
  for (const n of [32, 34]) {
    const obs = makeObservation(FRONT_POINTS);
    obs.landmarks.world = obs.landmarks.world.slice(0, n);
    if (n === 34) obs.landmarks.world.push(null);
    assert.deepEqual(solveBodyRig(obs, options()), allHidden());
  }
});

test('null observation returns all eight hidden transforms', () => {
  assert.deepEqual(solveBodyRig(null, options()), allHidden());
});

test('invalid session token config throws', () => {
  for (const sessionToken of ['42', -1, 1.5, NaN, undefined, Infinity]) {
    assert.throws(() => solveBodyRig(makeObservation(FRONT_POINTS), { sessionToken, lengths: LENGTHS }), TypeError);
  }
});

test('invalid bind lengths throw', () => {
  for (const bad of [0, -1, NaN, Infinity, undefined]) {
    const lengths = { ...LENGTHS, 'left-thigh': bad };
    assert.throws(() => solveBodyRig(makeObservation(FRONT_POINTS), { sessionToken: TOKEN, lengths }), RangeError);
  }
  assert.throws(() => solveBodyRig(makeObservation(FRONT_POINTS), { sessionToken: TOKEN, lengths: null }), TypeError);
});

test('frozen inputs: no mutation, deterministic output', () => {
  const obs = deepFreeze(makeObservation(FRONT_POINTS));
  const opts = deepFreeze(options());
  const obsBefore = structuredClone(obs);
  const optsBefore = structuredClone(opts);
  const first = solveBodyRig(obs, opts);
  const second = solveBodyRig(obs, opts);
  assert.deepEqual(first, second);
  assert.deepEqual(obs, obsBefore);
  assert.deepEqual(opts, optsBefore);
});

test('returned origins are copies, not landmark references', () => {
  const obs = makeObservation(FRONT_POINTS);
  const rig = solveBodyRig(obs, options());
  rig[0].origin.x = 999;
  assert.equal(obs.landmarks.world[11].x, 0.2);
});

test('all-null world yields eight hidden transforms in fixed order', () => {
  const rig = solveBodyRig(makeObservation({}), options());
  assert.deepEqual(rig, allHidden());
});
