import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
let witness;
const result = () => witness ??= import('./stock-output-parity.mjs').then(async api => ({
  ...await api.runStockOutputWitness(), compareStockOutputs: api.compareStockOutputs,
}));
const first = rows => rows[0];
const replaceFirst = (rows, fields) => [{ ...first(rows), ...fields }, ...rows.slice(1)];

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

test('detects exact angle, per-joint coverage and repetition drift on common source frames', async () => {
  const { off, on, compareStockOutputs } = await result();
  const row = first(on.rows);
  for (const [field, change] of [
    ['angles', { angles: { ...row.angles, leftKnee: row.angles.leftKnee - 0.01 } }],
    ['angles', { angles: { ...row.angles, leftKnee: null } }],
    ['reps', { reps: row.reps + 1 }],
    ['phase', { phase: 'down' }],
    ['tracking', { tracking: 'lost' }],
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

test('equal rows without a finite angle or without rep completions are insufficient', async () => {
  const { off, compareStockOutputs } = await result();
  const noAngles = off.rows.map(row => ({ ...row,
    angles: Object.fromEntries(Object.keys(row.angles).map(key => [key, null])) }));
  const angleReport = compareStockOutputs(noAngles, noAngles);
  assert.equal(angleReport.status, 'insufficient');
  assert.deepEqual(angleReport.coverage.off, { usable: 0, lost: 2, unusable: 171, unknown: 0 });
  const noReps = off.rows.map(row => ({ ...row, reps: 0,
    status: row.status === 'completed' ? 'ready' : row.status }));
  assert.equal(compareStockOutputs(noReps, noReps).status, 'insufficient');
});

test('CLI emits a non-qualification receipt from a real run', () => {
  const path = fileURLToPath(new URL('./stock-output-parity.mjs', import.meta.url));
  const run = spawnSync(process.execPath, [path], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  const report = JSON.parse(run.stdout);
  assert.equal(report.formalAcceptance, false);
  assert.equal(report.comparison.status, 'comparable');
  assert.deepEqual([report.off.finalReps, report.on.finalReps], [2, 2]);
  assert.equal(report.on.optional.visibleRigFrames, 171);
});
