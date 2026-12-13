import test from 'node:test';
import assert from 'node:assert/strict';
import { JointAngleStabilizer } from '../src/precision/joint-angle-stabilizer.mjs';
import { computeFrameAngles } from '../src/biomechanics/frame-angles.mjs';
import { elbowGeometry, runEnhancedAngleValidation } from '../bench/enhanced-angle-validation.mjs';
import { SessionRecorder } from '../src/sessions/session-recorder.mjs';
import { offlineSessionFrames, stripRawAngles } from '../src/sessions/offline-analysis.mjs';
import { exportToCSV, exportToJSON } from '../src/sessions/export-helpers.mjs';

const pose = () => Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, visibility: 0.95, presence: 0.95 }));
const sample = (angle, timeMs, extra = {}) => ({ angles: { rightElbow: angle }, landmarks: pose(), timeMs, ...extra });

test('accepted observations, including zero, are unchanged and input is not mutated', () => {
  const guard = new JointAngleStabilizer();
  const input = sample(0, 0);
  const before = JSON.stringify(input);
  const output = guard.update(input);
  assert.equal(output.angles.rightElbow, 0);
  assert.deepEqual(output.observedKeys, ['rightElbow']);
  assert.deepEqual(output.rejectedKeys, []);
  assert.equal(JSON.stringify(input), before);
});

test('reported 93 degree / 33 ms elbow spike becomes unavailable, and next good frame recovers', () => {
  const guard = new JointAngleStabilizer();
  guard.update(sample(147.5, 0));
  const spike = guard.update(sample(54.2, 33));
  assert.equal(spike.angles.rightElbow, null);
  assert.equal(spike.reasons.rightElbow, 'angle-innovation');
  assert.deepEqual(spike.rejectedKeys, ['rightElbow']);
  assert.ok(!spike.observedKeys.includes('rightElbow'));
  assert.equal(guard.update(sample(146, 66)).angles.rightElbow, 146);
});

test('reported smaller 44 degree / 32 ms spike is also rejected without affecting the other elbow', () => {
  const guard = new JointAngleStabilizer();
  guard.update(sample(147.1, 0, { angles: { leftElbow: 100, rightElbow: 147.1 } }));
  const result = guard.update(sample(103.4, 32, { angles: { leftElbow: 102, rightElbow: 103.4 } }));
  assert.equal(result.angles.rightElbow, null);
  assert.equal(result.angles.leftElbow, 102);
  assert.deepEqual(result.observedKeys, ['leftElbow']);
});

test('known slow ROM retains every measured sample and its peak without another smoothing delay', () => {
  const guard = new JointAngleStabilizer();
  for (let i = 0; i < 180; i++) {
    const angle = 95 + 60 * Math.sin(i * Math.PI / 90);
    assert.equal(guard.update(sample(angle, i * 1000 / 30)).angles.rightElbow, angle);
  }
});

test('all endpoints need adequate visibility and presence; invalid confidence is never treated as observed', () => {
  for (const endpoint of [12, 14, 16]) {
    for (const [field, value] of [['visibility', 0.2], ['presence', 0.2], ['visibility', NaN], ['presence', null]]) {
      const landmarks = pose(); landmarks[endpoint][field] = value;
      const result = new JointAngleStabilizer().update(sample(90, 0, { landmarks }));
      assert.equal(result.angles.rightElbow, null, `${endpoint}/${field}/${value}`);
      assert.equal(result.reasons.rightElbow, 'landmark-unavailable');
    }
  }
});

test('optional absent SDK presence is supported, but a caller threshold is honored', () => {
  const landmarks = pose();
  for (const p of landmarks) { delete p.presence; p.visibility = 0.7; }
  assert.equal(new JointAngleStabilizer().update(sample(90, 0, { landmarks })).angles.rightElbow, 90);
  assert.equal(new JointAngleStabilizer().update(sample(90, 0, { landmarks, threshold: 0.8 })).angles.rightElbow, null);
});

test('out-of-frame endpoints are unavailable even if an estimated 3D angle exists', () => {
  for (const [field, value] of [['x', -0.01], ['x', 1.01], ['y', -0.01], ['y', 1.01], ['x', Infinity]]) {
    const landmarks = pose(); landmarks[16][field] = value;
    assert.equal(new JointAngleStabilizer().update(sample(90, 0, { landmarks, sources: { rightElbow: '3d' } })).angles.rightElbow, null);
  }
});

test('held/predicted display points and absent pose cannot enter observed measurements', () => {
  for (const flag of ['isHeld', 'isPredicted', 'displayOnly', 'isStale']) {
    const landmarks = pose(); landmarks[16][flag] = true;
    assert.equal(new JointAngleStabilizer().update(sample(90, 0, { landmarks })).angles.rightElbow, null);
  }
  assert.equal(new JointAngleStabilizer().update(sample(90, 0, { landmarks: null })).angles.rightElbow, null);
});

test('raw validator invalidity only suppresses the affected angle chains', () => {
  const validity = { landmarks: Array.from({ length: 33 }, () => ({ valid: true })), jumps: [16], limbChanges: [] };
  validity.landmarks[16].valid = false;
  const result = new JointAngleStabilizer().update(sample(90, 0, { angles: { rightElbow: 90, leftElbow: 100 }, validity }));
  assert.equal(result.angles.rightElbow, null);
  assert.equal(result.angles.leftElbow, 100);
  assert.equal(result.reasons.rightElbow, 'landmark-integrity');
});

test('limb-length integrity events apply to the matching segment, not an unrelated joint', () => {
  const result = new JointAngleStabilizer().update(sample(90, 0, {
    angles: { rightElbow: 90, rightKnee: 120 }, validity: { limbChanges: ['rightForearm'] },
  }));
  assert.equal(result.angles.rightElbow, null);
  assert.equal(result.angles.rightKnee, 120);
});

test('subject loss or swapped labels suppress observations despite apparently confident coordinates', () => {
  for (const validity of [{ subjectLost: true }, { swapped: true }]) {
    assert.equal(new JointAngleStabilizer().update(sample(90, 0, { validity })).angles.rightElbow, null);
  }
});

test('a sustained new pose reacquires after three consistent actual observations, without inventing a transition', () => {
  const guard = new JointAngleStabilizer();
  guard.update(sample(150, 0));
  assert.equal(guard.update(sample(50, 33)).angles.rightElbow, null);
  assert.equal(guard.update(sample(51, 66)).angles.rightElbow, null);
  assert.equal(guard.update(sample(49, 99)).angles.rightElbow, 49);
});

test('an unavailable sample breaks a pending reacquisition streak', () => {
  const guard = new JointAngleStabilizer();
  guard.update(sample(170, 0));
  guard.update(sample(30, 20));
  guard.update(sample(31, 40));
  guard.update(sample(null, 60));
  assert.equal(guard.update(sample(32, 80)).angles.rightElbow, null);
  assert.equal(guard.update(sample(31, 100)).angles.rightElbow, null);
  assert.equal(guard.update(sample(30, 120)).angles.rightElbow, 30);
});

test('a long observation gap resets stale reference instead of clamping the reacquired pose', () => {
  const guard = new JointAngleStabilizer();
  guard.update(sample(150, 0));
  guard.update(sample(null, 100));
  assert.equal(guard.update(sample(35, 300)).angles.rightElbow, 35);
});

test('measurement-source changes clear the previous angle reference', () => {
  const guard = new JointAngleStabilizer();
  guard.update(sample(150, 0, { sources: { rightElbow: '2d' } }));
  assert.equal(guard.update(sample(50, 33, { sources: { rightElbow: '3d' } })).angles.rightElbow, 50);
  assert.equal(guard.update(sample(100, 66, { sources: { rightElbow: 'blend' } })).angles.rightElbow, 100);
});

test('duplicate and backwards source times are not fresh measurements; restarted clock recovers', () => {
  const guard = new JointAngleStabilizer();
  guard.update(sample(150, 100));
  assert.equal(guard.update(sample(151, 100)).angles.rightElbow, null);
  assert.equal(guard.update(sample(40, 0)).angles.rightElbow, null);
  assert.equal(guard.update(sample(41, 33)).angles.rightElbow, 41);
  assert.equal(guard.update(sample(42, NaN)).angles.rightElbow, null);
});

test('reset removes state, while invalid angles never become zero or an old held value', () => {
  const guard = new JointAngleStabilizer();
  guard.update(sample(150, 0));
  guard.reset();
  assert.equal(guard.update(sample(30, 0)).angles.rightElbow, 30);
  for (const [i, angle] of [NaN, Infinity, -1, 181].entries()) {
    assert.equal(guard.update(sample(angle, (i + 1) * 33)).angles.rightElbow, null);
  }
});

test('invalid guard configuration fails explicitly', () => {
  for (const options of [{ maxSpeedDegPerSec: 0 }, { gapResetMs: -1 }, { minJumpDeg: Infinity }, { reacquireFrames: 1 }, { reacquireToleranceDeg: NaN }]) {
    assert.throws(() => new JointAngleStabilizer(options), RangeError);
  }
});

test('synthetic pixel geometry keeps known angle through portrait, landscape and square sources', () => {
  for (const [width, height] of [[1280, 720], [720, 1280], [640, 640]]) {
    for (const truth of [0, 40, 90, 147.5, 180]) {
      const landmarks = elbowGeometry(truth, width, height);
      const frame = computeFrameAngles({ landmarks, width, height, mode: '2d' });
      assert.ok(Math.abs(frame.angles.rightElbow - truth) < 0.011);
      assert.equal(new JointAngleStabilizer().update({ ...frame, landmarks, timeMs: 0 }).angles.rightElbow, frame.angles.rightElbow);
    }
  }
});

test('synthetic benchmark reports errors and missingness; rejects isolated spikes without falsifying clean frames', () => {
  const { cases } = runEnhancedAngleValidation();
  for (const name of ['clean_slow_ramp', 'clean_slow_sine', 'stationary_jitter']) {
    assert.equal(cases[name].after.availability, 1);
    assert.equal(cases[name].after.rmseDeg, cases[name].before.rmseDeg);
    assert.equal(cases[name].cleanFalseRejections, 0);
  }
  for (const name of ['stationary_with_spikes', 'slow_sine_with_spikes']) {
    const result = cases[name];
    assert.equal(result.rejectedSpikes, result.expectedSpikes);
    assert.equal(result.cleanFalseRejections, 0);
    assert.ok(result.after.rmseDeg < result.before.rmseDeg * 0.15);
    assert.ok(result.after.availability > 0.98 && result.after.availability < 1);
    // Improvement is observation quarantine, not changed values on accepted frames.
    assert.equal(result.after.rmseDeg, result.baselineRmseOnEnhancedAcceptedFramesDeg);
  }
  assert.equal(cases.clean_slow_sine.after.estimatedLagMs, 0);
  assert.equal(cases.clean_slow_ramp.after.estimatedLagMs, 0);
  assert.equal(cases.brief_dropout.after.missingFrames, 10);
  assert.equal(cases.brief_dropout.cleanFalseRejections, 0);
});

test('per-joint rejection survives recording, JSON and offline gap filling without discarding other joints', () => {
  const guard = new JointAngleStabilizer();
  const recorder = new SessionRecorder({ MediaRecorderClass: null });
  recorder.start();
  for (let i = 0; i < 61; i++) {
    const rawAngles = { rightElbow: i === 30 ? 40 : 150, leftElbow: 120 };
    const result = guard.update(sample(rawAngles.rightElbow, i * 33, { angles: rawAngles }));
    recorder.recordFrame({ landmarks: pose(), angles: result.angles, rawAngles,
      timestampMs: recorder.startTimeMs + i * 33, rejectedAngles: result.rejectedKeys });
  }
  const session = recorder.stop();
  const frame = session.frames[30];
  assert.equal(frame.angles.rightElbow, null);
  assert.equal(frame.rawAngles.rightElbow, 40, 'raw original evidence remains available');
  assert.deepEqual(frame.rejectedAngles, ['rightElbow']);
  assert.equal(frame.rejected, undefined, 'independent joints are not globally rejected');
  assert.equal(session.frames[29].rejectedAngles, undefined, 'optional field costs nothing on old/accepted frames');
  const transported = JSON.parse(exportToJSON(session));
  const analyzed = offlineSessionFrames(transported.frames).frames;
  assert.equal(analyzed[30].angles.rightElbow, null, 'interpolation cannot turn a rejected sample into a measurement');
  assert.equal(analyzed[30].angles.leftElbow, 120);
  assert.ok(analyzed.every((f, i) => i === 30 || f.angles.rightElbow === 150), 'raw spike does not contaminate neighbors');
  const csvRows = exportToCSV({ ...session, frames: analyzed }).split('\n').map(row => row.split(','));
  assert.equal(csvRows[31][csvRows[0].indexOf('rightElbow')], '');
  assert.equal(csvRows[31][csvRows[0].indexOf('leftElbow')], '120');
  const compact = stripRawAngles(session);
  assert.deepEqual(compact.frames[30].rejectedAngles, ['rightElbow']);
  assert.equal(offlineSessionFrames(compact.frames).frames[30].angles.rightElbow, null);
});

test('recorder sanitizes optional per-joint metadata and masks live values defensively', () => {
  const recorder = new SessionRecorder({ MediaRecorderClass: null });
  recorder.start();
  recorder.recordFrame({ landmarks: [], angles: { rightElbow: 40, leftElbow: 120 }, rawAngles: { rightElbow: 40 },
    rejectedAngles: ['rightElbow', 'rightElbow', '__proto__', 1], timestampMs: recorder.startTimeMs });
  const frame = recorder.stop().frames[0];
  assert.deepEqual(frame.rejectedAngles, ['rightElbow']);
  assert.equal(frame.angles.rightElbow, null);
  assert.equal(frame.angles.leftElbow, 120);
});

test('one- and two-frame offline recordings also honor per-joint observation rejection', () => {
  const frames = [{ timeMs: 0, angles: { rightElbow: 40, leftElbow: 120 },
    rawAngles: { rightElbow: 40 }, rejectedAngles: ['rightElbow'] }];
  for (const input of [frames, [...frames, { timeMs: 33, angles: { rightElbow: 150, leftElbow: 120 } }]]) {
    const result = offlineSessionFrames(input);
    assert.equal(result.source, 'none');
    assert.equal(result.frames[0].angles.rightElbow, null);
    assert.equal(result.frames[0].angles.leftElbow, 120);
    assert.equal(input[0].angles.rightElbow, 40, 'original evidence untouched');
  }
});

test('explicitly missing joint observations carry a mask so offline analysis cannot refill a brief occlusion', () => {
  const guard = new JointAngleStabilizer();
  const recorder = new SessionRecorder({ MediaRecorderClass: null });
  recorder.start();
  for (let i = 0; i < 61; i++) {
    const hidden = i >= 20 && i <= 22;
    const angles = { rightElbow: hidden ? null : 150, leftElbow: 120 };
    const landmarks = pose();
    if (hidden) landmarks[16].visibility = 0.1;
    const result = guard.update({ angles, landmarks, timeMs: i * 33 });
    if (hidden) {
      assert.ok(result.rejectedKeys.includes('rightElbow'));
      assert.ok(!result.rejectedKeys.includes('rightKnee'), 'an unrequested angle does not create metadata');
    }
    recorder.recordFrame({ landmarks, angles: result.angles, rawAngles: angles,
      timestampMs: recorder.startTimeMs + i * 33, rejectedAngles: result.rejectedKeys });
  }
  const session = recorder.stop();
  const analyzed = offlineSessionFrames(session.frames).frames;
  for (let i = 20; i <= 22; i++) {
    assert.equal(analyzed[i].angles.rightElbow, null);
    assert.equal(analyzed[i].angles.leftElbow, 120);
  }
  assert.equal(analyzed[23].angles.rightElbow, 150, 'fresh visible observation is accepted');
});
