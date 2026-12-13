import test from 'node:test';
import assert from 'node:assert/strict';
import { runSuite, runPipeline, degrade, CONDITIONS, PIPELINES } from '../bench/precision-validation.mjs';
import { runSuite as runFrozenSuite } from '../bench/accuracy-bench.mjs';
import { generateSquatSequence } from '../bench/synthetic-pose.mjs';

const pick = (obj, keys) => Object.fromEntries(keys.map(k => [k, obj[k]]));
const BASE = 'existing One Euro (baseline)';
const GATED = 'existing One Euro + gate';

test('suite is deterministic and reports every condition, pipeline and joint', () => {
  const conditions = pick(CONDITIONS, ['light: bright', 'light: dim']);
  const a = runSuite({ seeds: [1, 2], conditions });
  const b = runSuite({ seeds: [1, 2], conditions });
  assert.deepEqual(a, b);
  for (const c of Object.keys(conditions)) {
    assert.deepEqual(Object.keys(a[c]), Object.keys(PIPELINES));
    for (const p of Object.values(a[c])) {
      assert.deepEqual(Object.keys(p.joints), ['knee', 'hip']);
      for (const j of Object.values(p.joints)) {
        for (const k of ['maeAllFrames', 'rmseAllFrames', 'maeAccepted', 'rmseAccepted', 'jitter', 'availability']) assert.ok(k in j, k);
      }
      assert.ok('rejectedRate' in p && 'repErrorTotal' in p && 'recoveryMs' in p);
    }
  }
});

test('the baseline pipeline in clean conditions reproduces the frozen benchmark', () => {
  // One shared seed: the frozen suite runs every one of its pipelines for each seed.
  const frozen = runFrozenSuite({ yaws: [0, 30], seeds: [1] })['view-blend (yaw EMA), best leg'];
  const mine = runSuite({ seeds: [1], conditions: pick(CONDITIONS, ['light: bright', 'angle: 30°']), pipelines: pick(PIPELINES, [BASE]) });
  assert.ok(Math.abs(mine['light: bright'][BASE].joints.knee.rmseAllFrames - frozen[0].rmse) < 1e-9);
  assert.ok(Math.abs(mine['angle: 30°'][BASE].joints.knee.rmseAllFrames - frozen[30].rmse) < 1e-9);
});

test('the gate does not reject clean frames at any camera angle', () => {
  const r = runSuite({ seeds: [1, 2, 3], conditions: pick(CONDITIONS, ['light: bright', 'angle: 30°', 'angle: 60°', 'angle: frontal', 'speed: fast (1.2 s/rep)']), pipelines: pick(PIPELINES, [GATED]) });
  for (const [c, v] of Object.entries(r)) {
    assert.ok(v[GATED].rejectedRate < 0.01, `${c}: ${v[GATED].rejectedRate}`);
    assert.equal(v[GATED].repErrorTotal, 0, c);
  }
});

test('all-frame error is always reported beside accepted-frame error and availability', () => {
  const r = runSuite({ seeds: [1, 2], conditions: pick(CONDITIONS, ['light: backlit']) })['light: backlit'];
  const base = r[BASE].joints.knee, gated = r[GATED].joints.knee;
  // The gate cannot change the all-frame error (same filter); it can only withhold frames.
  assert.equal(gated.maeAllFrames, base.maeAllFrames);
  assert.ok(gated.availability <= base.availability);
  assert.ok(r[GATED].rejectedRate > 0);
});

test('in dim light the gate removes repetition miscounts without discarding the session', () => {
  const r = runSuite({ conditions: pick(CONDITIONS, ['light: dim']), pipelines: pick(PIPELINES, [BASE, GATED]) })['light: dim'];
  assert.ok(r[BASE].repErrorTotal > 0, 'the unguarded pipeline miscounts in this condition');
  assert.ok(r[GATED].repErrorTotal < r[BASE].repErrorTotal);
  assert.ok(r[GATED].joints.knee.availability > 0.85);
});

test('swap and jump frames are rejected by reason; subject loss reports its recovery time', () => {
  const r = runSuite({ seeds: [1, 2], conditions: pick(CONDITIONS, ['failure: left/right swaps', 'failure: ankle jumps', 'failure: subject lost 600 ms']), pipelines: pick(PIPELINES, [GATED]) });
  assert.ok(r['failure: left/right swaps'][GATED].rejectReasons['left-right-swap'] > 0);
  assert.ok(r['failure: ankle jumps'][GATED].rejectReasons['position-jump'] > 0);
  const lost = r['failure: subject lost 600 ms'][GATED];
  assert.ok(lost.rejectReasons['subject-lost'] > 0);
  assert.ok(lost.recoveryMs > 590 && lost.recoveryMs < 700);
});

test('degrade copies frames and leaves the source sequence untouched', () => {
  const seq = generateSquatSequence({ reps: 1 });
  const before = JSON.stringify(seq.frames[10]);
  const out = degrade(seq, CONDITIONS['light: backlit'].degrade, 5);
  assert.equal(JSON.stringify(seq.frames[10]), before);
  assert.notEqual(JSON.stringify(out.frames[10].landmarks), JSON.stringify(seq.frames[10].landmarks));
  assert.equal(runPipeline(out, PIPELINES[BASE]).rejectedRate, 0);
});
