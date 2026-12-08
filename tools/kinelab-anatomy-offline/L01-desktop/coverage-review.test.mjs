import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { reviewCoverage } from './coverage-review.mjs';
import { leftPair, rightPair, syntheticReceipt } from './synthetic-receipts.mjs';

const cli = fileURLToPath(new URL('./run-t01-preflight.mjs', import.meta.url));
const runCli = (...args) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });

// RED can run against a neutral module; failures are behavior assertions, not import failures.
test('timing and probe-valid pose rows do not establish hip/knee coverage', () => {
  const result = reviewCoverage(syntheticReceipt([{}, {}, {}]));
  assert.equal(result.disposition, 'incomplete');
  assert.equal(result.coverage, 'timing-only');
  assert.equal(result.counts.usableMotionFrames, 3);
  assert.equal(result.counts.overlaySamples, 3);
  assert.equal(result.counts.anySameSidePairedFrames, 0);
});

test('historical stage-only summaries cannot substitute for missing frame rows', () => {
  const receipt = syntheticReceipt();
  delete receipt.motionFrames;
  const result = reviewCoverage(receipt);
  assert.equal(result.disposition, 'incomplete');
  assert.equal(result.coverage, 'timing-only');
  assert.ok(result.blockers.includes('motion-records-inconsistent-or-missing'));
});

test('cross-side joints and non-numerical angles cannot make a pair', () => {
  const result = reviewCoverage(syntheticReceipt([
    { leftHip: 0, rightKnee: 120, leftKnee: null },
    { rightHip: '90', rightKnee: 95, leftHip: Infinity },
  ]));
  assert.equal(result.disposition, 'incomplete');
  assert.equal(result.coverage, 'partial-angles');
  assert.deepEqual(result.sides.left, {
    hipFrames: 1, kneeFrames: 0, pairFrames: 0, adjacentLinks: 0, longestRun: 0,
  });
  assert.deepEqual(result.sides.right, {
    hipFrames: 0, kneeFrames: 2, pairFrames: 0, adjacentLinks: 0, longestRun: 0,
  });
});

test('switching sides cannot stitch a continuous hip/knee pair', () => {
  const result = reviewCoverage(syntheticReceipt([leftPair, rightPair, leftPair]));
  assert.equal(result.disposition, 'incomplete');
  assert.equal(result.coverage, 'partial-angles');
  assert.equal(result.counts.anySameSidePairedFrames, 3);
  assert.equal(result.sides.left.longestRun, 1);
  assert.equal(result.sides.right.longestRun, 1);
});

test('same-side adjacency survives only inside usable uninterrupted row runs', () => {
  const receipt = syntheticReceipt([leftPair, leftPair, { ...leftPair, ...rightPair }, leftPair, rightPair]);
  receipt.motionFrames[1].quality = 'partial';
  receipt.motionFrames[2].quality = 'lost';
  receipt.motionCoverage.valid = 4;
  const result = reviewCoverage(receipt);
  assert.equal(result.disposition, 'reviewable');
  assert.equal(result.coverage, 'partial-with-continuity');
  assert.equal(result.counts.motionFrames, 5);
  assert.equal(result.counts.anySameSidePairedFrames, 4);
  assert.equal(result.sides.left.adjacentLinks, 1);
  assert.equal(result.sides.left.longestRun, 2);
  assert.equal(result.sides.right.longestRun, 1);
});

test('a missing, duplicate or backward row index does not bridge continuity', () => {
  for (const secondIndex of [undefined, 0, 2]) {
    const receipt = syntheticReceipt([leftPair, leftPair]);
    receipt.motionFrames[1].index = secondIndex;
    const result = reviewCoverage(receipt);
    assert.equal(result.disposition, 'incomplete');
    assert.equal(result.sides.left.longestRun, 1);
    assert.equal(result.sides.left.adjacentLinks, 0);
    assert.equal(result.counts.unexpectedFrameIndexes, 1);
  }
  const reversed = syntheticReceipt([leftPair, leftPair]);
  reversed.motionFrames.reverse();
  assert.equal(reviewCoverage(reversed).sides.left.adjacentLinks, 0);
});

test('paired sides count once in the any-side frame denominator; reviewability is not source proof', () => {
  const both = { ...leftPair, ...rightPair };
  const result = reviewCoverage(syntheticReceipt([both, both, both]));
  assert.equal(result.disposition, 'reviewable');
  assert.equal(result.coverage, 'uninterrupted-pair');
  assert.equal(result.counts.anySameSidePairedFrames, 3);
  assert.equal(result.sides.left.longestRun, 3);
  assert.equal(result.sides.right.adjacentLinks, 2);
  assert.equal(result.physicalSource, 'unverified');
  assert.deepEqual(result.cleanup, { allTracksEnded: 'observed', startAvailable: 'observed' });
});

test('Free or replay never gets the Squat baseline-review label even with otherwise usable input', () => {
  const free = syntheticReceipt();
  free.settings.exercise.activeExercise = 'free';
  const replay = syntheticReceipt();
  replay.source = 'replay-smoke';
  assert.equal(reviewCoverage(free).disposition, 'diagnostic-only');
  assert.equal(reviewCoverage(free).exercise, 'free');
  assert.equal(reviewCoverage(replay).disposition, 'diagnostic-only');
  assert.equal(reviewCoverage(replay).sourceKind, 'replay');
});

test('an explicit cleanup miss cannot be recast as a success by fallback or an eligible flag', () => {
  const receipt = syntheticReceipt();
  receipt.cleanup = { allTracksEnded: false };
  const result = reviewCoverage(receipt);
  assert.equal(result.disposition, 'incomplete');
  assert.deepEqual(result.cleanup, { allTracksEnded: 'not-observed', startAvailable: 'unreported' });
  assert.ok(result.blockers.includes('cleanup-not-observed'));
  receipt.cleanup = { allTracksEnded: true, startAvailable: false };
  assert.equal(reviewCoverage(receipt).disposition, 'incomplete');
  assert.equal(reviewCoverage(receipt).cleanup.startAvailable, 'not-observed');
});

test('non-desktop, embedded and headless Chrome hints cannot advance', () => {
  const variants = [
    { android: true },
    { secureContext: false },
    { ua: 'Mozilla/5.0 Chrome/136.0.0.0 Electron/34.1.0' },
    { ua: 'Mozilla/5.0 HeadlessChrome/136.0.0.0 Chrome/136.0.0.0' },
    { ua: 'Mozilla/5.0 Chrome/136.0.0.0 Edg/136.0.0.0' },
    { ua: 'Mozilla/5.0 (Linux; Android 15) Chrome/136.0.0.0 Mobile' },
  ];
  for (const environment of variants) {
    const receipt = syntheticReceipt();
    Object.assign(receipt.environment, environment);
    const result = reviewCoverage(receipt);
    assert.equal(result.disposition, 'incomplete');
    assert.ok(result.blockers.includes('desktop-chrome-not-indicated'));
  }
});

test('settings, probe qualifications, missing evidence and conflicting counters are not waived', () => {
  const cases = [
    [r => { r.settings.tracking.angleDimension = '3d'; }, 'auto-not-indicated'],
    [r => { r.freeTracking = { overlaySnapshots: 3 }; }, 'mixed-exercise-indicators'],
    [r => { r.qualifications = ['Settings changed and were restored.']; }, 'probe-qualified-or-unreported'],
    [r => { r.hardwareEligible = false; }, 'probe-qualified-or-unreported'],
    [r => { delete r.qualifications; }, 'probe-qualified-or-unreported'],
    [r => { r.motionCoverage.valid = 0; }, 'motion-records-inconsistent-or-missing'],
    [r => { r.inference.detected33 = r.inference.attempts + 1; }, 'pose-or-overlay-evidence-missing'],
    [r => { r.stages = []; }, 'pose-or-overlay-evidence-missing'],
    [r => { delete r.stages[1].clock; }, 'pose-or-overlay-evidence-missing'],
    [r => { r.stages.push({ stage: 'overlay', clock: 'another-synthetic-clock', n: 2 }); }, 'mixed-overlay-clocks'],
  ];
  for (const [change, blocker] of cases) {
    const receipt = syntheticReceipt();
    change(receipt);
    const result = reviewCoverage(receipt);
    assert.equal(result.disposition, 'incomplete');
    assert.ok(result.blockers.includes(blocker));
  }
});

test('unknown formats and unrecognized source claims fail closed', () => {
  const receipt = syntheticReceipt();
  receipt.source = 'unrecognized';
  assert.equal(reviewCoverage(receipt).disposition, 'incomplete');
  assert.equal(reviewCoverage(receipt).sourceKind, 'unknown');
  receipt.format = 'some-other-format';
  assert.ok(reviewCoverage(receipt).blockers.includes('unsupported-format'));
  assert.equal(reviewCoverage(receipt).counts.motionFrames, 0);
});

test('serializing the result never copies receipt metadata, row values or unsanitized reasons', () => {
  const receipt = syntheticReceipt();
  const marker = 'sentinel-do-not-copy';
  receipt.recordedAt = receipt.gitBase = receipt.environment.device = marker;
  receipt.camera = { id: marker };
  receipt.motionFrames[0].phase = marker;
  receipt.motionFrames[0].clock = marker;
  receipt.motionFrames[0].timestampMs = 987654321;
  receipt.motionFrames[0].reps = 987654322;
  receipt.motionFrames[0].angles.leftHip = 987654323;
  receipt.qualifications = [`PASS ${marker}`];
  const result = reviewCoverage(receipt);
  assert.equal(result.disposition, 'incomplete');
  assert.equal(result.counts.qualifications, 1);
  assert.doesNotMatch(JSON.stringify(result), /sentinel-do-not-copy|98765432[123]|timestamp|device|gitBase|\bPASS\b/i);
});

test('the command emits cohort counts without mixing Free or replay into the Squat camera-request bucket', () => {
  const process = runCli();
  assert.equal(process.status, 0);
  assert.equal(process.stderr, '');
  const summary = JSON.parse(process.stdout);
  assert.equal(summary.syntheticReceipts, 8);
  assert.deepEqual(summary.squatCameraRequest.dispositions, { incomplete: 4, reviewable: 2 });
  assert.deepEqual(summary.squatCameraRequest.coverage, {
    'timing-only': 1, 'partial-angles': 2, 'partial-with-continuity': 1, 'uninterrupted-pair': 2,
  });
  assert.equal(summary.squatCameraRequest.cleanupObserved, 5);
  assert.deepEqual(summary.free.dispositions, { 'diagnostic-only': 1 });
  assert.deepEqual(summary.replay.dispositions, { 'diagnostic-only': 1 });
  assert.doesNotMatch(process.stdout, /timestamp|recordedAt|gitBase|\bPASS\b/i);
});

test('the synthetic-only command refuses arbitrary receipt paths without echoing them', () => {
  const process = runCli('sentinel-do-not-copy.json');
  assert.equal(process.status, 2);
  assert.equal(process.stdout, '');
  assert.doesNotMatch(process.stderr, /sentinel-do-not-copy|\bPASS\b/i);
});
