import assert from 'node:assert/strict';
import test from 'node:test';
import { createRuntimeTiming } from '../src/anatomy/dev-runtime-timing.mjs';

const fixture = () => {
  let now = 100;
  return { at(value) { now = value; }, tap: createRuntimeTiming({ clock: () => now,
    rawIdentity: { width: 640, height: 480, cameraHz: 30, model: 'full', delegate: 'CPU', sdkVersion: '1.2.3', deviceId: 'omitted' },
    optionalEnabled: false }) };
};

test('records only local scalar diagnostics and freezes on Stop', () => {
  const { at, tap } = fixture();
  const attempt = { attemptId: 0, clock: 'presentation', detectMs: 1, landmarksMs: 2,
    poseDetected: false, coreFrame: true, usableCore: false, tracking: false,
    get landmarks() { assert.fail('must not read landmark data'); } };
  at(102);
  assert.equal(tap.observe('attempt', attempt), true);
  attempt.detectMs = 300;
  at(110);
  const sample = tap.finish();
  assert.equal(sample.formalAcceptance, false);
  assert.equal(sample.durationMs, 10);
  assert.equal(Object.hasOwn(sample.identity, 'deviceId'), false);
  assert.deepEqual(sample.events, [{ kind: 'attempt', atMs: 2, data: { attemptId: 0, clock: 'presentation',
    detectMs: 1, landmarksMs: 2, poseDetected: false, coreFrame: true, usableCore: false, tracking: false } }]);
  assert.equal(tap.observe('anatomy-draw'), false);
  assert.equal(tap.finish(), null);
});

test('timing limits never truncate a sample without a recorded issue', () => {
  const { at, tap } = fixture();
  at(120);
  assert.equal(tap.observe('render-callback'), true);
  at(99);
  assert.equal(tap.observe('render-callback'), false);
  at(150);
  assert.equal(tap.observe('anatomy-draw'), false);
  assert.deepEqual(tap.finish(true).issues, ['INVALID_TAP', 'INTERRUPTED']);
  const full = fixture();
  for (let i = 0; i < 4096; i++) assert.equal(full.tap.observe('render-callback'), true);
  assert.equal(full.tap.observe('render-callback'), false);
  full.at(15_120);
  const result = full.tap.finish();
  assert.equal(result.events.length, 4096);
  assert.deepEqual(result.issues, ['EVENT_LIMIT', 'DURATION_LIMIT']);
});
