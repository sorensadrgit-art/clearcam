import test from 'node:test';
import assert from 'node:assert/strict';

import { createObservation, isCurrentObservation } from '../src/anatomy/observation.mjs';

function frame(overrides = {}) {
  return {
    sessionToken: 4, frameId: 12, timeMs: 1000, source: 'body', width: 720, height: 1280,
    landmarks: {
      image: [{ x: 0.25, y: 0.5, z: -0.08, visibility: 0.9, presence: 0.8, ignored: 'not retained' }, null],
      world: [{ x: -0.1, y: 0.06, z: -0.23 }, null],
      display: [{ x: 180, y: 640 }],
    },
    quality: 'partial', angles: { knee: 42 }, ...overrides,
  };
}

test('observation_validity: reject nonfinite timestamps, invalid source dimensions and invalid IDs', () => {
  for (const bad of [null, 'frame', [], frame({ timeMs: NaN }), frame({ timeMs: Infinity }),
    frame({ timeMs: -0.1 }), frame({ width: 0 }), frame({ height: 12.5 }), frame({ height: Infinity }),
    frame({ sessionToken: '4' }), frame({ sessionToken: -1 }), frame({ frameId: 1.1 }),
    frame({ frameId: Number.MAX_SAFE_INTEGER + 1 }), frame({ source: 'display' }), frame({ quality: 'unknown' })]) {
    assert.equal(createObservation(bad), null);
  }
});

test('an observation is an immutable copy of both spaces without display or measured-data fields', () => {
  const raw = frame();
  const snapshot = createObservation(raw);
  assert.notEqual(snapshot, raw);
  assert.deepEqual(snapshot, {
    sessionToken: 4, frameId: 12, timeMs: 1000, source: 'body', width: 720, height: 1280, quality: 'partial',
    landmarks: {
      image: [{ x: 0.25, y: 0.5, z: -0.08, visibility: 0.9, presence: 0.8 }, null],
      world: [{ x: -0.1, y: 0.06, z: -0.23 }, null],
    },
  });
  raw.timeMs = 4000;
  raw.landmarks.image[0].x = 100;
  raw.landmarks.image.push({ x: 0, y: 0, z: 0 });
  raw.landmarks.world[0].y = 40;
  assert.equal(snapshot.timeMs, 1000);
  assert.equal(snapshot.landmarks.image.length, 2);
  assert.equal(snapshot.landmarks.image[0].x, 0.25);
  assert.equal(snapshot.landmarks.world[0].y, 0.06);
  for (const part of [snapshot, snapshot.landmarks, snapshot.landmarks.image,
    snapshot.landmarks.image[0], snapshot.landmarks.world, snapshot.landmarks.world[0]]) {
    assert.ok(Object.isFrozen(part));
  }
  assert.throws(() => { snapshot.landmarks.image[0].x = 99; }, TypeError);
});

test('valid off-image coordinates and distinct sources are not normalized a second time', () => {
  for (const source of ['body', 'face', 'hand']) {
    const p = { x: -0.1, y: 1.25, z: -0.01, visibility: 0 };
    const result = createObservation(frame({ source, landmarks: { image: [p] } }));
    assert.ok(result);
    assert.deepEqual(result.landmarks, { image: [p], world: null });
    assert.equal(result.source, source);
  }
});

test('invalid, mismatched, sparse or oversized coordinates fail closed', () => {
  const point = { x: 0, y: 0, z: 0 };
  for (const landmarks of [null, { image: [] }, { image: [null] }, { image: new Array(1) },
    { image: [point, undefined] }, { image: [{ ...point, z: NaN }] }, { image: [{ x: 0, y: 0 }] },
    { image: [{ ...point, presence: '0.9' }] }, { image: [{ ...point, visibility: 1.1 }] },
    { image: [point], world: [point, point] }, { image: [point], world: { x: 0, y: 0, z: 0 } },
    { image: Array(479).fill(point) }]) {
    assert.equal(createObservation(frame({ landmarks })), null);
  }
  assert.equal(createObservation(frame({ source: 'face', landmarks: { image: Array(478).fill(point) } }))?.landmarks.image.length, 478);
});

test('freshness is limited to the matching generation and monotonic clock age', () => {
  const obs = createObservation(frame());
  assert.ok(obs);
  assert.equal(isCurrentObservation(obs, { sessionToken: 4, nowMs: 1250 }), true);
  assert.equal(isCurrentObservation(obs, { sessionToken: 4, nowMs: 1250.001 }), false);
  assert.equal(isCurrentObservation(obs, { sessionToken: 5, nowMs: 1000 }), false);
  assert.equal(isCurrentObservation(obs, { sessionToken: '4', nowMs: 1000 }), false);
  assert.equal(isCurrentObservation(obs, { sessionToken: 4, nowMs: 999.9 }), false);
  assert.equal(isCurrentObservation(obs, { sessionToken: 4, nowMs: 1050, maxAgeMs: 49 }), false);
  assert.equal(isCurrentObservation(obs, { sessionToken: 4, nowMs: 1050, maxAgeMs: 50 }), true);
  assert.equal(isCurrentObservation(obs, { sessionToken: 4, nowMs: 1000, maxAgeMs: 0 }), true);
  assert.equal(isCurrentObservation(obs, { sessionToken: 4, nowMs: 1000, maxAgeMs: -1 }), false);
  assert.equal(isCurrentObservation(obs, { sessionToken: 4, nowMs: 1000, maxAgeMs: Infinity }), false);
  assert.equal(isCurrentObservation(obs, { sessionToken: 4, nowMs: NaN }), false);
  assert.equal(isCurrentObservation({ ...obs }, { sessionToken: 4, nowMs: 1000 }), false);
  assert.equal(isCurrentObservation(obs), false);
});

test('optional ordering rejects duplicate or regressing IDs and timestamps per source and generation', () => {
  const previous = createObservation(frame());
  const context = { sessionToken: 4, nowMs: 1030, previous };
  assert.equal(isCurrentObservation(createObservation(frame({ frameId: 13, timeMs: 1020 })), context), true);
  for (const props of [{ frameId: 12, timeMs: 1020 }, { frameId: 11, timeMs: 1020 },
    { frameId: 13, timeMs: 1000 }, { frameId: 13, timeMs: 980 },
    { frameId: 13, timeMs: 1020, source: 'hand' }, { frameId: 13, timeMs: 1020, sessionToken: 5 }]) {
    assert.equal(isCurrentObservation(createObservation(frame(props)), context), false);
  }
  const newSession = createObservation(frame({ sessionToken: 5, frameId: 0, timeMs: 1020 }));
  assert.equal(isCurrentObservation(newSession, { sessionToken: 5, nowMs: 1030 }), true);
  assert.equal(isCurrentObservation(newSession, { sessionToken: 5, nowMs: 1030, previous }), false);
});

test('a loss signal can clear the view without keeping any previous coordinates', () => {
  for (const raw of [frame({ quality: 'lost' }), frame({ quality: 'lost', landmarks: null })]) {
    const lost = createObservation(raw);
    assert.ok(lost);
    assert.equal(lost.quality, 'lost');
    assert.deepEqual(lost.landmarks, { image: [], world: null });
    assert.ok(Object.isFrozen(lost.landmarks.image));
    assert.equal(isCurrentObservation(lost, { sessionToken: 4, nowMs: 1010 }), true);
  }
});
