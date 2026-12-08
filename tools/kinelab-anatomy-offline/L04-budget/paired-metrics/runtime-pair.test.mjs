import assert from 'node:assert/strict';
import test from 'node:test';
import { compareRuntimePair } from './runtime-pair.mjs';

const pin = { buildSha256: '1'.repeat(64), coreSettingsSha256: '2'.repeat(64),
  scenario: 'test-squat', device: 'fixture', browser: 'fixture-browser', source: 'synthetic' };
const teardown = { cameraTracksOpened: 1, cameraTracksEnded: 1, anatomyLiveResourcesAfterStop: 0, startAvailable: true };
const arm = (on, clock = 'presentation') => ({ pin: { ...pin }, teardownAtMs: 31, teardown: { ...teardown }, trace: {
  schema: 'kinelab.dev.runtime-taps/v1', formalAcceptance: false,
  identity: { width: 640, height: 480, cameraHz: 30, model: 'full', delegate: 'CPU', sdkVersion: '1.2.3' },
  durationMs: 20, initialOptionalEnabled: on, issues: [], events: [
    { kind: 'attempt', atMs: 2, data: { attemptId: 1, clock, detectMs: 1, landmarksMs: 2,
      poseDetected: true, coreFrame: true, usableCore: true, tracking: true } },
    { kind: 'overlay', atMs: 5, data: { attemptId: 1, clock, ms: 5 } },
    { kind: 'render-callback', atMs: 6, data: {} },
    ...(on ? [{ kind: 'anatomy-draw', atMs: 7, data: {} }] : []),
  ],
} });

test('browser tap receipts reach the real paired comparator without guessing display or heap counters', () => {
  const result = compareRuntimePair(arm(false), arm(true));
  assert.deepEqual(result.summary.stages.overlay, { clock: 'presentation', off: { n: 1, p50Ms: 5, p95Ms: 5 },
    on: { n: 1, p50Ms: 5, p95Ms: 5 }, p95DeltaMs: 0 });
  assert.deepEqual(result.summary.off.poses, { valid: 1, total: 1 });
  assert.equal(result.summary.off.displayedFps, null);
  assert.equal(result.summary.on.heapDeltaBytes, null);
  assert.equal(result.summary.formalAcceptance, false);
  assert.equal(result.exposure.on.enabledMs, 20);
});

test('failed cleanup, activity in OFF, interrupted windows and mixed source clocks do not pair', () => {
  const off = arm(false);
  assert.throws(() => compareRuntimePair(off, arm(true, 'capture')), { code: 'UNMATCHED_CLOCK' });
  let on = arm(true);
  on.teardown.cameraTracksEnded = 0;
  assert.throws(() => compareRuntimePair(off, on), { code: 'CLEANUP' });
  on = arm(true);
  on.trace.issues = ['INTERRUPTED'];
  assert.throws(() => compareRuntimePair(off, on), { code: 'INCOMPLETE_TRACE' });
  const unexpected = arm(false);
  unexpected.trace.events.push({ kind: 'anatomy-request', atMs: 8, data: {} });
  assert.throws(() => compareRuntimePair(unexpected, arm(true)), { code: 'OFF_ACTIVITY' });
  const orphan = arm(false);
  orphan.trace.events[1].data.attemptId = 2;
  assert.throws(() => compareRuntimePair(orphan, arm(true)), { code: 'INVALID_TRACE_EVENT' });
});
