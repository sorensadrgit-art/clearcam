import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
let witness;
const result = () => witness ??= import('./stock-output-parity.mjs').then(async api => ({
  ...await api.runStockOutputWitness(), compareStockOutputs: api.compareStockOutputs,
}));
const first = rows => rows[0];
const replaceAt = (rows, index, fields) => rows.with(index, { ...rows[index], ...fields });
const replaceFirst = (rows, fields) => replaceAt(rows, 0, fields);
const noKnees = row => ({ ...row.angles, leftKnee: null, rightKnee: null });
const loss = { tracking: 'lost', phase: 'ready', status: 'tracking-lost' };
const cliPath = fileURLToPath(new URL('./stock-output-parity.mjs', import.meta.url));
const exerciseUrl = new URL('../../../apps/kinelab-motion/src/exercises/squat-exercise.mjs', import.meta.url);

function runCliWithExerciseFault(code) {
  // Perturb only the child's stock exercise; exercise the real CLI exit path without a production fault switch.
  const preload = `import { SquatExercise } from ${JSON.stringify(exerciseUrl.href)};\n${code}`;
  return spawnSync(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(preload)}`, cliPath],
    { encoding: 'utf8' });
}

function runCliWithOutputFault(code) {
  // Keep the real update history intact so a label change does not change the stock measurements or later real cues.
  const run = runCliWithExerciseFault(`
    const update = SquatExercise.prototype.update;
    const stockStates = new WeakMap();
    let firstArm;
    SquatExercise.prototype.update = function(state, frame) {
      firstArm ??= this;
      const stock = update.call(this, stockStates.get(this) ?? state, frame);
      stockStates.set(this, stock);
      const i = frame.timestampMs / 50;
      ${code}
      return stock;
    };
  `);
  assert.ifError(run.error);
  assert.ok(run.stdout, run.stderr);
  const report = JSON.parse(run.stdout);
  assert.equal(report.formalAcceptance, false);
  assert.equal(report.controlsVerified, true);
  return { exit: run.status, report };
}

test('same synthetic clip yields real stock angles and two rep transitions with optional work ON', async () => {
  const { off, on, comparison } = await result();
  assert.equal(comparison.status, 'comparable');
  assert.equal(comparison.expectedFrames, 173);
  assert.equal(comparison.commonUsableFrames, 171);
  for (const arm of [off, on]) {
    const knees = arm.rows.map(row => row.angles.leftKnee).filter(Number.isFinite);
    assert.ok(Math.max(...knees) > 165);
    assert.ok(Math.min(...knees) < 100);
    assert.deepEqual(arm.rows.filter(row => row.status === 'completed').map(row => row.reps), [1, 2]);
    assert.equal(arm.rows.at(-1).reps, 2);
  }
  assert.deepEqual(comparison.coverage.off, { usable: 171, lost: 2, unusable: 0, unknown: 0 });
  assert.deepEqual(comparison.coverage.on, comparison.coverage.off);
  assert.deepEqual(off.optional, { factories: 0, visibleRigFrames: 0, disposals: 0, errors: 0 });
  assert.deepEqual(on.optional, { factories: 1, visibleRigFrames: 171, disposals: 1, errors: 0 });
});

test('pairs measured outputs by source-frame identity rather than receipt order', async () => {
  const { off, on, compareStockOutputs } = await result();
  assert.equal(compareStockOutputs(off.rows, on.rows.toReversed()).status, 'comparable');
});

test('detects exact angle, per-joint coverage and tracking drift on common source frames', async () => {
  const { off, on, compareStockOutputs } = await result();
  const row = first(on.rows);
  for (const [field, change] of [
    ['angles', { angles: { ...row.angles, leftKnee: row.angles.leftKnee - 0.01 } }],
    ['angles', { angles: { ...row.angles, leftKnee: null } }],
    ['tracking', { tracking: 'partial' }],
  ]) {
    const report = compareStockOutputs(off.rows, replaceFirst(on.rows, change));
    assert.equal(report.status, 'mismatch');
    assert.deepEqual(report.mismatches, [{ sourceFrameId: row.sourceFrameId, fields: [field] }]);
  }
});

test('rejects both-empty or truncated output against the full source denominator', async () => {
  const { off, on, compareStockOutputs } = await result();
  const empty = compareStockOutputs([], []);
  assert.equal(empty.status, 'insufficient');
  assert.equal(empty.coverage.off.unknown, 173);
  assert.equal(empty.coverage.on.unknown, 173);
  const short = compareStockOutputs(off.rows, on.rows.slice(1));
  assert.equal(short.status, 'insufficient');
  assert.equal(short.coverage.on.unknown, 1);
  assert.equal(short.coverage.on.lost, 2);
  assert.deepEqual(short.issues.on.missing, [first(on.rows).sourceFrameId]);
});

test('refuses duplicate and unexpected source identities even with complete output length', async () => {
  const { off, on, compareStockOutputs } = await result();
  const duplicate = compareStockOutputs(off.rows, [on.rows[1], ...on.rows.slice(1)]);
  assert.equal(duplicate.status, 'insufficient');
  assert.deepEqual(duplicate.issues.on.duplicate, [on.rows[1].sourceFrameId]);
  assert.equal(duplicate.coverage.on.unknown, 2);
  const unexpected = compareStockOutputs(off.rows, [...on.rows, { ...first(on.rows), sourceFrameId: 'other-clip:0' }]);
  assert.equal(unexpected.status, 'insufficient');
  assert.equal(unexpected.issues.on.unexpectedRows, 1);
});

test('does not count mismatched source metadata or malformed measurements as known output', async () => {
  const { off, on, compareStockOutputs } = await result();
  const row = first(on.rows);
  for (const change of [{ timeMs: row.timeMs + 1 }, { angles: {} },
    { angles: { ...row.angles, leftKnee: NaN } }, { reps: undefined }, { tracking: null }]) {
    const report = compareStockOutputs(off.rows, replaceFirst(on.rows, change));
    assert.equal(report.status, 'insufficient');
    assert.equal(report.coverage.on.unknown, 1);
    assert.deepEqual(report.issues.on.invalid, [row.sourceFrameId]);
  }
});

test('rejects angle-vacuous output even when both arms agree', async () => {
  const { off, compareStockOutputs } = await result();
  const noAngles = off.rows.map(row => ({ ...row, reps: 0, phase: 'ready', status: 'tracking-lost',
    angles: Object.fromEntries(Object.keys(row.angles).map(key => [key, null])) }));
  const report = compareStockOutputs(noAngles, noAngles);
  assert.equal(report.status, 'insufficient');
  assert.deepEqual(report.coverage.off, { usable: 0, lost: 2, unusable: 171, unknown: 0 });
});

for (const [name, index, change, matched] of [
  ['nonzero initial count', 0, () => ({ reps: 1 }), 2],
  ['phantom initial completion', 0, () => ({ reps: 1, status: 'completed' }), 2],
  ['completion on source loss', 4, () => ({ reps: 1, status: 'completed' }), 2],
  ['completion on low visibility', 78, () => ({ tracking: 'lost' }), 1],
  ['completion with only non-knee angles', 78, row => ({ angles: noKnees(row) }), 1],
  ['completion without increment', 78, () => ({ reps: 0 }), 1],
  ['completion with a count jump', 78, () => ({ reps: 2 }), 1],
  ['count increment without completion', 1, () => ({ reps: 1 }), 2],
  ['count reset after completion', 79, () => ({ reps: 0 }), 2],
  ['measured return to ready without completion', 70, () => ({ phase: 'ready', status: 'lowering' }), 2],
  ['initial finishing without a down phase', 0, () => ({ phase: 'down', status: 'finishing' }), 2],
  ['unrecognized status', 0, () => ({ status: 'bogus' }), 2],
  ['pre-update waiting status', 0, () => ({ status: 'waiting' }), 2],
  ['wrong phase for a known status', 0, () => ({ phase: 'down' }), 2],
  ['false tracking loss with a measured knee', 0, () => ({ status: 'tracking-lost' }), 2],
  ['angle above 180', 0, row => ({ angles: { ...row.angles, leftKnee: 180.01 } }), 2],
  ['negative angle', 0, row => ({ angles: { ...row.angles, leftKnee: -0.01 } }), 2],
  ['explicit absent pose relabeled as measurable', 4, row => ({ tracking: 'good', status: 'ready',
    angles: { ...row.angles, leftKnee: 170 } }), 2],
  ['explicit absent pose relabeled as partial', 5, () => ({ tracking: 'partial' }), 2],
  ['retained angle on explicit absent pose', 5, row => ({ angles: { ...row.angles, leftElbow: 90 } }), 2],
]) {
  test(`rejects matching ${name}`, async () => {
    const { off, compareStockOutputs } = await result();
    const rows = replaceAt(off.rows, index, change(off.rows[index]));
    const report = compareStockOutputs(rows, rows.toReversed());
    assert.equal(report.status, 'insufficient');
    assert.equal(report.matchedRepCompletions, matched);
    assert.deepEqual(report.mismatches, []);
    for (const arm of ['off', 'on']) {
      assert.deepEqual(report.issues[arm].invalid, [off.rows[index].sourceFrameId]);
      assert.equal(report.coverage[arm].unknown, 1);
    }
  });
}

test('does not credit completion through a missing or invalid predecessor', async () => {
  const { off, compareStockOutputs } = await result();
  for (const predecessor of ['missing', 'duplicate', 'invalid']) {
    const rows = predecessor === 'missing' ? off.rows.toSpliced(77, 1)
      : predecessor === 'duplicate' ? [...off.rows, off.rows[77]]
      : replaceAt(off.rows, 77, { status: 'bogus' });
    const report = compareStockOutputs(rows, rows);
    assert.equal(report.status, 'insufficient');
    assert.equal(report.matchedRepCompletions, 1);
    assert.deepEqual(report.issues.off[predecessor], predecessor === 'invalid'
      ? [off.rows[77].sourceFrameId, off.rows[78].sourceFrameId] : [off.rows[77].sourceFrameId]);
    assert.equal(report.issues.off.invalid.at(-1), off.rows[78].sourceFrameId);
    assert.equal(report.coverage.off.unknown, 2);
  }
});

test('cannot seed a steady nonzero count through one unknown initial frame', async () => {
  const { off, compareStockOutputs } = await result();
  const rows = off.rows.map((row, index) => ({ ...row, reps: 1, phase: 'ready',
    status: index === 0 ? 'completed' : row.tracking === 'lost' ? 'tracking-lost' : 'ready' }));
  const report = compareStockOutputs(rows, rows.toReversed());
  assert.equal(report.status, 'insufficient');
  assert.equal(report.matchedRepCompletions, 0);
  assert.deepEqual(report.issues.on.invalid.slice(0, 2), [off.rows[0].sourceFrameId, off.rows[1].sourceFrameId]);
});

test('does not credit a mirrored third bout pasted into the fixed clip tail', async () => {
  const { off, compareStockOutputs } = await result();
  const rows = off.rows.map((row, index) => {
    if (index < 139) return row;
    if (index > 170) return { ...row, reps: 3 };
    const { angles, phase, status } = off.rows[index - 92];
    return { ...row, angles, phase, status, reps: index === 170 ? 3 : 2 };
  });
  const report = compareStockOutputs(rows, rows.toReversed());
  assert.equal(report.status, 'insufficient');
  assert.equal(report.matchedRepCompletions, 2);
  for (const arm of ['off', 'on']) assert.ok(report.issues[arm].invalid.includes(off.rows[170].sourceFrameId));
});

test('preserves independent differences before and after unknown rows in either arm', async () => {
  const { off, compareStockOutputs } = await result();
  const angles = index => ({ angles: { ...off.rows[index].angles, leftKnee: off.rows[index].angles.leftKnee - 0.01 } });
  const different = replaceAt(replaceAt(off.rows, 6, angles(6)), 79, angles(79));
  for (const uncertain of [off.rows.toSpliced(78, 1), replaceAt(off.rows, 78, { reps: 2 })]) {
    for (const [before, after, arm] of [[uncertain, different, 'off'], [different, uncertain, 'on']]) {
      const report = compareStockOutputs(before, after);
      assert.equal(report.status, 'mismatch');
      assert.equal(report.coverage[arm].unknown, 1);
      assert.deepEqual(report.mismatches, [6, 79].map(index => ({ sourceFrameId: off.rows[index].sourceFrameId,
        fields: ['angles'] })));
    }
  }
});

test('detects valid phase and repetition drift after a missed rep on loss', async () => {
  const { off, compareStockOutputs } = await result();
  const rows = replaceAt(replaceAt(off.rows, 77, loss), 78, loss)
    .map((row, index) => index < 78 ? row : { ...row, reps: row.reps - 1 });
  const report = compareStockOutputs(off.rows, rows);
  assert.equal(report.status, 'mismatch');
  assert.deepEqual(report.issues.on.invalid, []);
  assert.equal(report.coverage.on.lost, 4);
  assert.deepEqual(report.mismatches.slice(0, 3), [
    { sourceFrameId: off.rows[77].sourceFrameId, fields: ['tracking', 'phase', 'status'] },
    { sourceFrameId: off.rows[78].sourceFrameId, fields: ['tracking', 'reps', 'status'] },
    { sourceFrameId: off.rows[79].sourceFrameId, fields: ['reps'] },
  ]);
});

test('matching tracking and knee availability drift cannot qualify the pinned clip', async () => {
  const { off, compareStockOutputs } = await result();
  let rows = replaceAt(off.rows, 1, loss); // Low visibility is not an absent image/world pose.
  rows = replaceAt(rows, 2, { angles: { ...rows[2].angles, leftElbow: 0, rightElbow: 180 } });
  rows = replaceAt(rows, 78, { tracking: 'partial', angles: { ...rows[78].angles, leftKnee: null } });
  const report = compareStockOutputs(rows, rows.toReversed());
  assert.equal(report.status, 'insufficient');
  for (const arm of ['off', 'on']) assert.deepEqual(report.issues[arm].measurementDrift, [rows[1].sourceFrameId, rows[78].sourceFrameId]);
  assert.deepEqual(report.coverage.off, { usable: 170, lost: 3, unusable: 0, unknown: 0 });
  assert.equal(report.matchedRepCompletions, 2);
});

test('rejects either mirrored extra loss or mirrored missing knee independently', async () => {
  const { off, compareStockOutputs } = await result();
  for (const change of [loss, { angles: { ...off.rows[1].angles, leftKnee: null } }]) {
    const rows = replaceAt(off.rows, 1, change);
    const report = compareStockOutputs(rows, rows.toReversed());
    assert.equal(report.status, 'insufficient');
    assert.deepEqual(report.mismatches, []);
    assert.equal(report.matchedRepCompletions, 2);
    for (const arm of ['off', 'on']) {
      assert.deepEqual(report.issues[arm].measurementDrift, [rows[1].sourceFrameId]);
      assert.equal(report.coverage[arm].unknown, 0);
    }
  }
});

test('reference replay requires 350 ms even after two standing confirmations', async () => {
  const { replayStockState } = await import('./stock-output-parity.mjs');
  const { createSquatState } = await import('../../../apps/kinelab-motion/src/exercises/squat-exercise.mjs');
  const cue = (knee, span) => ({ tracking: 'good', selectedKnee: knee, leftKnee: knee, rightKnee: knee, span });
  let state = replayStockState(createSquatState(), cue(170, 1), null, 0);
  state = replayStockState(state, cue(100, .8), null, 50);
  state = replayStockState(state, cue(100, .8), null, 100);
  assert.equal(state.phase, 'down');
  assert.equal(state.enteredDownAt, 100);
  state = replayStockState(state, cue(170, 1), null, 400);
  state = replayStockState(state, cue(170, 1), null, 449);
  assert.equal(state.upFrames, 2);
  assert.equal(state.status, 'finishing');
  assert.equal(state.reps, 0);
  state = replayStockState(state, cue(170, 1), null, 450);
  assert.equal(state.status, 'completed');
  assert.equal(state.reps, 1);
});

test('CLI emits a non-qualification receipt from a real run', () => {
  const run = spawnSync(process.execPath, [cliPath], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  const report = JSON.parse(run.stdout);
  assert.equal(report.formalAcceptance, false);
  assert.equal(report.comparison.status, 'comparable');
  assert.equal(report.comparison.matchedRepCompletions, 2);
  assert.deepEqual([report.off.finalReps, report.on.finalReps], [2, 2]);
  assert.equal(report.on.optional.visibleRigFrames, 171);
});

test('CLI exits nonzero if both arms have only one verified completion despite both controls', () => {
  const run = runCliWithExerciseFault(`
    const update = SquatExercise.prototype.update;
    SquatExercise.prototype.update = function(state, frame) {
      // Keep the second squat below the minimum duration using the real update.
      return update.call(this, state.reps === 1 && state.phase === 'down'
        ? { ...state, enteredDownAt: frame.timestampMs } : state, frame);
    };
  `);
  assert.equal(run.status, 1, run.stderr || run.stdout);
  const report = JSON.parse(run.stdout);
  assert.equal(report.formalAcceptance, false);
  assert.equal(report.controlsVerified, true);
  assert.equal(report.comparison.status, 'insufficient');
  assert.equal(report.comparison.expectedFrames, 173);
  assert.equal(report.comparison.commonFrames, 133);
  assert.equal(report.comparison.matchedRepCompletions, 1);
  for (const arm of ['off', 'on']) assert.equal(report.comparison.issues[arm].invalid[0], 't22-synthetic-squat-v1:133');
  assert.deepEqual([report.off.finalReps, report.on.finalReps], [1, 1]);
});

test('CLI exits nonzero and does not report a phantom completion on explicit loss', () => {
  const run = runCliWithExerciseFault(`
    const update = SquatExercise.prototype.update;
    SquatExercise.prototype.update = function(state, frame) {
      const next = update.call(this, frame.timestampMs === 250 ? { ...state, reps: 0 } : state, frame);
      return frame.timestampMs === 200 ? { ...next, status: 'completed', reps: 1 } : next;
    };
  `);
  assert.equal(run.status, 1, run.stderr || run.stdout);
  const report = JSON.parse(run.stdout);
  assert.equal(report.formalAcceptance, false);
  assert.equal(report.controlsVerified, true);
  assert.equal(report.comparison.status, 'insufficient');
  assert.equal(report.comparison.matchedRepCompletions, 2);
  for (const arm of ['off', 'on']) {
    assert.deepEqual(report.comparison.issues[arm].invalid, ['t22-synthetic-squat-v1:4']);
    assert.deepEqual(report[arm].repCompletionFrames, ['t22-synthetic-squat-v1:78', 't22-synthetic-squat-v1:133']);
  }
});

for (const [name, frame, code, matched] of [
  ['a completion only 50 ms into down', 50, `
    if (i === 50) return { ...stock, phase: 'ready', status: 'completed', reps: 1 };
    if (i > 50 && i <= 78) return { ...stock, phase: 'ready',
      status: stock.lastKneeAngle > 145 ? 'ready' : 'lowering', reps: 1 };
  `, 1],
  ['a completion on only one standing sample', 77, `
    if (i === 77) return { ...stock, phase: 'ready', status: 'completed', reps: 1 };
    if (i === 78) return { ...stock, status: 'ready' };
  `, 1],
  ['down entry on the first standing frame', 0, `
    if (i < 4) return { ...stock, phase: 'down', status: i === 0 ? 'rise' : 'finishing' };
  `, 2],
  ['finishing while both cues are below standing', 50, `
    if (i === 50) return { ...stock, status: 'finishing' };
  `, 2],
  ['rise while both cues indicate standing', 77, `
    if (i === 77) return { ...stock, status: 'rise' };
  `, 1],
  ['lowering on a later standing frame', 6, `
    if (i === 6) return { ...stock, status: 'lowering' };
  `, 2],
]) {
  test(`CLI rejects mirrored stock contradiction: ${name}`, () => {
    const { exit, report } = runCliWithOutputFault(code);
    assert.equal(exit, 1, `CLI returned ${report.comparison.status} with ${report.comparison.matchedRepCompletions} completions`);
    assert.equal(report.comparison.status, 'insufficient');
    assert.equal(report.comparison.matchedRepCompletions, matched);
    assert.deepEqual(report.comparison.mismatches, []);
    for (const arm of ['off', 'on']) {
      assert.ok(report.comparison.issues[arm].invalid.includes(`t22-synthetic-squat-v1:${frame}`));
      assert.ok(report.comparison.coverage[arm].unknown > 0);
    }
  });
}

test('CLI reports one-sided valid knee angle drift as a mismatch, not unknown coverage', () => {
  const { exit, report } = runCliWithOutputFault(`
    if (this !== firstArm && i === 23) frame.angles.leftKnee -= 0.01;
  `);
  assert.equal(exit, 1);
  assert.equal(report.comparison.status, 'mismatch');
  assert.equal(report.comparison.commonFrames, 173);
  assert.equal(report.comparison.matchedRepCompletions, 2);
  assert.deepEqual(report.comparison.mismatches, [{ sourceFrameId: 't22-synthetic-squat-v1:23', fields: ['angles'] }]);
});

test('CLI retains the genuine hip-assisted completion below a 155 degree selected knee', () => {
  const { exit, report } = runCliWithOutputFault(`
    if (i === 133 && !(stock.status === 'completed' && stock.lastKneeAngle === 154.74 && stock.depthRatio === 0.990)) {
      throw new Error('Stock hip-assisted completion missing');
    }
  `);
  assert.equal(exit, 0);
  assert.equal(report.comparison.matchedRepCompletions, 2);
  assert.deepEqual(report.on.repCompletionFrames, ['t22-synthetic-squat-v1:78', 't22-synthetic-squat-v1:133']);
});
