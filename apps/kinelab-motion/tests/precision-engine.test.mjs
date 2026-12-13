import test from 'node:test';
import assert from 'node:assert/strict';
import { PrecisionEngine } from '../src/precision/precision-engine.mjs';
import { generateSquatSequence } from '../bench/synthetic-pose.mjs';

const frames = generateSquatSequence({ reps: 2, seed: 3 }).frames;
const run = (engine, list, from = 0, conf = null) => list.map((f, i) => {
  const lm = conf === null || !f.landmarks ? f.landmarks : f.landmarks.map(p => ({ ...p, visibility: conf, presence: conf }));
  engine.validate(lm, from + i * 33, 0.55, 16 / 9, 20);
  return engine.judge({ timeMs: from + i * 33 });
});

test('clean frames are measurements and the panel says so in words', () => {
  const e = new PrecisionEngine('adaptive');
  assert.equal(e.status().level, 'waiting');
  const verdicts = run(e, frames.slice(0, 120));
  assert.ok(verdicts.every(v => v.usable));
  const s = e.status();
  assert.equal(s.level, 'good');
  assert.equal(s.levelText, 'Measuring');
  assert.equal(s.reason, null);
  assert.equal(s.framesMeasured, 1);
  assert.equal(s.enhancement, 'off');
  for (const v of Object.values(s)) assert.ok(typeof v !== 'string' || !v.includes('%'));
});

test('no person is "waiting"; a brief dropout is held; a long one is sustained but not a lost person', () => {
  const e = new PrecisionEngine();
  run(e, frames.slice(0, 30));
  e.validate(null, 1000, 0.55, 1);
  const gone = e.judge({ timeMs: 1000 });
  assert.deepEqual([gone.usable, gone.lost], [false, true]);
  assert.equal(e.status().level, 'waiting');
  assert.equal(e.status().reason, 'No person tracked');

  const e2 = new PrecisionEngine();
  run(e2, frames.slice(0, 30));
  e2.validate(frames[30].landmarks, 1000, 0.55, 16 / 9);
  const brief = e2.judge({ timeMs: 1000, measurementAvailable: false });
  assert.deepEqual([brief.usable, brief.sustained, brief.lost], [false, false, false]);
  e2.validate(frames[31].landmarks, 1500, 0.55, 16 / 9);
  const long = e2.judge({ timeMs: 1500, measurementAvailable: false });
  // The person is still there: the exercise's own partial-tracking rules decide, not "tracking lost".
  assert.deepEqual([long.usable, long.sustained, long.lost], [false, true, false]);
});

test('modes change the gate: confidence that passes Adaptive is rejected in Low Light', () => {
  const a = new PrecisionEngine('adaptive');
  const l = new PrecisionEngine('lowLight');
  assert.ok(run(a, frames.slice(0, 20), 0, 0.62).every(v => v.usable));
  const strict = run(l, frames.slice(0, 20), 0, 0.62);
  assert.ok(strict.every(v => !v.usable && v.reasons.includes('low-confidence')));
  assert.equal(new PrecisionEngine('nonsense').mode, 'adaptive');
  l.noteImageQuality({ level: 'poor', meanLuma: 20, issues: [{ id: 'underexposed', guidance: 'Add light in front of you' }] });
  assert.equal(l.status().lighting, 'poor');
  assert.equal(l.status().lightingGuidance, 'Add light in front of you');
});

test('enhancement is never applied outside Low Light, and only kept there when it measurably helps', () => {
  const a = new PrecisionEngine('precision');
  run(a, frames.slice(0, 200));
  assert.equal(a.enhancementArm, 'none');
  assert.equal(a.enhancementState, 'off');

  // Same tracking quality whatever the arm: nothing to gain, so the input stays unprocessed.
  const flat = new PrecisionEngine('lowLight');
  assert.equal(flat.enhancementState, 'waiting');
  flat.validate(frames[0].landmarks, 0, 0.55, 16 / 9, 20);
  assert.equal(flat.enhancementState, 'waiting', 'no brightness sample yet: nothing to choose gamma from');
  flat.noteImageQuality({ level: 'fair', meanLuma: 60, issues: [] });
  flat.validate(null, 10, 0.55, 1);
  assert.equal(flat.enhancementState, 'waiting', 'an empty room does not start the trial');
  const arms = new Set();
  for (let i = 0; i < 200; i++) { arms.add(flat.enhancementArm); flat.validate(frames[i].landmarks, 33 + i * 33, 0.55, 16 / 9, 20); }
  assert.deepEqual([...arms], ['none', 'gamma', 'gamma+clahe', 'gamma+denoise']);
  assert.equal(flat.enhancementState, 'not-helpful');
  assert.equal(flat.enhancementArm, 'none');

  // Confidence is clearly higher while 'gamma' is applied: it is adopted.
  const gain = new PrecisionEngine('lowLight');
  gain.noteImageQuality({ level: 'fair', meanLuma: 40, issues: [] });
  for (let i = 0; i < 200; i++) {
    const conf = gain.enhancementArm === 'gamma' ? 0.95 : 0.75;
    gain.validate(frames[i].landmarks.map(p => ({ ...p, visibility: conf, presence: conf })), i * 33, 0.55, 16 / 9, 20);
  }
  assert.equal(gain.enhancementState, 'on');
  assert.equal(gain.enhancementArm, 'gamma');
  assert.equal(gain.status().enhancementArm, 'gamma');

  // The light changes: the earlier result is discarded and the trial runs again.
  gain.noteImageQuality({ level: 'good', meanLuma: 120, issues: [] });
  assert.equal(gain.enhancementState, 'waiting');
  assert.equal(gain.enhancementArm, 'none');
});

test('a side-on body is judged on its visible side, an upper-body movement on arms and trunk', () => {
  const hide = (lm, indices) => lm.map((p, i) => (indices.includes(i) ? { ...p, visibility: 0.1 } : p));
  // Far (right) side hidden behind the body.
  const side = new PrecisionEngine('precision');
  const farHidden = frames.slice(0, 30).map(f => ({ ...f, landmarks: hide(f.landmarks, [12, 14, 16, 24, 26, 28]) }));
  assert.ok(run(side, farHidden).every(v => v.usable));

  // Legs out of frame: unusable for a squat, fine for a shoulder movement.
  const noLegs = frames.slice(0, 30).map(f => ({ ...f, landmarks: hide(f.landmarks, [25, 26, 27, 28]) }));
  const lower = new PrecisionEngine('adaptive');
  assert.ok(run(lower, noLegs).every(v => !v.usable && v.reasons.includes('landmarks-missing')));
  const upper = new PrecisionEngine('adaptive');
  upper.setMovement({ upperBody: true });
  assert.ok(run(upper, noLegs).every(v => v.usable));
});

test('reset clears the session', () => {
  const e = new PrecisionEngine('lowLight');
  run(e, frames.slice(0, 60));
  e.noteImageQuality({ level: 'fair', meanLuma: 60, issues: [] });
  run(e, frames.slice(60, 70), 2000);
  assert.equal(e.enhancementState, 'testing');
  e.reset();
  assert.equal(e.status().frames, 0);
  assert.equal(e.status().level, 'waiting');
  assert.equal(e.enhancementState, 'waiting');
});
