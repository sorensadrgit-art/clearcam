import assert from 'node:assert/strict';
import test from 'node:test';
import { createAnatomySessionStore, sameCapture } from '../src/anatomy/anatomy-session-store.mjs';
import { createDevRecordingAuthority } from '../src/anatomy/dev-recording-authority.mjs';
import { createDevVisualDb } from '../src/anatomy/dev-visual-db.mjs';
import { SessionRecorder } from '../src/sessions/session-recorder.mjs';
import { SessionStorage } from '../src/sessions/session-storage.mjs';
import { exportToCSV, exportToJSON } from '../src/sessions/export-helpers.mjs';
import { TimelinePlayer } from '../src/sessions/timeline-player.mjs';

const key = 'kinelab_motion_dev_recordings_v1';
const lockName = 'kinelab-motion-dev-recordings-v1';
const epoch = 1893456000123;
const id = 'session_1893456000123';
const grant = Object.freeze({ consent: true, manualRecording: true });
const approved = Object.freeze({ ...grant, confirmed: true });
const uuid = '00000000-0000-4000-8000-000000000001';
const lost = timeMs => ({ timeMs, quality: 'lost', rigTransforms: [] });
const good = timeMs => ({ timeMs, quality: 'good',
  rigTransforms: [{ id: 'left-thigh', translation: [0, 1, -1], rotation: [0, 0, 0, 1] }] });
function deferred() {
  let resolve;
  const promise = new Promise(yes => { resolve = yes; });
  return { promise, resolve };
}

function memoryBoundary() {
  const bytes = new Map([['kinelab_sessions_index_v1', 'stock sentinel'],
    ['kinelab_session_data_' + id, 'same-id stock sentinel']]);
  const writes = [];
  let locked = false, tail = Promise.resolve();
  let mode = 'normal', failRead = false;
  return {
    bytes, writes,
    setMode(next) { mode = next; },
    failReads(value) { failRead = value; },
    storage: {
      getItem(k) {
        assert.equal(k, key, 'must never read stock keys');
        if (failRead) throw new Error('getItem unavailable');
        return bytes.get(k) ?? null;
      },
      setItem(k, text) {
        assert.equal(k, key, 'must never write stock keys');
        assert.equal(locked, true, 'every write must hold the shared lock');
        writes.push(text);
        if (mode === 'quota') throw Object.assign(new Error('full'), { name: 'QuotaExceededError' });
        if (mode !== 'noop') bytes.set(k, text);
        if (mode === 'unreadable-after-write') failRead = true;
      },
    },
    lockManager: {
      request(name, options, useLock) {
        assert.equal(name, lockName);
        assert.deepEqual(options, { mode: 'exclusive' });
        const result = tail.then(async () => {
          assert.equal(locked, false);
          locked = true;
          try { return await useLock({ name, mode: 'exclusive' }); }
          finally { locked = false; }
        });
        tail = result.catch(() => {});
        return result;
      },
    },
    hold() {
      const entered = deferred(), released = deferred();
      void this.lockManager.request(lockName, { mode: 'exclusive' }, async () => {
        entered.resolve();
        await released.promise;
      });
      return { entered: entered.promise, release: released.resolve };
    },
  };
}

// In-memory IDB boundary for the real development replay adapter. Transactions
// stage cloned values and publish only on synthetic completion, never on get/put.
function visualBoundary() {
  const stores = new Map();
  const opens = [];
  let failWrite = false;
  return {
    opens,
    failNextWrite() { failWrite = true; },
    payloads: () => [...(stores.get('sidecars')?.rows.values() ?? [])].filter(row => 'framesJson' in row),
    indexedDB: {
      open(name, version) {
        opens.push(name);
        const request = {};
        setImmediate(() => {
          const fresh = stores.size === 0;
          request.result = {
            version,
            objectStoreNames: { get length() { return stores.size; }, contains: k => stores.has(k) },
            createObjectStore(k, { keyPath = null } = {}) {
              const store = { keyPath, rows: new Map() };
              stores.set(k, store);
              return { createIndex(_name, path, { unique }) { store.index = { keyPath: path, unique }; } };
            },
            transaction(keys, mode) {
              const queue = [];
              const drafts = new Map(keys.map(k => [k, new Map(stores.get(k).rows)]));
              let aborted = false;
              const tx = {
                abort() { aborted = true; },
                objectStore(k) {
                  const { keyPath, index } = stores.get(k);
                  const draft = drafts.get(k);
                  const requestOp = op => { const r = {}; queue.push(() => { r.result = op(); r.onsuccess?.(); }); return r; };
                  const write = (row, key, add) => requestOp(() => {
                    assert.equal(mode, 'readwrite');
                    const address = JSON.stringify(keyPath ? row[keyPath] : key);
                    if (add && draft.has(address)) throw new Error('duplicate');
                    if (index?.unique && [...draft].some(([k, v]) => k !== address &&
                      v[index.keyPath] === row[index.keyPath])) throw new Error('duplicate index');
                    draft.set(address, structuredClone(row));
                  });
                  return {
                    keyPath, autoIncrement: false,
                    index: () => ({ ...index, multiEntry: false,
                      get: value => requestOp(() => structuredClone([...draft.values()].find(row => row[index.keyPath] === value))) }),
                    get: value => requestOp(() => structuredClone(draft.get(JSON.stringify(value)))),
                    add: (row, key) => write(row, key, true), put: row => write(row, undefined, false),
                  };
                },
              };
              setImmediate(() => {
                try {
                  for (let i = 0; i < queue.length && !aborted; i++) queue[i]();
                } catch { aborted = true; }
                if (mode === 'readwrite' && failWrite) { failWrite = false; aborted = true; }
                if (aborted) { tx.onabort?.(); return; }
                if (mode === 'readwrite') for (const [k, rows] of drafts) stores.get(k).rows = rows;
                tx.oncomplete?.();
              });
              return tx;
            },
            close() {},
          };
          if (fresh) request.onupgradeneeded?.({ oldVersion: 0, newVersion: version });
          request.onsuccess?.();
        });
        return request;
      },
    },
  };
}

function make(memory = memoryBoundary(), options = {}) {
  return createDevRecordingAuthority({ localPreview: true, storage: memory.storage,
    lockManager: memory.lockManager, crypto: { randomUUID: () => uuid }, ...options });
}
function clock(t) {
  let now = epoch;
  t.mock.method(Date, 'now', () => now);
  return value => { now = value; };
}
const frame = timestampMs => ({ timestampMs, landmarks: [{ x: .25, y: .5, z: .1, visibility: .9 }],
  angles: { leftKnee: 85.56 }, rawAngles: { leftKnee: 89.65 }, phase: 'tracking', status: 'active', reps: 1 });
async function reserve(app, visualReplay = false) {
  const result = await app.reserve({ ...grant, exerciseId: 'free', visualReplay });
  assert.equal(result.status, 'reserved');
  return result;
}
async function save(app, visualReplay = false) {
  const started = await reserve(app, visualReplay);
  assert.equal(app.recordFrame(started.receipt, frame(started.startTimeMs + 300)), 'accepted');
  const saved = await app.finalize(started.receipt);
  assert.equal(saved.status, 'saved');
  return saved.baseRecord;
}

test('manual capture reserves the exact recorder ID before minting a receipt; base bytes match stock exports', async t => {
  const setClock = clock(t);
  const memory = memoryBoundary();
  const app = make(memory);
  const lock = memory.hold();
  await lock.entered;
  const pending = app.reserve({ ...grant });
  setClock(epoch + 1); // The ID came from the real start, not the later lock or a replacement clock.
  assert.equal(memory.bytes.has(key), false);
  assert.equal(app.recordFrame({}, frame(100)), 'stale');
  lock.release();
  const started = await pending;
  assert.equal(started.status, 'reserved');
  assert.equal(started.visualStatus, 'skipped');
  assert.deepEqual(JSON.parse(memory.bytes.get(key)), { version: 1, highWaterMs: epoch, rows: [] });
  assert.equal(app.recordFrame(started.receipt, frame(started.startTimeMs + 300)), 'accepted');
  const saving = app.finalize(started.receipt);
  assert.equal(app.recordFrame(started.receipt, frame(started.startTimeMs + 301)), 'stale');
  assert.equal((await app.finalize(started.receipt)).status, 'stale');
  const saved = await saving;
  assert.equal(saved.status, 'saved');
  const base = saved.baseRecord;
  assert.equal(base.id, id);

  setClock(epoch);
  const stockRecorder = new SessionRecorder({ MediaRecorderClass: null });
  stockRecorder.start();
  stockRecorder.recordFrame(frame(stockRecorder.startTimeMs + 300));
  const legacySession = stockRecorder.stop();
  const stock = new Map();
  const library = new SessionStorage({ storage: {
    getItem: k => stock.get(k) ?? null, setItem: (k, v) => stock.set(k, v), removeItem: k => stock.delete(k),
  } });
  assert.equal(library.saveSession({ ...legacySession, recordedAt: base.recordedAt }), true);
  const legacyBase = library.getSession(id);
  assert.equal(exportToJSON(base), exportToJSON(legacyBase));
  assert.equal(exportToCSV(base), exportToCSV(legacyBase));
  assert.deepEqual(Object.getOwnPropertySymbols(base), []);
  assert.ok(Object.isFrozen(base.frames[0].angles));
  assert.equal(app.matchBase(base).baseId, id);
  assert.equal(app.matchBase(legacyBase), null);
  assert.equal(app.matchBase(structuredClone(base)), null);
  assert.equal(memory.bytes.get('kinelab_sessions_index_v1'), 'stock sentinel');
  assert.equal(memory.bytes.get('kinelab_session_data_' + id), 'same-id stock sentinel');
});

test('manual and local-preview checks do not inspect inputs or use storage or visual DB', async () => {
  const memory = memoryBoundary();
  const visual = visualBoundary();
  const app = make(memory, visual);
  const trap = () => assert.fail('ineligible input inspected');
  assert.equal((await app.reserve({ manualRecording: true, get consent() { trap(); }, get exerciseId() { trap(); } })).status, 'skipped');
  assert.equal((await app.reserve(Object.create(grant))).status, 'skipped');
  assert.equal(await app.delete({ ...grant, get confirmed() { trap(); }, get baseRecord() { trap(); } }), 'skipped');
  const disabled = make(memory, { ...visual, localPreview: false });
  assert.equal((await disabled.reserve(grant)).status, 'unavailable');
  assert.equal(disabled.read(id).status, 'unavailable');
  assert.equal(disabled.list().status, 'unavailable');
  assert.equal((await disabled.finalize({ id, frameCount: 99 })).status, 'stale');
  assert.deepEqual(memory.writes, []);
  assert.deepEqual(visual.opens, []);
});

test('shared reservation denies concurrent same millisecond, clock rollback and reuse after deleting last base', async t => {
  const setClock = clock(t);
  const memory = memoryBoundary();
  const a = make(memory), b = make(memory);
  const [one, two] = await Promise.all([a.reserve(grant), b.reserve(grant)]);
  assert.deepEqual([one.status, two.status], ['reserved', 'collision']);
  assert.equal(a.recordFrame(one.receipt, frame(one.startTimeMs + 300)), 'accepted');
  const { baseRecord } = await a.finalize(one.receipt);
  assert.equal(await a.delete({ ...approved, baseRecord }), 'removed');
  assert.deepEqual(JSON.parse(memory.bytes.get(key)), { version: 1, highWaterMs: epoch, rows: [] });
  const newTab = make(memory);
  assert.equal((await newTab.reserve(grant)).status, 'collision');
  setClock(epoch - 1);
  assert.equal((await newTab.reserve(grant)).status, 'collision');
  setClock('01893456000124'); // Exact SessionRecorder ID must be rejected, never trimmed or canonicalized.
  assert.equal((await newTab.reserve(grant)).status, 'invalid');
  setClock(epoch + 1);
  const next = await save(newTab);
  assert.notEqual(newTab.matchBase(next).captureId, '');
  assert.match(newTab.matchBase(next).captureId, /1893456000124/);
  assert.notEqual(newTab.matchBase(next).captureId, newTab.matchBase(next).baseVersion);
});

test('two accepted reservations commit out of order without replacing either row; canceled reservations still burn their ID', async t => {
  const setClock = clock(t);
  const memory = memoryBoundary();
  const a = make(memory), b = make(memory);
  const ra = await reserve(a);
  setClock(epoch + 1);
  const bb = await save(b);
  assert.equal(a.recordFrame(ra.receipt, frame(ra.startTimeMs + 50)), 'accepted');
  const aa = (await a.finalize(ra.receipt)).baseRecord;
  const entries = a.list().entries;
  assert.deepEqual(entries.map(x => x.id), [bb.id, aa.id]);
  assert.notEqual(a.matchBase(aa).captureId, b.matchBase(bb).captureId);
  assert.notEqual(a.matchBase(aa).baseVersion, b.matchBase(bb).baseVersion);
  setClock(epoch + 2);
  const rc = await reserve(a);
  assert.equal(a.cancel(rc.receipt), 'canceled');
  assert.equal(a.recordFrame(rc.receipt, frame(rc.startTimeMs + 100)), 'stale');
  assert.equal((await a.finalize(rc.receipt)).status, 'stale');
  assert.equal((await b.reserve(grant)).status, 'collision');
  assert.deepEqual(a.list().entries, entries);
});

test('matches only freshly branded committed readbacks, rejects a replaced row synchronously and rechecks deletion across tabs', async t => {
  const setClock = clock(t);
  const memory = memoryBoundary();
  const a = make(memory), b = make(memory);
  const original = await save(a);
  const binding = a.matchBase(original);
  assert.equal(b.matchBase(original), null);
  const fromB = b.read(id).baseRecord;
  assert.notEqual(fromB, original);
  assert.deepEqual(b.matchBase(fromB), binding);
  assert.equal(b.read(id + '\n').status, 'invalid');
  setClock(epoch + 1);
  await save(b);
  assert.deepEqual(a.matchBase(original), binding, 'unrelated row edits must not stale a valid base');

  // Simulate an externally substituted envelope: even reusing the same version,
  // a payload change must not authorize the already issued readback.
  const before = memory.bytes.get(key);
  const replaced = JSON.parse(before);
  replaced.rows[0].base.frames[0].angles.leftKnee = 44;
  memory.bytes.set(key, JSON.stringify(replaced));
  assert.equal(a.matchBase(original), null);
  assert.equal(b.matchBase(fromB), null);
  assert.notEqual(await b.delete({ ...approved, baseRecord: fromB }), 'removed');
  memory.bytes.set(key, before);
  assert.equal(a.matchBase(original), null, 'an observed replacement cannot reanimate a stale object');
  const fresh = make(memory);
  const reread = fresh.read(id).baseRecord;
  assert.deepEqual(fresh.matchBase(reread), binding);
  assert.equal(await fresh.delete({ ...approved, baseRecord: reread }), 'removed');
  assert.equal(fresh.matchBase(reread), null);
  assert.equal(a.read(id).status, 'missing');
  assert.equal(b.matchBase(fromB), null);
  assert.equal(a.list().entries.length, 1);
});

test('missing or invalid dependencies, malformed store and falsely successful writes fail closed', async t => {
  const setClock = clock(t);
  const memory = memoryBoundary();
  const app = make(memory);
  const visual = visualBoundary();
  for (const deps of [{ lockManager: null }, { storage: {} }, { crypto: {} },
    { crypto: { randomUUID: () => uuid + '\n' } },
    { lockManager: { request: (_n, _opts, cb) => cb({ name: lockName, mode: 'shared' }) } },
    { lockManager: { request: () => Promise.reject(new Error('no locks')) } }]) {
    assert.equal((await make(memory, { ...visual, ...deps }).reserve({ ...grant, visualReplay: true })).status, 'unavailable');
  }
  assert.equal((await save(app)).id, id);
  const prior = memory.bytes.get(key);
  const malformed = [
    '{broken', prior + '\n', prior.replace('"version":1', '"version":1,"version":1'),
    prior.replace('"version":1', '"version":2'), prior.replace('"hasVideo":false', '"hasVideo":true'),
    prior.replace('"rawAngles":{', '"frameImage":null,"rawAngles":{'),
    prior.replace('"durationMs":300', '"durationMs":299'),
  ];
  setClock(epoch + 1);
  for (const raw of malformed) {
    memory.bytes.set(key, raw);
    assert.equal(app.list().status, 'malformed');
    assert.equal(app.read(id).status, 'malformed');
    assert.equal((await app.reserve(grant)).status, 'malformed');
    assert.equal(memory.bytes.get(key), raw);
  }
  memory.bytes.set(key, prior);
  memory.setMode('noop');
  assert.equal((await app.reserve({ ...grant, visualReplay: true })).status, 'unverified');
  assert.equal(memory.bytes.get(key), prior);
  assert.deepEqual(visual.opens, []);
  memory.bytes.delete(key);
  memory.setMode('normal');
  assert.equal((await app.reserve(grant)).status, 'malformed', 'known high-water cannot silently reset');
});

test('a non-Web-Locks shim cannot start a write by invoking the callback and returning early', async t => {
  clock(t);
  const memory = memoryBoundary();
  let writes = 0;
  const a = make(memory, {
    storage: { ...memory.storage, setItem() { writes++; } },
    lockManager: { request(name, options, cb) { cb({ name, mode: options.mode }); } },
  });
  assert.equal((await a.reserve(grant)).status, 'unavailable');
  assert.equal(writes, 0);
});

test('cancel while waiting on the writer lock cannot publish a reservation or pending base', async t => {
  clock(t);
  const memory = memoryBoundary();
  const a = make(memory);
  const reserveLock = memory.hold();
  await reserveLock.entered;
  const reserving = a.reserve({ ...grant, visualReplay: true });
  assert.equal(a.cancel(), 'canceled');
  reserveLock.release();
  assert.equal((await reserving).status, 'stale');
  assert.deepEqual(memory.writes, []);

  const r = await reserve(a);
  assert.equal(a.recordFrame(r.receipt, frame(r.startTimeMs + 300)), 'accepted');
  const baseLock = memory.hold();
  await baseLock.entered;
  const saving = a.finalize(r.receipt);
  assert.equal(a.cancel(r.receipt), 'canceled');
  baseLock.release();
  assert.equal((await saving).status, 'stale');
  assert.equal(a.read(id).status, 'missing');
  assert.equal(memory.writes.length, 1); // Its successful reservation is not rolled back.
});

test('a recorder start failure resolves unavailable without initializing the preview store', async t => {
  t.mock.method(Date, 'now', () => { throw new Error('clock unavailable'); });
  const memory = memoryBoundary();
  const a = make(memory);
  assert.deepEqual(await a.reserve(grant), { status: 'unavailable' });
  assert.deepEqual(memory.writes, []);
});

test('quota and unreadable commit readbacks do not replace prior bases or publish an unverified one', async t => {
  const setClock = clock(t);
  const memory = memoryBoundary();
  const app = make(memory);
  const initial = await save(app);
  const prior = memory.bytes.get(key);
  setClock(epoch + 1);
  memory.setMode('quota');
  assert.equal((await app.reserve(grant)).status, 'quota');
  assert.equal(memory.bytes.get(key), prior);
  memory.setMode('normal');
  const pending = await reserve(app);
  const reservedBytes = memory.bytes.get(key);
  const visual = visualBoundary();
  assert.equal(app.recordFrame(pending.receipt, frame(pending.startTimeMs + 300)), 'accepted');
  memory.setMode('quota');
  assert.deepEqual(await app.finalize(pending.receipt), { status: 'quota', visualStatus: 'skipped' });
  assert.equal(memory.bytes.get(key), reservedBytes);
  assert.ok(app.matchBase(initial));
  assert.equal(app.read('session_1893456000124').status, 'missing');

  setClock(epoch + 2);
  memory.setMode('normal');
  const withVisual = make(memory, visual);
  const next = await reserve(withVisual, true);
  assert.equal(withVisual.recordFrame(next.receipt, frame(next.startTimeMs + 300)), 'accepted');
  assert.equal(withVisual.offerVisual(next.receipt, 100, () => lost(100)), 'accepted');
  memory.setMode('unreadable-after-write');
  const unverified = await withVisual.finalize(next.receipt);
  assert.equal(unverified.status, 'unverified');
  assert.equal('baseRecord' in unverified, false);
  assert.deepEqual(visual.opens, []);
  memory.failReads(false);
  memory.setMode('normal');
  assert.ok(app.matchBase(initial));
});

test('empty, invalid and oversized telemetry cannot partially commit', async t => {
  const setClock = clock(t);
  const memory = memoryBoundary();
  const a = make(memory);
  const empty = await reserve(a);
  assert.equal((await a.finalize(empty.receipt)).status, 'empty');
  setClock(epoch + 1);
  const outOfOrder = await reserve(a);
  assert.equal(a.recordFrame(outOfOrder.receipt, frame(outOfOrder.startTimeMs + 300)), 'accepted');
  assert.equal(a.recordFrame(outOfOrder.receipt, frame(outOfOrder.startTimeMs + 299)), 'invalid');
  assert.equal((await a.finalize(outOfOrder.receipt)).status, 'invalid');
  setClock(epoch + 2);
  const beyondTime = await reserve(a);
  assert.equal(a.recordFrame(beyondTime.receipt, frame(beyondTime.startTimeMs + 86_400_001)), 'invalid');
  assert.equal((await a.finalize(beyondTime.receipt)).status, 'invalid');
  setClock(epoch + 3);
  const long = await reserve(a);
  for (let i = 0; i < 1800; i++) assert.equal(a.recordFrame(long.receipt, frame(long.startTimeMs + i)), 'accepted');
  assert.equal(a.recordFrame(long.receipt, frame(long.startTimeMs + 1800)), 'full');
  assert.equal((await a.finalize(long.receipt)).status, 'full');
  setClock(epoch + 4);
  const dense = await reserve(a);
  const points = Array.from({ length: 33 }, () => ({ x: .5678, y: .5678, z: -.3456, visibility: .93 }));
  let finished = false;
  for (let i = 0; i < 1800; i++) {
    const status = a.recordFrame(dense.receipt, { ...frame(dense.startTimeMs + i), landmarks: points });
    if (status === 'full') { finished = true; break; }
    assert.equal(status, 'accepted');
  }
  assert.equal(finished, true, 'byte limit must hold even before the frame limit');
  assert.equal((await a.finalize(dense.receipt)).status, 'full');
  assert.deepEqual(a.list().entries, []);
});

test('the row limit is refused without eviction or a write, then a separately confirmed delete frees a slot', async t => {
  const setClock = clock(t);
  const memory = memoryBoundary();
  const a = make(memory);
  const oldest = await save(a);
  for (let i = 1; i < 8; i++) { setClock(epoch + i); await save(a); }
  const before = memory.bytes.get(key);
  const count = memory.writes.length;
  setClock(epoch + 8);
  assert.equal((await a.reserve(grant)).status, 'full');
  assert.equal(memory.writes.length, count);
  assert.equal(memory.bytes.get(key), before);
  assert.equal(await a.delete({ ...grant, baseRecord: oldest }), 'skipped');
  assert.equal(await a.delete({ ...approved, baseRecord: { ...oldest } }), 'unbound');
  assert.equal(await a.delete({ ...approved, baseRecord: oldest }), 'removed');
  assert.equal(a.list().entries.length, 7);
  await save(a);
  assert.equal(a.list().entries.length, 8);
});

test('the envelope size limit refuses a dense base without shrinking prior bases', async t => {
  const setClock = clock(t);
  const memory = memoryBoundary();
  const a = make(memory);
  const points = Array.from({ length: 33 }, () => ({ x: .5678, y: .5678, z: -.3456, visibility: .93 }));
  const addDense = async () => {
    const started = await reserve(a);
    for (let i = 0; i < 440; i++) assert.equal(a.recordFrame(started.receipt,
      { ...frame(started.startTimeMs + i), landmarks: points }), 'accepted');
    return a.finalize(started.receipt);
  };
  const first = await addDense();
  assert.equal(first.status, 'saved');
  setClock(epoch + 1);
  const second = await addDense();
  assert.equal(second.status, 'saved');
  setClock(epoch + 2);
  const third = await addDense();
  assert.equal(third.status, 'full');
  assert.equal(a.list().entries.length, 2);
  assert.ok(a.matchBase(first.baseRecord));
  assert.ok(a.matchBase(second.baseRecord));
});

test('the native adapter finishes against the exact saved brand before the receipt closes and opens via a fresh authority', async t => {
  clock(t);
  const memory = memoryBoundary();
  const visual = visualBoundary();
  const app = make(memory, visual);
  const started = await reserve(app, true);
  assert.equal(started.visualStatus, 'ready');
  assert.equal(app.offerVisual({ ...started.receipt }, 100, () => assert.fail('read forged source')), 'stale');
  assert.equal(app.recordFrame(started.receipt, frame(started.startTimeMs + 100)), 'accepted');
  assert.equal(app.recordFrame(started.receipt, frame(started.startTimeMs + 300)), 'accepted');
  assert.equal(app.offerVisual(started.receipt, 100, () => good(100)), 'accepted');
  assert.deepEqual(visual.opens, [], 'no DB open or persist before the base commit');
  const saving = app.finalize(started.receipt);
  assert.equal(app.offerVisual(started.receipt, 200, () => assert.fail('read source after stop')), 'stale');
  const saved = await saving;
  assert.equal(saved.status, 'saved');
  assert.equal(saved.visualStatus, 'saved');
  assert.equal(visual.payloads().length, 1);
  assert.equal(visual.payloads()[0].captureId, app.matchBase(saved.baseRecord).captureId);
  assert.equal(visual.payloads()[0].baseVersion, app.matchBase(saved.baseRecord).baseVersion);
  assert.doesNotMatch(exportToJSON(saved.baseRecord), /baseVersion|captureId|rigTransforms/);
  const reloaded = make(memory, visual);
  assert.equal((await reloaded.replay.open({ ...grant, baseRecord: saved.baseRecord })).status, 'unbound');
  const baseRecord = reloaded.read(id).baseRecord;
  const opened = await reloaded.replay.open({ ...grant, baseRecord });
  assert.equal(opened.status, 'loaded');
  const player = new TimelinePlayer();
  player.loadSession(baseRecord);
  assert.equal((await reloaded.replay.seek(opened.lease, player.getCurrentFrame().timeMs)).timeMs, 100);
  assert.equal(await reloaded.delete({ ...approved, baseRecord }), 'removed');
  assert.deepEqual(visual.payloads(), []);
  assert.equal(await reloaded.replay.seek(opened.lease, 100), null);
  assert.equal(app.matchBase(saved.baseRecord), null);
});

test('visual cleanup must prove exact removal before dropping a possibly linked base; failed base deletion is not success', async t => {
  clock(t);
  const memory = memoryBoundary();
  const visual = visualBoundary();
  const a = make(memory, visual);
  const started = await reserve(a, true);
  a.recordFrame(started.receipt, frame(started.startTimeMs + 300));
  a.offerVisual(started.receipt, 100, () => lost(100));
  const saved = await a.finalize(started.receipt);
  assert.equal(saved.visualStatus, 'saved');
  const before = memory.bytes.get(key);
  const unconfigured = make(memory);
  const fresh = unconfigured.read(id).baseRecord;
  assert.equal(await unconfigured.delete({ ...approved, baseRecord: fresh }), 'cleanup-unavailable');
  visual.failNextWrite();
  assert.equal(await a.delete({ ...approved, baseRecord: saved.baseRecord }), 'cleanup-unavailable');
  assert.equal(memory.bytes.get(key), before);
  assert.equal(visual.payloads().length, 1);
  assert.ok(a.matchBase(saved.baseRecord));
  memory.setMode('noop');
  assert.equal(await a.delete({ ...approved, baseRecord: saved.baseRecord }), 'unverified');
  assert.equal(memory.bytes.get(key), before);
  assert.equal(visual.payloads().length, 0);
  memory.setMode('normal');
  assert.equal(await a.delete({ ...approved, baseRecord: saved.baseRecord }), 'removed');
  assert.equal(a.read(id).status, 'missing');
});

test('visual unavailability and out-of-base samples do not compromise saved telemetry', async t => {
  const setClock = clock(t);
  const memory = memoryBoundary();
  const a = make(memory);
  const started = await reserve(a, true);
  assert.equal(started.visualStatus, 'unavailable');
  assert.equal(a.offerVisual(started.receipt, 100, () => assert.fail('read unavailable source')), 'stale');
  a.recordFrame(started.receipt, frame(started.startTimeMs + 300));
  const only = await a.finalize(started.receipt);
  assert.equal(only.status, 'saved');
  assert.equal(only.visualStatus, 'unavailable');
  assert.equal(await a.delete({ ...approved, baseRecord: only.baseRecord }), 'removed');

  const visual = visualBoundary();
  const b = make(memory, visual);
  setClock(epoch + 1);
  const rb = await reserve(b, true);
  b.recordFrame(rb.receipt, frame(rb.startTimeMs + 300));
  assert.equal(b.offerVisual(rb.receipt, 301, () => lost(301)), 'accepted');
  const outside = await b.finalize(rb.receipt);
  assert.equal(outside.status, 'saved');
  assert.equal(outside.visualStatus, 'invalid');
  assert.deepEqual(visual.opens, []);
  assert.ok(b.matchBase(outside.baseRecord));
});

test('two overlapping consented captures keep exact baseId and captureId isolation', async t => {
  const setClock = clock(t);
  const memory = memoryBoundary();
  const visual = visualBoundary();
  const app = make(memory, visual);
  const first = await reserve(app, true);
  setClock(epoch + 1);
  const second = await reserve(app, true);
  assert.equal(app.recordFrame(first.receipt, frame(first.startTimeMs + 300)), 'accepted');
  assert.equal(app.recordFrame(second.receipt, frame(second.startTimeMs + 300)), 'accepted');
  assert.equal(app.offerVisual(first.receipt, 100, () => lost(100)), 'accepted');
  assert.equal(app.offerVisual(second.receipt, 100, () => lost(100)), 'accepted');
  const savedFirst = await app.finalize(first.receipt);
  const savedSecond = await app.finalize(second.receipt);
  assert.equal(savedFirst.status, 'saved');
  assert.equal(savedSecond.status, 'saved');
  assert.equal(savedFirst.visualStatus, 'saved');
  assert.equal(savedSecond.visualStatus, 'saved');
  const firstRecord = savedFirst.baseRecord, secondRecord = savedSecond.baseRecord;
  const firstBinding = app.matchBase(firstRecord), secondBinding = app.matchBase(secondRecord);
  assert.notEqual(firstRecord.id, secondRecord.id);
  assert.equal(sameCapture(firstBinding, secondBinding), false);
  assert.notEqual(firstBinding.captureId, secondBinding.captureId);
  assert.equal((await app.replay.open({ ...grant, baseRecord: firstRecord })).status, 'loaded');
  assert.equal((await app.replay.open({ ...grant, baseRecord: secondRecord })).status, 'loaded');
  assert.equal(await app.delete({ ...approved, baseRecord: firstRecord }), 'removed');
  assert.equal(app.read(firstRecord.id).status, 'missing');
  assert.equal(app.matchBase(firstRecord), null);
  const remaining = app.read(secondRecord.id).baseRecord;
  assert.equal(remaining.id, secondRecord.id);
  assert.deepEqual(app.matchBase(remaining), secondBinding);
  assert.equal((await app.replay.open({ ...grant, baseRecord: remaining })).status, 'loaded');
  const store = createAnatomySessionStore({ db: createDevVisualDb({ indexedDB: visual.indexedDB }) });
  const access = { ...grant, allow: () => true };
  assert.equal((await store.load(secondBinding, access)).status, 'loaded');
  assert.equal((await store.load({ ...secondBinding, captureId: firstBinding.captureId }, access)).status, 'mismatch');
  assert.equal((await store.load({ ...firstBinding, captureId: secondBinding.captureId }, access)).status, 'mismatch');
  assert.equal(visual.payloads().length, 1);
  assert.equal(visual.payloads()[0].captureId, secondBinding.captureId);
});

test('visual collection stays default-off; status reports ownership and consent off', async t => {
  clock(t);
  const memory = memoryBoundary();
  const visual = visualBoundary();
  const app = make(memory, visual);
  const started = await reserve(app);
  const reported = app.status(started.receipt);
  assert.equal(reported.status, 'loaded');
  assert.equal(reported.baseId, id);
  assert.equal(reported.visualConsent, false);
  assert.match(reported.captureId, /^cap-1893456000123-/);
  let produced = false;
  assert.equal(app.offerVisual(started.receipt, 100, () => { produced = true; return lost(100); }), 'stale');
  assert.equal(produced, false);
  assert.equal(app.recordFrame(started.receipt, frame(started.startTimeMs + 300)), 'accepted');
  const saved = await app.finalize(started.receipt);
  assert.equal(saved.status, 'saved');
  assert.equal(saved.visualStatus, 'skipped');
  assert.deepEqual(visual.opens, []);
  const durable = app.status(started.receipt);
  assert.equal(durable.status, 'loaded');
  assert.equal(durable.baseId, id);
  assert.equal(durable.visualConsent, false);
  assert.equal(memory.bytes.get('kinelab_sessions_index_v1'), 'stock sentinel');
  assert.equal(memory.bytes.get('kinelab_session_data_' + id), 'same-id stock sentinel');
});

test('explicit visualReplay opt-in is queryable; revoke stops only that capture visual', async t => {
  const setClock = clock(t);
  const memory = memoryBoundary();
  const visual = visualBoundary();
  const app = make(memory, visual);
  const first = await reserve(app, true);
  assert.equal(first.visualStatus, 'ready');
  assert.equal(app.status(first.receipt).visualConsent, true);
  assert.equal(app.offerVisual(first.receipt, 100, () => lost(100)), 'accepted');
  setClock(epoch + 1);
  const second = await reserve(app, true);
  assert.equal(app.offerVisual(second.receipt, 100, () => lost(100)), 'accepted');
  assert.equal(app.revoke(first.receipt), 'revoked');
  assert.equal(app.status(first.receipt).visualConsent, false);
  assert.equal(app.status(second.receipt).visualConsent, true);
  assert.equal(app.offerVisual(first.receipt, 200, () => lost(200)), 'stale');
  assert.equal(app.offerVisual(second.receipt, 200, () => lost(200)), 'accepted');
  assert.equal(app.recordFrame(first.receipt, frame(first.startTimeMs + 300)), 'accepted');
  assert.equal(app.recordFrame(second.receipt, frame(second.startTimeMs + 300)), 'accepted');
  const savedFirst = await app.finalize(first.receipt);
  const savedSecond = await app.finalize(second.receipt);
  assert.equal(savedFirst.status, 'saved');
  assert.equal(savedSecond.status, 'saved');
  assert.notEqual(savedFirst.visualStatus, 'saved');
  assert.equal(savedSecond.visualStatus, 'saved');
  assert.equal(app.read(id).status, 'loaded');
  assert.equal(visual.payloads().length, 1);
  assert.equal(visual.payloads()[0].captureId, app.matchBase(savedSecond.baseRecord).captureId);
  assert.equal(memory.bytes.get('kinelab_sessions_index_v1'), 'stock sentinel');
});

for (const [action, outcome] of [['revoke', 'revoked'], ['erase', 'removed']]) {
  test(`exact-pair ${action} cuts off the active opaque receipt without touching its sibling`, async t => {
    const setClock = clock(t);
    const memory = memoryBoundary();
    const visual = visualBoundary();
    const app = make(memory, visual);
    const first = await reserve(app, true);
    setClock(epoch + 1);
    const second = await reserve(app, true);
    const { baseId, captureId } = app.status(first.receipt);
    const pair = { baseId, captureId };
    const sibling = app.status(second.receipt);
    for (const [selector, expected] of [[baseId, 'unbound'], [{ baseId }, 'unbound'], [{ captureId }, 'unbound'],
      [{ baseId, captureId: sibling.captureId }, 'mismatch'], [{ baseId: sibling.baseId, captureId }, 'mismatch'],
      [{ baseId, captureId: 'unowned-capture' }, 'mismatch']]) {
      assert.deepEqual(app.status(selector), { status: expected });
      assert.equal(app.revoke(selector), expected);
      assert.equal(await app.erase(selector), expected);
    }
    assert.equal(app.status(first.receipt).visualConsent, true);
    assert.equal(app.status(second.receipt).visualConsent, true);
    assert.equal(app.offerVisual(first.receipt, 100, () => good(100)), 'accepted');
    assert.equal(app.offerVisual(second.receipt, 100, () => good(100)), 'accepted');

    const changed = await app[action](pair);
    const consent = app.status(first.receipt).visualConsent;
    let produced = false;
    const later = app.offerVisual(first.receipt, 200, () => { produced = true; return good(200); });
    assert.deepEqual({ changed, consent, later, produced },
      { changed: outcome, consent: false, later: 'stale', produced: false });
    assert.equal(app.status(pair).visualConsent, false);
    assert.equal(app.offerVisual(second.receipt, 200, () => good(200)), 'accepted');
    assert.equal(app.status(second.receipt).visualConsent, true);
    assert.equal(app.recordFrame(first.receipt, frame(first.startTimeMs + 300)), 'accepted');
    assert.equal(app.recordFrame(second.receipt, frame(second.startTimeMs + 300)), 'accepted');

    const savedFirst = await app.finalize(first.receipt);
    assert.deepEqual([savedFirst.status, savedFirst.visualStatus], ['saved', 'revoked']);
    assert.deepEqual(visual.opens, [], 'cutoff must not open the sidecar store');
    setClock(epoch);
    const stock = new SessionRecorder({ MediaRecorderClass: null });
    stock.start();
    stock.recordFrame(frame(stock.startTimeMs + 300));
    const bytes = new Map();
    const library = new SessionStorage({ storage: { getItem: key => bytes.get(key) ?? null,
      setItem: (key, value) => bytes.set(key, value) } });
    assert.equal(library.saveSession({ ...stock.stop(), recordedAt: savedFirst.baseRecord.recordedAt }), true);
    const stockBase = library.getSession(baseId);
    assert.equal(exportToJSON(app.read(baseId).baseRecord), exportToJSON(stockBase));
    assert.equal(exportToCSV(app.read(baseId).baseRecord), exportToCSV(stockBase));
    if (action === 'erase') assert.equal(await app.erase(first.receipt), 'missing');
    const savedSecond = await app.finalize(second.receipt);
    assert.deepEqual([savedSecond.status, savedSecond.visualStatus], ['saved', 'saved']);
    assert.deepEqual(visual.payloads().map(row => row.captureId), [sibling.captureId]);
  });
}

test('exact-pair erase during a queued base save still cuts off visual without opening the sidecar store', async t => {
  clock(t);
  const memory = memoryBoundary();
  const visual = visualBoundary();
  const app = make(memory, visual);
  const { receipt, startTimeMs } = await reserve(app, true);
  const { baseId, captureId } = app.status(receipt);
  assert.equal(app.recordFrame(receipt, frame(startTimeMs + 300)), 'accepted');
  assert.equal(app.offerVisual(receipt, 100, () => good(100)), 'accepted');
  const lock = memory.hold();
  await lock.entered;
  const saving = app.finalize(receipt);
  const erasing = app.erase({ baseId, captureId });
  const consent = app.status(receipt).visualConsent;
  lock.release();
  const [saved, erased] = await Promise.all([saving, erasing]);
  assert.deepEqual({ base: saved.status, visual: saved.visualStatus, erased, consent },
    { base: 'saved', visual: 'stale', erased: 'removed', consent: false });
  assert.deepEqual(visual.opens, []);
  assert.equal(app.read(baseId).status, 'loaded');
});

test('queued erase cannot acknowledge a replacement for the verified unlinked base row', async t => {
  clock(t);
  const memory = memoryBoundary();
  const visual = visualBoundary();
  const readStorage = memory.storage.getItem;
  let substituted = false;
  memory.storage.getItem = k => {
    const raw = readStorage(k);
    const envelope = JSON.parse(raw);
    const row = envelope?.rows[0];
    if (row && !substituted) {
      assert.equal(row.visualMayExist, false);
      substituted = true;
      row.base.frames[0].angles.leftKnee = 42; // Keep the exact IDs, version and negative hint.
      memory.bytes.set(k, JSON.stringify(envelope));
    }
    return raw; // The original row was read back; the next read sees the replacement.
  };
  const app = make(memory, visual);
  const { receipt, startTimeMs } = await reserve(app, true);
  assert.equal(app.recordFrame(receipt, frame(startTimeMs + 300)), 'accepted');
  assert.equal(app.offerVisual(receipt, 100, () => good(100)), 'accepted');
  const lock = memory.hold();
  await lock.entered;
  const saving = app.finalize(receipt);
  const erasing = app.erase(receipt);
  lock.release();
  const [saved, erased] = await Promise.all([saving, erasing]);
  assert.equal(substituted, true);
  assert.deepEqual([saved.status, saved.visualStatus], ['unverified', 'stale']);
  assert.equal(erased, 'unavailable');
  assert.deepEqual(visual.opens, []);
});

test('status of a foreign or mixed identity does not leak the other capture', async t => {
  const setClock = clock(t);
  const memory = memoryBoundary();
  const visual = visualBoundary();
  const app = make(memory, visual);
  const first = await reserve(app, true);
  setClock(epoch + 1);
  const second = await reserve(app, true);
  app.recordFrame(first.receipt, frame(first.startTimeMs + 300));
  app.recordFrame(second.receipt, frame(second.startTimeMs + 300));
  app.offerVisual(first.receipt, 100, () => lost(100));
  app.offerVisual(second.receipt, 100, () => lost(100));
  const savedFirst = await app.finalize(first.receipt);
  const savedSecond = await app.finalize(second.receipt);
  const a = app.matchBase(savedFirst.baseRecord);
  const b = app.matchBase(savedSecond.baseRecord);
  const owned = app.status(first.receipt);
  assert.equal(owned.status, 'loaded');
  assert.equal(owned.baseId, a.baseId);
  assert.equal(owned.captureId, a.captureId);
  const other = app.status(second.receipt);
  assert.equal(other.baseId, b.baseId);
  assert.notEqual(other.baseId, a.baseId);
  assert.notEqual(other.captureId, a.captureId);
  const mixed = app.status({ baseId: a.baseId, captureId: b.captureId });
  assert.equal(mixed.status, 'mismatch');
  assert.equal('baseId' in mixed, false);
  assert.equal('captureId' in mixed, false);
  assert.equal('visualConsent' in mixed, false);
  assert.equal(app.status({}).status, 'unbound');
  assert.equal(app.status(Object.freeze(Object.create(null))).status, 'unbound');
});

test('erase deletes only the exact visual sidecar; mixed identity is mismatch', async t => {
  const setClock = clock(t);
  const memory = memoryBoundary();
  const visual = visualBoundary();
  const app = make(memory, visual);
  const first = await reserve(app, true);
  setClock(epoch + 1);
  const second = await reserve(app, true);
  assert.equal(app.recordFrame(first.receipt, frame(first.startTimeMs + 300)), 'accepted');
  assert.equal(app.recordFrame(second.receipt, frame(second.startTimeMs + 300)), 'accepted');
  assert.equal(app.offerVisual(first.receipt, 100, () => lost(100)), 'accepted');
  assert.equal(app.offerVisual(second.receipt, 100, () => lost(100)), 'accepted');
  const savedFirst = await app.finalize(first.receipt);
  const savedSecond = await app.finalize(second.receipt);
  const firstRecord = savedFirst.baseRecord, secondRecord = savedSecond.baseRecord;
  const firstBinding = app.matchBase(firstRecord), secondBinding = app.matchBase(secondRecord);
  assert.equal(visual.payloads().length, 2);
  assert.equal(await app.erase({ baseId: firstBinding.baseId, captureId: secondBinding.captureId }), 'mismatch');
  assert.equal(visual.payloads().length, 2);
  assert.equal(app.read(firstRecord.id).status, 'loaded');
  assert.equal(app.read(secondRecord.id).status, 'loaded');
  const pair = { baseId: firstBinding.baseId, captureId: firstBinding.captureId };
  const exports = [exportToJSON(firstRecord), exportToCSV(firstRecord)];
  assert.equal(app.revoke(pair), 'revoked');
  assert.equal(app.status(first.receipt).visualConsent, false);
  assert.equal(visual.payloads().length, 2, 'settled revoke is not erasure');
  assert.equal(await app.erase(pair), 'removed');
  assert.equal(app.read(firstRecord.id).status, 'loaded');
  assert.equal(app.matchBase(app.read(firstRecord.id).baseRecord).captureId, firstBinding.captureId);
  assert.equal(visual.payloads().length, 1);
  assert.equal(visual.payloads()[0].captureId, secondBinding.captureId);
  const remaining = app.read(secondRecord.id).baseRecord;
  assert.equal((await app.replay.open({ ...grant, baseRecord: remaining })).status, 'loaded');
  const firstAgain = app.read(firstRecord.id).baseRecord;
  assert.equal((await app.replay.open({ ...grant, baseRecord: firstAgain })).status, 'missing');
  assert.deepEqual([exportToJSON(firstAgain), exportToCSV(firstAgain)], exports);
  assert.doesNotMatch(exportToJSON(firstAgain), /captureId|rigTransforms/);
  assert.equal(memory.bytes.get('kinelab_sessions_index_v1'), 'stock sentinel');
  assert.equal(memory.bytes.get('kinelab_session_data_' + id), 'same-id stock sentinel');
});

test('missing storage and already-erased erase fail closed without throwing', async t => {
  clock(t);
  const memory = memoryBoundary();
  const visual = visualBoundary();
  const app = make(memory, visual);
  const started = await reserve(app, true);
  assert.equal(app.recordFrame(started.receipt, frame(started.startTimeMs + 300)), 'accepted');
  assert.equal(app.offerVisual(started.receipt, 100, () => lost(100)), 'accepted');
  const saved = await app.finalize(started.receipt);
  assert.equal(saved.status, 'saved');
  assert.equal(await app.erase(started.receipt), 'removed');
  assert.equal(await app.erase(started.receipt), 'missing');
  assert.equal(app.read(id).status, 'loaded');
  const disabled = make(memory, { ...visual, localPreview: false });
  assert.equal(disabled.status(started.receipt).status, 'unavailable');
  assert.equal(disabled.revoke(started.receipt), 'unavailable');
  assert.equal(await disabled.erase(started.receipt), 'unavailable');
  const brokenVisual = make(memory);
  const later = await (async () => {
    const setClock = clock(t);
    setClock(epoch + 1);
    const pending = await reserve(brokenVisual, true);
    brokenVisual.recordFrame(pending.receipt, frame(pending.startTimeMs + 300));
    return pending;
  })();
  assert.equal(await brokenVisual.erase(later.receipt), 'unavailable');
  assert.equal(brokenVisual.read('session_1893456000124').status, 'missing');
});
