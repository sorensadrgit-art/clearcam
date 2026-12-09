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

test('only independent windowMetrics in the arm envelope may supply display or heap observations', () => {
  const off = arm(false), on = arm(true);
  const result = compareRuntimePair(off, { ...on, windowMetrics: { displayedFrames: 1, heapDeltaBytes: -32 } });
  assert.equal(result.summary.off.displayedFps, null);
  assert.equal(result.summary.on.displayedFps, 50);
  assert.equal(result.summary.on.heapDeltaBytes, -32);
  assert.throws(() => compareRuntimePair({ ...off, displayedFrames: 1 }, on), { code: 'INVALID_ARM_INPUT' });
  assert.throws(() => compareRuntimePair({ ...off, windowMetrics: { renderedFrames: 1 } }, on), { code: 'INVALID_WINDOW_METRICS' });
  assert.throws(() => compareRuntimePair({ ...off, windowMetrics: undefined }, on), { code: 'INVALID_WINDOW_METRICS' });
  assert.throws(() => compareRuntimePair({ ...off, windowMetrics: { displayedFrames: undefined } }, on), { code: 'INVALID_WINDOW_METRICS' });
  off.trace.windowMetrics = { displayedFrames: 1 };
  assert.throws(() => compareRuntimePair(off, on), { code: 'INCOMPLETE_TRACE' });
});

test('the envelope rejects inherited and accessor fields without reading them', () => {
  const off = arm(false), on = arm(true);
  const inherited = Object.assign(Object.create({ teardownAtMs: off.teardownAtMs }), off);
  delete inherited.teardownAtMs;
  assert.throws(() => compareRuntimePair(inherited, on), { code: 'INVALID_ARM_INPUT' });
  const accessed = { ...off, get trace() { assert.fail('trace getter was read'); } };
  assert.throws(() => compareRuntimePair(accessed, on), { code: 'INVALID_ARM_INPUT' });
});

test('a collector budget event is not a browser v1 trace event', () => {
  const on = arm(true);
  on.trace.events.push({ kind: 'budget', atMs: 9, data: { action: 'observe', changed: false, frameId: 1,
    costMs: 1, tier: 'standard', intervalMs: 100, maxDpr: 1.5, maxSceneItems: 8, maxPending: 1 } });
  assert.throws(() => compareRuntimePair(arm(false), on), { code: 'INVALID_TRACE_EVENT' });
});

test('browser events require explicit own v1 payloads even when no fields are expected', () => {
  const on = arm(true);
  for (const data of [undefined, null, [], { extra: 1 }]) {
    const off = arm(false);
    off.trace.events[2].data = data;
    assert.throws(() => compareRuntimePair(off, on), { code: 'INVALID_TRACE_EVENT' });
  }
  const off = arm(false);
  Object.defineProperty(off.trace.events[1].data, 'ms', { get() { assert.fail('payload getter was read'); } });
  assert.throws(() => compareRuntimePair(off, on), { code: 'INVALID_TRACE_EVENT' });
});

test('browser trace arrays contain only dense data rows', () => {
  const off = arm(false), on = arm(true);
  off.trace.issues.extra = 'ignored';
  assert.throws(() => compareRuntimePair(off, on), { code: 'INCOMPLETE_TRACE' });
  delete off.trace.issues.extra;
  Object.defineProperty(off.trace.events, 2, { get() { assert.fail('array row getter was read'); } });
  assert.throws(() => compareRuntimePair(off, on), { code: 'INVALID_TRACE_EVENT' });
});

test('browser runtime identity cannot use collector-only synthetic tags or unobserved rate', () => {
  for (const patch of [{ model: 'authored-model' }, { delegate: 'authored-delegate' }, { sdkVersion: 'authored-sdk' }, { cameraHz: null }]) {
    const off = arm(false), on = arm(true);
    Object.assign(off.trace.identity, patch);
    Object.assign(on.trace.identity, patch);
    assert.throws(() => compareRuntimePair(off, on), { code: 'INVALID_IDENTITY' });
  }
});

test('browser comparison cannot count a usable core attempt without observed tracking', () => {
  for (const tracking of [false, null]) {
    const off = arm(false);
    off.trace.events[0].data.tracking = tracking;
    assert.throws(() => compareRuntimePair(off, arm(true)), { code: 'INVALID_TRACE_EVENT' });
  }
});

function onWithSecondAttempt(flags) {
  const on = arm(true);
  // Keep the valid first attempt and linked overlay so a missing stage cannot mask the second row.
  on.trace.events.push({ kind: 'attempt', atMs: 8, data: { ...on.trace.events[0].data, attemptId: 2, ...flags } });
  return on;
}

for (const usableCore of [true, false]) {
  test(`browser attempt: rejects tracking without a detected pose (usableCore=${usableCore})`, () => {
    const on = onWithSecondAttempt({ poseDetected: false, tracking: true, coreFrame: true, usableCore });
    assert.throws(() => compareRuntimePair(arm(false), on), { code: 'INVALID_TRACE_EVENT' });
  });
}

test('browser attempt: processed loss remains in the core denominator', () => {
  const on = onWithSecondAttempt({ poseDetected: false, tracking: false, coreFrame: true, usableCore: false });
  const { summary, exposure } = compareRuntimePair(arm(false), on);
  assert.deepEqual(summary.on.poses, { valid: 1, total: 2 });
  assert.deepEqual(summary.on.core, { valid: 1, total: 2 });
  assert.equal(exposure.on.lostWhileEnabledMs, 12);
});

test('browser attempt: unfinished core with unknown tracking counts only as an attempt', () => {
  const on = onWithSecondAttempt({ poseDetected: false, tracking: null, coreFrame: false, usableCore: false });
  const { summary, exposure } = compareRuntimePair(arm(false), on);
  assert.deepEqual(summary.on.poses, { valid: 1, total: 2 });
  assert.deepEqual(summary.on.core, { valid: 1, total: 1 });
  assert.equal(summary.stages.detectForVideo.on.n, 2);
  assert.equal(exposure.on.unknownTrackingWhileEnabledMs, 14);
  assert.equal(exposure.on.lostWhileEnabledMs, 0);
});

test('browser attempt: a detected tracked pose may have no usable core reading', () => {
  const on = onWithSecondAttempt({ poseDetected: true, tracking: true, coreFrame: true, usableCore: false });
  const { summary } = compareRuntimePair(arm(false), on);
  assert.deepEqual(summary.on.poses, { valid: 2, total: 2 });
  assert.deepEqual(summary.on.core, { valid: 1, total: 2 });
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
