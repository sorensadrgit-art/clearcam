import assert from 'node:assert/strict';
import test from 'node:test';
import { createStockVisualAuthority } from '../src/anatomy/dev-stock-visual-authority.mjs';
import { createDevStockVisualReplay } from '../src/anatomy/dev-stock-visual-replay.mjs';
import { SessionStorage } from '../src/sessions/session-storage.mjs';

const authorityName = 'kinelab_motion_stock_visual_authority_v1';
const stockLock = 'kinelab-motion-stock-visual-v1';
const present = [{ name: authorityName, version: 1 }];
const nextTurn = () => new Promise(resolve => setImmediate(resolve));

function clock(t) {
  const timers = new Map();
  t.mock.method(globalThis, 'setTimeout', (fn, delay) => {
    assert.ok(Number.isFinite(delay) && delay > 0, 'discovery has a positive, finite deadline');
    const id = Symbol();
    timers.set(id, fn);
    return id;
  });
  t.mock.method(globalThis, 'clearTimeout', id => timers.delete(id));
  return {
    pending: () => timers.size,
    expire() {
      for (const [id, fn] of [...timers]) if (timers.delete(id)) fn();
    },
  };
}

async function resultAfterDeadline(operation) {
  return Promise.race([operation, nextTurn().then(() => {
    assert.fail('stock operation still pending after the discovery deadline');
  })]);
}

for (const stage of ['listing', 'open']) {
  test(`unanswered ${stage} fails closed and releases the real stock lock to a following delete`, { timeout: 2000 }, async t => {
    const time = clock(t);
    const entered = Promise.withResolvers();
    const listing = Promise.withResolvers();
    const request = {};
    let healthy = false, opens = 0, listCalls = 0;
    const indexedDB = {
      databases() {
        listCalls++;
        if (healthy) return Promise.resolve([]);
        if (stage === 'open') return Promise.resolve(present);
        entered.resolve();
        return listing.promise;
      },
      open() { opens++; entered.resolve(); return request; },
    };
    const entries = new Map();
    const storage = { getItem: key => entries.get(key) ?? null,
      setItem: (key, value) => entries.set(key, value), removeItem: key => entries.delete(key) };
    const stock = new SessionStorage({ storage });
    const target = 'session_11', following = 'session_12';
    for (const id of [target, following]) assert.equal(stock.saveSession({ id, hasVideo: false }), true);
    const before = [...entries];
    const locks = navigator.locks;
    const visual = createDevStockVisualReplay({ cooperatingRealm: true, storage, indexedDB, locks, crypto: globalThis.crypto });
    const first = visual.deleteSession(target);
    let second;
    try {
      await entered.promise;
      assert.deepEqual((await locks.query()).held.map(lock => lock.name), [stockLock]);
      healthy = true;
      second = visual.deleteSession(following);
      time.expire();
      const failed = await resultAfterDeadline(first);
      assert.equal(failed.status, 'authority-unavailable');
      assert.equal((await failed.completion).cleanupStatus, 'pending');
      const removed = await second;
      assert.equal(removed.status, 'removed');
      assert.equal((await removed.completion).cleanupStatus, 'clean');
      assert.deepEqual(await locks.query(), { held: [], pending: [] });
      const key = `kinelab_session_data_${target}`;
      assert.equal(storage.getItem(key), new Map(before).get(key));
      assert.equal(stock.getSession(following), null);
      assert.deepEqual(stock.getIndex().map(({ id }) => id), [target]);
      // The retired native response must not re-enter the originating mutation.
      const accepted = [...entries];
      let closes = 0;
      if (stage === 'listing') listing.resolve([]);
      else {
        request.result = { close() { closes++; }, transaction() { assert.fail('retired connection used'); } };
        request.onsuccess();
      }
      await nextTurn();
      assert.equal(closes, stage === 'open' ? 1 : 0);
      assert.equal(opens, stage === 'open' ? 1 : 0, 'a missed listing must not trigger a fallback open');
      assert.equal(listCalls, 4, 'no retry or follow-on work from the retired request');
      assert.deepEqual([...entries], accepted);
      assert.equal(time.pending(), 0);
    } finally {
      // Drain the fixture on red, so a failed assertion cannot strand the real stock lock.
      listing.resolve([]);
      request.onerror?.({});
      await first;
      await second;
    }
  });
}

function authorityFixture(databases = async () => []) {
  const request = {};
  const opened = Promise.withResolvers();
  const epoch = '00000000-0000-4000-8000-000000000001';
  const authority = createStockVisualAuthority({ databases, open() { opened.resolve(); return request; } }, () => epoch);
  return { authority, request, opened: opened.promise, epoch };
}

test('an expired create-capable open aborts a late upgrade before making any schema changes', async t => {
  const time = clock(t);
  const { authority, request, opened } = authorityFixture();
  const arm = authority.arm({ create: true });
  await opened;
  time.expire();
  assert.deepEqual(await resultAfterDeadline(arm), { status: 'unavailable' });
  let aborts = 0;
  request.transaction = { mode: 'versionchange', abort() { aborts++; } };
  request.result = { createObjectStore() { assert.fail('retired open created a store'); } };
  request.onupgradeneeded({ isTrusted: true, target: request, oldVersion: 0, newVersion: 1 });
  assert.equal(aborts, 1);
  request.error = new DOMException('Fixture aborted', 'AbortError');
  request.onerror?.({ isTrusted: true, target: request });
  assert.equal(time.pending(), 0);
});

test('IDB schema creation and authority writes wait for native completion, not discovery timers', async t => {
  const time = clock(t);
  const { authority, request, opened, epoch } = authorityFixture();
  let settled = false;
  const arm = authority.arm({ create: true }).then(outcome => { settled = true; return outcome; });
  await opened;
  let schemaWrites = 0, closes = 0;
  const get = {}, put = {};
  const store = { keyPath: null, indexNames: [], autoIncrement: false,
    get: () => get, put: () => put };
  const tx = { objectStore: () => store };
  request.transaction = { mode: 'versionchange', abort() { assert.fail('authorized upgrade was aborted'); } };
  request.result = { version: 1, objectStoreNames: { length: 1, contains: name => name === 'authority' },
    createObjectStore() { schemaWrites++; }, transaction() { return tx; }, close() { closes++; } };
  request.onupgradeneeded({ isTrusted: true, target: request, oldVersion: 0, newVersion: 1 });
  assert.equal(schemaWrites, 1);
  assert.equal(time.pending(), 0, 'schema mutation ends the connection discovery window');
  time.expire();
  await nextTurn();
  assert.equal(settled, false);
  request.transaction = null;
  request.onsuccess();
  await nextTurn();
  get.onsuccess();
  put.onsuccess();
  time.expire();
  await nextTurn();
  assert.equal(time.pending(), 0);
  assert.equal(settled, false, 'put success does not prove transaction commit');
  tx.oncomplete();
  assert.deepEqual(await arm, { status: 'ready', epoch, state: { epoch, journal: null, active: [], retired: [] } });
  assert.equal(closes, 1);
});

for (const stage of ['listing', 'open']) {
  test(`canceling ${stage} clears its timer and removes the abort listener`, async t => {
    const time = clock(t);
    const signal = new AbortController();
    const removes = t.mock.method(signal.signal, 'removeEventListener');
    const listing = Promise.withResolvers();
    const { authority, request, opened } = authorityFixture(() => stage === 'listing' ? listing.promise : Promise.resolve(present));
    const arm = authority.arm({ create: true, access: { signal: signal.signal } });
    if (stage === 'open') await opened;
    assert.equal(time.pending(), 1);
    signal.abort();
    assert.deepEqual(await arm, { status: 'stale' });
    assert.equal(time.pending(), 0);
    assert.equal(removes.mock.callCount(), stage === 'listing' ? 1 : 2);
    if (stage === 'listing') listing.reject(new Error('late rejected listing'));
    else request.onerror?.({});
    await nextTurn();
    assert.equal(time.pending(), 0);
  });
}
