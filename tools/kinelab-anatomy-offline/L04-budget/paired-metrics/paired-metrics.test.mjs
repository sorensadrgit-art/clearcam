import assert from 'node:assert/strict';
import test from 'node:test';
import { comparePerformancePair } from '../input/paired-performance.mjs';
import { createOptionalBudget } from '../input/optional-budget.mjs';
import { createPerformanceCollector } from './paired-collector.mjs';
import { compareCollectedPair, observeOptionalBudget } from './paired-probe.mjs';
import { runSyntheticArm } from './synthetic-probe.mjs';

const identity = {
  buildSha256: 'a'.repeat(64), coreSettingsSha256: 'b'.repeat(64),
  scenario: 'synthetic-test', device: 'fixture-device', browser: 'fixture-browser',
  source: 'synthetic', width: 640, height: 480, cameraHz: 30,
  model: 'fixture-model', delegate: 'fixture-delegate', sdkVersion: 'fixture-sdk',
};
const initial = { optionalEnabled: false, tracking: null, anatomyWorkObserved: true };

test('missing Anatomy work taps cannot satisfy OFF zero-work evidence', () => {
  const c = createPerformanceCollector('off', identity);
  c.start(100, { ...initial, anatomyWorkObserved: false });
  firstFrame(c);
  const r = end(c);
  assert.equal(r.window, null);
  assert.deepEqual(r.issues, ['ANATOMY_WORK_UNOBSERVED']);
});
const clean = { cameraTracksOpened: 0, cameraTracksEnded: 0, anatomyLiveResourcesAfterStop: 0, startAvailable: true };
const attempt = {
  attemptId: 1, clock: 'capture', detectMs: 5.1, landmarksMs: 12.3,
  poseDetected: true, coreFrame: true, usableCore: true, tracking: true,
};
function run(limits, overrides) {
  const c = createPerformanceCollector('off', { ...identity, ...overrides }, limits);
  c.start(100, initial);
  return c;
}
function firstFrame(c) {
  assert.equal(c.record('attempt', 110, attempt), true);
  assert.equal(c.record('overlay', 112, { attemptId: 1, clock: 'capture', ms: 14.6 }), true);
}
const end = (c, cleanup = clean) => { c.stop(200); return c.finish(205, cleanup); };

test('window boundaries are explicit; events keep call order, use relative time, and cannot change after Stop', () => {
  const supplied = { ...identity };
  const c = createPerformanceCollector('off', supplied);
  assert.equal(c.record('attempt', 99, attempt), false);
  assert.throws(() => c.finish(99, clean), { code: 'LIFECYCLE' });
  c.start(100, initial);
  assert.throws(() => c.start(100, initial), { code: 'LIFECYCLE' });
  firstFrame(c);
  assert.equal(c.record('render-callback', 112), true);
  c.record('attempt', 127, { ...attempt, attemptId: 2, detectMs: 2.2, landmarksMs: 8, tracking: false,
    poseDetected: false, usableCore: false });
  c.stop(150);
  assert.equal(c.record('anatomy-draw', 151), false);
  supplied.model = 'another-model';
  const r = c.finish(160, clean);
  assert.throws(() => c.finish(160, clean), { code: 'LIFECYCLE' });
  assert.equal(r.identity.model, 'fixture-model');
  assert.equal(r.durationMs, 50);
  assert.equal(r.teardownAtMs, 60);
  assert.deepEqual(r.events.map(({ kind, atMs }) => [kind, atMs]),
    [['attempt', 10], ['overlay', 12], ['render-callback', 12], ['attempt', 27]]);
  assert.deepEqual(r.window.samples, {
    detectForVideo: { clock: 'interval', ms: [5.1, 2.2] },
    landmarks: { clock: 'capture', ms: [12.3, 8] },
    overlay: { clock: 'capture', ms: [14.6] },
  });
  assert.deepEqual(r.window.observations, {
    ...clean, attempts: 2, poses: 1, coreFrames: 2, usableCoreFrames: 1, renderCallbacks: 1,
    displayedFrames: null, heapDeltaBytes: null, anatomyRequests: 0, anatomyAllocations: 0, anatomyDraws: 0,
  });
  assert.equal(r.formalAcceptance, false);
  assert.throws(() => { r.window.samples.landmarks.ms[0] = 0; }, TypeError);
});

test('a contradictory usable-core attempt cannot enter the counted prefix', () => {
  for (const tracking of [false, null]) {
    const c = run();
    firstFrame(c);
    assert.equal(c.record('attempt', 120, { ...attempt, attemptId: 2, tracking }), false);
    const r = end(c);
    assert.deepEqual(r.issues, ['INVALID_EVENT']);
    assert.equal(r.observations.usableCoreFrames, 1);
    assert.equal(r.window, null);
  }
});

test('matching synthetic arms reach the pinned comparator without projection or quantile drift', () => {
  const off = runSyntheticArm('off');
  const on = runSyntheticArm('on');
  const result = compareCollectedPair(off, on);
  assert.deepEqual(result.summary, comparePerformancePair(off.window, on.window));
  assert.deepEqual(result.summary.stages.detectForVideo, {
    clock: 'interval', off: { n: 14, p50Ms: 4, p95Ms: 6 }, on: { n: 14, p50Ms: 4, p95Ms: 6 }, p95DeltaMs: 0,
  });
  for (const arm of ['off', 'on']) {
    assert.deepEqual(result.summary[arm].poses, { valid: 13, total: 14 });
    assert.deepEqual(result.summary[arm].core, { valid: 12, total: 14 });
    assert.equal(result.summary[arm].renderCallbacks, 15);
    assert.equal(result.summary[arm].displayedFps, null);
  }
  assert.equal(result.summary.formalAcceptance, false);
  assert.equal(result.summary.evidenceSource, 'synthetic');
  assert.deepEqual(result.exposure.on, on.exposure);
});

test('serialized receipts pair without echoing extra or nonscalar exposure fields', () => {
  const off = JSON.parse(JSON.stringify(runSyntheticArm('off')));
  const on = JSON.parse(JSON.stringify(runSyntheticArm('on')));
  assert.equal(compareCollectedPair(off, on).summary.formalAcceptance, false);
  off.exposure.enabledMs = 'private-id';
  assert.throws(() => compareCollectedPair(off, on), { code: 'INVALID_EXPOSURE' });
  off.exposure.enabledMs = 0;
  off.exposure.note = 'private-id';
  assert.throws(() => compareCollectedPair(off, on), { code: 'INVALID_EXPOSURE' });
});

test('late opt-in, lost tracking, and withdrawal do not backfill or erase actual optional work', () => {
  const on = runSyntheticArm('on');
  const { observations: o, events, exposure } = on;
  assert.deepEqual(events.filter(e => e.kind === 'options').map(e => [e.atMs, e.enabled]), [[150, true], [1250, false]]);
  assert.deepEqual(events.filter(e => e.kind === 'anatomy-draw').map(e => e.atMs), [227, 327, 527, 727, 927]);
  assert.deepEqual([o.anatomyRequests, o.anatomyAllocations, o.anatomyDraws], [0, 1, 5]);
  assert.deepEqual(exposure, { enabledMs: 1100, trackedWhileEnabledMs: 900, lostWhileEnabledMs: 200,
    unknownTrackingWhileEnabledMs: 0, drawsWhileDisabled: 0, drawsWhileTrackingLost: 0 });
  assert.equal(events.filter(e => e.kind === 'attempt').at(-1).attemptId, 14, 'core continues past withdrawal');
});

test('T33 reports actual pinned transitions and caps; it does not infer optional draws from budget.observe', () => {
  const r = runSyntheticArm('on');
  const policies = r.events.filter(e => e.kind === 'budget' && e.changed);
  assert.deepEqual(policies.map(e => [e.atMs, e.tier, e.intervalMs, e.maxDpr, e.maxSceneItems, e.maxPending]), [
    [150, 'standard', 100, 1.5, 8, 1], [527, 'low', 200, 1, 4, 1],
    [1127, 'suspended', null, 0, 0, 0], [1250, 'off', null, 0, 0, 0],
  ]);
  assert.deepEqual(r.events.filter(e => e.kind === 'budget' && e.action === 'observe').map(e => e.frameId), [2, 3, 5, 7, 9, 11]);
  assert.equal(r.observations.anatomyDraws, 5);
});

test('budget audit snapshots existing policy and a missing audit clock cannot change the real T33 return', () => {
  const c = run();
  firstFrame(c);
  const real = createOptionalBudget();
  const active = real.begin(7, 'low');
  let currentTime = 120;
  const budget = observeOptionalBudget(real, c, () => {
    if (currentTime === null) throw new Error('Caller clock unavailable');
    return currentTime;
  });
  assert.strictEqual(budget.snapshot(), active);
  assert.strictEqual(budget.observe(6, 1, 13), active, 'stale token cannot advance policy');
  currentTime = null;
  assert.equal(budget.stop(7).tier, 'off');
  const r = end(c);
  assert.deepEqual(r.events.filter(e => e.kind === 'budget').map(e => [e.action, e.changed, e.tier]),
    [['snapshot', false, 'low'], ['observe', false, 'low']]);
  assert.deepEqual(r.issues, ['INVALID_EVENT']);
  assert.equal(r.window, null);
});

test('pinned comparator sees nonzero OFF requests, allocations and draws instead of collector zeros', () => {
  const on = runSyntheticArm('on');
  for (const [extraOffKind, key] of [['anatomy-request', 'anatomyRequests'],
    ['anatomy-allocation', 'anatomyAllocations'], ['anatomy-draw', 'anatomyDraws']]) {
    const off = runSyntheticArm('off', { extraOffKind });
    assert.equal(off.observations[key], 1);
    assert.throws(() => compareCollectedPair(off, on), { code: 'OFF_ACTIVITY' });
  }
});

test('exact pinned comparison rejects an inactive ON arm and identity differences including delegate', () => {
  const off = runSyntheticArm('off');
  assert.throws(() => compareCollectedPair(off, runSyntheticArm('on', { noOptional: true })), { code: 'ON_INACTIVE' });
  for (const identityPatch of [{ delegate: 'fixture-alt-delegate' }, { coreSettingsSha256: 'c'.repeat(64) }, { cameraHz: 24 }]) {
    assert.throws(() => compareCollectedPair(off, runSyntheticArm('on', { identityPatch })), { code: 'UNMATCHED_IDENTITY' });
  }
});

test('unlike arm clocks reject at the pinned comparator; mixed clocks inside an arm are retained but never pooled', () => {
  const off = runSyntheticArm('off');
  const capture = runSyntheticArm('on', { clock: 'capture' });
  assert.equal(capture.window.samples.landmarks.clock, 'capture');
  assert.throws(() => compareCollectedPair(off, capture), { code: 'UNMATCHED_CLOCK' });
  const mixed = runSyntheticArm('on', { callbackFrom: 8 });
  assert.equal(mixed.window, null);
  assert.deepEqual(mixed.issues, ['MIXED_CLOCK']);
  assert.deepEqual([...new Set(mixed.events.filter(e => e.kind === 'attempt').map(e => e.clock))], ['presentation', 'callback']);
  assert.equal(mixed.observations.attempts, 14);
  assert.throws(() => compareCollectedPair(off, mixed), { code: 'INCOMPLETE_RECEIPT' });
});

test('explicit displayed totals (including zero) and heap deltas are independent of render callbacks', () => {
  for (const displayedFrames of [0, 20]) {
    const c = run();
    firstFrame(c);
    c.record('render-callback', 120);
    c.stop(200, { displayedFrames, heapDeltaBytes: -32 });
    const off = c.finish(205, clean);
    assert.equal(off.observations.displayedFrames, displayedFrames);
    assert.equal(off.observations.renderCallbacks, 1);
    assert.equal(off.observations.heapDeltaBytes, -32);
  }
});

test('observed incomplete teardown reaches the pinned CLEANUP check; unknown teardown cannot be made up', () => {
  const off = runSyntheticArm('off');
  for (const cleanup of [{ cameraTracksOpened: 1 }, { anatomyLiveResourcesAfterStop: 1 }, { startAvailable: false }]) {
    const incomplete = runSyntheticArm('on', { cleanup });
    assert.ok(incomplete.window, 'known incomplete cleanup is carried in the v1 wire window');
    assert.throws(() => compareCollectedPair(off, incomplete), { code: 'CLEANUP' });
    for (const key of Object.keys(cleanup)) assert.equal(incomplete.observations[key], cleanup[key]);
  }
  const unknown = runSyntheticArm('on', { cleanup: { anatomyLiveResourcesAfterStop: null } });
  assert.equal(unknown.window, null);
  assert.deepEqual(unknown.issues, ['CLEANUP_UNOBSERVED']);
  assert.throws(() => compareCollectedPair(off, unknown), { code: 'INCOMPLETE_RECEIPT' });
});

test('operator-camera identity requires actual pinned model/delegate labels and exactly one accounted video track', () => {
  const runtime = { source: 'operator-camera', model: 'full', delegate: 'CPU', sdkVersion: '1.2.3' };
  for (const delegate of [null, 'unknown', 'auto', 'gpu']) {
    assert.throws(() => run(undefined, { ...runtime, delegate }), { code: 'INVALID_IDENTITY' });
  }
  const off = run(undefined, runtime);
  firstFrame(off);
  const receipt = end(off);
  assert.equal(receipt.window.identity.delegate, 'CPU');
  assert.throws(() => comparePerformancePair(receipt.window, runSyntheticArm('on').window), { code: 'CLEANUP' });
});

test('work actually observed after loss or withdrawal remains counted and visibly distinct', () => {
  const c = run();
  firstFrame(c);
  c.record('options', 130, { enabled: true });
  c.record('attempt', 135, { ...attempt, attemptId: 2, poseDetected: false, usableCore: false, tracking: false });
  c.record('anatomy-draw', 140);
  c.record('options', 150, { enabled: false });
  c.record('anatomy-draw', 160);
  const r = end(c);
  assert.equal(r.observations.anatomyDraws, 2);
  assert.equal(r.exposure.drawsWhileDisabled, 1);
  assert.equal(r.exposure.drawsWhileTrackingLost, 2);
  assert.equal(r.exposure.lostWhileEnabledMs, 15);
});

test('event cap keeps a labelled bounded prefix and blocks pairing instead of shortening the denominator', () => {
  const c = run({ maxEvents: 2 });
  firstFrame(c);
  assert.equal(c.record('options', 130, { enabled: true }), false);
  assert.equal(c.record('anatomy-draw', 150), false);
  const r = end(c);
  assert.equal(r.durationMs, 100);
  assert.equal(r.observedThroughMs, 12);
  assert.equal(r.omittedEvents, 2);
  assert.equal(r.events.length, 2);
  assert.equal(r.observations.anatomyDraws, 0, 'only the retained prefix is counted');
  assert.equal(r.window, null);
  assert.deepEqual(r.issues, ['EVENT_LIMIT']);
  assert.throws(() => compareCollectedPair(r, runSyntheticArm('on')), { code: 'INCOMPLETE_RECEIPT' });
});

test('duration bound does not silently clamp the requested Stop time', () => {
  const c = run({ maxDurationMs: 60 });
  firstFrame(c);
  const r = end(c);
  assert.equal(r.durationMs, 100);
  assert.equal(r.observedThroughMs, 12);
  assert.deepEqual(r.issues, ['DURATION_LIMIT']);
  assert.equal(r.window, null);
});

test('Stop cannot precede already recorded observations, and finish requires explicit later teardown', () => {
  const c = run();
  firstFrame(c);
  assert.throws(() => c.stop(111), { code: 'WINDOW_ORDER' });
  c.stop(112); // The last overlay came earlier in call order, on the same clock tick.
  assert.throws(() => c.finish(111, clean), { code: 'WINDOW_ORDER' });
  assert.throws(() => c.finish(112, {}), { code: 'INVALID_CLEANUP' });
  assert.equal(c.finish(112, clean).durationMs, 12);
});

test('the comparator sample ceiling is inclusive; the next attempt invalidates the window', () => {
  for (const n of [32_000, 32_001]) {
    const c = run({ maxEvents: 40_000 });
    firstFrame(c);
    for (let attemptId = 2; attemptId <= n; attemptId++) c.record('attempt', 115, { ...attempt, attemptId });
    const r = end(c);
    assert.equal(r.observations.attempts, 32_000);
    if (n === 32_000) assert.equal(r.window.samples.detectForVideo.ms.length, 32_000);
    else {
      assert.equal(r.window, null);
      assert.equal(r.omittedEvents, 1);
      assert.deepEqual(r.issues, ['ATTEMPT_LIMIT']);
    }
  }
});

test('missing timing still counts the attempt and does not invent a zero-duration sample', () => {
  const c = run();
  firstFrame(c);
  assert.equal(c.record('attempt', 125, { ...attempt, attemptId: 2, detectMs: null, landmarksMs: null,
    poseDetected: false, coreFrame: false, usableCore: false, tracking: null }), true);
  const r = end(c);
  assert.equal(r.observations.attempts, 2);
  assert.equal(r.observations.coreFrames, 1);
  assert.equal(r.window, null);
  assert.deepEqual(r.issues, ['INCOMPLETE_SAMPLES']);
});

test('chronology and overlay origin cannot be repaired by sorting or relabeling', () => {
  for (const [record, code] of [
    [c => c.record('render-callback', 111), 'EVENT_ORDER'],
    [c => c.record('overlay', 130, { attemptId: 1, clock: 'capture', ms: 16 }), 'OVERLAY_LINK'],
    [c => c.record('overlay', 130, { attemptId: 55, clock: 'capture', ms: 16 }), 'OVERLAY_LINK'],
    [c => c.record('attempt', 125, attempt), 'ATTEMPT_ORDER'],
  ]) {
    const c = run();
    firstFrame(c);
    assert.equal(record(c), false);
    const r = end(c);
    assert.equal(r.window, null);
    assert.deepEqual(r.issues, [code]);
  }
  const c = run();
  c.record('attempt', 110, attempt);
  assert.equal(c.record('overlay', 115, { attemptId: 1, clock: 'callback', ms: 8 }), false);
  assert.deepEqual(end(c).issues, ['OVERLAY_LINK', 'INCOMPLETE_SAMPLES']);
});

test('model/settings/session changes within an arm cannot be represented by the original identity', () => {
  const c = run();
  firstFrame(c);
  c.record('identity-changed', 140);
  c.record('render-callback', 145);
  const r = end(c);
  assert.equal(r.window, null);
  assert.equal(r.observations.renderCallbacks, 1);
  assert.deepEqual(r.issues, ['IDENTITY_CHANGED']);
});

test('rejects private/path-like strings, malformed identities and non-scalar events without echo or getter access', () => {
  for (const patch of [{ scenario: 'private-clip.mp4' }, { device: 'D:\\local\\device' }, { browser: 'https://private/' },
    { buildSha256: 'A'.repeat(64) }, { clipPath: 'private-value' }, { sdkVersion: 'private-clip.mp4' }]) {
    assert.throws(() => run(undefined, patch), { code: 'INVALID_IDENTITY' });
  }
  const c = run();
  firstFrame(c);
  const unsafe = { ...attempt, attemptId: 2 };
  Object.defineProperty(unsafe, 'landmarksMs', { get() { assert.fail('getters must not execute'); } });
  assert.equal(c.record('attempt', 125, unsafe), false);
  assert.equal(c.record('anatomy-draw', 130, { raw: ['private-value'] }), false);
  const r = end(c);
  assert.equal(r.window, null);
  assert.equal(JSON.stringify(r).includes('private-value'), false);
  assert.deepEqual(r.issues, ['INVALID_EVENT']);
});
