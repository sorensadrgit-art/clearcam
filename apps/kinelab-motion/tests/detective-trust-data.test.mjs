import test from 'node:test'; import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FORMAT, MEASURES, buildTrustData, correctionOf, gateOf, judged, showOf } from '../bench/detective-trust-data.mjs';

const row = (maeDeg, rangeDeg = 20) => ({ maeDeg, rangeDeg });
const gate = (kind, ...maes) => gateOf({ kind, movement: 'squat', viewDeg: 70, rows: maes.map(m => row(m)) });

test('the gate is read from the worst row, with the limits of the protocol', () => {
  assert.equal(gate('live', 3, 9.99), 'passes'); assert.equal(gate('live', 3, 10), 'fails');
  assert.equal(gate('pcCheck', 1, 5), 'passes'); assert.equal(gate('pcCheck', 1, 5.01), 'feedback_only');
  assert.equal(gate('pcCheck', 1, 10), 'feedback_only'); assert.equal(gate('pcCheck', 1, 10.04), 'fails');
});

test('a missing value, another view or another movement never gets a number shown', () => {
  assert.equal(gate('live', 3, null), 'fails'); assert.equal(gate('live'), 'fails');
  assert.equal(gateOf({ kind: 'live', movement: 'squat', viewDeg: 70, rows: [row(3, null)] }), 'fails');
  assert.equal(gateOf({ kind: 'live', movement: 'squat', viewDeg: 45, rows: [row(1)] }), 'not_judged');
  assert.equal(gateOf({ kind: 'live', movement: 'sit to stand', viewDeg: 70, rows: [row(1)] }), 'not_judged');
  assert.deepEqual(['passes', 'feedback_only', 'fails', 'not_judged', undefined].map(showOf), ['with_range', 'feedback_only', 'hidden', 'hidden', 'hidden']);
});

test('the gate is judged on the full number, and only the saved one is rounded', () => {
  const at = (kind, maeDeg) => { const m = judged({ kind, movement: 'squat', viewDeg: 70, rows: [row(maeDeg, 20.126)] }); return [m.gate, m.show, m.rows[0].maeDeg, m.rows[0].rangeDeg]; };
  assert.deepEqual(at('pcCheck', 5.004), ['feedback_only', 'feedback_only', 5, 20.13]);
  assert.deepEqual(at('pcCheck', 10.004), ['fails', 'hidden', 10, 20.13]);
  assert.deepEqual(at('live', 9.996), ['passes', 'with_range', 10, 20.13]);
});

/** Nine people, five squats each; the tracker reads every knee 6 degrees too straight. */
function madeUpRuns() {
  const T = 2400, times = Array.from({ length: 450 }, (_, i) => i * 1000 / 30);
  const angle = (t, p) => (t > 1500 && t < 1500 + 5 * T ? 180 - (40 + p) * (1 - Math.cos(((t - 1500) % T) / T * 2 * Math.PI)) : 180);
  return path => {
    if (path.startsWith('manifest-')) return JSON.stringify({ exercise: 'squat', source: 'live', joints: ['knee_r:rightKnee:interior', 'knee_l:leftKnee:interior'], trials: Array.from({ length: 9 }, (_, p) => ({ person: `P0${p + 1}`, app: `${p}.json`, ref: `${p}.csv` })) });
    const p = Number.parseInt(path, 10);
    if (path.endsWith('.csv')) return `time (s),knee_r,knee_l\n${times.map(t => `${(t / 1000).toFixed(6)},${angle(t, p)},${angle(t, p)}`).join('\n')}\n`;
    return JSON.stringify({ passes: [{ preset: 'adaptive', frames: times.map((t, id) => ({ id, mediaTimeSec: t / 1000, angles: { rightKnee: angle(t, p) + 6, leftKnee: angle(t, p) + 6 } })) }] });
  };
}

test('the numbers come from the scored files, and nothing is said about a correction that is not scored', () => {
  const data = buildTrustData(madeUpRuns());
  assert.equal(data.measures.length, MEASURES.length);
  const [live] = data.measures, paper = data.measures.find(m => m.settings === 'paper');
  assert.deepEqual([live.rows.length, live.gate, live.show, paper.gate, paper.show], [4, 'passes', 'with_range', 'feedback_only', 'feedback_only']);
  for (const r of live.rows) { assert.ok(Math.abs(r.biasDeg - 6) < 0.1, `bias ${r.biasDeg}`); assert.equal(r.people, 9); }
  assert.deepEqual(data.correction, { status: 'not_scored' });
});

test('a correction is only handed over with its line if the rule and every lab row agree', () => {
  const lab = (...pairs) => [{ manifest: 'm', rows: pairs.map(([x, y]) => ({ joint: 'k', before: { maeDeg: x }, after: { maeDeg: y } })) }];
  const scored = (use, labRows) => correctionOf({ use, lab: labRows, worstRow: { before: { maeDeg: 9, halfRangeDeg: 30 }, after: { maeDeg: 7, halfRangeDeg: 28 } }, line: { a: 1.234, b: 0.98765, minDeg: 60, maxDeg: 120 } });
  const good = scored(true, lab([9, 7], [5, 5]));
  assert.deepEqual([good.status, good.line], ['helps', { a: 1.23, b: 0.9877, fromDeg: 60, toDeg: 120 }]);
  assert.deepEqual([scored(false, lab([9, 7])).status, scored(false, lab([9, 7])).line], ['not_used', undefined]);
  // Better on the worst lab knee but worse on another: held, and without a line the app could use.
  const held = scored(true, lab([9, 7], [5, 5.001]));
  assert.deepEqual([held.status, held.reason, held.line], ['held', 'worse on the lab clips', undefined]);
  assert.deepEqual(held.onLabClips, { rows: 2, rowsWorse: 1, worstMaeDeg: { before: 9, after: 7 } });
  for (const none of [undefined, [], lab([9, null])]) assert.deepEqual([scored(true, none).status, scored(true, none).line], ['held', undefined]);
});

const FILE = new URL('../src/detective/knowledge/trust-data.json', import.meta.url);
test('the committed file follows its own rules', () => {
  const data = JSON.parse(readFileSync(FILE, 'utf8'));
  assert.equal(data.format, FORMAT); assert.equal(data.measures.length, MEASURES.length);
  for (const m of data.measures) {
    assert.equal(m.gate, gateOf(m)); assert.equal(m.show, showOf(m.gate)); assert.equal(m.rows.length, 4);
    for (const r of m.rows) for (const k of ['maeDeg', 'biasDeg', 'sdDeg', 'rangeDeg', 'shareMeasurable']) assert.ok(Number.isFinite(r[k]), `${m.tracker} ${r.camera} ${k}`);
  }
  assert.equal('line' in data.correction, data.correction.status === 'helps');
  assert.notEqual(data.correction.status, 'not_scored');
});
