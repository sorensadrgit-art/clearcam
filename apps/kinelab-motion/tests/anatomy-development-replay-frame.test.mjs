import assert from 'node:assert/strict';
import test from 'node:test';
import { decodeVisualFrame, encodeVisualFrame } from '../src/anatomy/visual-frame.mjs';
import { selectVisualFrame } from '../src/anatomy/select-visual-frame.mjs';

const transform = () => ({ id: 'left-thigh', translation: [0, 1, -1], rotation: [0, 0, 0, 1] });
const frame = (timeMs, quality = 'good') => ({ version: 1, timeMs, quality,
  rigTransforms: quality === 'lost' ? [] : [transform()] });

test('v1 encoding requires both own-data flags and never reads raw fields', () => {
  let read = 0;
  const input = { timeMs: 100, quality: 'good', rigTransforms: [transform()], consent: true,
    manualRecording: true, get rawFaceLandmarks() { read++; return []; } };
  const encoded = encodeVisualFrame(input, 350);
  assert.deepEqual(encoded, frame(100));
  input.rigTransforms[0].translation[1] = 7;
  assert.equal(encoded.rigTransforms[0].translation[1], 1);
  assert.ok(Object.isFrozen(encoded.rigTransforms[0].rotation));
  assert.equal(encodeVisualFrame({ ...frame(100), consent: true }, 100), null);
  assert.equal(encodeVisualFrame({ ...frame(100), consent: true, manualRecording: 1 }, 100), null);
  assert.equal(encodeVisualFrame({ ...frame(100), consent: true, get manualRecording() { read++; return true; } }, 100), null);
  assert.equal(encodeVisualFrame(input, 351), null);
  assert.equal(encodeVisualFrame(input, 99), null);
  assert.equal(read, 0);
});

test('v1 decoding refuses raw members, unknown versions/IDs, accessors, sparse slots and oversized frames', () => {
  const long = ['left-upper-arm', 'right-upper-arm', 'left-forearm', 'right-forearm',
    'left-thigh', 'right-thigh', 'left-shank', 'right-shank'].map(id => ({ id,
    translation: [0.1234567891234567, -0.1234567891234567, -0.1234567891234567],
    rotation: [0.3535533905932738, -0.3535533905932738, 0.6123724356957945, -0.6123724356957945] }));
  assert.ok(decodeVisualFrame({ ...frame(100), rigTransforms: long.slice(0, 1) }));
  assert.ok(JSON.stringify({ ...frame(100), rigTransforms: long }).length > 1024);
  let read = 0;
  for (const value of [
    { ...frame(100), rawHandLandmarks: [] },
    { ...frame(100), version: 2 },
    frame(-1), frame(Infinity), frame(86_400_001),
    { ...frame(100), rigTransforms: [{ ...transform(), id: 'head' }] },
    { ...frame(100), rigTransforms: [transform(), transform()] },
    { ...frame(100), rigTransforms: [{ ...transform(), rotation: [0, 0, 0, 0.9] }] },
    { ...frame(100), rigTransforms: [{ ...transform(), translation: [0, 1, 11] }] },
    { ...frame(100), rigTransforms: [{ ...transform(), get translation() { read++; return [0, 0, 0]; } }] },
    { ...frame(100), rigTransforms: Array(1) },
    { ...frame(100), rigTransforms: long },
    { ...frame(100), quality: 'lost' },
  ]) assert.equal(decodeVisualFrame(value), null);
  assert.equal(read, 0);
});

test('sample-time selection supports rewind and never bridges a loss, partial sample, or stale gap', () => {
  const frames = [frame(100), frame(220, 'partial'), frame(300, 'lost'), frame(420)];
  for (const [timeMs, expected] of [[99, null], [100, 100], [219, 100], [220, null], [419, null],
    [420, 420], [670, 420], [671, null], [102, 100], [NaN, null]]) {
    assert.equal(selectVisualFrame(frames, timeMs)?.timeMs ?? null, expected);
  }
  assert.equal(selectVisualFrame([frame(100), frame(100)], 100), null);
  assert.equal(selectVisualFrame([frame(100), { ...frame(200), points: [] }], 100), null);
  assert.equal(selectVisualFrame(Array(1), 100), null);
});
