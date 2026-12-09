import test from 'node:test';
import assert from 'node:assert/strict';
import { SessionRecorder } from '../src/sessions/session-recorder.mjs';
import { SessionStorage } from '../src/sessions/session-storage.mjs';
import { exportToCSV, exportToJSON } from '../src/sessions/export-helpers.mjs';
import { createDevStockVisualReplay } from '../src/anatomy/dev-stock-visual-replay.mjs';
import { createStockBaseWitness } from '../src/anatomy/dev-stock-visual-base.mjs';

function storageFixture() {
  const entries = new Map();
  return { entries, getItem: key => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, value), removeItem: key => entries.delete(key) };
}

function record(recorder, startTimeMs) {
  recorder.recordFrame({ timestampMs: startTimeMs + 100, landmarks: [{ x: .5, y: .25, visibility: 1 }],
    angles: { leftKnee: 93.24 }, rawAngles: { leftKnee: 91 }, phase: 'up', status: 'active', reps: 2 });
}

function setup(overrides = {}) {
  const storage = storageFixture();
  const recorder = new SessionRecorder({ MediaRecorderClass: null });
  let opens = 0;
  const visual = createDevStockVisualReplay({ localPreview: true, recorder, storage, crypto: globalThis.crypto,
    indexedDB: { open() { opens++; throw Error('No IndexedDB in this fixture'); } }, ...overrides });
  return { storage, recorder, visual, opens: () => opens };
}

test('nonliteral or inherited manual start cannot start the real recorder', () => {
  const { recorder, storage, visual, opens } = setup();
  for (const input of [undefined, { consent: true }, { manualRecording: 1, consent: true },
    Object.create({ manualRecording: true }), { get manualRecording() { assert.fail('accessor executed'); } }]) {
    assert.equal(visual.start(input).status, 'skipped');
  }
  assert.equal(recorder.isRecording, false);
  assert.equal(storage.entries.size, 0);
  assert.equal(opens(), 0);
});

test('real REC without separate literal consent saves byte-identical stock data and exports', async () => {
  const { recorder, storage, visual, opens } = setup();
  const options = Object.assign(Object.create({ consent: true }), { manualRecording: true, exerciseId: 'squat' });
  const { status, receipt, startTimeMs, visualStatus } = visual.start(options);
  assert.equal(status, 'started');
  assert.equal(visualStatus, 'skipped');
  assert.equal(recorder.isRecording, true);
  assert.equal(visual.offer(receipt, 100, () => assert.fail('producer executed')), 'stale');
  record(recorder, startTimeMs);
  const stopped = await visual.finish(receipt);
  assert.equal(stopped.status, 'saved');
  assert.equal((await stopped.completion).visualStatus, 'skipped');
  const stored = new SessionStorage({ storage }).getSession(stopped.sessionData.id);
  const { videoBlob, ...base } = stopped.sessionData;
  assert.equal(videoBlob, null);
  assert.equal(storage.entries.size, 2);
  assert.equal(storage.getItem(`kinelab_session_data_${base.id}`), JSON.stringify(base));
  assert.equal(exportToJSON(visual.getSession(base.id)), exportToJSON(stored));
  assert.match(exportToCSV(visual.getSession(base.id)), /100,0.100,"up","active",2,93.2,/);
  assert.equal((await visual.open({ consent: true, baseRecord: stored })).status, 'unbound');
  assert.equal(opens(), 0);
});

test('missing native coordination or the local-preview gate fails closed without blocking base save', async () => {
  for (const [overrides, expected] of [[{}, 'unavailable'], [{ localPreview: false }, 'skipped']]) {
    const { recorder, storage, visual, opens } = setup(overrides);
    const started = visual.start({ manualRecording: true, consent: true });
    assert.equal(started.visualStatus, expected);
    assert.equal(visual.offer(started.receipt, 100, () => assert.fail('producer executed')), 'stale');
    record(recorder, started.startTimeMs);
    const stopped = await visual.finish(started.receipt);
    assert.equal(stopped.status, 'saved');
    assert.equal((await stopped.completion).visualStatus, expected);
    assert.equal(new SessionStorage({ storage }).getSession(stopped.sessionData.id).frames[0].reps, 2);
    assert.equal(opens(), 0);
  }
});

test('existing recorder work and wrong receipts cannot be stopped or collected by the adapter', async () => {
  const { recorder, visual } = setup();
  recorder.start();
  record(recorder, recorder.startTimeMs);
  assert.equal(visual.start({ manualRecording: true, consent: true }).status, 'busy');
  assert.equal((await visual.finish({})).status, 'stale');
  assert.equal(recorder.isRecording, true);
  assert.equal(recorder.stop().frames[0].reps, 2);
});

test('required realm fence failure preserves the stopped data but does not mutate stock', async () => {
  const { recorder, storage, visual, opens } = setup({ cooperatingRealm: true });
  const started = visual.start({ manualRecording: true, consent: false });
  assert.equal(started.status, 'started');
  assert.equal(recorder.isRecording, true);
  record(recorder, started.startTimeMs);
  const stopped = await visual.finish(started.receipt);
  assert.equal(stopped.status, 'authority-unavailable');
  assert.equal(stopped.sessionData.frames[0].reps, 2);
  assert.equal((await stopped.completion).cleanupStatus, 'pending');
  assert.equal(storage.entries.size, 0);
  assert.equal(opens(), 0);
});

test('unavailable, duplicate, or stale stock index prevents writes before the stock operation', () => {
  const index = 'kinelab_sessions_index_v1', id = 'session_1';
  for (const failure of [null, '[]', JSON.stringify([{ id }, { id }])]) {
    const storage = storageFixture(), stock = new SessionStorage({ storage });
    assert.equal(stock.saveSession({ id, hasVideo: false }), true);
    const before = [...storage.entries];
    const witness = createStockBaseWitness({ ...storage, getItem(key) {
      if (key !== index) return storage.getItem(key);
      if (failure === null) throw Error('fixture index unavailable');
      return failure;
    } });
    const result = witness.mutate(store => store.saveSession({ id: 'session_2' }), {
      candidateId: 'session_2', occupied: [id],
    });
    assert.deepEqual([result.value, result.uncertain, result.removed, result.ambiguous], [false, true, [], []]);
    assert.deepEqual([...storage.entries], before);
  }
});

test('index-only stock delete cannot grant physical erasure of its target or touch its peer', () => {
  const index = 'kinelab_sessions_index_v1', target = 'session_1', peer = 'session_2';
  const storage = storageFixture(), stock = new SessionStorage({ storage });
  for (const id of [target, peer]) assert.equal(stock.saveSession({ id, hasVideo: false }), true);
  const key = `kinelab_session_data_${target}`, raw = storage.getItem(key);
  let writing = false;
  const witness = createStockBaseWitness({ ...storage,
    setItem(key, raw) { storage.setItem(key, raw); if (key === index) writing = true; },
    getItem(name) { if (writing && name === key) throw Error('fixture data unavailable'); return storage.getItem(name); },
  });
  const result = witness.mutate(store => store.deleteSession(target), { target, occupied: [target, peer] });
  assert.deepEqual([result.value, result.uncertain, result.removed, result.ambiguous], [false, true, [], [target]]);
  assert.equal(storage.getItem(key), raw);
  assert.deepEqual(stock.getIndex().map(({ id }) => id), [peer]);
  assert.equal(stock.getSession(peer).id, peer);
});
