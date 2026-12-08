import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate as turn } from 'node:timers/promises';
import { createAnatomySessionStore } from './input/anatomy-session-store.mjs';
import { selectVisualFrame } from './input/select-visual-frame.mjs';
import { encodeVisualFrame } from './input/visual-frame.mjs';

const { createReplayCoordinator } = process.env.REPLAY_COORDINATOR_VARIANT === 'unfenced'
  ? await import('./unfenced-baseline.mjs')
  : await import('./replay-coordinator.mjs');

const id = 'fixture-replay';
const optIn = Object.freeze({ consent: true, manualRecording: true });
const good = (timeMs) => encodeVisualFrame({ timeMs, consent: true, quality: 'good', rigTransforms: [
  { id: 'left-thigh', translation: [0, 1, -1], rotation: [0, 0, 0, 1] },
] }, timeMs);
const lost = (timeMs) => encodeVisualFrame({ timeMs, consent: true, quality: 'lost', rigTransforms: [] }, timeMs);

function deferred() {
  let resolve, reject;
  const promise = new Promise((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}

function fixture() {
  const sidecars = new Map();
  const holds = new Map();
  const trace = [];
  async function mutate(op, key, commit) {
    trace.push(`${op}:start:${key}`);
    const hold = holds.get(op);
    if (hold) {
      holds.delete(op);
      hold.start.resolve();
      try { await hold.finish.promise; }
      catch (error) { trace.push(`${op}:reject:${key}`); throw error; }
    }
    commit();
    trace.push(`${op}:commit:${key}`);
  }
  const store = createAnatomySessionStore({ db: {
    put: (key, value) => mutate('put', key, () => sidecars.set(key, value)),
    get: async (key) => sidecars.get(key),
    delete: (key) => mutate('delete', key, () => sidecars.delete(key)),
  } });
  return {
    store, trace, coordinator: createReplayCoordinator({ store }),
    holdNext(op) {
      assert(!holds.has(op));
      const start = deferred();
      const finish = deferred();
      holds.set(op, { start, finish });
      return { started: start.promise, commit: finish.resolve, reject: finish.reject };
    },
  };
}

function begin(coordinator, sessionId = id) {
  const result = coordinator.begin(sessionId, optIn);
  assert.equal(result.status, 'ready');
  return result.recording;
}

test('regression: revocation drops unread queued and new saves, without deleting', async (t) => {
  const { coordinator, store, trace, holdNext } = fixture();
  const recording = begin(coordinator);
  const hold = holdNext('put');
  const inFlight = recording.save(() => [good(100)]);
  await hold.started;
  let queuedReads = 0, newReads = 0;
  const queued = recording.save(() => { queuedReads++; return [good(420)]; });
  assert.equal(recording.revoke(), 'revoked');
  const after = recording.save(() => { newReads++; return [good(840)]; });
  hold.commit();
  const statuses = await Promise.all([inFlight, queued, after]);
  t.diagnostic(JSON.stringify({ queuedReads, newReads, statuses, trace }));
  assert.equal(queuedReads, 0, 'queued frames were read after revocation');
  assert.equal(newReads, 0, 'new frames were read after revocation');
  assert.deepEqual(statuses, ['saved', 'skipped', 'skipped']);
  assert.equal((await store.load(id)).frames?.[0]?.timeMs, 100);
  assert.deepEqual(trace, [`put:start:${id}`, `put:commit:${id}`]);
});

test('regression: explicit deletion waits for a late successful put and leaves no sidecar', async (t) => {
  const { coordinator, store, trace, holdNext } = fixture();
  const recording = begin(coordinator);
  const hold = holdNext('put');
  const saving = recording.save(() => [good(100)]);
  await hold.started;
  let settled = false;
  const removing = recording.remove().then((status) => { settled = true; return status; });
  await turn(); // Flush ready work, but do not release the held transaction.
  const settledBeforePut = settled;
  hold.commit();
  const statuses = await Promise.all([saving, removing]);
  const result = await store.load(id);
  t.diagnostic(JSON.stringify({ settledBeforePut, statuses, loadStatus: result.status, trace }));
  assert.equal(result.status, 'missing', 'a late successful put recreated the deleted sidecar');
  assert.equal(settledBeforePut, false, 'remove resolved while the put could still commit');
  assert.deepEqual(statuses, ['saved', 'removed']);
  assert.deepEqual(trace, [`put:start:${id}`, `put:commit:${id}`, `delete:start:${id}`, `delete:commit:${id}`]);
});

test('regression: stale handles cannot save, delete, or revoke the next generation of the same key', async (t) => {
  const { coordinator, store, trace } = fixture();
  const old = begin(coordinator);
  const current = begin(coordinator);
  assert.equal(await current.save(() => [good(420)]), 'saved');
  let staleReads = 0;
  const staleSave = await old.save(() => { staleReads++; return [lost(460)]; });
  const staleDelete = await old.remove();
  const staleRevoke = old.revoke();
  const after = await store.load(id);
  t.diagnostic(JSON.stringify({ staleReads, staleSave, staleDelete, staleRevoke, loadStatus: after.status, trace }));
  assert.equal(selectVisualFrame(after.frames, 500)?.timeMs, 420, 'the old generation changed the new sidecar');
  assert.deepEqual([staleSave, staleDelete, staleRevoke, staleReads], ['stale', 'stale', 'stale', 0]);
  assert.equal(await current.save(() => [good(520)]), 'saved', 'the old revoke closed the new save gate');
});

test('the lane holds at most one waiting source and coalesces removal while draining', async () => {
  const { coordinator, store, trace, holdNext } = fixture();
  const recording = begin(coordinator);
  const put = holdNext('put');
  const deleting = holdNext('delete');
  const saving = recording.save(() => [good(100)]);
  await put.started;
  let reads = 0;
  const unread = () => { reads++; return [good(420)]; };
  const queued = recording.save(unread);
  const overflow = recording.save(unread);
  assert.equal(coordinator.begin('another-key', optIn).status, 'busy');
  const remove = recording.remove();
  assert.equal(recording.remove(), remove);
  const after = recording.save(unread);
  put.commit();
  await deleting.started;
  assert.equal(coordinator.begin(id, optIn).status, 'busy');
  deleting.commit();
  assert.deepEqual(await Promise.all([saving, queued, overflow, remove, after]),
    ['saved', 'skipped', 'busy', 'removed', 'skipped']);
  assert.equal(reads, 0);
  assert.equal(trace.filter(event => event === `delete:start:${id}`).length, 1);
  assert.equal((await store.load(id)).status, 'missing');
  assert.equal(await begin(coordinator).save(() => [good(840)]), 'saved');
});

test('without both explicit own flags there is no automatic save or source read', async () => {
  const { coordinator, trace } = fixture();
  let flagReads = 0, frameReads = 0;
  const source = () => { frameReads++; return [good(100)]; };
  for (const options of [undefined, { consent: true }, { manualRecording: true },
    { consent: 1, manualRecording: true }, Object.create(optIn),
    { get consent() { flagReads++; return true; }, manualRecording: true }]) {
    const { recording } = coordinator.begin(id, options);
    assert.equal(await recording.save(source), 'skipped');
  }
  assert.equal(coordinator.begin('Bad-Key', optIn).status, 'invalid');
  begin(coordinator); // Opt-in opens the gate, not the recorder.
  assert.deepEqual([flagReads, frameReads, trace], [0, 0, []]);
});

test('revoking while an invoked frame producer is pending prevents its later put', async () => {
  const { coordinator, store, trace } = fixture();
  const recording = begin(coordinator);
  const source = deferred();
  const started = deferred();
  const saving = recording.save(() => { started.resolve(); return source.promise; });
  await started.promise;
  assert.equal(recording.revoke(), 'revoked');
  source.resolve([good(100)]);
  assert.equal(await saving, 'skipped');
  assert.equal((await store.load(id)).status, 'missing');
  assert.deepEqual(trace, []);
});

test('a rejected put surfaces unavailable and does not replace the previous sidecar', async () => {
  const { coordinator, store, holdNext } = fixture();
  const recording = begin(coordinator);
  assert.equal(await recording.save(() => [good(100)]), 'saved');
  const hold = holdNext('put');
  const failing = recording.save(() => [good(420)]);
  await hold.started;
  hold.reject(new Error('fake quota'));
  assert.equal(await failing, 'unavailable');
  assert.equal((await store.load(id)).frames?.[0]?.timeMs, 100);
  assert.equal(await recording.save(() => [good(520)]), 'saved');
});

test('a rejected deletion is reported and is explicitly retryable with saves still fenced', async () => {
  const { coordinator, store, holdNext } = fixture();
  const recording = begin(coordinator);
  assert.equal(await recording.save(() => [good(100)]), 'saved');
  const hold = holdNext('delete');
  const removing = recording.remove();
  await hold.started;
  hold.reject(new Error('fake delete abort'));
  assert.equal(await removing, 'unavailable');
  assert.equal((await store.load(id)).status, 'loaded');
  let reads = 0;
  assert.equal(await recording.save(() => { reads++; return [good(420)]; }), 'skipped');
  assert.equal(reads, 0);
  assert.equal(await recording.remove(), 'removed');
  assert.equal((await store.load(id)).status, 'missing');
});

test('an authorized queued source runs only after the earlier put settles', async () => {
  const { coordinator, store, holdNext } = fixture();
  const recording = begin(coordinator);
  const first = holdNext('put');
  const saving = recording.save(() => [good(100)]);
  await first.started;
  let reads = 0;
  const queued = recording.save(() => { reads++; return [good(420)]; });
  await turn();
  const beforeCommit = reads;
  first.commit();
  assert.deepEqual(await Promise.all([saving, queued]), ['saved', 'saved']);
  assert.deepEqual([beforeCommit, reads], [0, 1]);
  assert.equal((await store.load(id)).frames?.[0]?.timeMs, 420);
});

test('the pinned codec, store and selector still replay good and lost frames with legacy absence', async () => {
  const { coordinator, store } = fixture();
  assert.equal(await begin(coordinator).save(() => [good(100), lost(260), good(420)]), 'saved');
  const { status, frames } = await store.load(id);
  assert.equal(status, 'loaded');
  assert.equal(selectVisualFrame(frames, 259)?.timeMs, 100);
  assert.equal(selectVisualFrame(frames, 260), null);
  assert.equal(selectVisualFrame(frames, 420)?.timeMs, 420);
  const legacy = await store.load('fixture-legacy');
  assert.deepEqual(legacy, { status: 'missing', frames: null });
  assert.equal(selectVisualFrame(legacy.frames, 420), null);
});
