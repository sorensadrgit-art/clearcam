import assert from 'node:assert/strict';
import test from 'node:test';
import { createObservation } from '../src/anatomy/observation.mjs';
import { BODY_SEGMENTS } from '../src/anatomy/body-rig.mjs';
import { createReferenceEvidence, createReferenceRetarget, REFERENCE_ORIENTATION } from '../src/anatomy/reference-retarget.mjs';

const view = { width: 640, height: 480, sourceWidth: 640, sourceHeight: 480, mirrored: false, fit: 'contain' };
const binding = (extra = {}) => ({ assetId: 'left-radius', segmentId: 'left-forearm', side: 'left', kind: 'bone', unit: 'm',
  proximal: [0, 0, 0], distal: [0.3, 0, 0], up: [0, 1, 0], orientation: REFERENCE_ORIENTATION, ...extra });
function frame(overrides = {}, points = {}) {
  const image = Array(33).fill(null);
  for (const [i, x, y] of [[11, .2, .2], [13, .3, .4], [15, .6, .4], [12, .8, .2], [14, .7, .4], [16, .5, .6],
    [23, .4, .5], [25, .4, .7], [27, .4, .9], [24, .6, .5], [26, .6, .7], [28, .6, .9]]) {
    image[i] = { x, y, z: 0, visibility: .95, presence: .95 };
  }
  for (const [i, point] of Object.entries(points)) image[i] = point;
  return createObservation({ sessionToken: 7, frameId: 1, timeMs: 100, width: 640, height: 480,
    quality: 'good', source: 'body', landmarks: { image, world: null }, ...overrides });
}
function evidence(pose, updates = {}) {
  const states = Array(33).fill('observed');
  for (const [i, state] of Object.entries(updates)) states[i] = state;
  return createReferenceEvidence({ sessionToken: pose.sessionToken, frameId: pose.frameId, timeMs: pose.timeMs, states });
}
const options = pose => ({ sessionToken: 7, nowMs: 100, view, evidence: evidence(pose) });
const apply = (m, p) => [0, 4, 8].map(i => m[i] * p[0] + m[i + 1] * p[1] + m[i + 2] * p[2] + m[i + 3]);
const near = (actual, expected) => actual.forEach((value, i) => assert.ok(Math.abs(value - expected[i]) < 1e-8, `${actual} != ${expected}`));

test('authored source frame maps the two bone points to the image, without measuring a new angle', () => {
  const pose = frame(), source = binding({ proximal: [1, 2, 3], distal: [1, 2.3, 3], up: [0, 0, 1] });
  const mapper = createReferenceRetarget({ bindings: [source] });
  const before = JSON.stringify(pose);
  const result = mapper.place(pose, { ...options(pose), measuredLabels: Object.freeze({ leftElbow: '82°' }) });
  assert.equal(result.mode, 'illustration-only');
  assert.equal(result.orientation, 'image-plane-neutral-twist');
  assert.deepEqual(result.labels, [{ segmentId: 'left-forearm', text: 'L elbow 82°' }]);
  assert.equal(result.placements.length, 1);
  near(apply(result.placements[0].matrix, source.proximal), [-128, 48, 0]);
  near(apply(result.placements[0].matrix, source.distal), [64, 48, 0]);
  assert.equal(JSON.stringify(pose), before);
  assert.ok(Object.isFrozen(result.placements[0].matrix));
  assert.equal(Object.hasOwn(result, 'angle'), false);
});

test('mirroring reflects geometry but preserves anatomical side and asset identity', () => {
  const pose = frame(), mapper = createReferenceRetarget({ bindings: [binding()] });
  const plain = mapper.place(pose, options(pose));
  const mirrored = mapper.place(pose, { ...options(pose), view: { ...view, mirrored: true } });
  assert.equal(mirrored.placements[0].id, 'left-radius');
  for (const point of [[0, 0, 0], [.3, 0, 0], [.1, .05, .02]]) {
    const original = apply(plain.placements[0].matrix, point);
    near(apply(mirrored.placements[0].matrix, point), [-original[0], original[1], original[2]]);
  }
});

test('portrait letterboxing uses source aspect ratio and rejects a duplicate follow transform', () => {
  const pose = frame(), mapper = createReferenceRetarget({ bindings: [binding()] });
  const result = mapper.place(pose, { ...options(pose), view: { ...view, width: 320, height: 640 } });
  near(apply(result.placements[0].matrix, [0, 0, 0]), [-64, 24, 0]);
  assert.equal(mapper.place(pose, { ...options(pose), view: { ...view, follow: null } }).placements.length, 0);
  assert.equal(mapper.place(pose, { ...options(pose), view: { ...view, sourceWidth: 1920 } }).placements.length, 0);
});

test('a complete current observed chain is required even when the rendered bone endpoints exist', () => {
  const mapper = createReferenceRetarget({ bindings: [binding(), binding({ assetId: 'left-humerus', segmentId: 'left-upper-arm' })] });
  const pose = frame();
  for (const state of ['held', 'predicted', 'rejected', 'missing']) {
    assert.equal(mapper.place(pose, { ...options(pose), evidence: evidence(pose, { 15: state }) }).placements.length, 0, state);
  }
  for (const point of [null, { x: .6, y: .4, z: 0, visibility: .1 }, { x: 1.01, y: .4, z: 0 }]) {
    const unavailable = frame({}, { 15: point });
    assert.equal(mapper.place(unavailable, options(unavailable)).placements.length, 0);
  }
});

test('stale, lost, replayed evidence and wrong session never produce placements or numeric labels', () => {
  const pose = frame(), mapper = createReferenceRetarget({ bindings: [binding()] });
  const stamp = evidence(pose);
  const tests = [
    [pose, { ...options(pose), nowMs: 351 }],
    [pose, { ...options(pose), nowMs: 99 }],
    [pose, { ...options(pose), sessionToken: 8 }],
    [pose, { ...options(pose), evidence: { ...stamp } }],
    [pose, { ...options(pose), evidence: undefined }],
    [frame({ frameId: 2, timeMs: 110 }), { ...options(pose), nowMs: 110 }],
    [frame({ quality: 'lost' }), options(pose)],
    [{ ...pose }, options(pose)],
  ];
  for (const [input, opts] of tests) {
    const result = mapper.place(input, { ...opts, measuredLabels: { leftElbow: '82°' } });
    assert.deepEqual(result.placements, []);
    assert.deepEqual(result.labels, []);
  }
});

test('labels must be current caller-supplied formatted values; absent or malformed labels are not held', () => {
  const pose = frame(), mapper = createReferenceRetarget({ bindings: [binding()] });
  assert.equal(mapper.place(pose, { ...options(pose), measuredLabels: { leftElbow: '82°' } }).labels.length, 1);
  for (const measuredLabels of [undefined, { leftElbow: 82 }, { leftElbow: '181°' }, { leftElbow: '82.5°' }]) {
    assert.equal(mapper.place(pose, { ...options(pose), measuredLabels }).labels.length, 0);
  }
});

test('configuration rejects absent authored frames, muscles, wrong units/sides and duplicate asset slots', () => {
  for (const bindings of [[], Array(1), [binding({ kind: 'muscle' })], [binding({ unit: 'mm' })],
    [binding({ side: 'right' })], [binding({ up: [1, 0, 0] })], [binding({ distal: [0, 0, 0] })],
    [binding({ assetId: 123 })], [binding({ segmentId: 'trunk-centerline' })], [binding(), binding()]]) {
    assert.equal(createReferenceRetarget({ bindings }), null);
  }
  assert.equal(createReferenceRetarget({ bindings: [binding()], minConfidence: .1 }), null);
});

test('evidence is an immutable owned snapshot and invalid status inputs fail closed', () => {
  const states = Array(33).fill('observed');
  const stamp = createReferenceEvidence({ sessionToken: 7, frameId: 1, timeMs: 100, states });
  states[13] = 'held';
  assert.equal(stamp.states[13], 'observed');
  assert.ok(Object.isFrozen(stamp.states));
  for (const value of [Array(33), Array(33).fill('smoothed'), Array(32).fill('observed')]) {
    assert.equal(createReferenceEvidence({ sessionToken: 7, frameId: 1, timeMs: 100, states: value }), null);
  }
});

test('catalogue bounds and draw budget are enforced without changing inputs', () => {
  const pose = frame();
  const mapper = createReferenceRetarget({ bindings: [binding(), binding({ assetId: 'left-ulna' })] });
  assert.equal(mapper.place(pose, { ...options(pose), maxPlacements: 1 }).placements.length, 1);
  assert.equal(mapper.place(pose, { ...options(pose), maxPlacements: 0 }).placements.length, 0);
  assert.deepEqual(mapper.assetIds, ['left-radius', 'left-ulna']);
});

test('all eight limb identities retain their declared anatomical sides', () => {
  const pose = frame();
  const bindings = BODY_SEGMENTS.map(({ id }) => binding({ assetId: id, segmentId: id,
    side: id.startsWith('left-') ? 'left' : 'right' }));
  const mapper = createReferenceRetarget({ bindings });
  assert.deepEqual(mapper.place(pose, options(pose)).placements.map(row => row.id), BODY_SEGMENTS.map(row => row.id));
  assert.equal(createReferenceRetarget(null), null);
  assert.deepEqual(mapper.place(pose, null).placements, []);
});
