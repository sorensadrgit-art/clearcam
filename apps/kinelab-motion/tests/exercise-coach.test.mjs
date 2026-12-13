import test from 'node:test';
import assert from 'node:assert/strict';
import { generateSquatSequence } from '../bench/synthetic-pose.mjs';
import { ExerciseRegistry } from '../src/exercises/exercise-registry.mjs';
import { createExerciseCoach } from '../src/exercises/exercise-coach.mjs';

const frames = generateSquatSequence({ reps: 2, seed: 3 }).frames;
const frame = (i) => ({ landmarks: frames[i].landmarks, timestampMs: i * 33, width: 1280, height: 720 });
for (const exercise of new ExerciseRegistry().getAll()) {
  test(exercise.id + ' provides view, local cues, telemetry and recovery on loss', () => {
    const coach = createExerciseCoach(exercise.id.replaceAll('_', '-'));
    const result = coach.update(frame(0));
    assert.equal(result.camera, exercise.recommendedCamera);
    assert.equal(result.id, exercise.id);
    assert.ok(result.feedback && result.telemetry.length);
    assert.equal(result.unit, exercise.type === 'hold' ? 'seconds' : 'reps');
    const lost = coach.update({ ...frame(1), landmarks: null });
    assert.equal(lost.measured, false);
    assert.equal(lost.missing.length, exercise.requiredLandmarks.length);
    assert.equal(lost.value, 0);
    assert.ok(lost.feedback);
    coach.reset();
    assert.deepEqual(coach.update(frame(0)), result);
  });
}
test('squat coaching counts full cycles and isolates sessions', () => {
  const coach = createExerciseCoach('squat');
  let result;
  for (let i = 0; i < frames.length; i++) result = coach.update(frame(i));
  assert.equal(result.value, 2);
  assert.equal(createExerciseCoach('squat').update(frame(0)).value, 0);
});
test('invalid frames and options cannot advance a session', () => {
  assert.throws(() => createExerciseCoach('unknown'), RangeError);
  assert.throws(() => createExerciseCoach('lunge', 'constructor'), RangeError);
  const coach = createExerciseCoach('lunge', 'strict');
  coach.update(frame(0));
  assert.throws(() => coach.update(frame(0)), RangeError);
  assert.throws(() => coach.update({ ...frame(1), width: 0 }), RangeError);
  const data = frame(1);
  const points = data.landmarks.map(p => ({ ...p, visibility: .6 }));
  assert.equal(coach.update({ ...data, landmarks: points }).measured, false);
});
