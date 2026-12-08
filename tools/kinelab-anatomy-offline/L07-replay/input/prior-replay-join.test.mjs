import test from 'node:test';
import assert from 'node:assert/strict';
import { createAnatomySessionStore } from './anatomy-session-store.mjs';
import { selectVisualFrame } from './select-visual-frame.mjs';

const good = timeMs => ({version: 1, timeMs, quality: 'good', rigTransforms: [
  {id: 'left-thigh', translation: [0, 1, -1], rotation: [0, 0, 0, 1]},
]});
const lost = timeMs => ({version: 1, timeMs, quality: 'lost', rigTransforms: []});

test('decoded sidecar joins to playback time and preserves lost gaps, rewind and legacy absence', async () => {
  const records = new Map();
  const db = {async put(k, v) {records.set(k, v);}, async get(k) {return records.get(k);}, async delete(k) {records.delete(k);}};
  const store = createAnatomySessionStore({db});
  const sessionId = 'fixture-join';
  assert.deepEqual(await store.load(sessionId), {status: 'missing', frames: null});
  const request = {sessionId, frames: [good(100), lost(260), good(420)], consent: false, manualRecording: true};
  assert.equal(await store.save(request), 'skipped');
  assert.equal(records.size, 0);
  assert.equal(await store.save({...request, consent: true}), 'saved');
  const {status, frames} = await store.load(sessionId);
  assert.equal(status, 'loaded');
  assert.equal(selectVisualFrame(frames, 80), null);
  assert.equal(selectVisualFrame(frames, 259).timeMs, 100);
  assert.equal(selectVisualFrame(frames, 260), null);
  assert.equal(selectVisualFrame(frames, 419), null);
  assert.equal(selectVisualFrame(frames, 420).timeMs, 420);
  assert.equal(selectVisualFrame(frames, 670).timeMs, 420);
  assert.equal(selectVisualFrame(frames, 671), null);
  assert.equal(selectVisualFrame(frames, 180).timeMs, 100);
  assert.equal(await store.remove(sessionId), 'removed');
  assert.equal(selectVisualFrame((await store.load(sessionId)).frames, 180), null);
});
