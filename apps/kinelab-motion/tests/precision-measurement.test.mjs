import test from 'node:test';
import assert from 'node:assert/strict';
import { LandmarkValidator } from '../src/precision/landmark-validity.mjs';
import { ConfidencePoseFilter } from '../bench/confidence-filter.mjs';
import { MeasurementGate, measurementKind, MEASUREMENT_KINDS } from '../src/precision/measurement-gate.mjs';
import { PRECISION_MODES, resolvePrecisionProfile } from '../src/precision/precision-modes.mjs';
import { CalibrationCheck } from '../src/precision/calibration-check.mjs';
import { AdaptiveController } from '../src/tracking/adaptive-controller.mjs';
import { PoseFilter } from '../src/filters/pose-filter.mjs';
import { generateSquatSequence } from '../bench/synthetic-pose.mjs';

const standing = () => generateSquatSequence({ reps: 0, holdMs: 1000, yawDeg: 90, seed: 3 }).frames;
const clone = lm => lm.map(p => ({ ...p }));

// --- LandmarkValidator -------------------------------------------------------------

test('validator keeps visibility, presence and validity per landmark', () => {
  const v = new LandmarkValidator();
  const lm = clone(standing()[0].landmarks);
  lm[25].visibility = 0.2;
  lm[27].presence = 0.1;
  lm[13] = { x: NaN, y: 0.5 };
  const r = v.update(lm, 0, 0.55);
  assert.equal(r.landmarks.length, 33);
  assert.deepEqual(r.landmarks[25], { visibility: 0.2, presence: 0.99, valid: false, reason: 'occluded' });
  assert.equal(r.landmarks[27].reason, 'low-presence');
  assert.equal(r.landmarks[13].reason, 'missing');
  assert.equal(r.landmarks[11].valid, true);
  assert.equal(r.subjectLost, false);
});

test('validator reports subject loss and measures recovery time', () => {
  const v = new LandmarkValidator();
  const frames = standing();
  v.update(frames[0].landmarks, 0, 0.55);
  assert.equal(v.update(null, 33, 0.55).subjectLost, true);
  assert.equal(v.update(null, 500, 0.55).subjectLost, true);
  const back = v.update(frames[1].landmarks, 833, 0.55);
  assert.equal(back.subjectLost, false);
  assert.equal(back.recoveredAfterMs, 800);
  assert.equal(v.update(frames[2].landmarks, 866, 0.55).recoveredAfterMs, null);
});

test('a left/right swap is detected, ordinary motion is not', () => {
  const v = new LandmarkValidator();
  const frames = standing();
  let swaps = 0;
  for (let i = 0; i < 10; i++) swaps += v.update(frames[i].landmarks, frames[i].timeMs, 0.55).swapped ? 1 : 0;
  assert.equal(swaps, 0);
  const swapped = clone(frames[10].landmarks);
  for (const [l, r] of [[11, 12], [23, 24], [25, 26], [27, 28]]) [swapped[l], swapped[r]] = [swapped[r], swapped[l]];
  assert.equal(v.update(swapped, frames[10].timeMs, 0.55).swapped, true);
});

test('a joint-position jump and an implausible limb-length change are flagged', () => {
  const v = new LandmarkValidator();
  const frames = standing();
  for (let i = 0; i < 5; i++) {
    const r = v.update(frames[i].landmarks, frames[i].timeMs, 0.55);
    assert.deepEqual(r.jumps, []);
    assert.deepEqual(r.limbChanges, []);
  }
  const bad = clone(frames[5].landmarks);
  bad[27].y -= 0.2; // left ankle teleports toward the knee
  const r = v.update(bad, frames[5].timeMs, 0.55);
  assert.ok(r.jumps.includes(27));
  assert.ok(r.limbChanges.includes('leftShank'));
  assert.equal(r.landmarks[27].valid, false);
  assert.equal(r.landmarks[27].reason, 'discontinuity');
});

test('validator never invents depth: a landmark without z stays without z', () => {
  const pf = new PoseFilter();
  const lm = clone(standing()[0].landmarks).map(({ z, ...rest }) => rest);
  const out = pf.filter(lm, 0);
  assert.ok(out.every(p => p.z === null || p.z === undefined));
  const cf = new ConfidencePoseFilter({ kind: 'kalman' });
  assert.ok(cf.filter(lm, 0).every(p => p.z === null || p.z === undefined));
});

// --- ConfidencePoseFilter ----------------------------------------------------------

for (const kind of ['oneEuro', 'kalman']) {
  test(`${kind} confidence filter keeps raw input intact and reduces standing jitter`, () => {
    const frames = standing();
    const f = new ConfidencePoseFilter({ kind });
    const rawCopy = JSON.stringify(frames[5].landmarks);
    let rawJ = 0, filtJ = 0, prevRaw = null, prevFilt = null;
    for (const fr of frames) {
      const out = f.filter(fr.landmarks, fr.timeMs);
      assert.equal(out.length, 33);
      if (prevRaw !== null) {
        rawJ += Math.abs(fr.landmarks[25].y - prevRaw);
        filtJ += Math.abs(out[25].y - prevFilt);
      }
      prevRaw = fr.landmarks[25].y;
      prevFilt = out[25].y;
    }
    assert.equal(JSON.stringify(frames[5].landmarks), rawCopy);
    assert.ok(filtJ < rawJ * 0.7, `${filtJ} vs ${rawJ}`);
  });

  test(`${kind} confidence filter trusts low-confidence samples less`, () => {
    const run = (conf) => {
      const f = new ConfidencePoseFilter({ kind, minVisibility: 0.3 });
      let out;
      for (let i = 0; i < 30; i++) {
        const lm = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 0.99, presence: 0.99 }));
        if (i === 29) lm[0] = { x: 0.52, y: 0.5, z: 0, visibility: conf, presence: conf };
        out = f.filter(lm, i * 33);
      }
      return out[0].x - 0.5;
    };
    assert.ok(run(0.35) < run(0.99), 'an uncertain outlying sample moves the estimate less');
  });
}

test('confidence filter marks unreliable landmarks and resets on a missing pose', () => {
  const f = new ConfidencePoseFilter();
  const lm = clone(standing()[0].landmarks);
  lm[25].visibility = 0.1;
  const out = f.filter(lm, 0);
  assert.equal(out[25].isReliable, false);
  assert.equal(out[25].isFiltered, false);
  assert.equal(out[11].isReliable, true);
  assert.equal(f.filter(null, 33), null);
  assert.throws(() => new ConfidencePoseFilter({ kind: 'nope' }), /Unknown filter kind/);
});

// --- Measurement gate --------------------------------------------------------------

test('measurement kinds separate planar 2D from monocular 3D estimates', () => {
  assert.equal(measurementKind('2d'), MEASUREMENT_KINDS.planar2d);
  assert.equal(measurementKind('3d'), MEASUREMENT_KINDS.monocular3d);
  assert.equal(measurementKind('blend'), MEASUREMENT_KINDS.blended);
  assert.equal(measurementKind(null), null);
  assert.match(MEASUREMENT_KINDS.monocular3d.label, /estimat/i);
  assert.match(MEASUREMENT_KINDS.planar2d.label, /2D/);
  assert.doesNotMatch(MEASUREMENT_KINDS.planar2d.label, /3D/);
});

const okValidity = (over = {}) => ({ subjectLost: false, swapped: false, jumps: [], limbChanges: [], coreValidFraction: 1, coreMeanConfidence: 0.9, ...over });

test('gate accepts clean frames and rejects each failure with a reason', () => {
  const g = new MeasurementGate(resolvePrecisionProfile('adaptive'));
  assert.deepEqual(g.evaluate({ validity: okValidity(), timeMs: 0 }), { usable: true, reasons: [], excludeFromCounts: false, sustained: false, lost: false });
  const reason = (v, extra = {}) => g.evaluate({ validity: okValidity(v), timeMs: 0, ...extra }).reasons;
  assert.deepEqual(reason({ subjectLost: true }), ['subject-lost']);
  assert.deepEqual(reason({ swapped: true }), ['left-right-swap']);
  assert.deepEqual(reason({ jumps: [27] }), ['position-jump']);
  assert.deepEqual(reason({ limbChanges: ['leftShank'] }), ['limb-length']);
  assert.deepEqual(reason({ coreMeanConfidence: 0.3 }), ['low-confidence']);
  assert.deepEqual(reason({ coreValidFraction: 0.4 }), ['landmarks-missing']);
});

test('low light mode applies stricter confidence and image-quality checks', () => {
  const v = okValidity({ coreMeanConfidence: 0.62 });
  const adaptive = new MeasurementGate(resolvePrecisionProfile('adaptive'));
  const low = new MeasurementGate(resolvePrecisionProfile('lowLight'));
  assert.equal(adaptive.evaluate({ validity: v, timeMs: 0 }).usable, true);
  assert.equal(low.evaluate({ validity: v, timeMs: 0 }).usable, false);
  const poor = { level: 'poor', issues: [{ code: 'underexposed', severity: 'poor' }] };
  assert.equal(adaptive.evaluate({ validity: okValidity(), imageQuality: poor, timeMs: 0 }).usable, true);
  assert.deepEqual(low.evaluate({ validity: okValidity(), imageQuality: poor, timeMs: 0 }).reasons, ['image-quality']);
});

test('a brief glitch is held; a sustained one is flagged; only a missing person is lost', () => {
  const g = new MeasurementGate(resolvePrecisionProfile('adaptive'));
  g.evaluate({ validity: okValidity(), timeMs: 0 });
  const first = g.evaluate({ validity: okValidity({ jumps: [27] }), timeMs: 33 });
  assert.equal(first.excludeFromCounts, true);
  assert.equal(first.lost, false);
  const later = g.evaluate({ validity: okValidity({ jumps: [27] }), timeMs: 33 + 600 });
  assert.deepEqual([later.sustained, later.lost], [true, false]);
  assert.equal(g.evaluate({ validity: okValidity(), timeMs: 700 }).usable, true);
  // Torso out of view: held first, lost once it outlasts the hold. No detection at all: lost at once.
  const dip = g.evaluate({ validity: okValidity({ subjectLost: true }), timeMs: 800 });
  assert.deepEqual([dip.usable, dip.lost], [false, false]);
  assert.equal(g.evaluate({ validity: okValidity({ subjectLost: true }), timeMs: 1300 }).lost, true);
  const g2 = new MeasurementGate(resolvePrecisionProfile('adaptive'));
  assert.equal(g2.evaluate({ validity: okValidity({ subjectLost: true, noDetection: true }), timeMs: 0 }).lost, true);
  assert.equal(g2.evaluate({ validity: null, timeMs: 33 }).lost, true);
});

test('gate reports availability and rejected-frame rate with per-reason counts', () => {
  const g = new MeasurementGate(resolvePrecisionProfile('adaptive'));
  for (let i = 0; i < 8; i++) g.evaluate({ validity: okValidity(), timeMs: i * 33 });
  g.evaluate({ validity: okValidity({ swapped: true }), timeMs: 300 });
  g.evaluate({ validity: okValidity({ subjectLost: true }), timeMs: 333 });
  const s = g.summary();
  assert.equal(s.frames, 10);
  assert.equal(s.availability, 0.8);
  assert.equal(s.rejectedRate, 0.2);
  assert.deepEqual(s.reasons, { 'left-right-swap': 1, 'subject-lost': 1 });
  g.reset();
  assert.equal(g.summary().availability, null);
});

// --- Precision modes ---------------------------------------------------------------

test('four precision modes exist with the documented differences', () => {
  assert.deepEqual(Object.keys(PRECISION_MODES), ['maximum', 'adaptive', 'precision', 'lowLight']);
  const a = resolvePrecisionProfile('adaptive'), p = resolvePrecisionProfile('precision'), l = resolvePrecisionProfile('lowLight');
  assert.equal(resolvePrecisionProfile('bogus'), a);
  assert.equal(p.preferredModel, 'heavy');
  // The default mode does not ask for a model, so Auto starts on Full, the one with a tested range.
  assert.equal(PRECISION_MODES.maximum.preferredModel, null);
  assert.ok(p.controller.highLatencyThresholdMs > a.controller.highLatencyThresholdMs);
  assert.ok(p.minSubjectPx > a.minSubjectPx);
  assert.equal(a.enhancement, false);
  assert.equal(p.enhancement, false);
  assert.equal(l.enhancement, true);
  assert.ok(l.gate.minCoreConfidence > a.gate.minCoreConfidence);
  assert.ok(Object.isFrozen(PRECISION_MODES) && Object.isFrozen(p.gate));
});

// --- Adaptive model selection with hysteresis --------------------------------------

const full = { latencySamples: 30, latencyWindow: 30 };

test('default controller behaviour is unchanged: one-shot fallback, never an upgrade', () => {
  const c = new AdaptiveController();
  c.setCurrentModel('full');
  for (let i = 0; i < 2000; i++) {
    const r = c.evaluate({ ...full, avgLatencyMs: 10, inferenceFps: 30 });
    assert.equal(r.shouldFallback, false);
    assert.ok(!r.shouldUpgrade);
  }
});

test('with upgrades enabled, sustained headroom steps back up once, after a cooldown', () => {
  const c = new AdaptiveController({ allowUpgrade: true, upgradeEvaluationsNeeded: 50, upgradeCooldownMs: 5000 });
  c.setCurrentModel('heavy');
  let r;
  for (let i = 0; i < 4; i++) r = c.evaluate({ ...full, avgLatencyMs: 200, inferenceFps: 5 }, 1000);
  assert.equal(r.shouldFallback, true);
  c.noteSwitch('full', 1000);
  // Right after the step-down the device is still loaded: Full runs at 60 ms.
  r = c.evaluate({ ...full, avgLatencyMs: 60, inferenceFps: 16 }, 1500);
  // Headroom inside the cooldown does nothing.
  for (let i = 0; i < 60; i++) r = c.evaluate({ ...full, avgLatencyMs: 20, inferenceFps: 30 }, 2000 + i);
  assert.ok(!r.shouldUpgrade);
  // After the cooldown the streak must be rebuilt in full.
  let upgrades = 0;
  for (let i = 0; i < 60; i++) {
    r = c.evaluate({ ...full, avgLatencyMs: 20, inferenceFps: 30 }, 7000 + i);
    if (r.shouldUpgrade) { upgrades++; assert.equal(r.nextModel, 'heavy'); c.noteSwitch('heavy', 7000 + i); }
  }
  assert.equal(upgrades, 1);
  // A second fallback after an upgrade pins the faster model: no flapping.
  for (let i = 0; i < 4; i++) r = c.evaluate({ ...full, avgLatencyMs: 200, inferenceFps: 5 }, 20000);
  assert.equal(r.shouldFallback, true);
  c.noteSwitch('full', 20000);
  c.evaluate({ ...full, avgLatencyMs: 60, inferenceFps: 16 }, 20500);
  for (let i = 0; i < 500; i++) r = c.evaluate({ ...full, avgLatencyMs: 20, inferenceFps: 30 }, 40000 + i);
  assert.ok(!r.shouldUpgrade);
});

test('headroom that is interrupted does not accumulate toward an upgrade', () => {
  const c = new AdaptiveController({ allowUpgrade: true, upgradeEvaluationsNeeded: 50, upgradeCooldownMs: 0 });
  c.setCurrentModel('heavy');
  for (let i = 0; i < 4; i++) c.evaluate({ ...full, avgLatencyMs: 200, inferenceFps: 5 }, 0);
  c.noteSwitch('full', 0);
  let upgraded = false;
  for (let i = 0; i < 400; i++) {
    const slow = i % 40 === 39; // a slow evaluation before every streak completes
    const r = c.evaluate({ ...full, avgLatencyMs: slow ? 90 : 20, inferenceFps: 30 }, 10 + i);
    upgraded ||= Boolean(r.shouldUpgrade);
  }
  assert.equal(upgraded, false);
});

test('a device that is simply too slow for the heavier model is never sent back to it', () => {
  const c = new AdaptiveController({ allowUpgrade: true, upgradeEvaluationsNeeded: 50, upgradeCooldownMs: 0 });
  c.setCurrentModel('heavy');
  for (let i = 0; i < 4; i++) c.evaluate({ ...full, avgLatencyMs: 120, inferenceFps: 8 }, 0);
  c.noteSwitch('full', 0);
  let upgraded = false;
  // Full is comfortably fast from the start and stays there: the device has not changed.
  for (let i = 0; i < 1000; i++) upgraded ||= Boolean(c.evaluate({ ...full, avgLatencyMs: 45, inferenceFps: 22 }, 10 + i).shouldUpgrade);
  assert.equal(upgraded, false);
  // A fallback caused by frame rate alone leaves no latency to estimate from.
  const f = new AdaptiveController({ allowUpgrade: true, upgradeEvaluationsNeeded: 5, upgradeCooldownMs: 0 });
  f.setCurrentModel('heavy');
  for (let i = 0; i < 4; i++) f.evaluate({ ...full, avgLatencyMs: 50, inferenceFps: 4 }, 0);
  f.noteSwitch('full', 0);
  for (let i = 0; i < 100; i++) upgraded ||= Boolean(f.evaluate({ ...full, avgLatencyMs: 10, inferenceFps: 30 }, 10 + i).shouldUpgrade);
  assert.equal(upgraded, false);
});

// --- Guided calibration ------------------------------------------------------------

function calibrationFrames(mutate = () => {}) {
  return standing().slice(0, 30).map(f => {
    const sample = {
      landmarks: clone(f.landmarks), timeMs: f.timeMs, width: 1280, height: 720,
      yawDeg: 85, tilt: { rollDeg: 1, pitchDeg: 2 }, imageQuality: { level: 'good', issues: [] },
    };
    mutate(sample);
    return sample;
  });
}
function runCalibration(frames, options) {
  const c = new CalibrationCheck(options);
  for (const f of frames) c.add(f);
  return c.result();
}
const item = (r, id) => r.items.find(i => i.id === id);

test('calibration passes a well set-up frontal capture and lists every check', () => {
  const r = runCalibration(calibrationFrames(), { recommendedView: 'front', minSubjectPx: 320 });
  assert.deepEqual(r.items.map(i => i.id), ['visibility', 'distance', 'height', 'tilt', 'plane', 'lighting', 'subjectSize', 'stability']);
  for (const i of r.items) assert.equal(i.status, 'pass', `${i.id}: ${i.guidance}`);
  assert.equal(r.ready, true);
});

test('calibration gives specific corrections for each failed check', () => {
  const far = runCalibration(calibrationFrames(s => { for (const p of s.landmarks) { p.x = 0.5 + (p.x - 0.5) * 0.4; p.y = 0.5 + (p.y - 0.5) * 0.4; } }), { recommendedView: 'front' });
  assert.equal(item(far, 'distance').status, 'adjust');
  assert.match(item(far, 'distance').guidance, /closer/i);
  assert.equal(item(far, 'subjectSize').status, 'adjust');

  const hidden = runCalibration(calibrationFrames(s => { s.landmarks[27].visibility = 0.1; s.landmarks[28].visibility = 0.1; }), { recommendedView: 'front' });
  assert.equal(item(hidden, 'visibility').status, 'adjust');
  assert.match(item(hidden, 'visibility').guidance, /ankle/i);

  const tilted = runCalibration(calibrationFrames(s => { s.tilt = { rollDeg: 9, pitchDeg: 1 }; }), { recommendedView: 'front' });
  assert.match(item(tilted, 'tilt').guidance, /9°/);

  const wrongPlane = runCalibration(calibrationFrames(), { recommendedView: 'side' });
  assert.equal(item(wrongPlane, 'plane').status, 'adjust');
  assert.match(item(wrongPlane, 'plane').guidance, /side/i);

  const dark = runCalibration(calibrationFrames(s => { s.imageQuality = { level: 'poor', issues: [{ code: 'underexposed', severity: 'poor', guidance: 'Too dark — add light' }] }; }), { recommendedView: 'front' });
  assert.equal(item(dark, 'lighting').guidance, 'Too dark — add light');

  let n = 0;
  const shaky = runCalibration(calibrationFrames(s => { const d = (n++ % 2 ? 1 : -1) * 0.02; for (const p of s.landmarks) p.x += d; }), { recommendedView: 'front' });
  assert.equal(item(shaky, 'stability').status, 'adjust');
  assert.equal(shaky.ready, false);
});

test('calibration reports unknown rather than pass when a signal is unavailable', () => {
  const r = runCalibration(calibrationFrames(s => { s.tilt = null; s.imageQuality = null; s.yawDeg = null; }), { recommendedView: 'front' });
  for (const id of ['tilt', 'lighting', 'plane']) assert.equal(item(r, id).status, 'unknown', id);
  assert.equal(r.ready, true); // unknowns do not block, but are shown as not checked
  const empty = new CalibrationCheck().result();
  assert.equal(empty.ready, false);
  assert.equal(item(empty, 'visibility').status, 'adjust');
});

test('setup check reports poor lighting even when nobody is tracked', async () => {
  const { CalibrationCheck } = await import('../src/precision/calibration-check.mjs');
  const check = new CalibrationCheck();
  const dark = { level: 'poor', issues: [{ id: 'underexposed', severity: 'poor', guidance: 'Too dark — add light' }] };
  for (let i = 0; i < 20; i++) check.add({ landmarks: null, timeMs: i * 33, width: 1280, height: 720, imageQuality: dark });
  const { ready, items } = check.result();
  assert.equal(ready, false);
  assert.deepEqual(items.find(i => i.id === 'lighting'), { id: 'lighting', label: 'Lighting', status: 'adjust', guidance: 'Too dark — add light' });
  assert.equal(items.find(i => i.id === 'distance').status, 'unknown');
});

// --- Findings from the independent biomechanics and architecture reviews -------------

const reviewFrames = (await import('../bench/synthetic-pose.mjs')).generateSquatSequence({ reps: 2, seed: 5, yawDeg: 90 }).frames; // frontal: the two sides are apart

test('an unmistakable swap stays flagged until the sides cross back', async () => {
  const { LandmarkValidator } = await import('../src/precision/landmark-validity.mjs');
  const swap = lm => lm.map((p, i) => (i >= 11 && i <= 32 ? lm[i % 2 === 1 ? i + 1 : i - 1] : p));
  const v = new LandmarkValidator();
  const flags = reviewFrames.slice(0, 60).map((f, i) =>
    v.update(i >= 10 && i < 40 ? swap(f.landmarks) : f.landmarks, i * 33, 0.55, 16 / 9).swapped);
  assert.ok(flags.slice(10, 40).every(Boolean), 'every swapped frame is flagged, not just the first');
  assert.ok(flags.slice(41).every(f => !f), 'released once the sides cross back');
  assert.ok(flags.slice(0, 10).every(f => !f));
});

test('a hidden shoulder does not switch the integrity checks off', async () => {
  const { LandmarkValidator } = await import('../src/precision/landmark-validity.mjs');
  const v = new LandmarkValidator();
  let flagged = 0;
  reviewFrames.slice(0, 40).forEach((f, i) => {
    let lm = f.landmarks.map(p => ({ ...p, visibility: 0.95, presence: 0.95 }));
    if (i > 0) lm[12] = { ...lm[12], visibility: 0.4 }; // far shoulder uncertain from the second frame on
    if (i === 20) lm = lm.map((p, k) => (k === 27 ? { ...p, x: p.x + 0.4 } : p)); // near ankle teleports
    const r = v.update(lm, i * 33, 0.55, 16 / 9);
    if (i === 20) { assert.equal(r.integrityChecked, true); flagged = r.jumps.length; }
    if (i === 21) assert.ok(!r.jumps.includes(27), 'the ankle returning to its true place is not a second jump');
  });
  assert.ok(flagged > 0);
});

test('a rejected frame contributes no angle to a repetition', async () => {
  const { sampleFrame } = await import('../src/exercises/rep-analysis.mjs');
  const profile = { joint: 'Knee', pick: 'min' };
  const frame = { angles: { leftKnee: 35, rightKnee: 35 }, landmarks: reviewFrames[0].landmarks, timestampMs: 0 };
  assert.equal(sampleFrame(profile, frame).angle, 35);
  assert.equal(sampleFrame(profile, { ...frame, rejected: true }).angle, null);
});

test('free tracking accepts a seated, waist-up person', async () => {
  const { PrecisionEngine } = await import('../src/precision/precision-engine.mjs');
  const seated = reviewFrames.slice(0, 30).map(f => f.landmarks.map((p, i) => (i >= 25 ? { ...p, visibility: 0.1 } : { ...p, visibility: 0.95, presence: 0.95 })));
  const judge = (engine) => seated.map((lm, i) => { engine.validate(lm, i * 33, 0.55, 16 / 9); return !engine.judge({ timeMs: i * 33 }).reasons.includes('landmarks-missing'); });
  const squat = new PrecisionEngine();
  assert.ok(judge(squat).every(u => !u), 'a leg movement still needs the legs');
  const free = new PrecisionEngine();
  free.setMovement({ free: true });
  assert.ok(judge(free).every(Boolean));
});
