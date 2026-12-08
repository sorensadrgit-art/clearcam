import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate as turn } from 'node:timers/promises';
import { createOptionalBudget } from './optional-budget.mjs';
import { createScheduler } from './predecessor/inference-scheduler.mjs';
import { createObservation } from './predecessor/observation.mjs';

const off = { tier:'off', intervalMs:null, maxDpr:0, maxSceneItems:0, maxPending:0 };
const standard = { tier:'standard', intervalMs:100, maxDpr:1.5, maxSceneItems:8, maxPending:1 };
const low = { tier:'low', intervalMs:200, maxDpr:1, maxSceneItems:4, maxPending:1 };
const suspended = { ...off, tier:'suspended' };

function reports(budget, token, events, first = 1) {
  return events.map((elapsed, index) => budget.observe(token, first + index, elapsed).tier);
}

test('T33 starts OFF and publishes only frozen optional-work policies', () => {
  const budget = createOptionalBudget();
  assert.deepEqual(budget.current(), off);
  assert.strictEqual(budget.observe(0, 0, 99), budget.current());
  for (const mode of ['auto','standard','low']) {
    const b = createOptionalBudget();
    const p = b.begin(0, mode);
    assert.deepEqual(p, mode === 'low' ? low : standard);
    assert.ok(Object.isFrozen(p));
    assert.strictEqual(b.observe(0, 0, 0), p);
  }
});

test('T33 backs off rate and detail before suspending under repeated slow optional work', () => {
  const b = createOptionalBudget();
  b.begin(3, 'auto');
  assert.deepEqual(reports(b, 3, [13, 13, 12, 13, 13, 13]), ['standard','standard','standard','standard','standard','low']);
  assert.deepEqual(b.current(), low);
  assert.deepEqual(reports(b, 3, [13, 13, 13], 7), ['low','low','suspended']);
  assert.deepEqual(b.current(), suspended);
  assert.deepEqual(reports(b, 3, [1, 1, 1], 10), ['suspended','suspended','suspended']);
});

test('T33 low preference never promotes and can suspend', () => {
  const b = createOptionalBudget();
  assert.deepEqual(b.begin(0, 'low'), low);
  assert.deepEqual(reports(b, 0, [0, 0, 0, 0, 0, 0]), Array(6).fill('low'));
  assert.deepEqual(reports(b, 0, [12.0001, 12.0001, 12.0001], 7), ['low','low','suspended']);
});

test('T33 only current, strictly increasing, finite samples can advance the budget', () => {
  const b = createOptionalBudget();
  const p = b.begin(5, 'standard');
  assert.strictEqual(b.observe(5, 2, 30), p);
  for (const sample of [[4,3,30],[6,3,30],[5,2,30],[5,1,30],[5,3,Infinity],
    [5,3,NaN],[5,3,-1],[5,3,'30'],[5,3.1,30],[5,Number.MAX_SAFE_INTEGER+1,30]]) {
    assert.strictEqual(b.observe(...sample), p);
  }
  assert.strictEqual(b.observe(5, 3, 30), p);
  assert.deepEqual(b.observe(5, 4, 30), low);
});

test('T33 stopping or suspending is sticky until a newer explicit activation', () => {
  const b = createOptionalBudget();
  const p = b.begin(8, 'low');
  assert.strictEqual(b.stop(7), p);
  assert.strictEqual(b.begin(8, 'standard'), p);
  assert.strictEqual(b.begin(9, 'other'), p);
  assert.deepEqual(b.stop(8), off);
  assert.deepEqual(b.observe(8, 10, 30), off);
  assert.deepEqual(b.begin(7, 'standard'), off);
  assert.deepEqual(b.begin(9, 'auto'), standard);
  assert.deepEqual(reports(b, 9, [13, 13, 13, 13, 13, 13]).at(-1), 'suspended');
  assert.deepEqual(b.begin(9, 'auto'), suspended);
  assert.deepEqual(b.begin(10, 'low'), low);
});

test('T33 budget suspension clears pending work through the pinned T08 scheduler', async () => {
  let now = 0, resolve;
  const first = new Promise(resolveFirst => { resolve = resolveFirst; });
  const ran = [], closed = [], published = [], errors = [];
  const b = createOptionalBudget();
  const s = createScheduler({
    clock: () => now,
    run: (_, packet) => { ran.push(packet.frame.id); return first; },
    disposeFrame: frame => closed.push(frame.id),
    onObservation: snap => published.push(snap.frameId),
    onError: error => errors.push(error),
  });
  const snap = (source, frameId, timeMs) => createObservation({
    source, frameId, timeMs, sessionToken:1, width:640, height:480, quality:'good',
    landmarks:{ image:[{ x:.5, y:.5, z:0 }] },
  });
  const tick = () => s.tick({ face:b.current().maxPending === 1 });
  const offer = id => s.offer({ body:snap('body',id,now), frame:{ id } });
  s.reset(1);
  b.begin(1, 'auto'); tick();
  assert.equal(offer(1), true); tick(); await turn();
  assert.deepEqual(ran, [1]);
  for (const id of [2,3,4]) { now += 25; assert.equal(offer(id), true); tick(); }
  assert.deepEqual(closed, [2,3]);
  // Optional inputs remain owned by the scheduler; suspending only withdraws demand.
  assert.equal(reports(b, 1, [13, 13, 13, 13, 13, 13]).at(-1), 'suspended'); tick();
  assert.deepEqual(closed, [2,3,4]);
  assert.equal(offer(5), false);
  resolve(snap('face', 1, 0)); await turn();
  s.dispose();
  assert.deepEqual(ran, [1]);
  assert.deepEqual(closed, [2,3,4,5,1]);
  assert.deepEqual(published, []);
  assert.deepEqual(errors, []);
});
