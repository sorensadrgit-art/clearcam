import test from 'node:test';
import assert from 'node:assert/strict';
import { PrecisionEngine } from '../src/precision/precision-engine.mjs';
import { restartObservedMovement } from '../src/precision/exercise-observation.mjs';
import { SquatExercise } from '../src/exercises/squat-exercise.mjs';
import { SingleLegBalanceExercise } from '../src/exercises/balance-exercise.mjs';

test('maximum preserves a brief rep interruption but aborts sustained rejected measurements', () => {
  const engine = new PrecisionEngine('maximum');
  assert.deepEqual(engine.dispatch({ usable: false, sustained: false, lost: true }), { held: true, lost: false, rejected: true });
  assert.deepEqual(engine.dispatch({ usable: false, sustained: true, lost: false }), { held: false, lost: true, rejected: true });
  assert.deepEqual(engine.dispatch({ usable: true, sustained: false, lost: false }), { held: false, lost: false, rejected: false });
});

test('a rejected balance frame immediately breaks timed accumulation', () => {
  const engine = new PrecisionEngine('maximum');
  assert.deepEqual(engine.dispatch({ usable: false, sustained: false, lost: false }, { timed: true }), { held: false, lost: true, rejected: true });
  const exercise = new SingleLegBalanceExercise();
  const state = { ...exercise.createState(), phase: 'holding', currentHoldSec: 2, bestHoldSec: 2, totalHoldSec: 5, feetDownObserved: true };
  const resumed = restartObservedMovement(exercise, state);
  assert.equal(resumed.currentHoldSec, 0); assert.equal(resumed.feetDownObserved, false);
  assert.equal(resumed.bestHoldSec, 2); assert.equal(resumed.totalHoldSec, 5);
});

test('an aborted squat cannot count a partial bent-to-standing cycle on reacquisition', () => {
  const exercise = new SquatExercise();
  let state = restartObservedMovement(exercise, { ...exercise.createState(), armed: true, phase: 'ascending', reps: 4 });
  assert.equal(state.armed, false); assert.equal(state.reps, 4);
  for (let i = 0; i < 10; i++) state = exercise.update(state, { angles: { leftKnee: 90, rightKnee: 90 }, landmarks: null, timestampMs: 600 + i * 33, trackingQuality: 'good' });
  for (let i = 0; i < 10; i++) state = exercise.update(state, { angles: { leftKnee: 175, rightKnee: 175 }, landmarks: null, timestampMs: 1000 + i * 33, trackingQuality: 'good' });
  assert.equal(state.reps, 4, 'a fresh observed starting posture is required before a new cycle');
});
