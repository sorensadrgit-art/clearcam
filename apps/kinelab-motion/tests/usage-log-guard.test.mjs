// MediaPipe Tasks Vision posts usage stats to Google on its own and has no switch for it
// (google-ai-edge/mediapipe issue 6407). KineLab says "local processing", so that one address is refused.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MediaPipeRunner, blockUsageLog } from '../src/tracking/mediapipe-runner.mjs';

const LOG = 'https://odml.pa.googleapis.com/v1/log';
const MODEL = 'https://storage.googleapis.com/mediapipe-models/x.task';

/** A stand-in for the platform's fetch that records what reached the network. */
function fakeScope() {
  const sent = [];
  return { sent, fetch(input, init) { sent.push([input, init]); return Promise.resolve('ok'); } };
}
const outcome = promise => promise.then(() => 'sent', error => error.constructor.name);

test('the usage log address is refused before it reaches the network, however it is named', async () => {
  const scope = fakeScope();
  blockUsageLog(scope);
  for (const input of [LOG, new URL(LOG), new Request(LOG, { method: 'POST' }), 'https://odml.pa.googleapis.com/anything-else']) {
    assert.equal(await outcome(scope.fetch(input, { method: 'POST' })), 'TypeError');
  }
  assert.deepEqual(scope.sent, []);
});

test('every other request goes through untouched, with its options', async () => {
  const scope = fakeScope();
  blockUsageLog(scope);
  const init = { signal: null };
  for (const input of [MODEL, '/src/app.mjs', 'https://odml.pa.googleapis.com.example.org/v1/log', 'https://example.org/?to=' + LOG]) {
    assert.equal(await scope.fetch(input, init), 'ok');
  }
  assert.equal(scope.sent.length, 4);
  assert.equal(scope.sent[0][0], MODEL);
  assert.equal(scope.sent[0][1], init);
});

test('guarding twice wraps once', async () => {
  const scope = fakeScope();
  blockUsageLog(scope);
  const once = scope.fetch;
  blockUsageLog(scope);
  assert.equal(scope.fetch, once);
});

test('the runner guards the page before the tracker library is loaded', async t => {
  const real = globalThis.fetch;
  t.after(() => { globalThis.fetch = real; });
  const scope = fakeScope();
  globalThis.fetch = scope.fetch;
  let atLoad;
  const runner = new MediaPipeRunner({ loadVision: async () => { atLoad = await outcome(globalThis.fetch(LOG)); throw new Error('stop here'); } });
  await runner.initialize().catch(() => {});
  assert.equal(atLoad, 'TypeError');
  assert.deepEqual(scope.sent, []);
});

test('the leg-recovery worker guards itself before it loads the tracker library', async t => {
  const real = globalThis.fetch;
  t.after(() => { globalThis.fetch = real; delete globalThis.self; });
  const scope = fakeScope();
  globalThis.fetch = scope.fetch;
  const posted = [];
  globalThis.self = { postMessage: message => posted.push(message) };
  await import('../src/tracking/recovery-worker.mjs');
  // Node cannot import the library from its https address, so the worker reports failure; the guard must already be on.
  await globalThis.self.onmessage({ data: { init: 'lite' } });
  assert.deepEqual(posted, [{ failed: true }]);
  assert.equal(await outcome(globalThis.fetch(LOG)), 'TypeError');
  assert.deepEqual(scope.sent, []);
});
