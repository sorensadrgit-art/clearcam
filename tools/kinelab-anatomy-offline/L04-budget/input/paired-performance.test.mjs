import test from 'node:test';
import assert from 'node:assert/strict';
import { comparePerformancePair } from './paired-performance.mjs';

function window(arm) {
  const on = arm === 'on';
  const samples = {
    detectForVideo: { clock: 'interval', ms: on ? [30, 12, 22, 14] : [22, 11, 14, 12] },
    landmarks: { clock: 'capture', ms: [19, 29, 34, 26] },
    overlay: { clock: 'capture', ms: on ? [39, 25, 29] : [37, 25, 28] },
  };
  return {
    schema: 'kinelab.t22.performance-window/v1',
    arm,
    identity: {
      buildSha256: 'a'.repeat(64), coreSettingsSha256: 'b'.repeat(64),
      scenario: 'fixture-squat', device: 'test-device', browser: 'test-browser', source: 'synthetic',
      width: 1280, height: 720, cameraHz: 30, model: 'heavy', delegate: 'GPU', sdkVersion: '1.2.3',
    },
    durationMs: on ? 2000 : 1000,
    observations: {
      attempts: 4, poses: 3, coreFrames: 4, usableCoreFrames: on ? 1 : 2,
      renderCallbacks: 80, displayedFrames: null, heapDeltaBytes: on ? 2048 : null,
      anatomyRequests: on ? 1 : 0, anatomyAllocations: on ? 2 : 0, anatomyDraws: on ? 3 : 0,
      anatomyLiveResourcesAfterStop: 0, cameraTracksOpened: 0, cameraTracksEnded: 0, startAvailable: true,
    },
    samples,
  };
}
const frozen = x => {
  if (x !== null && typeof x === 'object') { Object.values(x).forEach(frozen); Object.freeze(x); }
  return x;
};
const failure = (mutate, code) => {
  const off = window('off'), on = window('on');
  mutate(off, on);
  assert.throws(() => comparePerformancePair(off, on), { code });
};

test('T22 nearest-rank stage percentiles and paired deltas come from raw lists, without edits', () => {
  const off = frozen(window('off')), on = frozen(window('on'));
  const result = comparePerformancePair(off, on);
  assert.ok(result, 'expected a paired report, not an inert value');
  assert.deepEqual(result.stages.detectForVideo, {
    clock: 'interval', off: { n: 4, p50Ms: 12, p95Ms: 22 }, on: { n: 4, p50Ms: 14, p95Ms: 30 }, p95DeltaMs: 8,
  });
  assert.deepEqual(result.stages.overlay, {
    clock: 'capture', off: { n: 3, p50Ms: 28, p95Ms: 37 }, on: { n: 3, p50Ms: 29, p95Ms: 39 }, p95DeltaMs: 2,
  });
  assert.deepEqual(off.samples.overlay.ms, [37, 25, 28]);
});

test('T22 separates landmark detection, usable core frames, inference rate and display FPS', () => {
  const r = comparePerformancePair(window('off'), window('on'));
  assert.ok(r, 'expected a paired report');
  assert.deepEqual(r.off, { attemptsPerSecond: 4, poses: { valid: 3, total: 4 }, core: { valid: 2, total: 4 }, renderCallbacks: 80, displayedFps: null, heapDeltaBytes: null });
  assert.deepEqual(r.on, { attemptsPerSecond: 2, poses: { valid: 3, total: 4 }, core: { valid: 1, total: 4 }, renderCallbacks: 80, displayedFps: null, heapDeltaBytes: 2048 });
});

test('T22 reports actual displayed count only when explicitly sampled and never authorizes a release', () => {
  const off=window('off'),on=window('on');
  off.observations.displayedFrames=30;
  const r=comparePerformancePair(off,on);
  assert.ok(r, 'expected a paired report');
  assert.equal(r.off.displayedFps,30);
  assert.equal(r.on.displayedFps,null);
  assert.equal(r.evidenceSource,'synthetic');
  assert.equal(r.formalAcceptance,false);
});

test('T22 rejects changed stock model, settings, build or scenario rather than claiming a comparison', () => {
  for (const [key,value] of Object.entries({ model:'lite', coreSettingsSha256:'c'.repeat(64), buildSha256:'d'.repeat(64), scenario:'different' })) {
    failure((_,on)=>{on.identity[key]=value;},'UNMATCHED_IDENTITY');
  }
});

test('T22 never pools presentation and capture clocks', () => {
  failure((_,on)=>{on.samples.overlay.clock='presentation';},'UNMATCHED_CLOCK');
});

test('T22 rejects empty, non-finite, negative and miscounted timing arrays', () => {
  failure((_,on)=>{on.samples.overlay.ms=[];},'INVALID_SAMPLES');
  failure((_,on)=>{on.samples.overlay.ms[0]=NaN;},'INVALID_SAMPLES');
  failure((_,on)=>{on.samples.overlay.ms[0]=-1;},'INVALID_SAMPLES');
  failure((_,on)=>{on.samples.detectForVideo.ms.pop();},'INVALID_SAMPLES');
});

test('T22 rejects incompatible denominators and dispatch direction', () => {
  failure((_,on)=>{on.observations.usableCoreFrames=5;},'INVALID_COUNTS');
  failure((_,on)=>{on.arm='off';},'WRONG_ARM');
});

test('T22 requires no OFF anatomy work and a non-vacuous ON window', () => {
  failure((off)=>{off.observations.anatomyAllocations=1;},'OFF_ACTIVITY');
  failure((_,on)=>{on.observations.anatomyDraws=0;},'ON_INACTIVE');
});

test('T22 rejects camera/scene resource residue instead of accepting timing alone', () => {
  failure((_,on)=>{on.observations.cameraTracksOpened=1;},'CLEANUP');
  failure((_,on)=>{on.observations.anatomyLiveResourcesAfterStop=1;},'CLEANUP');
  failure((off)=>{off.observations.startAvailable=false;},'CLEANUP');
});
