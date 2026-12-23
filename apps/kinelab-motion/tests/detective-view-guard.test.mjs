import test from 'node:test'; import assert from 'node:assert/strict';
import { lockMainLens } from '../src/detective/view-guard.mjs';

/** A camera track that reports a zoom range. `obey` decides what the phone really does with a request. */
function track({ min, max, zoom, obey = wanted => wanted, constraints = {} }) {
  const asked = [];
  return { asked,
    getCapabilities: () => (min === undefined ? {} : { zoom: { min, max, step: .1 } }),
    getSettings: () => (zoom === undefined ? {} : { zoom }),
    getConstraints: () => constraints,
    async applyConstraints(request) { asked.push(request); zoom = obey(request.advanced.at(-1).zoom); } };
}

test('a phone that starts on its 0.5x wide lens ends at 1x, and the reading is stored', async () => {
  const phone = track({ min: .5, max: 8, zoom: .5, constraints: { width: { ideal: 1280 }, advanced: [{ zoom: .5 }, { focusMode: 'continuous' }] } });
  assert.deepEqual(await lockMainLens(phone), { zoom: 1 });
  assert.deepEqual(phone.asked, [{ width: { ideal: 1280 }, advanced: [{ focusMode: 'continuous' }, { zoom: 1 }] }]);
});

test('a phone already at 1x is left alone', async () => {
  const phone = track({ min: 1, max: 4, zoom: 1 });
  assert.deepEqual(await lockMainLens(phone), { zoom: 1 });
  assert.equal(phone.asked.length, 0);
});

test('a phone that refuses, ignores the request or has no 1x gives wrong_lens', async () => {
  const refuses = track({ min: .5, max: 8, zoom: .5, obey() { throw new Error('OverconstrainedError'); } });
  assert.deepEqual(await lockMainLens(refuses), { zoom: .5, code: 'wrong_lens' });
  assert.deepEqual(await lockMainLens(track({ min: .5, max: 8, zoom: .5, obey: () => .5 })), { zoom: .5, code: 'wrong_lens' });
  assert.deepEqual(await lockMainLens(track({ min: 2, max: 8, zoom: 2 })), { zoom: 2, code: 'wrong_lens' });
});

test('no zoom reported gives unknown_lens, with no number made up', async () => {
  assert.deepEqual(await lockMainLens(track({})), { zoom: null, code: 'unknown_lens' });
  assert.deepEqual(await lockMainLens({}), { zoom: null, code: 'unknown_lens' });
  assert.deepEqual(await lockMainLens(null), { zoom: null, code: 'unknown_lens' });
});
