import test from 'node:test';
import assert from 'node:assert/strict';
import { createDefaultSettings, validateSettings } from '../src/settings/settings-schema.mjs';
import { PrecisionEngine } from '../src/precision/precision-engine.mjs';
import { planTrackTuning } from '../src/tracking/camera-acquisition.mjs';
import { ExposureAdapter } from '../src/tracking/exposure-adapter.mjs';
import { assessImageQuality } from '../src/precision/image-quality.mjs';
import { adaptiveToneMap, enhanceFrame, EnhancementTrial } from '../src/precision/image-enhance.mjs';
import { AdaptiveController } from '../src/tracking/adaptive-controller.mjs';

test('a new installation enables maximum enhancement and ideal 1080p without changing explicit saved preferences', () => {
  const settings = createDefaultSettings();
  assert.equal(settings.tracking.precisionMode, 'maximum');
  assert.equal(settings.camera.resolution, '1080p');
  assert.equal(settings.tracking.autoFallback, true);
  assert.equal(settings.tracking.smoothing, 'medium');
  const saved = validateSettings({ ...settings, tracking: { ...settings.tracking, precisionMode: 'adaptive' }, camera: { ...settings.camera, resolution: '480p' } });
  assert.equal(saved.tracking.precisionMode, 'adaptive');
  assert.equal(saved.camera.resolution, '480p');
});

test('maximum lighting tries a bounded enhancement promptly even before the first detected pose', () => {
  const engine = new PrecisionEngine('maximum');
  engine.noteImageQuality({ level: 'poor', meanLuma: 28, contrast: 20, issues: [] });
  const arms = [];
  for (let i = 0; i < 12; i++) {
    arms.push(engine.enhancementArm);
    engine.validate(null, i * 33, 0.55, 16 / 9, 18);
  }
  assert.ok(arms.some(arm => arm !== 'none'), 'a dark acquisition must not wait indefinitely for a pose before testing enhancement');
  assert.equal(engine.judge({ timeMs: 400 }).usable, false, 'enhancement cannot invent a measurement');
});

test('camera tuning requests its widest supported field of view', () => {
  const plan = planTrackTuning({ zoom: { min: 1, max: 4, step: 0.1 } }, 'maximum');
  assert.deepEqual(plan.find(item => item.control === 'zoom')?.constraint, { advanced: [{ zoom: 1 }] });
});

const pixels = value => new Uint8ClampedArray(Array.from({ length: 16 * 16 }, () => [value, value, value, 173]).flat());

test('tone adaptation follows dark/bright subject lighting and preserves geometry and alpha', () => {
  const dark = pixels(30), bright = pixels(220), neutral = pixels(130);
  adaptiveToneMap(dark, { meanLuma: 30, contrast: 30 });
  adaptiveToneMap(bright, { meanLuma: 220, contrast: 30 });
  adaptiveToneMap(neutral, { meanLuma: 130, contrast: 30 });
  assert.ok(dark[0] > 60 && dark[0] < 150);
  assert.ok(bright[0] < 220 && bright[0] > 150);
  assert.deepEqual(neutral, pixels(130), 'good illumination takes the identity path');
  for (let p = 3; p < dark.length; p += 4) assert.equal(dark[p], 173);
  const backlit = pixels(40);
  adaptiveToneMap(backlit, { meanLuma: 180, subjectLuma: 40, contrast: 40 });
  assert.ok(backlit[0] > 70, 'a bright background must not mask the dark subject');
  const original = pixels(28), copy = original.slice();
  enhanceFrame(copy, 16, 16, 'adaptive+clahe', 28, { contrast: 16 });
  assert.deepEqual(original, pixels(28), 'caller-owned source is not modified when enhancing its dedicated copy');
  assert.equal(copy.length, original.length);
  for (let p = 3; p < copy.length; p += 4) assert.equal(copy[p], original[p]);
});

test('subject metering isolates body region from a bright background', () => {
  const data = pixels(220);
  for (let y = 4; y < 12; y++) for (let x = 4; x < 12; x++) {
    const i = 4 * (y * 16 + x); data[i] = data[i + 1] = data[i + 2] = 35;
  }
  const quality = assessImageQuality(data, 16, 16, { subjectBox: { left: .25, right: .75, top: .25, bottom: .75 } });
  assert.ok(Math.abs(quality.subjectLuma - 35) < .01);
  assert.ok(quality.meanLuma > 170);
  assert.ok(quality.backlightRatio > 6);
});

test('a sudden lighting change restarts the short comparison; normal light removes enhancement', () => {
  const engine = new PrecisionEngine('maximum');
  engine.noteImageQuality({ level: 'poor', meanLuma: 25, contrast: 20, issues: [] });
  for (let i = 0; i < 8; i++) engine.validate(null, i * 33, .55, 1, 20);
  assert.equal(engine.enhancementArm, 'adaptive');
  engine.noteImageQuality({ level: 'poor', meanLuma: 65, contrast: 20, issues: [] });
  assert.equal(engine.enhancementArm, 'none', 'new scene gets a fresh unprocessed baseline');
  for (let i = 0; i < 8; i++) engine.validate(null, 300 + i * 33, .55, 1, 20);
  assert.equal(engine.enhancementArm, 'adaptive');
  engine.noteImageQuality({ level: 'good', meanLuma: 130, contrast: 40, issues: [] });
  assert.equal(engine.enhancementArm, 'none');
});

test('responsive comparison accepts stable recovered observations but not noise or an empty room', () => {
  const run = candidate => {
    const t = new EnhancementTrial({ arms: ['none', 'adaptive'], framesPerArm: 8, allowRecovery: true });
    for (let i = 0; i < 8; i++) t.record({ meanConfidence: 0, validFraction: 0, jitterPx: null, latencyMs: 18 });
    for (let i = 0; i < 8; i++) t.record(candidate);
    return t.decision;
  };
  assert.equal(run({ meanConfidence: .9, validFraction: 1, jitterPx: 2, latencyMs: 20 }).arm, 'adaptive');
  assert.equal(run({ meanConfidence: .9, validFraction: 1, jitterPx: 90, latencyMs: 20 }).arm, 'none');
  assert.equal(run({ meanConfidence: .9, validFraction: 1, jitterPx: 2, latencyMs: 1000 }).arm, 'none', 'recovery must fit the latency budget');
  assert.equal(run(null).arm, 'none');
});

function fakeTrack({ reject = false, step = .25 } = {}) {
  let current = { width: { ideal: 1920 }, height: { ideal: 1080 }, advanced: [{ focusMode: 'continuous' }] };
  let actual = 0;
  const calls = [];
  return {
    calls, readyState: 'live',
    getCapabilities: () => ({ exposureMode: ['continuous'], exposureCompensation: { min: -2, max: 2, step } }),
    getSettings: () => ({ exposureCompensation: actual }),
    getConstraints: () => current,
    applyConstraints: async c => { calls.push(c); if (reject) throw new Error('unsupported'); current = c; actual = c.advanced.at(-1).exposureCompensation; },
  };
}

test('exposure assistance is throttled, bounded and preserves negotiated camera constraints', async () => {
  const track = fakeTrack();
  const adapter = new ExposureAdapter(); adapter.attach(track);
  await adapter.update({ meanLuma: 20 }, 0);
  await adapter.update({ meanLuma: 20 }, 100);
  assert.equal(track.calls.length, 1);
  for (let t = 1200; t < 12000; t += 1200) await adapter.update({ meanLuma: 20 }, t);
  assert.equal(adapter.current, 1.25);
  for (const c of track.calls) {
    assert.deepEqual(c.width, { ideal: 1920 }); assert.deepEqual(c.height, { ideal: 1080 });
    assert.deepEqual(c.advanced[0], { focusMode: 'continuous' });
    assert.equal(c.advanced.filter(x => 'exposureCompensation' in x).length, 1);
  }
  await adapter.update({ meanLuma: 140 }, 12000);
  assert.equal(adapter.current, 1);
  adapter.reset();
  const before = track.calls.length;
  await adapter.update({ meanLuma: 20 }, 14000);
  assert.equal(track.calls.length, before);
});

test('missing/rejected exposure support never blocks inference or repeatedly retries', async () => {
  const unavailable = new ExposureAdapter(); unavailable.attach({});
  assert.equal(await unavailable.update({ meanLuma: 20 }, 0), 'unavailable');
  const track = fakeTrack({ reject: true }); const adapter = new ExposureAdapter(); adapter.attach(track);
  assert.equal(await adapter.update({ meanLuma: 20 }, 0), 'unsupported');
  await adapter.update({ meanLuma: 20 }, 2000);
  assert.equal(track.calls.length, 1);
  const coarse = fakeTrack({ step: 2 }); const bounded = new ExposureAdapter(); bounded.attach(coarse);
  await bounded.update({ meanLuma: 20 }, 0);
  assert.equal(coarse.calls.length, 0, 'no unsupported fractional camera step');
});

test('half-stop and one-stop camera controls both adapt and return to baseline', async () => {
  for (const step of [.5, 1]) {
    const track = fakeTrack({ step }); const adapter = new ExposureAdapter(); adapter.attach(track);
    await adapter.update({ meanLuma: 20 }, 0);
    assert.equal(adapter.current, step);
    await adapter.update({ meanLuma: 140 }, 1200);
    assert.equal(adapter.current, 0, 'supported discrete step must not get stuck');
    await adapter.update({ meanLuma: 230 }, 2400);
    assert.equal(adapter.current, -step);
    await adapter.update({ meanLuma: 140 }, 3600);
    assert.equal(adapter.current, 0);
  }
});

test('exposure revisions identify real changes without crossing camera generations', async () => {
  const track = fakeTrack(); const adapter = new ExposureAdapter(); adapter.attach(track);
  assert.equal(adapter.revision, 0);
  await adapter.update({ meanLuma: 20 }, 0);
  assert.equal(adapter.revision, 1);
  await adapter.update({ meanLuma: 20 }, 100);
  assert.equal(adapter.revision, 1, 'throttled calls do not invalidate a comparison');
  let release;
  track.applyConstraints = () => new Promise(resolve => { release = resolve; });
  const pending = adapter.update({ meanLuma: 20 }, 1400);
  adapter.attach(fakeTrack());
  release(); await pending;
  assert.equal(adapter.revision, 1, 'retired camera cannot invalidate the new comparison');
  assert.equal(adapter.current, 0);
});

test('reacquisition without a measured baseline latency is never adopted', () => {
  const trial = new EnhancementTrial({ arms: ['none', 'adaptive'], framesPerArm: 8, allowRecovery: true });
  for (let i = 0; i < 8; i++) trial.record(null);
  for (let i = 0; i < 8; i++) trial.record({ meanConfidence: .9, validFraction: 1, jitterPx: 1, latencyMs: 1000 });
  assert.equal(trial.decision.arm, 'none');
});

test('periodic lighting trials leave enough settled observations for a slow device to fall back', () => {
  const engine = new PrecisionEngine('maximum');
  engine.noteImageQuality({ level: 'poor', meanLuma: 30, contrast: 20, issues: [] });
  const controller = new AdaptiveController(engine.profile.controller);
  let priorTesting = engine.enhancementState === 'testing', settled = 0, fallback = false;
  for (let i = 0; i < 300; i++) { // one minute at 5 fps
    engine.validate(null, i * 200, .55, 1, 200);
    const testing = engine.enhancementState === 'testing';
    if (priorTesting && !testing) { settled = 0; controller.configure(); }
    else if (!testing) {
      settled++;
      fallback ||= controller.evaluate({ avgLatencyMs: 200, inferenceFps: 5, latencySamples: settled, latencyWindow: 30 }, i * 200).shouldFallback;
    }
    priorTesting = testing;
  }
  assert.equal(fallback, true, 'lighting retries must not starve sustained slow-pipeline detection');
});
