import test from 'node:test'; import assert from 'node:assert/strict';
import { applyLine, farKneeCoverage, fitLine, judgeCorrection, leaveOnePersonOut, rehabRows } from '../bench/detective-correction.mjs';

const close = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);
/** One trial per person; appOf(ref, personIndex) is what the tracker reads. */
const people = (n, appOf, depths = [70, 80, 90, 100]) => Array.from({ length: n }, (_, i) => (
  { person: `R${i + 1}`, scored: depths.map(d => ({ app: appOf(d + i, i), ref: d + i })), excluded: 0, failed: false }));
const readsTooStraight = ref => (ref - 10) / 0.8;

test('a known line comes back, and every person weighs the same', () => {
  const line = fitLine(people(9, readsTooStraight));
  close(line.a, 10, 1e-6, 'a'); close(line.b, 0.8, 1e-6, 'b');
  // One person repeated 50 times must not pull the line further than the same person once.
  const odd = trials => trials.map((t, i) => (i ? t : { ...t, scored: t.scored.map(r => ({ ...r, ref: r.ref + 20 })) }));
  const once = odd(people(6, readsTooStraight));
  const often = once.map((t, i) => (i ? t : { ...t, scored: Array.from({ length: 50 }, () => t.scored).flat() }));
  close(fitLine(once).b, fitLine(often).b, 1e-9, 'same weight');
  assert.throws(() => fitLine(people(4, readsTooStraight)), /at least 5 people/);
  assert.throws(() => fitLine(people(9, ref => 60 + 0.3 * ref)), /too weakly/);
});

test('beyond the fitted angles the nearest shift is used, never a longer line', () => {
  const line = { a: 10, b: 0.8, minDeg: 80, maxDeg: 120 };
  close(applyLine(line, 100), 90, 1e-9, 'inside');
  close(applyLine(line, 60), 60 + (10 + 0.8 * 80 - 80), 1e-9, 'below');
  close(applyLine(line, 170), 170 + (10 + 0.8 * 120 - 120), 1e-9, 'above');
});

test('the person being tested is not in the fit', () => {
  // Eight people read right; the ninth reads 30 degrees off. A fit that saw them would move their number.
  const trials = people(9, (ref, i) => ref + (i === 8 ? 30 : 0));
  const ninth = leaveOnePersonOut(trials).find(t => t.person === 'R9');
  for (const r of ninth.scored) close(r.app, r.ref + 30, 1e-6, 'untouched by their own error');
});

test('errors that differ by person do not pull anyone towards the usual depth', () => {
  // These signs are unrelated to depth. A fit of the reference on the app would give a slope near 0.5 here.
  const line = fitLine(people(9, (ref, i) => ref + 12 * [1, -1, -1, 1, -1, 1, 1, -1, 0][i]));
  close(line.b, 1, 1e-9, 'slope stays 1');
});

test('a shared error is worth correcting; errors that differ by person are not', () => {
  const shared = judgeCorrection({ 'side rightKnee': people(9, readsTooStraight) });
  assert.equal(shared.use, true);
  close(shared.worstRow.after.maeDeg, 0, 0.1, 'left-out error'); // not 0: the deepest and shallowest person fall just outside the others' angles
  const signs = [1, -1, 1, -1, 1, -1, 1, -1, 0];
  const personal = judgeCorrection({ 'side rightKnee': people(9, (ref, i) => ref + 12 * signs[i]) });
  assert.equal(personal.use, false);
  // A row without one single value can never be called better, nor one with too few people for a range.
  assert.equal(judgeCorrection({ a: people(9, readsTooStraight), b: [{ person: 'R1', scored: [], excluded: 3, failed: true }] }).use, false);
  assert.equal(judgeCorrection({ a: people(9, readsTooStraight), b: people(1, readsTooStraight) }).use, false);
});

test('the near knee must improve and no other row may get worse, even when the worst row improves', () => {
  const good = people(9, readsTooStraight);
  assert.equal(judgeCorrection({ 'side leftKnee': good, 'half leftKnee': good }).use, true);
  // The half-profile already reads right, so the shared line makes it worse while the worst row still improves.
  const harmed = judgeCorrection({ 'side leftKnee': people(9, ref => ref - 12), 'half leftKnee': people(9, ref => ref - 12), 'half rightKnee': people(9, ref => ref) });
  assert.ok(harmed.worstRow.after.maeDeg < harmed.worstRow.before.maeDeg);
  assert.deepEqual([harmed.use, harmed.gotWorse], [false, ['half rightKnee']]);
  // The near knee reads right and the others do not: the near knee is the one that gets worse.
  const near = judgeCorrection({ 'side leftKnee': people(9, ref => ref), 'half leftKnee': people(9, ref => ref - 12), 'half rightKnee': people(9, ref => ref - 12) });
  assert.deepEqual([near.use, near.nearKneeImproves], [false, false]);
});

test('the far knee of the side view is reported as coverage only', () => {
  const frames = [{ rightKnee: null, leftKnee: 90 }, { rightKnee: 100, leftKnee: 91 }, {}].map(angles => ({ angles }));
  const run = JSON.stringify({ passes: [{ preset: 'adaptive', frames }, { preset: 'direct', frames: [] }] });
  assert.deepEqual(farKneeCoverage([{ name: 'a', view: 'side' }, { name: 'b', view: 'half' }], () => run),
    [{ clip: 'a', farKnee: 'rightKnee', frames: 3, farMeasured: 1, nearMeasured: 2 }]);
});

test('clips and references go through the app’s own rep rules, and an unusable repetition is left out', () => {
  const T = 2400, START = 1500, REPS = 5, times = [];
  for (let t = 0; t <= 2 * START + REPS * T; t += 1000 / 30) times.push(t);
  const angle = t => (t > START && t < START + REPS * T ? 180 - 45 * (1 - Math.cos(((t - START) % T) / T * 2 * Math.PI)) : 180);
  const usable = t => t < START + 2 * T + 500 || t > START + 3 * T - 500; // the third repetition is not; 500 ms margin as in rehab_prepare.py
  const csv = `time (s),knee_r,knee_l,knee_r_ok,knee_l_ok\n${times.map(t => { const v = angle(t).toFixed(3); return `${(t / 1000).toFixed(6)},${v},${v},${usable(t) ? `${v},${v}` : ','}`; }).join('\n')}\n`;
  const run = JSON.stringify({ passes: [{ preset: 'adaptive', frames: times.map((t, id) => ({ id, mediaTimeSec: t / 1000, angles: { rightKnee: angle(t) + 6, leftKnee: angle(t) - 4 } })) }, { preset: 'direct', frames: [] }] });
  const clips = [{ name: 'PM_900_c17_half', person: 'R07', view: 'half' }];
  const rows = rehabRows(clips, p => (p.endsWith('.csv') ? csv : run));
  assert.deepEqual(Object.keys(rows), ['half rightKnee', 'half leftKnee']);
  // Side-on the right knee is behind the left leg: only the near knee is fitted and judged.
  assert.deepEqual(Object.keys(rehabRows([{ ...clips[0], view: 'side' }], p => (p.endsWith('.csv') ? csv : run))), ['side leftKnee']);
  const [right] = rows['half rightKnee'];
  assert.deepEqual([right.person, right.failed, right.scored.length, right.excluded], ['R07', false, REPS - 1, 1]);
  for (const r of right.scored) close(r.app - r.ref, 6, 0.2, 'right');
  for (const r of rows['half leftKnee'][0].scored) close(r.app - r.ref, -4, 0.2, 'left');
});

test('a clip whose timing cannot be matched still counts its reps as unmeasurable', () => {
  const T = 2400, times = Array.from({ length: 450 }, (_, i) => i * 1000 / 30);
  const angle = t => (t > 1500 && t < 1500 + 5 * T ? 180 - 45 * (1 - Math.cos(((t - 1500) % T) / T * 2 * Math.PI)) : 180);
  const csv = `time (s),knee_r,knee_l,knee_r_ok,knee_l_ok\n${times.map(t => `${(t / 1000).toFixed(6)},170,170,170,170`).join('\n')}\n`; // a flat reference
  const run = JSON.stringify({ passes: [{ preset: 'adaptive', frames: times.map((t, id) => ({ id, mediaTimeSec: t / 1000, angles: { rightKnee: angle(t), leftKnee: angle(t) } })) }, { preset: 'direct', frames: [] }] });
  const [trial] = rehabRows([{ name: 'x', person: 'R01', view: 'half' }], p => (p.endsWith('.csv') ? csv : run))['half rightKnee'];
  assert.deepEqual([trial.person, trial.failed, trial.scored.length, trial.excluded], ['R01', true, 0, 5]);
});
