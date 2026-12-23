import test from 'node:test'; import assert from 'node:assert/strict';
import { parseOpenSimMot } from '../src/validation/reference-io.mjs';
import {
  clipRunToSession, motToSession, pointsToSession, jointAngleDeg, summarizeByPerson, runDetectiveValidation,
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
  const session = clipRunToSession({ passes: [{ preset: 'adaptive', frames: [{ id: 0, mediaTimeSec: 0.5, angles: { rightKnee: 170 } }] }, { preset: 'direct', frames: [{ id: 0, mediaTimeSec: 0.5, angles: { rightKnee: 160 } }] }] }, { pass: 'direct', exerciseId: 'squat' });
  assert.deepEqual(session, { exerciseId: 'squat', frames: [{ timeMs: 500, angles: { rightKnee: 160 } }] });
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
