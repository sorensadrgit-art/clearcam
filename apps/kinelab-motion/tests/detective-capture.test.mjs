import test from 'node:test'; import assert from 'node:assert/strict';
import { createFrameRecorder } from '../src/detective/capture.mjs';

const points = seed => Array.from({ length: 33 }, (_, i) => ({ x: seed + i, y: seed - i, z: i / 10, visibility: .9 }));
const frame = (nowMs, model = 'heavy', extra = {}) => ({ nowMs, model, landmarks: points(nowMs), worldLandmarks: points(-nowMs), ...extra });

test('frames are kept with image and world points, 33 x 4 and 33 x 3', () => {
  const recorder = createFrameRecorder();
  assert.equal(recorder.add(frame(10)), null); assert.equal(recorder.add(frame(43)), null);
  const { model, frames } = recorder.finish();
  assert.equal(model, 'heavy');
  assert.deepEqual([...frames.t], [10, 43]);
  assert.deepEqual([frames.image.length, frames.world.length], [2 * 33 * 4, 2 * 33 * 3]);
  assert.deepEqual([...frames.image.slice(132, 136)], [43, 43, 0, Math.fround(.9)]);
  assert.deepEqual([...frames.world.slice(99 + 3, 99 + 6)], [-42, -44, Math.fround(.1)]);
});

test('a frame with nobody in it is left out; missing world points stay missing, never 0', () => {
  const recorder = createFrameRecorder();
  recorder.add(frame(1, 'heavy', { landmarks: null })); recorder.add(frame(2, null, { landmarks: null })); recorder.add(frame(3, 'heavy', { worldLandmarks: null }));
  const { frames } = recorder.finish();
  assert.deepEqual([...frames.t], [3]);
  assert.ok(frames.world.every(Number.isNaN));
});

test('a tracker change in the middle throws the capture away', () => {
  const recorder = createFrameRecorder();
  recorder.add(frame(1, 'heavy')); recorder.add(frame(2, 'heavy'));
  assert.equal(recorder.add(frame(3, 'full')), 'model_changed');
  assert.equal(recorder.add(frame(4, 'heavy')), 'model_changed', 'going back does not rescue it');
  assert.deepEqual(recorder.finish(), { code: 'model_changed' });
});

test('a change is caught across a gap with no model', () => {
  const recorder = createFrameRecorder();
  recorder.add(frame(1, 'lite')); recorder.add(frame(2, null, { landmarks: null }));
  assert.equal(recorder.add(frame(3, 'full')), 'model_changed');
});

test('an empty capture finishes empty', () => {
  const { model, frames } = createFrameRecorder().finish();
  assert.deepEqual([model, frames.t.length, frames.image.length, frames.world.length], [null, 0, 0, 0]);
});
