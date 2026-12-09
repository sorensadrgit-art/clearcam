import assert from 'node:assert/strict';
import test from 'node:test';
import { createDevelopmentReplay } from '../src/anatomy/dev-replay-runtime.mjs';
import { createDevRecordingAuthority } from '../src/anatomy/dev-recording-authority.mjs';
import { SessionRecorder } from '../src/sessions/session-recorder.mjs';
import { SessionStorage } from '../src/sessions/session-storage.mjs';
import { TimelinePlayer } from '../src/sessions/timeline-player.mjs';
import { exportToCSV, exportToJSON } from '../src/sessions/export-helpers.mjs';

const grant = Object.freeze({ consent: true, manualRecording: true });
const baseId = 'session_1893456000123';
const otherBaseId = 'session_1893456000124';
const good = timeMs => ({ timeMs, quality: 'good', rigTransforms: [
  { id: 'left-thigh', translation: [0, 1, -1], rotation: [0, 0, 0, 1] },
] });
const lost = timeMs => ({ timeMs, quality: 'lost', rigTransforms: [] });
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };

// Only swap the browser boundary: IndexedDB event requests, unique keys, transaction order,
// commit/abort and structured clone. Every runtime and adapter path exercised below is real.
function indexedDbBoundary() {
  const databases = new Map();
  const opens = [];
  let pause = null;
  let failWrites = 0;
  let blocked = false;
  function hold(phase, mode) {
    const entered = deferred(), released = deferred();
    pause = { phase, mode, entered, released };
    return { entered: entered.promise, release: released.resolve };
  }
  async function wait(phase, mode) {
    if (pause?.phase !== phase || pause.mode !== mode) return;
    const gate = pause;
    pause = null;
    gate.entered.resolve();
    await gate.released.promise;
  }
  const indexedDB = {
    open(name, version) {
      opens.push({ name, version });
      const req = {};
      setImmediate(async () => {
        await wait('open');
        if (blocked) { blocked = false; req.onblocked?.(); return; }
        const fresh = !databases.has(name);
        const db = databases.get(name) ?? { rows: new Map(), last: Promise.resolve(), stores: new Map() };
        let upgradeAborted = false;
        req.transaction = { abort() { upgradeAborted = true; } };
        req.result = {
          version,
          objectStoreNames: { contains: key => db.stores.has(key), get length() { return db.stores.size; } },
          createObjectStore(key, options = {}) {
            const indexes = new Map();
            db.stores.set(key, { options, indexes });
            db.rows.set(key, new Map());
            return { createIndex: (idx, keyPath, opts) => indexes.set(idx, { keyPath, ...opts }) };
          },
          close() {},
          transaction(keys, mode) {
            if (!keys.every(key => db.stores.has(key))) throw new Error('Unknown store');
            let phase = 'pending';
            const queue = [];
            function request(name, op, input, idx, key) {
              if (phase !== 'pending' && phase !== 'running') throw new Error('TransactionInactiveError');
              const request = {};
              queue.push({ name, op, input: structuredClone(input), request, idx, key: structuredClone(key) });
              return request;
            }
            const tx = {
              objectStore(name) {
                if (!keys.includes(name)) throw new Error('Wrong transaction scope');
                const schema = db.stores.get(name);
                return {
                  keyPath: schema.options.keyPath ?? null, autoIncrement: schema.options.autoIncrement ?? false,
                  get: val => request(name, 'get', val), add: (val, key) => request(name, 'add', val, null, key),
                  put: val => request(name, 'put', val),
                  index(idx) {
                    const config = schema.indexes.get(idx);
                    if (!config) throw new Error('Unknown index');
                    return { ...config, multiEntry: config.multiEntry ?? false,
                      get: val => request(name, 'get', val, config.keyPath) };
                  },
                };
              },
              abort() {
                if (phase === 'committed' || phase === 'aborted') throw new Error('InvalidStateError');
                phase = 'aborted';
                setImmediate(() => tx.onabort?.());
              },
            };
            db.last = db.last.then(async () => {
              if (phase === 'aborted') return;
              phase = 'running';
              const draft = new Map([...db.rows].map(([name, rows]) => [name, new Map(rows)]));
              try {
                for (const { name, op, input, request, idx, key } of queue) {
                  if (phase === 'aborted') return;
                  const schema = db.stores.get(name);
                  const rows = draft.get(name);
                  if (op === 'get') {
                    const row = idx ? [...rows.values()].find(row => row[idx] === input) : rows.get(JSON.stringify(input));
                    request.result = structuredClone(row);
                  } else {
                    if (mode !== 'readwrite') throw new Error('ReadOnlyError');
                    const id = JSON.stringify(schema.options.keyPath ? input[schema.options.keyPath] : key);
                    if (op === 'add' && rows.has(id)) throw new Error('ConstraintError');
                    for (const { unique, keyPath } of schema.indexes.values()) {
                      if (unique && [...rows].some(([k, row]) => k !== id && row[keyPath] === input[keyPath])) {
                        throw new Error('ConstraintError');
                      }
                    }
                    rows.set(id, input);
                    await wait('before-write-success', mode);
                    if (phase === 'aborted') return;
                  }
                  request.onsuccess?.();
                }
                await wait('before-commit', mode);
                if (phase === 'aborted') return;
                if (mode === 'readwrite' && failWrites > 0) { failWrites--; tx.abort(); return; }
                if (mode === 'readwrite') db.rows = draft;
                phase = 'committed';
                // Model storage visibility and notification delivery separately. A fresh
                // connection can see a committed row while its writer still waits for oncomplete.
                void wait('after-commit', mode).then(() => tx.oncomplete?.());
              } catch {
                if (phase === 'running') tx.abort();
              }
            });
            return tx;
          },
        };
        if (fresh) req.onupgradeneeded?.({ oldVersion: 0, newVersion: version });
        if (upgradeAborted) { req.onerror?.(); return; }
        databases.set(name, db);
        req.onsuccess?.();
      });
      return req;
    },
  };
  return {
    indexedDB, opens, hold,
    failNextWrite() { failWrites++; }, blockNextOpen() { blocked = true; },
    copies: () => [...databases.values()].flatMap(db => structuredClone([...db.rows.get('sidecars').values()])),
    corrupt(fn) { for (const db of databases.values()) for (const row of db.rows.get('sidecars').values()) fn(row); },
    breakAtomicIndex() { for (const db of databases.values()) for (const store of db.stores.values()) {
      for (const index of store.indexes.values()) index.unique = false;
    } },
  };
}

function authorityFixture() {
  const receipts = new WeakMap(), committed = new WeakMap();
  return {
    authority: { getCapture: receipt => receipts.get(receipt), matchBase: record => committed.get(record) },
    issue(id = baseId, captureId = 'capture-a', baseVersion = 'base-version-a') {
      const receipt = Object.freeze({});
      receipts.set(receipt, { baseId: id, captureId });
      return {
        receipt,
        commit(record = Object.freeze({ id, durationMs: 800 })) {
          committed.set(record, { baseId: id, captureId, baseVersion });
          return record;
        },
        revokeCapture() { receipts.delete(receipt); },
        revokeBase(record) { committed.delete(record); },
      };
    },
  };
}

function setup(f = authorityFixture(), db = indexedDbBoundary()) {
  return { f, db, replay: createDevelopmentReplay({ indexedDB: db.indexedDB, authority: f.authority }) };
}
function begin(replay, capture) {
  const request = replay.begin({ ...grant, receipt: capture.receipt });
  assert.equal(request.status, 'ready');
  return request.lease;
}
const open = (replay, baseRecord) => replay.open({ ...grant, baseRecord });
const remove = (replay, baseRecord) => replay.delete({ ...grant, baseRecord, confirmed: true });
const approved = Object.freeze({ ...grant, confirmed: true });

async function save(replay, capture, baseRecord, samples = [good(100)]) {
  const lease = begin(replay, capture);
  for (const sample of samples) assert.equal(replay.offer(lease, sample.timeMs, () => sample), 'accepted');
  return replay.finish(lease, baseRecord);
}

test('unguarded routes inspect no receipt/source and never open IndexedDB', async () => {
  const db = indexedDbBoundary();
  let inspections = 0;
  const replay = createDevelopmentReplay({ indexedDB: db.indexedDB, authority: {
    getCapture() { inspections++; }, matchBase() { inspections++; },
  } });
  const trap = () => { throw new Error('should not read a getter'); };
  for (const request of [{ consent: true }, { consent: 1, manualRecording: true },
    Object.create(grant), { ...grant, get consent() { trap(); } }]) {
    assert.equal(replay.begin(request).status, 'skipped');
    assert.equal((await replay.open(request)).status, 'skipped');
    assert.equal(await replay.delete(request), 'skipped');
  }
  assert.equal(replay.offer({}, 100, trap), 'stale');
  assert.equal(await replay.finish({}, null), 'stale');
  assert.equal(await replay.seek({}, 100), null);
  assert.equal(await replay.delete({ ...grant, get confirmed() { return trap(); } }), 'skipped');
  assert.equal(inspections, 0);
  assert.deepEqual(db.opens, []);
});

test('stock ID and shape alone do not prove capture ownership; no unverified storage fallback', async () => {
  const { replay, f, db } = setup();
  const looksReal = { id: baseId, durationMs: 800 };
  assert.equal(replay.begin({ ...grant, receipt: { baseId, captureId: 'capture-a' } }).status, 'unbound');
  assert.equal((await open(replay, looksReal)).status, 'unbound');
  assert.equal(await remove(replay, looksReal), 'unbound');
  const invalid = f.issue('session-1893456000123');
  assert.equal(replay.begin({ ...grant, receipt: invalid.receipt }).status, 'unbound');
  const malformed = f.issue(baseId + '\n');
  assert.equal(replay.begin({ ...grant, receipt: malformed.receipt }).status, 'unbound');
  const noDB = createDevelopmentReplay({ authority: f.authority });
  assert.equal(noDB.begin({ ...grant, receipt: f.issue().receipt }).status, 'unavailable');
  const noCommitAuthority = createDevelopmentReplay({ indexedDB: db.indexedDB,
    authority: { getCapture: f.authority.getCapture } });
  assert.equal(noCommitAuthority.begin({ ...grant, receipt: f.issue().receipt }).status, 'unavailable');
  assert.deepEqual(db.opens, []);
});

test('save waits for exact committed base; rejected, mismatched and revoked base promises never open IndexedDB', async () => {
  const { replay, f, db } = setup();
  const a = f.issue();
  const b = f.issue(otherBaseId, 'capture-b');
  assert.equal(await save(replay, a, false), 'base-unsaved');
  assert.equal(await save(replay, a, Promise.reject(new Error('base commit failed'))), 'base-unsaved');
  assert.equal(await save(replay, a, b.commit()), 'unbound');
  const lease = begin(replay, a);
  assert.equal(replay.offer(lease, 100, () => good(100)), 'accepted');
  const pending = deferred();
  const result = replay.finish(lease, pending.promise);
  assert.deepEqual(db.opens, []);
  assert.equal(replay.revoke(lease), 'revoked');
  pending.resolve(a.commit());
  assert.equal(await result, 'stale');
  assert.deepEqual(db.opens, []);
});

test('sample join uses legacy timeline sample time, not its display clock; base bytes and exports never change', async t => {
  t.mock.method(Date, 'now', () => 1893456000123);
  const recorder = new SessionRecorder({ MediaRecorderClass: null });
  recorder.start({ exerciseId: 'free' });
  for (const timeMs of [100, 420, 800]) recorder.recordFrame({ timestampMs: recorder.startTimeMs + timeMs,
    landmarks: [{ x: 0.25, y: 0.5, z: 0.1, visibility: 0.9 }], angles: { leftKnee: 85.5 } });
  const original = recorder.stop();
  assert.equal(original.id, 'session_1893456000123');
  const raw = new Map();
  const storage = new SessionStorage({ storage: { getItem: k => raw.get(k) ?? null,
    setItem: (k, v) => raw.set(k, v), removeItem: k => raw.delete(k) } });
  assert.equal(storage.saveSession(original), true);
  const base = storage.getSession(original.id);
  const baseline = [exportToJSON(base), exportToCSV(base), [...raw]];
  const { replay, f, db } = setup();
  const capture = f.issue(original.id);
  capture.commit(base);
  const lease = begin(replay, capture);
  assert.equal(replay.offer(lease, 100, () => ({ ...good(100), get rawImage() {
    assert.fail('raw field was inspected');
  } })), 'accepted');
  assert.equal(replay.offer(lease, 260, () => lost(260)), 'accepted');
  assert.equal(replay.offer(lease, 420, () => good(420)), 'accepted');
  assert.equal(await replay.finish(lease, base), 'saved');
  assert.deepEqual([exportToJSON(base), exportToCSV(base), [...raw]], baseline);
  assert.doesNotMatch(JSON.stringify(db.copies()), /rawImage|landmarks|leftKnee|exerciseId|recordedAt/);
  assert.deepEqual(db.opens[0], { name: 'kinelab_motion_visual_replay_v1', version: 1 });
  const freshRuntime = setup(f, db).replay;
  assert.equal((await open(freshRuntime, { ...base })).status, 'unbound');
  const playback = await open(freshRuntime, base);
  assert.equal(playback.status, 'loaded');
  const timeline = new TimelinePlayer();
  timeline.loadSession(base);
  timeline.playbackTimeMs = 265;
  assert.equal((await freshRuntime.seek(playback.lease, timeline.getCurrentFrame().timeMs)).timeMs, 100);
  assert.equal(await freshRuntime.seek(playback.lease, 265), null);
  timeline.seek(1);
  assert.equal((await freshRuntime.seek(playback.lease, timeline.getCurrentFrame().timeMs)).timeMs, 420);
  timeline.seek(0);
  assert.equal((await freshRuntime.seek(playback.lease, timeline.getCurrentFrame().timeMs)).timeMs, 100);
});

test('base failure is handled even when the opted-in recording had no visual samples', async () => {
  const { replay, f, db } = setup();
  const lease = begin(replay, f.issue());
  assert.equal(await replay.finish(lease, Promise.reject(new Error('base commit failed'))), 'base-unsaved');
  assert.deepEqual(db.opens, []);
});

test('collection rejects order errors, out-of-base times and excessive frame count or payload bytes', async () => {
  const { replay, f, db } = setup();
  const c = f.issue();
  const base = c.commit();
  let lease = begin(replay, c);
  assert.equal(replay.offer(lease, 800, () => good(801)), 'invalid');
  assert.equal(replay.offer(lease, 801, () => good(801)), 'accepted');
  assert.equal(replay.offer(lease, 802, () => good(801)), 'invalid');
  assert.equal(await replay.finish(lease, base), 'invalid');
  lease = begin(replay, c);
  for (let i = 0; i < 8; i++) assert.equal(replay.offer(lease, i, () => lost(i)), 'accepted');
  assert.equal(replay.offer(lease, 8, () => { assert.fail('produced beyond count limit'); }), 'full');
  assert.equal(await replay.finish(lease, base), 'full');
  lease = begin(replay, c);
  const many = timeMs => ({ timeMs, quality: 'good', rigTransforms:
    ['left-upper-arm', 'right-upper-arm', 'left-forearm', 'right-forearm', 'left-thigh'].map(id => ({ id,
      translation: [0.1234567891234567, -0.1234567891234567, -0.1234567891234567],
      rotation: [0.3535533905932738, -0.3535533905932738, 0.6123724356957945, -0.6123724356957945] })),
  });
  for (let i = 0; i < 4; i++) assert.equal(replay.offer(lease, i, () => many(i)), 'accepted');
  assert.equal(replay.offer(lease, 4, () => many(4)), 'full');
  assert.equal(await replay.finish(lease, base), 'full');
  assert.deepEqual(db.opens, []);
});

test('loss of recorder authority or reentrant revocation drops the offered frame', async () => {
  const { replay, f, db } = setup();
  const c = f.issue();
  const lease = begin(replay, c);
  assert.equal(replay.offer(lease, 100, () => { replay.revoke(lease); return good(100); }), 'stale');
  const next = begin(replay, c);
  c.revokeCapture();
  assert.equal(replay.offer(next, 100, () => { assert.fail('read revoked source'); }), 'stale');
  assert.equal(await replay.finish(next, c.commit()), 'stale');
  assert.deepEqual(db.opens, []);
});

test('a competing claim of a staged base ID denies both contenders and burns both of its axes', async () => {
  const { replay, f, db } = setup();
  const rival = setup(f, db).replay;
  const a = f.issue();
  const b = f.issue(baseId, 'capture-b', 'base-version-b');
  const aBase = a.commit();
  const bBase = b.commit();
  const blocked = db.hold('after-commit', 'readwrite');
  const first = save(replay, a, aBase);
  await blocked.entered;
  const second = await save(rival, b, bBase);
  blocked.release();
  assert.deepEqual([await first, second], ['collision', 'collision']);
  assert.equal((await open(replay, aBase)).status, 'collision');
  assert.notEqual((await open(rival, bBase)).status, 'loaded');
  // Even a broken external authority must not recycle the unused half of a rejected claim.
  const attemptedReuse = f.issue(otherBaseId, 'capture-b', 'base-version-c');
  assert.equal(await save(rival, attemptedReuse, attemptedReuse.commit()), 'collision');
  assert.equal(db.copies().some(row => Object.hasOwn(row, 'framesJson')), false);
});

test('a duplicate recorder capture ID cannot overwrite or be deleted with the wrong base binding', async () => {
  const { replay, f, db } = setup();
  const a = f.issue();
  const b = f.issue(otherBaseId, 'capture-a', 'base-version-b');
  const aBase = a.commit(), bBase = b.commit();
  assert.equal(await save(replay, a, aBase), 'saved');
  const playback = await open(replay, aBase);
  assert.equal(playback.status, 'loaded');
  const rival = setup(f, db).replay;
  assert.equal(await remove(rival, bBase), 'mismatch');
  assert.equal((await replay.seek(playback.lease, 100)).timeMs, 100);
  assert.equal(await save(rival, b, bBase), 'collision');
  assert.equal(await replay.seek(playback.lease, 100), null);
  assert.equal((await open(replay, aBase)).status, 'collision');
});

test('an aborted collision transaction neither publishes the contender nor partially revokes the incumbent', async () => {
  const { replay, f, db } = setup();
  const a = f.issue(), b = f.issue(baseId, 'capture-b', 'base-version-b');
  const aBase = a.commit(), bBase = b.commit();
  assert.equal(await save(replay, a, aBase), 'saved');
  db.failNextWrite();
  assert.equal(await save(replay, b, bBase), 'unavailable');
  assert.equal((await open(replay, aBase)).status, 'loaded');
  assert.equal((await open(replay, bBase)).status, 'mismatch');
  assert.equal(await save(replay, b, bBase), 'collision');
  assert.equal((await open(replay, aBase)).status, 'collision');
});

test('separate exact deletion retires active reads and writes, and tombstones prevent resurrection', async () => {
  const { replay, f, db } = setup();
  const c = f.issue(), base = c.commit();
  assert.equal(await save(replay, c, base), 'saved');
  const view = await open(replay, base);
  const blocked = db.hold('before-commit', 'readonly');
  const pending = replay.seek(view.lease, 100);
  await blocked.entered;
  const deletion = remove(replay, base);
  blocked.release();
  assert.equal(await pending, null);
  assert.equal(await deletion, 'removed');
  assert.equal(await remove(replay, base), 'removed');
  assert.equal((await open(replay, base)).status, 'missing');
  assert.equal(await save(replay, c, base), 'removed');
  assert.equal(db.copies().some(row => Object.hasOwn(row, 'framesJson')), false);
});

test('explicit deletion that reaches the empty slot first fences a pending cross-tab save', async () => {
  const { replay, f, db } = setup();
  const other = setup(f, db).replay;
  const c = f.issue(), base = c.commit();
  const blocked = db.hold('open');
  const pending = save(replay, c, base);
  await blocked.entered;
  assert.equal(await remove(other, base), 'removed');
  blocked.release();
  assert.equal(await pending, 'removed');
  assert.equal((await open(other, base)).status, 'missing');
});

test('revoke before approval aborts uncommitted staging and discards only a stage that already committed', async () => {
  for (const phase of ['before-commit', 'after-commit']) {
    const { replay, f, db } = setup();
    const c = f.issue(), base = c.commit();
    const lease = begin(replay, c);
    replay.offer(lease, 100, () => good(100));
    const blocked = db.hold(phase, 'readwrite');
    let settled = false;
    const saving = replay.finish(lease, base).then(result => { settled = true; return result; });
    await blocked.entered;
    assert.equal(settled, false);
    assert.equal(replay.revoke(lease), 'revoked');
    blocked.release();
    assert.equal(await saving, 'stale');
    assert.equal(db.copies().some(row => Object.hasOwn(row, 'framesJson')), false);
    assert.equal((await open(replay, base)).status, 'missing');
  }
});

test('authority loss while storage opens prevents a sidecar after the base is retired', async () => {
  const { replay, f, db } = setup();
  const c = f.issue(), base = c.commit();
  const stalled = db.hold('open');
  const saving = save(replay, c, base);
  await stalled.entered;
  c.revokeBase(base);
  stalled.release();
  assert.equal(await saving, 'stale');
  assert.deepEqual(db.copies(), []);
  assert.equal((await open(replay, base)).status, 'unbound');
});

test('late staging cleanup failure is surfaced without making a retired base authoritative', async () => {
  const { replay, f, db } = setup();
  const c = f.issue(), base = c.commit();
  const blocked = db.hold('after-commit', 'readwrite');
  const pending = save(replay, c, base);
  await blocked.entered;
  c.revokeBase(base);
  db.failNextWrite();
  blocked.release();
  assert.equal(await pending, 'cleanup-unavailable');
  assert.equal(db.copies().some(row => Object.hasOwn(row, 'framesJson')), true);
  assert.equal((await open(replay, base)).status, 'unbound');
  const fresh = setup(f, db).replay;
  assert.equal((await open(fresh, base)).status, 'unbound');
});

test('revoking playback is non-destructive; only a separately confirmed deletion removes the clip', async () => {
  const { replay, f, db } = setup();
  const c = f.issue(), base = c.commit();
  assert.equal(await save(replay, c, base), 'saved');
  const playback = await open(replay, base);
  const io = db.opens.length;
  assert.equal(replay.revoke(playback.lease), 'revoked');
  assert.equal(await replay.seek(playback.lease, 100), null);
  assert.equal(await replay.delete({ ...grant, confirmed: false, baseRecord: base }), 'skipped');
  assert.equal(await replay.delete({ ...grant, consent: false, confirmed: true, baseRecord: base }), 'skipped');
  assert.equal(db.opens.length, io);
  assert.equal((await open(replay, base)).status, 'loaded');
  assert.equal(await remove(replay, base), 'removed');
  assert.equal((await open(replay, base)).status, 'missing');
});

test('a late open, seek, or stale lease cannot publish into a newer selection', async () => {
  const { replay, f, db } = setup();
  const a = f.issue(), b = f.issue(otherBaseId, 'capture-b');
  const aBase = a.commit(), bBase = b.commit();
  assert.equal(await save(replay, a, aBase), 'saved');
  assert.equal(await save(replay, b, bBase, [good(150)]), 'saved');
  const stalledOpen = db.hold('open');
  const stale = open(replay, aBase);
  await stalledOpen.entered;
  const fresh = await open(replay, bBase);
  stalledOpen.release();
  assert.equal((await stale).status, 'stale');
  assert.equal((await replay.seek(fresh.lease, 150)).timeMs, 150);
  const paused = db.hold('before-commit', 'readonly');
  const lateSeek = replay.seek(fresh.lease, 150);
  await paused.entered;
  const laterSeek = replay.seek(fresh.lease, 160);
  paused.release();
  assert.equal(await lateSeek, null);
  assert.equal((await laterSeek).timeMs, 150);
  const replacement = await open(replay, aBase);
  assert.equal(replay.revoke(fresh.lease), 'stale');
  assert.equal(await replay.seek(fresh.lease, 160), null);
  assert.equal((await replay.seek(replacement.lease, 100)).timeMs, 100);
});

test('quota abort and blocked open fail explicitly, and an incompatible transaction schema is refused', async () => {
  const { replay, f, db } = setup();
  const a = f.issue(), b = f.issue(otherBaseId, 'capture-b');
  const aBase = a.commit(), bBase = b.commit();
  db.failNextWrite();
  assert.equal(await save(replay, a, aBase), 'unavailable');
  assert.equal((await open(replay, aBase)).status, 'missing');
  db.blockNextOpen();
  assert.equal(await save(replay, a, aBase), 'unavailable');
  assert.equal(await save(replay, a, aBase), 'saved');
  db.breakAtomicIndex();
  assert.equal(await save(replay, b, bBase), 'unavailable');
  assert.equal((await open(replay, aBase)).status, 'unavailable');
});

test('read revalidates the persisted schema and never replays an old base version or corrupt sidecar', async () => {
  const { replay, f, db } = setup();
  const c = f.issue(), base = c.commit();
  assert.equal(await save(replay, c, base), 'saved');
  const changed = f.issue(baseId, 'capture-a', 'base-version-b').commit();
  assert.equal((await open(replay, changed)).status, 'mismatch');
  const valid = await open(replay, base);
  assert.equal(await remove(replay, changed), 'mismatch');
  assert.equal((await replay.seek(valid.lease, 100)).timeMs, 100);
  db.corrupt(row => { row.framesJson = '[{"version":1,"timeMs":100,"quality":"lost","rigTransforms":[],"video":"raw"}]'; });
  assert.equal((await open(replay, base)).status, 'invalid');
  db.corrupt(row => { row.framesJson = ' '.repeat(4100); });
  assert.equal((await open(replay, base)).status, 'invalid');
});

// Real reviewed base authority, with only its platform ports replaced. The only
// inputs to this proof are synthetic recorder-clock times and literal transforms.
function previewFixture(db, envelope = { raw: null }) {
  let tail = Promise.resolve();
  const storage = {
    getItem(key) {
      assert.equal(key, 'kinelab_motion_dev_recordings_v1');
      return envelope.raw;
    },
    setItem(key, value) {
      assert.equal(key, 'kinelab_motion_dev_recordings_v1');
      envelope.raw = value;
    },
  };
  const lockManager = {
    request(name, { mode }, run) {
      assert.equal(name, 'kinelab-motion-dev-recordings-v1');
      assert.equal(mode, 'exclusive');
      const pending = tail.then(() => run({ name, mode }));
      tail = pending.catch(() => {});
      return pending;
    },
  };
  return () => createDevRecordingAuthority({ localPreview: true, storage, lockManager, indexedDB: db.indexedDB,
    crypto: { randomUUID: () => '00000000-0000-4000-8000-000000000001' } });
}

const telemetry = timestampMs => ({ timestampMs, angles: { leftKnee: 85.5 } });

function stockFixture(times) {
  const recorder = new SessionRecorder({ MediaRecorderClass: null });
  recorder.start({ exerciseId: 'free' });
  for (const time of times) recorder.recordFrame(telemetry(recorder.startTimeMs + time));
  const bytes = new Map();
  const storage = new SessionStorage({ storage: { getItem: key => bytes.get(key) ?? null,
    setItem: (key, value) => bytes.set(key, value) } });
  const stock = recorder.stop();
  return { stock, storage, bytes };
}

const exportBytes = base => [exportToJSON(base), exportToCSV(base)];

for (const [action, boundary, selector, failErase] of [
  ['revoke', 'before-commit', 'pair', false],
  ['revoke', 'after-commit', 'pair', false],
  ['erase', 'before-commit', 'pair', false],
  ['erase', 'after-commit', 'opaque', false],
  ['erase', 'after-commit', 'pair', true],
]) {
  test(`finishing consent cutoff: ${selector} ${action} ${boundary}${failErase ? ' with failed deletion' : ''}`, async t => {
    t.mock.method(Date, 'now', () => 1893456000123);
    const db = indexedDbBoundary();
    const writer = previewFixture(db)();
    const { receipt, startTimeMs } = await writer.reserve({ ...grant, visualReplay: true });
    const { baseId: ownedBaseId, captureId } = writer.status(receipt);
    const pair = { baseId: ownedBaseId, captureId };
    assert.equal(writer.recordFrame(receipt, telemetry(startTimeMs + 300)), 'accepted');
    assert.equal(writer.offerVisual(receipt, 100, () => good(100)), 'accepted');

    const stage = db.hold('after-commit', 'readwrite');
    const finishing = writer.finalize(receipt);
    assert.equal(await Promise.race([stage.entered.then(() => true), finishing.then(() => false)]), true);
    const confirmation = db.hold(boundary, 'readwrite');
    stage.release();
    assert.equal(await Promise.race([confirmation.entered.then(() => true), finishing.then(() => false)]), true);
    const committed = boundary === 'after-commit';
    const visible = db.copies().map(row => row.state);
    const before = exportBytes(writer.read(baseId).baseRecord);
    let removed = false;
    if (failErase) db.failNextWrite();
    const command = writer[action](selector === 'opaque' ? receipt : pair);
    const consent = writer.status(receipt).visualConsent;
    const privacyResult = Promise.resolve(command).then(status => { removed = status === 'removed'; return status; });
    // Hold the acknowledgment through a turn. An erase must not report removal
    // merely because it canceled a lease, before exact deletion completed.
    await new Promise(resolve => setImmediate(resolve));
    const premature = removed && db.copies().some(row => Object.hasOwn(row, 'framesJson'));
    confirmation.release();
    const [saved, outcome] = await Promise.all([finishing, privacyResult]);

    assert.deepEqual(visible, [committed ? 'confirmed' : 'staged']);
    assert.deepEqual({ consent, premature, saved: saved.status, visual: saved.visualStatus, outcome }, {
      consent: false, premature: false, saved: 'saved', visual: committed ? 'saved' : 'stale',
      outcome: action === 'revoke' ? 'revoked' : failErase ? 'unavailable' : 'removed',
    });
    const payloads = () => db.copies().filter(row => Object.hasOwn(row, 'framesJson'));
    if (committed && (action === 'revoke' || failErase)) {
      assert.equal(payloads().length, 1, 'revoke and failed erasure must not claim a committed payload is gone');
      assert.equal((await open(writer.replay, saved.baseRecord)).status, 'loaded');
      assert.equal(await writer.erase(pair), 'removed');
    }
    assert.deepEqual(payloads(), []);
    assert.deepEqual(exportBytes(writer.read(baseId).baseRecord), before);
    assert.equal((await open(writer.replay, saved.baseRecord)).status, 'missing');
  });
}

for (const selector of ['pair', 'receipt']) {
  test(`finishing ${selector} erase cannot acknowledge a substituted negative visual hint`, async t => {
    let clock = 1893456000123;
    t.mock.method(Date, 'now', () => clock);
    const db = indexedDbBoundary();
    const envelope = { raw: null };
    const writer = previewFixture(db, envelope)();
    const { receipt, startTimeMs } = await writer.reserve({ ...grant, visualReplay: true });
    const { baseId: ownedBaseId, captureId } = writer.status(receipt);
    const pair = { baseId: ownedBaseId, captureId };
    const { stock, storage, bytes } = stockFixture([300]);
    assert.equal(writer.recordFrame(receipt, telemetry(startTimeMs + 300)), 'accepted');
    assert.equal(writer.offerVisual(receipt, 100, () => good(100)), 'accepted');

    clock++;
    const sibling = await writer.reserve({ ...grant, visualReplay: true });
    assert.equal(writer.recordFrame(sibling.receipt, telemetry(sibling.startTimeMs + 300)), 'accepted');
    assert.equal(writer.offerVisual(sibling.receipt, 150, () => good(150)), 'accepted');
    const siblingSaved = await writer.finalize(sibling.receipt);
    assert.equal(siblingSaved.visualStatus, 'saved');
    const siblingExports = exportBytes(siblingSaved.baseRecord);

    const payloads = id => db.copies().filter(row => row.baseId === id && Object.hasOwn(row, 'framesJson'));
    const stage = db.hold('after-commit', 'readwrite');
    const finishing = writer.finalize(receipt);
    assert.equal(await Promise.race([stage.entered.then(() => true), finishing.then(() => false)]), true);
    const confirmation = db.hold('after-commit', 'readwrite');
    stage.release();
    assert.equal(await Promise.race([confirmation.entered.then(() => true), finishing.then(() => false)]), true);

    const genuine = envelope.raw;
    const replacement = JSON.parse(genuine);
    const row = replacement.rows.find(item => item.base.id === ownedBaseId);
    const originalBase = writer.read(ownedBaseId).baseRecord;
    assert.equal(storage.saveSession({ ...stock, recordedAt: originalBase.recordedAt }), true);
    const stockBytes = [...bytes];
    const stockExports = exportBytes(storage.getSession(ownedBaseId));
    assert.deepEqual(exportBytes(originalBase), stockExports);
    assert.equal(row.visualMayExist, true);
    assert.deepEqual(payloads(ownedBaseId).map(item => item.state), ['confirmed']);

    const selectorToErase = selector === 'pair' ? pair : receipt;
    const retrySelector = selector === 'pair' ? receipt : pair;
    let outcome;
    const erasing = writer.erase(selectorToErase).then(status => { outcome = status; return status; });
    await new Promise(resolve => setImmediate(resolve));
    const beforeCompletion = outcome;
    row.visualMayExist = false; // Canonical replacement: same base, capture and base version.
    envelope.raw = JSON.stringify(replacement);
    confirmation.release();
    const [saved, erased] = await Promise.all([finishing, erasing]);

    assert.equal(beforeCompletion, undefined);
    assert.deepEqual([saved.status, saved.visualStatus], ['unverified', 'saved']);
    assert.equal(erased, 'unavailable', 'must not latch erasure while a confirmed payload remains');
    assert.deepEqual(payloads(ownedBaseId).map(item => item.state), ['confirmed']);
    envelope.raw = genuine;
    const restored = writer.read(ownedBaseId).baseRecord;
    assert.equal((await open(writer.replay, restored)).status, 'loaded');
    assert.equal(await writer.erase(retrySelector), 'removed');
    assert.deepEqual(payloads(ownedBaseId), []);
    assert.equal((await open(writer.replay, restored)).status, 'missing');
    const siblingBase = writer.read(siblingSaved.baseRecord.id).baseRecord;
    assert.equal((await open(writer.replay, siblingBase)).status, 'loaded');
    assert.deepEqual(exportBytes(siblingBase), siblingExports);
    assert.deepEqual(exportBytes(writer.read(ownedBaseId).baseRecord), stockExports);
    assert.deepEqual(exportBytes(storage.getSession(ownedBaseId)), stockExports);
    assert.deepEqual([...bytes], stockBytes);
  });
}

test('fresh exact readers cannot play a committed stage during delayed acknowledgment or after failed pre-approval cleanup', async t => {
  t.mock.method(Date, 'now', () => 1893456000123);
  const db = indexedDbBoundary();
  const make = previewFixture(db);
  const writer = make();
  const started = await writer.reserve({ ...grant, visualReplay: true });
  assert.equal(started.visualStatus, 'ready');
  assert.equal(writer.recordFrame(started.receipt, telemetry(started.startTimeMs + 100)), 'accepted');
  assert.equal(writer.offerVisual(started.receipt, 100, () => good(100)), 'accepted');
  assert.deepEqual(db.opens, []);

  const held = db.hold('after-commit', 'readwrite');
  const finishing = writer.finalize(started.receipt);
  await held.entered;
  const observing = make();
  const duringBase = observing.read(baseId).baseRecord;
  const duringBinding = observing.matchBase(duringBase);
  const during = await open(observing.replay, duringBase);
  const canceled = writer.cancel(started.receipt);
  db.failNextWrite(); // Exact staging cleanup cannot acknowledge removal.
  held.release();
  const finished = await finishing;
  const fresh = make();
  const afterBase = fresh.read(baseId).baseRecord;
  const after = await open(fresh.replay, afterBase);

  assert.ok(duringBinding, 'the base itself must be current during the race');
  assert.equal(writer.matchBase(duringBase), null, 'a brand is instance-local');
  assert.deepEqual(fresh.matchBase(afterBase), duringBinding, 'cancellation leaves the exact committed base in scope');
  assert.equal(canceled, 'canceled');
  assert.equal(finished.status, 'saved');
  assert.equal(finished.visualStatus, 'cleanup-unavailable');
  assert.deepEqual(writer.matchBase(finished.baseRecord), duringBinding);
  assert.deepEqual([during.status, after.status], ['unconfirmed', 'unconfirmed']);
  assert.equal('lease' in during || 'lease' in after, false);
  assert.equal(db.copies().some(row => Object.hasOwn(row, 'framesJson')), true, 'denial does not depend on successful erasure');

  // Failed exact deletion leaves the base available for another confirmed attempt.
  const { stock, storage, bytes } = stockFixture([100]);
  assert.equal(storage.saveSession({ ...stock, recordedAt: afterBase.recordedAt }), true);
  const stockBefore = [...bytes];
  assert.deepEqual(exportBytes(afterBase), exportBytes(storage.getSession(baseId)));
  db.failNextWrite();
  assert.equal(await fresh.delete({ ...approved, baseRecord: afterBase }), 'cleanup-unavailable');
  assert.equal(fresh.read(baseId).status, 'loaded');
  assert.equal(await fresh.delete({ ...approved, baseRecord: afterBase }), 'removed');
  assert.equal(fresh.read(baseId).status, 'missing');
  assert.equal(db.copies().some(row => Object.hasOwn(row, 'framesJson')), false);
  assert.deepEqual([...bytes], stockBefore);
});

test('last confirmation request rechecks exact capture and committed base version, even without a revoke signal', async () => {
  for (const change of ['capture', 'base-version']) {
    const { replay, f, db } = setup();
    const c = f.issue(), base = c.commit();
    const staged = db.hold('after-commit', 'readwrite');
    const finishing = save(replay, c, base);
    await staged.entered;
    const writing = db.hold('before-write-success', 'readwrite');
    staged.release();
    assert.equal(await Promise.race([writing.entered.then(() => true), finishing.then(() => false)]), true,
      'a committed stage must still reach a separate confirmation write');
    if (change === 'capture') c.revokeCapture();
    else f.issue(baseId, 'capture-a', 'base-version-b').commit(base);
    writing.release();

    assert.equal(await finishing, 'stale', change);
    assert.equal(db.copies().some(row => Object.hasOwn(row, 'framesJson')), false, change);
    assert.notEqual((await open(setup(f, db).replay, base)).status, 'loaded', change);
  }
});

test('precommit revoke still aborts an approved but abortable confirmation', async () => {
  const { replay, f, db } = setup();
  const c = f.issue(), base = c.commit();
  const lease = begin(replay, c);
  assert.equal(replay.offer(lease, 100, () => good(100)), 'accepted');
  const staged = db.hold('after-commit', 'readwrite');
  const finishing = replay.finish(lease, base);
  await staged.entered;
  const committing = db.hold('before-commit', 'readwrite');
  staged.release();
  assert.equal(await Promise.race([committing.entered.then(() => true), finishing.then(() => false)]), true,
    'readiness must be a separate constrained commit');
  const visibleStates = db.copies().map(row => row.state);
  const revoked = replay.revoke(lease);
  committing.release();

  assert.deepEqual(visibleStates, ['staged']);
  assert.equal(revoked, 'revoked');
  assert.equal(await finishing, 'stale');
  assert.equal((await open(setup(f, db).replay, base)).status, 'missing');
  assert.equal(db.copies().some(row => Object.hasOwn(row, 'framesJson')), false);
});

test('a committed confirmation can be read before its saved notification and is not undone by local revoke', async () => {
  const { replay, f, db } = setup();
  const c = f.issue(), base = c.commit();
  const lease = begin(replay, c);
  assert.equal(replay.offer(lease, 100, () => good(100)), 'accepted');
  const staged = db.hold('after-commit', 'readwrite');
  let settled = false;
  const finishing = replay.finish(lease, base).then(status => { settled = true; return status; });
  await staged.entered;
  const notifying = db.hold('after-commit', 'readwrite');
  staged.release();
  assert.equal(await Promise.race([notifying.entered.then(() => true), finishing.then(() => false)]), true,
    'confirmation must commit separately from staging');
  const revoked = replay.revoke(lease);
  c.revokeCapture();
  const reader = setup(f, db).replay;
  const view = await open(reader, base);
  const acknowledgedBeforeNotification = settled;
  notifying.release();

  assert.equal(acknowledgedBeforeNotification, false);
  assert.equal(revoked, 'revoked');
  assert.equal(view.status, 'loaded');
  assert.equal(await finishing, 'saved');
  assert.equal((await reader.seek(view.lease, 100)).timeMs, 100);
});

test('failed confirmation commit keeps the stage unreadable even when cleanup then fails', async () => {
  const { replay, f, db } = setup();
  const c = f.issue(), base = c.commit();
  const staged = db.hold('after-commit', 'readwrite');
  const finishing = save(replay, c, base);
  await staged.entered;
  db.failNextWrite(); // Confirm, after its last request succeeded.
  db.failNextWrite(); // Quarantine remains if its cleanup also failed.
  staged.release();

  assert.equal(await finishing, 'cleanup-unavailable');
  assert.equal((await open(setup(f, db).replay, base)).status, 'unconfirmed');
  assert.equal(db.copies().some(row => Object.hasOwn(row, 'framesJson')), true);
});

test('a staged claim cannot override a competing confirmed exact delete or resurrect its tombstone', async () => {
  const { replay, f, db } = setup();
  const c = f.issue(), base = c.commit();
  const staged = db.hold('after-commit', 'readwrite');
  const finishing = save(replay, c, base);
  await staged.entered;
  const reader = setup(f, db).replay;
  const deletion = await remove(reader, base);
  staged.release();

  assert.equal(deletion, 'removed');
  assert.equal(await finishing, 'removed');
  assert.equal(await save(replay, c, base), 'removed');
  assert.equal((await open(reader, base)).status, 'missing');
  assert.equal(db.copies().some(row => Object.hasOwn(row, 'framesJson')), false);
});

test('unconfirmed legacy ready rows grant no playback but still require an exact confirmed delete', async () => {
  const { replay, f, db } = setup();
  const c = f.issue(), base = c.commit();
  assert.equal(await save(replay, c, base), 'saved');
  db.corrupt(row => { row.state = 'ready'; }); // Exact old on-disk v1 envelope, no approval witness.
  const reader = setup(f, db).replay;
  const view = await open(reader, base);
  assert.equal(view.status, 'unconfirmed');
  assert.equal('lease' in view, false);
  assert.equal(await remove(reader, f.issue(baseId, 'capture-a', 'base-version-b').commit()), 'mismatch');
  assert.equal(await remove(reader, { ...base }), 'unbound');
  assert.equal(await remove(reader, base), 'removed');
  assert.equal((await open(reader, base)).status, 'missing');
});

test('confirmed synthetic clip joins only exact timeline samples, honors explicit hide markers and leaves stock bytes alone', async t => {
  t.mock.method(Date, 'now', () => 1893456000123);
  const db = indexedDbBoundary();
  const make = previewFixture(db), writer = make();
  const started = await writer.reserve({ ...grant, visualReplay: true });
  assert.equal(started.visualStatus, 'ready');
  const times = [100, 199, 200, 250, 300, 400, 650, 651];
  const { stock, storage, bytes } = stockFixture(times);
  for (const time of times) assert.equal(writer.recordFrame(started.receipt, telemetry(started.startTimeMs + time)), 'accepted');
  for (const sample of [good(100), lost(200), { ...good(300), quality: 'partial' }, good(400)]) {
    assert.equal(writer.offerVisual(started.receipt, sample.timeMs, () => sample), 'accepted');
  }
  const saved = await writer.finalize(started.receipt);
  assert.equal(saved.status, 'saved');
  assert.equal(saved.visualStatus, 'saved');
  assert.equal(storage.saveSession({ ...stock, recordedAt: saved.baseRecord.recordedAt }), true);
  const stockBytes = [...bytes];
  const stockBase = storage.getSession(baseId);
  const exports = exportBytes(stockBase);
  const reader = make();
  assert.equal((await open(reader.replay, stockBase)).status, 'unbound');
  assert.equal((await open(reader.replay, saved.baseRecord)).status, 'unbound');
  const base = reader.read(baseId).baseRecord;
  assert.deepEqual(exportBytes(base), exports);
  const view = await open(reader.replay, base);
  assert.equal(view.status, 'loaded');

  const timeline = new TimelinePlayer();
  timeline.loadSession(base);
  const expected = [100, 100, null, null, null, 400, 400, null];
  for (const [i, time] of times.entries()) {
    timeline.seek(i);
    assert.equal(timeline.getCurrentFrame().timeMs, time);
    if (time === 199) timeline.playbackTimeMs = 200; // The marker is next, not the selected base sample.
    assert.equal((await reader.replay.seek(view.lease, timeline.getCurrentFrame().timeMs))?.timeMs ?? null, expected[i]);
  }
  timeline.seek(0);
  assert.equal((await reader.replay.seek(view.lease, timeline.getCurrentFrame().timeMs)).timeMs, 100);
  const [row] = db.copies();
  const samples = JSON.parse(row.framesJson);
  assert.deepEqual(samples.map(frame => frame.quality), ['good', 'lost', 'partial', 'good']);
  assert.deepEqual(samples[1].rigTransforms, []);
  assert.ok(Buffer.byteLength(row.framesJson, 'utf8') < 4096);
  assert.doesNotMatch(row.framesJson, /landmarks|video|leftKnee|exerciseId/);
  assert.equal(await reader.delete({ ...approved, baseRecord: base }), 'removed');
  assert.equal(await reader.replay.seek(view.lease, 100), null);
  assert.deepEqual([...bytes], stockBytes);
  assert.deepEqual(exportBytes(storage.getSession(baseId)), exports);
});
