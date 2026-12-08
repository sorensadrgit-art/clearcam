import assert from 'node:assert/strict';
import test from 'node:test';
import { comparePerformancePair } from './input/paired-performance.mjs';
import { compareBudgetWitness, runBudgetArm } from './cross-contract-witness.mjs';

const off = await runBudgetArm('off');
const on = await runBudgetArm('on');

function aggregateAcceptsUnchanged(onControl) {
  assert.deepEqual(comparePerformancePair(off.window, onControl.window),
    comparePerformancePair(off.window, on.window));
}

test('T22 matches independently produced core rows and raw measurements at every authored frame', () => {
  const expectedSource = Array.from({ length: 21 }, (_, i) => [i + 1, i * 50]);
  assert.notStrictEqual(off.core, on.core);
  assert.notStrictEqual(off.core[0], on.core[0]);
  for (const arm of [off, on]) {
    assert.deepEqual(arm.core.map(({ frameId, timeMs }) => [frameId, timeMs]), expectedSource);
  }
  assert.deepEqual(on.core, off.core);
  assert.deepEqual(on.window.samples, off.window.samples);

  const result = compareBudgetWitness(off, on);
  assert.equal(result.commonFrames, 21);
  assert.equal(result.evidenceSource, 'synthetic');
  assert.equal(result.formalAcceptance, false);
  const expectedCore = {
    attemptsPerSecond: 20, poses: { valid: 19, total: 21 }, core: { valid: 19, total: 21 },
    renderCallbacks: 0, displayedFps: null, heapDeltaBytes: null,
  };
  assert.deepEqual(result.off, expectedCore);
  assert.deepEqual(result.on, expectedCore);
  assert.deepEqual(result.stages.detectForVideo, {
    clock: 'interval', off: { n: 21, p50Ms: 3.3, p95Ms: 3.5 },
    on: { n: 21, p50Ms: 3.3, p95Ms: 3.5 }, p95DeltaMs: 0,
  });
  assert.deepEqual(Object.values(result.stages).map(s => [s.off.n, s.on.n, s.p95DeltaMs]),
    [[21, 21, 0], [21, 21, 0], [19, 19, 0]]);
  assert.equal(off.optional, null);
  for (const key of ['anatomyRequests', 'anatomyAllocations', 'anatomyDraws']) {
    assert.equal(off.window.observations[key], 0, `OFF ${key}`);
  }
});

test('T22 core keeps its stock fixture path and never substitutes a pose on loss', () => {
  for (const arm of [off, on]) {
    assert.equal(arm.window.identity.model, 'fixture-stock-body');
    assert.ok(arm.core.every(row => row.corePath === 'fixture-stock-body'));
    assert.deepEqual(arm.core.filter(row => row.poseSource === null)
      .map(row => [row.frameId, row.angleDeg, row.reps]), [[4, null, 0], [19, null, 2]]);
    assert.equal(arm.core[18].phase, 'lost');
    assert.equal(arm.core[19].poseSource, 'body');
    assert.equal(arm.core[19].reps, 3, 'a real fixture rep advances after optional suspension');
  }
});

test('T33 starts slow fixture work at the reduced cadence before suspension', () => {
  assert.deepEqual(on.optional.starts.map(s => [s.frameId, s.atMs, s.tier]), [
    [1, 0, 'standard'], [3, 100, 'standard'], [5, 200, 'standard'],
    [9, 400, 'low'], [13, 600, 'low'], [17, 800, 'low'],
  ]);
  assert.deepEqual(on.optional.completed.map(s => [s.frameId, s.elapsedMs]),
    [[1, 13], [3, 13], [5, 13], [9, 13], [13, 13], [17, 65]]);
  assert.deepEqual(on.optional.policies.map(p => [p.atMs, p.triggerFrame, p.tier, p.intervalMs, p.maxPending]), [
    [0, null, 'standard', 100, 1], [213, 5, 'low', 200, 1],
    [865, 17, 'suspended', null, 0], [1050, null, 'off', null, 0],
  ]);
});

test('T33 applies the lower caps to frame-linked optional draw records', () => {
  assert.deepEqual(on.optional.draws.map(d => [d.frameId, d.timeMs, d.tier, d.dpr, d.sceneItems.length]), [
    [1, 0, 'standard', 1.5, 8], [3, 100, 'standard', 1.5, 8],
    [5, 200, 'low', 1, 4], [9, 400, 'low', 1, 4], [13, 600, 'low', 1, 4],
  ]);
  assert.equal(on.window.observations.anatomyDraws, 5);
});

test('T33 suspension retires the latest pending input and suppresses the late in-flight publication', () => {
  const { allocations, releases, publications, errors, peakPending, peakOwned, liveAfterStop } = on.optional;
  assert.deepEqual(errors, []);
  assert.equal(peakPending, 1);
  assert.equal(peakOwned, 2, 'one retained pending input plus one running input');
  const allocatedIds = allocations.map(a => a.frameId);
  assert.deepEqual(allocatedIds, [1, 2, 3, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18]);
  assert.ok(allocations.every(a => a.accepted));
  assert.deepEqual(releases.map(r => r.frameId).sort((a, b) => a - b), allocatedIds);
  assert.deepEqual(releases.filter(r => r.atMs === 865).map(r => r.frameId), [18, 17]);
  assert.deepEqual(publications.map(p => p.frameId), [1, 3, 5, 9, 13]);
  assert.equal(on.window.observations.anatomyAllocations, allocatedIds.length);
  assert.equal(liveAfterStop, 0);
  assert.equal(on.window.observations.anatomyLiveResourcesAfterStop, 0);
});

test('T22/T33 rejects exact core drift hidden behind identical aggregate timings and coverage', () => {
  const changed = structuredClone(on);
  changed.core[19].angleDeg += 0.001;
  aggregateAcceptsUnchanged(changed);
  assert.throws(() => compareBudgetWitness(off, changed), { code: 'CORE_FRAME_MISMATCH' });
});

test('T22/T33 rejects a plausible shifted source frame with unchanged aggregates', () => {
  const shifted = structuredClone(on);
  shifted.core[10].timeMs += 1;
  aggregateAcceptsUnchanged(shifted);
  assert.throws(() => compareBudgetWitness(off, shifted), { code: 'UNMATCHED_SOURCE_FRAMES' });
});

test('T22/T33 rejects a different valid duration rather than reporting a matched fixture window', () => {
  const widened = structuredClone(on);
  widened.window.durationMs += 50;
  assert.notEqual(comparePerformancePair(off.window, widened.window).on.attemptsPerSecond, 20);
  assert.throws(() => compareBudgetWitness(off, widened), { code: 'UNMATCHED_WINDOW' });
});

test('T22/T33 rejects raw sample reassignment that preserves each percentile', () => {
  const reordered = structuredClone(on);
  const ms = reordered.window.samples.detectForVideo.ms;
  assert.notEqual(ms[0], ms[1]);
  [ms[0], ms[1]] = [ms[1], ms[0]];
  aggregateAcceptsUnchanged(reordered);
  assert.throws(() => compareBudgetWitness(off, reordered), { code: 'CORE_WINDOW_MISMATCH' });
});

test('T22 exact comparator rejects a valid alternate pose identity or a different stage clock', () => {
  const differentModel = structuredClone(on);
  differentModel.window.identity.model = 'fixture-alternate-body';
  assert.throws(() => compareBudgetWitness(off, differentModel), { code: 'UNMATCHED_IDENTITY' });
  const differentClock = structuredClone(on);
  differentClock.window.samples.overlay.clock = 'callback';
  assert.throws(() => compareBudgetWitness(off, differentClock), { code: 'UNMATCHED_CLOCK' });
});
