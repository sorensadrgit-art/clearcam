import test from 'node:test'; import assert from 'node:assert/strict';
import { parseOpenSimMot } from '../src/validation/reference-io.mjs';
import {
  clipRunToSession, motToSession, pointsToSession, pcCheckToSession, jointAngleDeg, summarizeByPerson, runDetectiveValidation,
} from '../bench/detective-validate.mjs';

const close = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);
const FPS = 30;

/** Knee flexion over time: 5 squats to 90 degrees, standing still before and after. */
function flexionAt(t) {
  return t > 1500 && t < 1500 + 5 * 2400 ? 45 * (1 - Math.cos(((t - 1500) % 2400) / 2400 * 2 * Math.PI)) : 0;
}
const times = () => { const out = []; for (let t = 0; t <= 3000 + 5 * 2400; t += 1000 / FPS) out.push(t); return out; };
const mot = (rows, column = 'knee_angle_r') => `IK\ninDegrees=yes\nendheader\ntime\t${column}\n`
  + rows.map(([t, v]) => `${(t / 1000).toFixed(5)}\t${v.toFixed(3)}`).join('\n');
/** A made-up clip-runner export whose knee reads `errorDeg` too straight, with a small wobble. */
function clipRun(errorDeg, wobble = 0) {
  const frames = times().map((t, id) => ({
    id, mediaTimeSec: t / 1000, angles: { rightKnee: 180 - flexionAt(t) + errorDeg + 0.3 * Math.sin(id * 1.7 + wobble) },
  }));
  return { format: 'kinelab-motion.paired-clip-bench/1', passes: [{ preset: 'adaptive', frames }, { preset: 'direct', frames: [] }] };
}
const reference = () => mot(times().map(t => [t, flexionAt(t)]));

test('the clip runner’s media time in seconds becomes the validator’s time in milliseconds', () => {
  const session = clipRunToSession({ passes: [{ preset: 'adaptive', frames: [{ id: 0, mediaTimeSec: 0.5, angles: { rightKnee: 170 } }] }, { preset: 'direct', frames: [{ id: 0, mediaTimeSec: 0.5, angles: { rightKnee: 160 }, status: 'descent', reps: 2, landmarks: [{ x: 0.5, y: 0.5, z: 0 }], trackingQuality: 'good' }] }] }, { pass: 'direct', exerciseId: 'squat' });
  assert.equal(session.exerciseId, 'squat');
  assert.equal(session.frames[0].timeMs, 500);
  assert.deepEqual(session.frames[0].angles, { rightKnee: 160 });
  // What the clip runner recorded about reps is kept, so reps are not found a second, different way.
  assert.deepEqual([session.frames[0].status, session.frames[0].reps, session.frames[0].trackingQuality], ['descent', 2, 'good']);
  assert.deepEqual(session.frames[0].landmarks, [{ x: 0.5, y: 0.5, z: 0 }]);
  assert.throws(() => clipRunToSession({ passes: [] }, { pass: 'adaptive' }), /no pass/);
});

test('a .mot file can stand on the measured side too', () => {
  const parsed = parseOpenSimMot(mot([[0, 10], [100, 20]]));
  assert.deepEqual(motToSession(parsed, { rightKnee: { column: 'knee_angle_r', transform: 'flexion' } }, 'squat').frames,
    [{ timeMs: 0, angles: { rightKnee: 170 } }, { timeMs: 100, angles: { rightKnee: 160 } }]);
  assert.throws(() => motToSession(parsed, { rightKnee: { column: 'nope', transform: 'flexion' } }), /column not found/);
});

test('three joint positions become the angle at the middle one, or nothing when one is missing', () => {
  close(jointAngleDeg([0, 1, 0], [0, 0, 0], [1, 0, 0]), 90, 1e-9, 'right angle');
  close(jointAngleDeg([0, 1], [0, 0], [0, -1]), 180, 1e-9, 'straight, 2D');
  assert.equal(jointAngleDeg([0, 1, 0], null, [1, 0, 0]), null);
  assert.equal(jointAngleDeg([0, 0, 0], [0, 0, 0], [1, 0, 0]), null);
  assert.equal(jointAngleDeg([NaN, 1, 0], [0, 0, 0], [1, 0, 0]), null);
  const session = pointsToSession({ timeSec: [0, 0.1], points: { hip: [[0, 1, 0], [0, 1, 0]], knee: [[0, 0, 0], null], ankle: [[1, 0, 0], [1, 0, 0]] } }, { rightKnee: ['hip', 'knee', 'ankle'] });
  close(session.frames[0].angles.rightKnee, 90, 1e-9, 'first frame');
  assert.deepEqual(session.frames[1], { timeMs: 100, angles: { rightKnee: null } });
});

test('a known 3 degree offset and 2 degrees of spread between people come back, one value per person', () => {
  // 12 people whose own errors have mean 3 and SD 2 exactly; two clips each.
  const z = [-1.5, -1.2, -0.9, -0.6, -0.3, 0, 0, 0.3, 0.6, 0.9, 1.2, 1.5];
  const sd = Math.sqrt(z.reduce((s, v) => s + v * v, 0) / (z.length - 1));
  const files = { 'ref.mot': reference() };
  const trials = [];
  z.forEach((v, p) => [0, 1].forEach(k => {
    files[`p${p}_${k}.json`] = JSON.stringify(clipRun(3 + 2 * v / sd, p + k));
    trials.push({ person: `P${String(p + 1).padStart(2, '0')}`, app: `p${p}_${k}.json`, ref: 'ref.mot' });
  }));
  const out = runDetectiveValidation({ exercise: 'squat', joints: ['knee_angle_r:rightKnee'], trials }, p => files[p]);
  const row = out.rows['knee_angle_r:rightKnee'];
  assert.equal(row.people, 12);
  assert.equal(row.trials, 24);
  assert.equal(row.reps, 120);
  assert.equal(row.shareMeasurable, 1);
  close(row.biasDeg, 3, 0.3, 'bias');
  close(row.sdDeg, 2, 0.3, 'spread between people');
  close(row.maeDeg, 3.1, 0.4, 'mean absolute error');
  assert.equal(row.perPerson.n, 12, 'the headline uses people, not reps');
  // Pooling the 120 reps as if they were 120 people makes the interval far too narrow.
  const width = ci => ci[1] - ci[0];
  assert.equal(row.pooledRepsForContrastOnly.n, 120);
  assert.ok(width(row.perPerson.loaCI.upper) > 2.5 * width(row.pooledRepsForContrastOnly.loaCI.upper));
  // The range is the outer edge of the limits' interval, larger side.
  close(row.halfRangeDeg, Math.max(Math.abs(row.perPerson.loaCI.lower[0]), Math.abs(row.perPerson.loaCI.upper[1])), 1e-9, 'range');
  assert.ok(row.halfRangeDeg > row.perPerson.loa[1]);
});

test('a .mot from another engine is scored against the reference .mot', () => {
  const files = { 'ref.mot': reference() };
  const trials = [1, 2, 3, 4].map(p => {
    files[`e${p}.mot`] = mot(times().map(t => [t, flexionAt(t) - p]));   // reads p degrees less bend
    return { person: `P0${p}`, app: `e${p}.mot`, ref: 'ref.mot' };
  });
  const row = runDetectiveValidation({ exercise: 'squat', joints: ['knee_angle_r:rightKnee'], trials }, p => files[p]).rows['knee_angle_r:rightKnee'];
  assert.equal(row.people, 4);
  close(row.biasDeg, 2.5, 0.2, 'bias in the app’s convention: 180 is straight, so less bend reads higher');
});

test('fewer than three people gives no range, and unmeasurable reps are counted, not hidden', () => {
  const few = summarizeByPerson([{ person: 'P01', scored: [{ app: 93, ref: 90 }], excluded: 0 }, { person: 'P02', scored: [{ app: 92, ref: 90 }], excluded: 0 }]);
  assert.equal(few.people, 2);
  assert.equal(few.perPerson, null);
  assert.equal(few.halfRangeDeg, null);
  const some = summarizeByPerson([
    { person: 'P01', scored: [{ app: 93, ref: 90 }], excluded: 1 }, { person: 'P02', scored: [{ app: 92, ref: 90 }], excluded: 0 },
    { person: 'P03', scored: [{ app: 94, ref: 90 }], excluded: 0 }, { person: 'P04', scored: [], excluded: 5, failed: true },
  ]);
  assert.equal(some.people, 3, 'a person with nothing measurable has no value');
  assert.equal(some.peopleWithoutAValue, 1);
  assert.equal(some.trialsFailed, 1);
  close(some.shareMeasurable, 3 / 9, 1e-9, 'share measurable');
});

test('a trial needs a person code, never a name', () => {
  const run = person => runDetectiveValidation({ exercise: 'squat', joints: ['knee_angle_r:rightKnee'], trials: [{ person, app: 'a.json', ref: 'r.mot' }] }, () => '{}');
  assert.throws(() => run(undefined), /person code/);
  assert.throws(() => run('Jane Doe'), /person code/);
});

test('a clip run that recorded its own reps is scored on those reps, not on a second guess', () => {
  // The recorded status says nothing ever left 'ready', so there are no reps to score, whatever the angles look like.
  const run = clipRun(3);
  run.passes[0].frames.forEach(f => { f.status = 'ready'; f.reps = 0; });
  const out = runDetectiveValidation({ exercise: 'squat', joints: ['knee_angle_r:rightKnee'], trials: [{ person: 'P01', app: 'a.json', ref: 'r.mot' }] },
    p => (p === 'a.json' ? JSON.stringify(run) : reference()));
  assert.equal(out.rows['knee_angle_r:rightKnee'].reps, 0);
  assert.equal(out.trials[0].alignment, 'no_reps', 'a trial with no reps is marked, never silently empty');
  assert.equal(out.rows['knee_angle_r:rightKnee'].trialsFailed, 1);
});

test('a trial whose clocks cannot be matched lowers the share measurable', () => {
  const files = { 'ref.mot': reference(), 'good.json': JSON.stringify(clipRun(3)) };
  // The reference for the second trial lies 60 s away, far outside the lag search.
  files['far.mot'] = mot(times().map(t => [t + 60000, flexionAt(t)]));
  const row = runDetectiveValidation({ exercise: 'squat', joints: ['knee_angle_r:rightKnee'], trials: [
    { person: 'P01', app: 'good.json', ref: 'ref.mot' }, { person: 'P02', app: 'good.json', ref: 'far.mot' },
  ] }, p => files[p]).rows['knee_angle_r:rightKnee'];
  assert.equal(row.trialsFailed, 1);
  assert.equal(row.reps, 5);
  close(row.shareMeasurable, 0.5, 1e-9, 'five scored of ten found');
});

test('a knee the tracker hardly ever saw is a failed trial, not a crash, and a misspelt angle still stops', () => {
  const files = { 'ref.mot': reference(), 'good.json': JSON.stringify(clipRun(3)) };
  for (const seen of [0, 7]) {
    const run = clipRun(3);
    // The other knee was seen throughout, so the app still found the five reps.
    run.passes[0].frames.forEach((f, i) => { f.angles.leftKnee = f.angles.rightKnee; if (i >= seen) delete f.angles.rightKnee; });
    files[`seen${seen}.json`] = JSON.stringify(run);
  }
  const trials = [{ person: 'P01', app: 'good.json', ref: 'ref.mot' }, { person: 'P02', app: 'seen0.json', ref: 'ref.mot' }, { person: 'P03', app: 'seen7.json', ref: 'ref.mot' }];
  const out = runDetectiveValidation({ exercise: 'squat', source: 'live', joints: ['knee_angle_r:rightKnee'], trials }, p => files[p]);
  const row = out.rows['knee_angle_r:rightKnee'];
  assert.deepEqual(out.trials.map(t => t.alignment), ['estimated', 'failed', 'failed']);
  assert.equal(row.trialsFailed, 2);
  assert.equal(row.people, 1);
  assert.equal(row.peopleWithoutAValue, 2, 'they are listed as having no value');
  close(row.shareMeasurable, 5 / 15, 1e-9, 'the reps of the failed trials count as unmeasurable');
  assert.throws(() => runDetectiveValidation({ exercise: 'squat', joints: ['knee_angle_r:rigthKnee'], trials }, p => files[p]), /rigthKnee has too few values/);
});

test('a sit-to-stand .mot can bring a hip column that finds the reps and is never scored', () => {
  // Four sit-to-stands: knee and hip both go from 90 degrees of bend to straight and back.
  const ts = []; for (let t = 0; t <= 16000; t += 1000 / FPS) ts.push(t);
  const bend = t => (t > 2000 && t < 14000 ? 45 * (1 + Math.cos(((t - 2000) % 3000) / 3000 * 2 * Math.PI)) : 90);
  const both = `IK\ninDegrees=yes\nendheader\ntime\tknee_angle_r\thip_flexion_r\n` + ts.map(t => `${(t / 1000).toFixed(5)}\t${bend(t).toFixed(3)}\t${bend(t).toFixed(3)}`).join('\n');
  const manifest = appColumns => ({ exercise: 'sit_to_stand', joints: ['knee_angle_r:rightKnee'], trials: [{ person: 'P01', app: 'm.mot', ref: 'r.mot', ...(appColumns ? { appColumns } : {}) }] });
  const withHip = runDetectiveValidation(manifest({ rightHip: 'hip_flexion_r' }), () => both);
  assert.deepEqual(Object.keys(withHip.rows), ['knee_angle_r:rightKnee'], 'the hip is not scored');
  assert.ok(withHip.rows['knee_angle_r:rightKnee'].reps >= 3, `reps found: ${withHip.rows['knee_angle_r:rightKnee'].reps}`);
  const without = runDetectiveValidation(manifest(null), () => both);
  assert.equal(without.trials[0].alignment, 'no_reps', 'without the hip no rep is found, and the trial says so');
});

/** A made-up PC-check file (plan section 8): knee flexion in degrees, bend positive. */
const pcCheck = (errorDeg, extra = {}) => JSON.stringify({
  format: 'kinelab-detective.pc-check/1', engine: 'pbl', fps: FPS,
  angles: { rightKneeFlexionDeg: times().map(t => [t / 1000, flexionAt(t) + errorDeg]), ...extra },
});

test('a PC-check file is scored against the reference, in the app’s convention', () => {
  const files = { 'ref.mot': reference() };
  const trials = [1, 2, 3, 4].map(p => {
    files[`pc${p}.json`] = pcCheck(-p);   // reads p degrees less bend
    return { person: `P0${p}`, app: `pc${p}.json`, ref: 'ref.mot' };
  });
  const out = runDetectiveValidation({ exercise: 'squat', joints: ['knee_angle_r:rightKnee'], trials }, p => files[p]);
  const row = out.rows['knee_angle_r:rightKnee'];
  assert.equal(row.people, 4);
  assert.equal(row.reps, 20);
  close(row.biasDeg, 2.5, 0.2, 'less bend reads higher when 180 is straight');
});

test('a PC-check session keeps seconds as milliseconds and turns bend into the interior angle', () => {
  const session = pcCheckToSession(JSON.parse(pcCheck(0, { leftKneeFlexionDeg: [[0, 10], [0.5, 30]], rightHipAdductionDeg: [[0, 5]] })));
  assert.deepEqual(session.frames[0], { timeMs: 0, angles: { rightKnee: 180, leftKnee: 170 } });
  const half = session.frames.find(f => f.timeMs === 500);
  assert.equal(half.angles.leftKnee, 150);
  assert.equal(session.frames.at(-1).angles.leftKnee, undefined, 'a frame the left series lacks has no left value, not a made-up one');
  assert.ok(!('rightHipAdduction' in session.frames[0].angles), 'hip adduction has no app angle and is not passed on');
});

test('a PC-check file of an unknown format, or without a scored knee, is refused', () => {
  const files = { 'ref.mot': reference(), 'old.json': JSON.stringify({ format: 'kinelab-detective.pc-check/2', angles: {} }), 'left.json': JSON.stringify({ format: 'kinelab-detective.pc-check/1', angles: { leftKneeFlexionDeg: [[0, 1]] } }) };
  const run = app => runDetectiveValidation({ exercise: 'squat', joints: ['knee_angle_r:rightKnee'], trials: [{ person: 'P01', app, ref: 'ref.mot' }] }, p => files[p]);
  assert.throws(() => run('old.json'), /not a clip run/);
  assert.throws(() => run('left.json'), /rightKnee/);
});
