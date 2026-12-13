// Regression tests for defects found in review of the precision engine.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { offlineSessionFrames } from '../src/sessions/offline-analysis.mjs';
import { exportToCSV } from '../src/sessions/export-helpers.mjs';
import { tuneTrack } from '../src/tracking/camera-acquisition.mjs';
import { AdaptiveController } from '../src/tracking/adaptive-controller.mjs';
import { MediaPipeRunner } from '../src/tracking/mediapipe-runner.mjs';
import { WorldPoseFilter } from '../src/filters/world-pose-filter.mjs';
import { MeasurementGate, frameAngleSource } from '../src/precision/measurement-gate.mjs';
import { LandmarkValidator, UPPER_CORE_LANDMARKS } from '../src/precision/landmark-validity.mjs';
import { PrecisionEngine } from '../src/precision/precision-engine.mjs';
import { CalibrationCheck } from '../src/precision/calibration-check.mjs';
import { EnhancementTrial } from '../src/precision/image-enhance.mjs';
import { PRECISION_MODES, resolvePrecisionProfile } from '../src/precision/precision-modes.mjs';
import { SingleLegBalanceExercise } from '../src/exercises/balance-exercise.mjs';
import { createObservation } from '../src/anatomy/observation.mjs';
import { ConfidencePoseFilter } from '../bench/confidence-filter.mjs';
import { runSuite, CONDITIONS, PIPELINES } from '../bench/precision-validation.mjs';
import { generateSquatSequence } from '../bench/synthetic-pose.mjs';

const frontal = generateSquatSequence({ reps: 2, seed: 5, yawDeg: 90 }).frames;
const sideOn = generateSquatSequence({ reps: 2, seed: 5 }).frames;
const sure = lm => lm.map(p => ({ ...p, visibility: 0.95, presence: 0.95 }));

// --- Recorded sessions ---------------------------------------------------------------

test('a rejected frame does not leak into the offline-smoothed angles of its neighbours', () => {
  const frames = Array.from({ length: 60 }, (_, i) => ({
    timeMs: i * 33, angles: { leftKnee: 170 }, rawAngles: { leftKnee: i >= 28 && i < 32 ? 20 : 170 },
    ...(i >= 28 && i < 32 ? { rejected: 1 } : {}),
  }));
  const { frames: out } = offlineSessionFrames(frames);
  for (const i of [24, 26, 27, 32, 33, 35]) assert.ok(Math.abs(out[i].angles.leftKnee - 170) < 0.5, `frame ${i}: ${out[i].angles.leftKnee}`);
  for (const i of [28, 29, 30, 31]) assert.equal(out[i].angles.leftKnee, null, 'a rejected frame reports no smoothed angle');
  assert.equal(out[29].liveAngles.leftKnee, 170);
});

test('frame CSV export marks rejected frames; older recordings read as accepted', () => {
  const csv = exportToCSV({ frames: [
    { timeMs: 0, angles: { leftKnee: 100 }, reps: 0 },
    { timeMs: 33, angles: { leftKnee: 101 }, reps: 0, rejected: 1 },
  ] }).split('\n');
  const col = csv[0].split(',').indexOf('Rejected');
  assert.ok(col > 0, csv[0]);
  assert.equal(csv[1].split(',')[col], '0');
  assert.equal(csv[2].split(',')[col], '1');
});

// --- Camera --------------------------------------------------------------------------

test('tuning a track keeps the constraints already in force and the controls applied before', async () => {
  const calls = [];
  let current = { width: { ideal: 1280 }, height: { ideal: 720 } };
  const track = {
    getCapabilities: () => ({ focusMode: ['continuous'], exposureMode: ['continuous'], frameRate: { max: 60 } }),
    getConstraints: () => current,
    applyConstraints: async (c) => { calls.push(c); current = c; }, // replaces, as the platform does
  };
  const result = await tuneTrack(track, 'precision');
  assert.deepEqual(result.applied, ['focusMode', 'exposureMode', 'frameRate']);
  for (const c of calls) assert.deepEqual(c.width, { ideal: 1280 });
  assert.deepEqual(current.advanced, [{ focusMode: 'continuous' }, { exposureMode: 'continuous' }]);
  assert.deepEqual(current.frameRate, { ideal: 60 });
  assert.deepEqual(current.height, { ideal: 720 });
});

test('a control the camera rejects is not carried into later requests', async () => {
  let current = {};
  const track = {
    getCapabilities: () => ({ focusMode: ['continuous'], exposureMode: ['continuous'] }),
    getConstraints: () => current,
    applyConstraints: async (c) => { if (c.advanced.some(a => a.focusMode)) throw new Error('no'); current = c; },
  };
  const result = await tuneTrack(track);
  assert.deepEqual(result, { applied: ['exposureMode'], rejected: ['focusMode'] });
  assert.deepEqual(current.advanced, [{ exposureMode: 'continuous' }]);
});

test('a step back up is offered once per session, even if loading the model fails', () => {
  const c = new AdaptiveController({ consecutiveViolationsNeeded: 1, allowUpgrade: true, upgradeEvaluationsNeeded: 2, upgradeCooldownMs: 0 });
  c.autoFallbackEnabled = true;
  c.setCurrentModel('heavy');
  assert.equal(c.evaluate({ avgLatencyMs: 200, inferenceFps: 20 }, 0).shouldFallback, true);
  c.noteSwitch('full', 0);
  c.evaluate({ avgLatencyMs: 60, inferenceFps: 30 }, 500); // the faster model, device still busy
  const fast = { avgLatencyMs: 10, inferenceFps: 30 }; // the device has freed up since
  let offers = 0;
  for (let i = 0; i < 20; i++) if (c.evaluate(fast, 1000 + i).shouldUpgrade) offers++;
  assert.equal(offers, 1, 'no noteSwitch followed (the load failed): the offer is not repeated');
});

function fakeDom() {
  const canvases = [];
  globalThis.document = {
    createElement() {
      const c = { width: 0, height: 0,
        getContext: () => ({ drawImage() {}, getImageData: () => ({ data: new Uint8ClampedArray(4), width: 1, height: 1 }), putImageData() {} }) };
      canvases.push(c);
      return c;
    },
  };
  return canvases;
}

test('the enhanced inference copy respects a fixed input preset and the direct preset', () => {
  const canvases = fakeDom();
  try {
    const video = { videoWidth: 1280, videoHeight: 720 };
    const runner = new MediaPipeRunner({ loadVision: async () => ({}), inferencePreset: 'direct' });
    runner.setEnhancer(() => {});
    assert.equal(runner._getScaledSource(video), video, 'direct input stays the unprocessed video');

    const fixed = new MediaPipeRunner({ loadVision: async () => ({}) });
    fixed.inferencePreset = 'fixed';
    fixed.targetWidth = 320;
    fixed.setEnhancer(() => {});
    const out = fixed._getScaledSource(video);
    assert.equal(out, canvases.at(-1));
    assert.deepEqual([out.width, out.height], [320, 180], 'no larger than the chosen input size');
  } finally {
    delete globalThis.document;
  }
});

// --- Filters -------------------------------------------------------------------------

test('world depth smoothing restarts after depth was unavailable', () => {
  const f = new WorldPoseFilter();
  const at = (z, t) => f.filter([{ x: 0, y: 0, z, visibility: 1, presence: 1 }], t)[0].z;
  for (let i = 0; i < 10; i++) at(1, i * 33);
  assert.equal(at(undefined, 330), undefined);
  assert.equal(at(null, 363), null);
  assert.equal(at(5, 396), 5, 'the first depth after a gap is not smoothed towards the stale value');
});

test('confidence filter: unknown preset names, non-finite confidence, threshold 1 and preset off', () => {
  assert.equal(new ConfidencePoseFilter({ preset: 'constructor' }).config, new ConfidencePoseFilter().config);

  const nan = new ConfidencePoseFilter().filter([{ x: 0.5, y: 0.5, z: 0, visibility: NaN }], 0)[0];
  assert.equal(nan.isReliable, false);

  const strict = new ConfidencePoseFilter({ minVisibility: 1 });
  const loose = new ConfidencePoseFilter({ minVisibility: 0.55 });
  let a, b;
  for (const [t, x] of [[0, 0], [33, 0.02], [66, 0.04], [99, 0.06]]) {
    a = strict.filter([{ x, y: 0.5, z: 0, visibility: 1, presence: 1 }], t)[0];
    b = loose.filter([{ x, y: 0.5, z: 0, visibility: 1, presence: 1 }], t)[0];
  }
  assert.equal(a.x, b.x, 'full confidence is full trust at any threshold');

  const off = new ConfidencePoseFilter({ preset: 'off' });
  off.filter([{ x: 0, y: 0, z: 0, visibility: 1 }], 0);
  const moved = off.filter([{ x: 0.1, y: 0, z: 0, visibility: 1 }], 75)[0];
  assert.equal(moved.x, 0.1);
  assert.equal(moved.isFiltered, false);
});

// --- Landmark integrity --------------------------------------------------------------

test('a non-finite confidence value makes a landmark invalid, not valid', () => {
  const v = new LandmarkValidator();
  const lm = sure(frontal[0].landmarks);
  lm[25] = { ...lm[25], visibility: NaN };
  lm[26] = { ...lm[26], presence: Infinity };
  const r = v.update(lm, 0, 0.55, 16 / 9);
  assert.equal(r.landmarks[25].valid, false);
  assert.equal(r.landmarks[26].valid, false);
});

test('integrity checks run when the far shoulder and hip were never visible (side-on from the start)', () => {
  const v = new LandmarkValidator();
  let checked = 0, flagged = 0;
  sideOn.slice(0, 40).forEach((f, i) => {
    let lm = sure(f.landmarks);
    lm[12] = { ...lm[12], visibility: 0.2 };
    lm[24] = { ...lm[24], visibility: 0.2 };
    if (i === 20) lm = lm.map((p, k) => (k === 27 ? { ...p, x: p.x + 0.4 } : p)); // near ankle teleports
    const r = v.update(lm, i * 33, 0.55, 16 / 9);
    if (r.integrityChecked) checked++;
    if (i === 20 && r.jumps.includes(27)) flagged++;
  });
  assert.equal(checked, 39);
  assert.equal(flagged, 1);
});

test('limb-length limits still catch a gross change across the longest comparable gap (250 ms)', () => {
  const v = new LandmarkValidator();
  const a = sure(frontal[0].landmarks);
  v.update(a, 0, 0.55, 1);
  const knee = a[25], ankle = a[27];
  const b = a.map((p, k) => (k === 27 ? { ...p, x: knee.x + 4.5 * (ankle.x - knee.x), y: knee.y + 4.5 * (ankle.y - knee.y) } : p));
  const r = v.update(b, 250, 0.55, 1);
  assert.equal(r.integrityChecked, true);
  assert.ok(r.limbChanges.includes('leftShank') || r.jumps.includes(27), JSON.stringify([r.limbChanges, r.jumps]));
});

test('the validator reports which landmark set a frame was scored on', () => {
  const v = new LandmarkValidator();
  const lm = sure(sideOn[0].landmarks).map((p, i) => (i >= 11 && i % 2 === 0 ? { ...p, visibility: 0.1 } : p));
  const r = v.update(lm, 0, 0.55, 16 / 9);
  assert.ok(r.scored.length > 0 && r.scored.every(i => i % 2 === 1), 'left side carries the measurement');
});

// --- Gate ----------------------------------------------------------------------------

test('a torso dropout gets its own hold, even after another rejection has lasted', () => {
  const gate = new MeasurementGate(resolvePrecisionProfile('adaptive'));
  const weak = { subjectLost: false, swapped: false, jumps: [], limbChanges: [], coreValidFraction: 1, coreMeanConfidence: 0.1 };
  let v;
  for (let t = 0; t <= 600; t += 33) v = gate.evaluate({ validity: weak, timeMs: t });
  assert.deepEqual([v.sustained, v.lost], [true, false]);
  const torsoGone = { subjectLost: true };
  v = gate.evaluate({ validity: torsoGone, timeMs: 633 });
  assert.equal(v.lost, false, 'one frame without a torso is not the end of the movement');
  v = gate.evaluate({ validity: torsoGone, timeMs: 633 + 200 });
  assert.equal(v.lost, false);
  v = gate.evaluate({ validity: torsoGone, timeMs: 633 + 400 });
  assert.equal(v.lost, true);
  assert.equal(gate.evaluate({ validity: { subjectLost: true, noDetection: true }, timeMs: 2000 }).lost, true);
});

test('the angle label follows the source actually used, including the 2D fallback', () => {
  assert.equal(frameAngleSource({ mode: 'auto', sagittal2DWeight: 0, planarCapable: false, hasWorld: true }), '3d');
  assert.equal(frameAngleSource({ mode: 'auto', sagittal2DWeight: 0, planarCapable: false, hasWorld: false }), '2d');
  assert.equal(frameAngleSource({ mode: '3d', sagittal2DWeight: 0, planarCapable: true, hasWorld: false }), '2d');
  assert.equal(frameAngleSource({ mode: 'auto', sagittal2DWeight: 0.5, planarCapable: true, hasWorld: true }), 'blend');
  assert.equal(frameAngleSource({ mode: 'auto', sagittal2DWeight: 1, planarCapable: true, hasWorld: true }), '2d');
  assert.equal(frameAngleSource({ mode: 'auto', sagittal2DWeight: undefined, planarCapable: true, hasWorld: true }), null);
  assert.equal(frameAngleSource({ mode: '2d', hasWorld: true }), '2d');
});

// --- Engine --------------------------------------------------------------------------

const POOR = { level: 'poor', meanLuma: 40, issues: [{ id: 'underexposed', severity: 'poor', guidance: 'Too dark' }] };
const GOOD = { level: 'good', meanLuma: 120, issues: [] };

test('timed balance: a brief rejection is bridged, a sustained one ends the hold', () => {
  const run = (rejectFromMs, rejectForMs) => {
    const engine = new PrecisionEngine('lowLight');
    const ex = new SingleLegBalanceExercise();
    let state = ex.createState();
    const base = sure(frontal[0].landmarks);
    const trace = [];
    for (let t = 0; t <= 4000; t += 33) {
      const lifted = t >= 500;
      const lm = base.map((p, k) => (k === 28 && lifted ? { ...p, y: p.y - 0.12 } : p));
      engine.noteImageQuality(t >= rejectFromMs && t < rejectFromMs + rejectForMs ? POOR : GOOD);
      engine.validate(lm, t, 0.55, 16 / 9);
      const verdict = engine.judge({ timeMs: t });
      const d = engine.dispatch(verdict, { timed: true });
      if (!d.held) state = ex.update(state, { landmarks: lm, timestampMs: t, trackingQuality: d.lost ? 'lost' : 'good' });
      trace.push({ t, phase: state.phase, hold: state.currentHoldSec, best: state.bestHoldSec, ...d });
    }
    return trace;
  };
  const brief = run(1500, 200);
  assert.ok(brief.filter(f => f.t >= 1500 && f.t < 1700).every(f => f.held && f.rejected));
  assert.equal(brief.at(-1).phase, 'holding');
  assert.ok(brief.at(-1).hold > 3.3);

  const long = run(1500, 1500);
  const during = long.filter(f => f.t >= 1500 && f.t < 3000);
  assert.ok(during.every(f => f.rejected));
  assert.ok(Math.max(...during.map(f => f.best)) <= 1.0, 'no hold time is credited from rejected frames');
  assert.notEqual(long.find(f => f.t >= 2000 && f.t < 3000).phase, 'holding');
  assert.equal(long.find(f => f.t >= 1950).lost, true); // first rejected frame is at 1518 ms
});

test('repetition movements: a brief rejection is held, a sustained one goes back to the exercise', () => {
  const engine = new PrecisionEngine();
  const base = { reasons: ['low-confidence'], excludeFromCounts: true };
  assert.deepEqual(engine.dispatch({ ...base, usable: false, sustained: false, lost: false }), { held: true, lost: false, rejected: true });
  assert.deepEqual(engine.dispatch({ ...base, usable: false, sustained: true, lost: false }), { held: false, lost: false, rejected: true });
  assert.deepEqual(engine.dispatch({ ...base, usable: false, sustained: true, lost: true }), { held: false, lost: true, rejected: true });
  assert.deepEqual(engine.dispatch({ usable: true, reasons: [], sustained: false, lost: false }), { held: false, lost: false, rejected: false });
});

test('free tracking keeps its waist-up alternative whatever sets the movement', () => {
  const engine = new PrecisionEngine();
  engine.setExercise('free', new Set(['shoulder_flexion']));
  assert.equal(engine.validator.coreSets.length, 6);
  engine.setExercise('shoulder_flexion', new Set(['shoulder_flexion']));
  assert.deepEqual(engine.validator.core, UPPER_CORE_LANDMARKS);
  assert.equal(engine.validator.coreSets.length, 3);
  const app = readFileSync(new URL('../src/app.mjs', import.meta.url), 'utf8');
  assert.equal(/precision\.setMovement\(/.test(app), false, 'app.mjs sets the movement through setExercise only');
});

function startTrial(engine) {
  const lm = sure(frontal[0].landmarks);
  engine.noteImageQuality({ level: 'fair', meanLuma: 60, issues: [] });
  for (let i = 0; i < 5; i++) engine.validate(lm, i * 33, 0.55, 16 / 9, 20);
  assert.equal(engine.enhancementState, 'testing');
  return lm;
}

test('an enhancement trial in progress restarts when the light or the movement changes', () => {
  const engine = new PrecisionEngine('lowLight');
  startTrial(engine);
  engine.noteImageQuality({ level: 'fair', meanLuma: 70, issues: [] });
  assert.equal(engine.enhancementState, 'testing', 'a small change keeps the trial');
  engine.noteImageQuality({ level: 'good', meanLuma: 130, issues: [] });
  assert.equal(engine.enhancementState, 'waiting');

  startTrial(engine);
  engine.setMovement({ upperBody: false });
  assert.equal(engine.enhancementState, 'testing', 'the same movement keeps the trial');
  engine.setMovement({ upperBody: true });
  assert.equal(engine.enhancementState, 'waiting');
});

test('an enhancement arm with no jitter evidence is not adopted', () => {
  const trial = new EnhancementTrial({ arms: ['none', 'gamma'], framesPerArm: 3 });
  for (let i = 0; i < 3; i++) trial.record({ meanConfidence: 0.6, validFraction: 1, jitterPx: 1, latencyMs: 10 });
  for (let i = 0; i < 3; i++) trial.record({ meanConfidence: 0.9, validFraction: 1, jitterPx: null, latencyMs: 10 });
  assert.equal(trial.decision.adopted, false);
  assert.deepEqual(trial.decision.evidence.gamma.rejectedBecause, ['jitter not measured']);
});

test('Precision mode describes Heavy as a request, not a promise', () => {
  assert.match(PRECISION_MODES.precision.description, /Auto/);
});

// --- Setup check ---------------------------------------------------------------------

function calSamples(n, edit = () => {}) {
  const base = sure(frontal[0].landmarks);
  return Array.from({ length: n }, (_, i) => {
    const s = { landmarks: base.map(p => ({ ...p })), timeMs: i * 33, width: 1280, height: 720, yawDeg: 90, tilt: { rollDeg: 0, pitchDeg: 0 }, imageQuality: GOOD };
    edit(s, i);
    return s;
  });
}
const calibrate = (samples, options) => {
  const c = new CalibrationCheck(options);
  for (const s of samples) c.add(s);
  const r = c.result();
  return Object.assign(id => r.items.find(i => i.id === id), { ready: r.ready });
};

test('setup check: sideways wander is measured in the same units as vertical wander', () => {
  const wander = dx => calibrate(calSamples(40, (s, i) => { for (const p of s.landmarks) p.x += i % 2 ? dx : -dx; }))('stability').status;
  assert.equal(wander(0.002), 'pass');
  assert.equal(wander(0.006), 'adjust'); // 0.006 of the width is 0.0107 of the height at 16:9
});

test('setup check: a joint outside the picture is not visible', () => {
  const item = calibrate(calSamples(40, (s) => { s.landmarks[27].y = 1.06; s.landmarks[28].y = 1.06; }))('visibility');
  assert.equal(item.status, 'adjust');
  assert.match(item.guidance, /left ankle, right ankle/);
});

test('setup check: frames with nobody tracked count against visibility', () => {
  const r = calibrate(calSamples(40, (s, i) => { if (i % 4) s.landmarks = null; }));
  assert.equal(r('visibility').status, 'adjust');
  assert.equal(r.ready, false);
});

test('setup check: a few tracked frames are not reported as nobody tracked', () => {
  const none = calibrate(calSamples(40, (s) => { s.landmarks = null; }))('visibility').guidance;
  const few = calibrate(calSamples(40, (s, i) => { if (i >= 5) s.landmarks = null; }))('visibility').guidance;
  assert.match(none, /No person tracked/);
  assert.doesNotMatch(few, /No person tracked/);
});

test('setup check: tilt guidance does not claim a direction the sensor cannot give', () => {
  const item = calibrate(calSamples(40, (s) => { s.tilt = { rollDeg: 0, pitchDeg: 25 }; }))('tilt');
  assert.equal(item.status, 'adjust');
  assert.doesNotMatch(item.guidance, /back|forward/);
});

test('setup check: upper-body movements are not asked to show knees and ankles', () => {
  const hideLegs = (s) => { for (const i of [25, 26, 27, 28, 29, 30, 31, 32]) s.landmarks[i].visibility = 0.1; };
  assert.equal(calibrate(calSamples(40, hideLegs))('visibility').status, 'adjust');
  const upper = calibrate(calSamples(40, hideLegs), { upperBody: true })('visibility');
  assert.equal(upper.status, 'pass');
  assert.doesNotMatch(upper.guidance, /ankles/);
});

// --- Fail-closed consumers of unavailable depth ---------------------------------------

test('Anatomy drops an observation whose depth is unavailable instead of reading it as zero', () => {
  const point = z => ({ x: 0.5, y: 0.5, z, visibility: 0.9 });
  const make = z => createObservation({ sessionToken: 1, frameId: 1, timeMs: 0, source: 'body', width: 640, height: 480, quality: 'good', landmarks: { image: [point(z)], world: null } });
  assert.notEqual(make(0.1), null);
  assert.equal(make(null), null);
});

// --- Validation suite ----------------------------------------------------------------

test('validation suite counts expected repetitions from the sequence it ran', () => {
  const conditions = { short: { yawDeg: 0, sequence: { reps: 2 }, degrade: {} } };
  const r = runSuite({ seeds: [1, 2], conditions, pipelines: { base: PIPELINES['existing One Euro (baseline)'] } });
  assert.equal(r.short.base.repsExpected, 4);
  assert.equal(r.short.base.repErrorTotal, 0);
  assert.ok(Object.keys(CONDITIONS).every(k => !/2x noise/.test(k)));
});

// --- App wiring (app.mjs needs a browser, so these read its source) --------------------

test('app wiring: the comparison restarts after the new model is installed and its samples are cleared when it ends', () => {
  const app = readFileSync(new URL('../src/app.mjs', import.meta.url), 'utf8');
  const swap = app.slice(app.indexOf('function switchToFallbackModel'), app.indexOf('// Camera Lifecycle'));
  assert.ok(swap.indexOf('precision.restartEnhancementTrial()') > swap.indexOf('result?.stale'), 'not before the model has loaded');
  assert.equal(swap.split('precision.restartEnhancementTrial()').length, 2);
  assert.match(app, /if \(comparisonEnded\) \{[^}]*perf\.resetInferenceStats\(\);\s*adaptive\.configure\(\);/);
  assert.match(app, /precision\.dispatch\(verdict, \{ timed \}\)/);
});
