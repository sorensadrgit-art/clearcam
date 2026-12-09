import assert from 'node:assert/strict';
import test from 'node:test';
import { SessionRecorder } from '../src/sessions/session-recorder.mjs';
import { SessionStorage } from '../src/sessions/session-storage.mjs';
import { TimelinePlayer } from '../src/sessions/timeline-player.mjs';
import { VideoStore } from '../src/sessions/video-store.mjs';
import { exportToCSV, exportToJSON } from '../src/sessions/export-helpers.mjs';
import { createDevNativeReplayView } from '../src/anatomy/dev-native-replay-view.mjs';

// Keep the stock player, selection/lease authority, codec and renderer real. Only
// the browser's storage/locks/canvas are modeled; native IDB is covered separately.
const AUTH = 'kinelab_motion_stock_visual_authority_v1';
const PAYLOAD = 'kinelab_motion_stock_visual_replay_v1';
const MEDIA = 'kinelab_motion_media_v1';
const grant = { localPreview: true, consent: true, telemetryOnly: true };
const tickTurn = () => new Promise(resolve => setImmediate(resolve));
function gate() {
  let enter, release;
  const entered = new Promise(resolve => { enter = resolve; });
  const wait = new Promise(resolve => { release = resolve; });
  return { entered, release, async hold() { enter(); await wait; } };
}

function readOnlyDb() {
  const schemas = new Map([
    [AUTH, ['authority', null, new Map()]],
    [PAYLOAD, ['sidecars', 'captureId', new Map()]],
    [MEDIA, ['session_videos', 'sessionId', new Map()]],
  ]);
  const rows = name => schemas.get(name)[2];
  const reads = [];
  let blocked, writes = 0;
  return {
    rows, reads, writes: () => writes,
    holdNext(name, key) { const next = gate(); blocked = { name, key, next }; return next; },
    open(name) {
      const [store, keyPath, values] = schemas.get(name);
      const request = { result: {
        version: 1, objectStoreNames: { length: 1, contains: value => value === store }, close() {},
        transaction(storeName, mode) {
          if (mode !== 'readonly') { writes++; throw Error('Unexpected write'); }
          assert.equal(storeName, store);
          let aborted = false;
          const tx = {
            abort() { if (!aborted) { aborted = true; queueMicrotask(() => tx.onabort()); } },
            objectStore: () => ({ keyPath, autoIncrement: false, indexNames: [],
              get: key => query(key, () => structuredClone(values.get(key))),
              count: key => query(key, () => Number(values.has(key))),
            }),
          };
          function query(key, read) {
            const answer = {};
            reads.push([name, key]);
            const held = blocked?.name === name && blocked?.key === key ? blocked.next : null;
            if (held) blocked = null;
            void (async () => {
              if (held) await held.hold();
              else await Promise.resolve();
              if (aborted) return;
              answer.result = read();
              answer.onsuccess();
              if (!aborted) tx.oncomplete();
            })();
            return answer;
          }
          return tx;
        },
      } };
      queueMicrotask(() => request.onsuccess());
      return request;
    },
  };
}

function canvasFixture() {
  const paints = [];
  let x, lost = false, throws = false, clears = 0, contexts = 0;
  const context = {
    save() {}, restore() {}, beginPath() {}, lineTo() {}, moveTo(value) { x = value; },
    stroke() { if (throws) throw Error('fixture stroke failed'); paints.push(x); },
    clearRect() { clears++; }, isContextLost: () => lost,
  };
  return { paints, clears: () => clears, contexts: () => contexts,
    lose(value) { lost = value; }, fail(value) { throws = value; },
    canvas: { width: 320, height: 240, hidden: true, getContext() { contexts++; return context; } },
  };
}

async function fixture(t) {
  const entries = new Map();
  let writes = 0, listeners = 0, opens = 0, next = 0, digestGate;
  const storage = { getItem: key => entries.get(key) ?? null,
    setItem(key, value) { writes++; entries.set(key, value); },
    removeItem(key) { writes++; entries.delete(key); },
  };
  const stock = new SessionStorage({ storage }), indexedDB = readOnlyDb();
  const videoStore = new VideoStore();
  videoStore.useMemoryFallback = false; // Model the native media path with the read-only port above.
  const eventTarget = new EventTarget();
  const addEventListener = eventTarget.addEventListener.bind(eventTarget);
  eventTarget.addEventListener = (...args) => { listeners++; addEventListener(...args); };
  const recorder = new SessionRecorder({ MediaRecorderClass: null });
  const catalog = { epoch: 'c0000000-0000-4000-8000-000000000000', journal: null, active: [], retired: [] };
  indexedDB.rows(AUTH).set('catalog', catalog);
  const native = { cooperatingRealm: true, coordinatingMedia: true, storage,
    indexedDB: { open(...args) { opens++; return indexedDB.open(...args); } },
    locks: { async request(name, { mode, signal }, run) {
      if (signal?.aborted) throw signal.reason;
      return run({ name, mode });
    } },
    crypto: { randomUUID: () => crypto.randomUUID(), subtle: { async digest(...args) {
      if (digestGate) { const hold = digestGate; digestGate = null; await hold.hold(); }
      return crypto.subtle.digest(...args);
    } } },
    videoStore, eventTarget,
    // Even if supplied to the display, a live recorder is not its dependency.
    get recorder() { assert.fail('display read recording authority'); },
  };
  const canvas = canvasFixture();
  const view = createDevNativeReplayView({ canvas: canvas.canvas, stock: native });
  t.after(() => view.dispose());
  const player = new TimelinePlayer();
  async function seed({ sidecar = true, video = false, offset = 0 } = {}) {
    recorder.start({ exerciseId: 'squat' });
    for (const [reps, timeMs] of [0, 100, 300, 450, 800, 1000].entries()) {
      recorder.recordFrame({ timestampMs: recorder.startTimeMs + timeMs, angles: { leftKnee: 90 + reps }, reps });
    }
    const { videoBlob, ...session } = await recorder.stop();
    session.id = `session_${++next}`;
    session.hasVideo = video;
    session.videoMimeType = video ? 'video/webm' : null;
    assert.equal(stock.saveSession(session), true);
    if (!sidecar) return session.id;
    const captureId = `c0000000-0000-4000-8000-${String(next).padStart(12, '0')}`;
    const raw = storage.getItem(`kinelab_session_data_${session.id}`);
    const baseDigest = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${captureId}\0${raw}`))).toString('hex');
    const frames = [[10, 'good', 0], [140, 'good', .4], [300, 'lost'], [340, 'good', .8], [450, 'good', 1.2]]
      .map(([timeMs, quality, x]) => ({ version: 1, timeMs, quality, rigTransforms: quality === 'lost' ? [] :
        [{ id: 'left-shank', translation: [x + offset, 0, 0], rotation: [0, 0, 0, 1] }] }));
    catalog.active.push({ baseId: session.id, captureId, phase: 'confirmed', baseDigest });
    indexedDB.rows(PAYLOAD).set(captureId, { baseId: session.id, captureId, baseDigest, framesJson: JSON.stringify(frames) });
    return session.id;
  }
  async function open(id) {
    const selection = await view.select(id, grant);
    assert.equal(selection.status, 'selected', 'the native authority must supply the exact session record');
    player.loadSession(selection.baseRecord);
    assert.equal(await view.open(selection, { ...grant, player }), 'loaded');
    return selection;
  }
  return { ...canvas, view, seed, open, player, stock, storage, entries, recorder, eventTarget, indexedDB,
    counts: () => ({ writes, opens, listeners, dbWrites: indexedDB.writes(), contexts: canvas.contexts() }),
    holdDigest() { return (digestGate = gate()); },
    captureId: id => catalog.active.find(row => row.baseId === id).captureId,
  };
}

test('native replay follows stock seek, step and fractional-rate clock, not the stock frame timestamp', async t => {
  const f = await fixture(t), id = await f.seed();
  const { player, view, canvas, paints } = f;
  const baseline = new TimelinePlayer();
  baseline.loadSession(f.stock.getSession(id));
  const before = [...f.entries];
  await f.open(id);
  assert.equal(canvas.hidden, true, 'open alone must not render');
  player.seek(1); baseline.seek(1);
  await view.tick();
  assert.equal(paints.at(-1), 160);
  assert.deepEqual(player.getCurrentFrame(), baseline.getCurrentFrame());
  player.step(); baseline.step();
  await view.tick();
  assert.equal(canvas.hidden, true, 'lost sample hides immediately');
  assert.deepEqual(player.getCurrentFrame(), baseline.getCurrentFrame());
  player.step();
  await view.tick();
  assert.equal(paints.at(-1), 250);
  player.step();
  await view.tick();
  assert.equal(canvas.hidden, true, '350 ms gap must not retain a frame');

  let now = 1000, next, scheduled = 0;
  t.mock.method(performance, 'now', () => now);
  const priorRAF = Object.getOwnPropertyDescriptor(globalThis, 'requestAnimationFrame');
  const priorCancel = Object.getOwnPropertyDescriptor(globalThis, 'cancelAnimationFrame');
  globalThis.requestAnimationFrame = fn => { next = fn; return ++scheduled; };
  globalThis.cancelAnimationFrame = () => { next = null; };
  t.after(() => {
    player.pause();
    if (priorRAF) Object.defineProperty(globalThis, 'requestAnimationFrame', priorRAF); else delete globalThis.requestAnimationFrame;
    if (priorCancel) Object.defineProperty(globalThis, 'cancelAnimationFrame', priorCancel); else delete globalThis.cancelAnimationFrame;
  });
  player.seek(1); player.setSpeed(.5); player.play();
  now += 100; next();
  assert.deepEqual([player.playbackTimeMs, player.getCurrentFrame().timeMs], [150, 100]);
  await view.tick();
  assert.equal(paints.at(-1), 190);
  player.pause(); player.seek(1); player.setSpeed(2); player.play();
  now += 125.25; next();
  assert.deepEqual([player.playbackTimeMs, player.getCurrentFrame().timeMs], [350.5, 300]);
  await view.tick();
  assert.equal(paints.at(-1), 220);
  assert.equal(scheduled, 4, 'only the stock player schedules RAFs');
  assert.deepEqual([...f.entries], before);
  assert.equal(f.counts().dbWrites, 0);
  assert.equal(exportToJSON(player.session), exportToJSON(baseline.session));
  assert.equal(exportToCSV(player.session), exportToCSV(baseline.session));
});

test('OFF does not construct authority, and legacy playback and stock exports stay unchanged', async t => {
  const f = await fixture(t), id = await f.seed({ sidecar: false });
  const before = [...f.entries], count = f.counts();
  for (const flags of [undefined, { consent: true }, { localPreview: true, consent: 'true' },
    Object.create(grant), { ...grant, get localPreview() { assert.fail('accessor evaluated'); } }]) {
    assert.equal((await f.view.select(id, flags)).status, 'skipped');
  }
  assert.deepEqual(f.counts(), count);
  const legacy = await f.view.select(id, grant);
  assert.equal(legacy.status, 'unbound');
  f.player.loadSession(legacy.baseRecord);
  assert.equal(await f.view.open(legacy, { ...grant, player: f.player }), 'unbound');
  f.player.seek(1); f.player.step(); await f.view.tick();
  assert.deepEqual([f.player.playbackTimeMs, f.player.getCurrentFrame().angles, f.player.getCurrentFrame().reps],
    [300, { leftKnee: 92 }, 2]);
  assert.equal(exportToJSON(f.player.session), exportToJSON(f.stock.getSession(id)));
  assert.equal(exportToCSV(f.player.session), exportToCSV(f.stock.getSession(id)));
  assert.deepEqual([...f.entries], before);
  assert.deepEqual([f.counts().writes, f.counts().dbWrites, f.counts().contexts, f.canvas.hidden], [count.writes, 0, 0, true]);
});

test('only the selected receipt and exact telemetry-only TimelinePlayer can open the display', async t => {
  const f = await fixture(t), id = await f.seed();
  const { view, player } = f;
  let selected = await view.select(id, grant);
  player.loadSession(selected.baseRecord);
  assert.equal(await view.open({ ...selected }, { ...grant, player }), 'unbound');
  assert.equal(await view.open(id, { ...grant, player }), 'unbound');
  assert.equal(await view.open(selected, { ...grant, player, telemetryOnly: false }), 'skipped');
  assert.notEqual(await view.open(selected, { ...grant, player }), 'loaded', 'cannot upgrade old consent');
  selected = await view.select(id, grant);
  player.loadSession(structuredClone(selected.baseRecord));
  assert.notEqual(await view.open(selected, { ...grant, player }), 'loaded');
  selected = await view.select(id, grant);
  assert.notEqual(await view.open(selected, { ...grant, player: { session: selected.baseRecord, videoEl: null } }), 'loaded');
  selected = await view.select(id, grant);
  player.loadSession(selected.baseRecord);
  player.attachVideoElement(Object.assign(new EventTarget(), { paused: true }));
  assert.equal(await view.open(selected, { ...grant, player }), 'video-unproven');
  player.detachVideoElement();
  selected = await view.select(await f.seed({ video: true }), grant);
  player.loadSession(selected.baseRecord);
  assert.equal(await view.open(selected, { ...grant, player }), 'video-unproven');
  assert.equal(f.canvas.hidden, true);
  assert.deepEqual(f.paints, []);
});

test('slow seeks coalesce to one latest stock tick; a superseded result never paints', async t => {
  const f = await fixture(t), id = await f.seed();
  await f.open(id);
  const { view, player, indexedDB } = f;
  const readsBefore = indexedDB.reads.length, hold = indexedDB.holdNext(PAYLOAD, f.captureId(id));
  player.seek(3); const pending = view.tick();
  await hold.entered;
  for (const target of [4, 5, 4, 3, 2, 1, 1]) {
    player.seek(target);
    assert.equal(view.tick(), pending, 'ticks share the in-flight drain');
  }
  assert.equal(indexedDB.reads.length, readsBefore + 1, 'no additional native read during the stall');
  hold.release(); await pending;
  assert.deepEqual(indexedDB.reads.slice(readsBefore).filter(([name]) => name === PAYLOAD).length, 2);
  assert.deepEqual(f.paints, [160]);
});

test('older select, open, seek, close and revoke cannot erase or draw into the new selection', async t => {
  const f = await fixture(t), a = await f.seed(), b = await f.seed({ offset: 1.6 });
  const { view, player, indexedDB } = f;
  const waitingSelect = indexedDB.holdNext(AUTH, 'catalog');
  const staleSelecting = view.select(a, grant);
  await waitingSelect.entered;
  const early = await f.open(b);
  player.seek(1); await view.tick();
  waitingSelect.release();
  assert.equal((await staleSelecting).status, 'stale');
  assert.equal(f.canvas.hidden, false);
  const old = await view.select(a, grant);
  player.loadSession(old.baseRecord);
  const waitingOpen = f.holdDigest();
  const staleOpening = view.open(old, { ...grant, player });
  await waitingOpen.entered;
  player.seek(1); await view.tick();
  assert.equal(f.canvas.hidden, true, 'ticks before the lease do not queue a retroactive draw');
  const newer = await f.open(b);
  player.seek(1); await view.tick();
  const winning = f.paints.slice();
  waitingOpen.release();
  assert.equal(await staleOpening, 'stale');
  for (const stale of [old, early]) { view.close(stale); view.revoke(stale); }
  assert.equal(await view.open(old, { ...grant, player }), 'unbound');
  assert.deepEqual(f.paints, winning);
  assert.equal(f.canvas.hidden, false);

  const waitingSeek = indexedDB.holdNext(PAYLOAD, f.captureId(b));
  player.seek(4); const staleSeek = view.tick();
  await waitingSeek.entered;
  await f.open(a);
  player.seek(1); await view.tick();
  const final = f.paints.slice();
  const clears = f.clears();
  waitingSeek.release(); await staleSeek; await tickTurn();
  view.close(newer); view.revoke(newer);
  assert.deepEqual(f.paints, final);
  assert.equal(f.paints.at(-1), 160);
  assert.equal(f.clears(), clears);
  assert.equal(f.canvas.hidden, false);
});

test('native invalidation clears synchronously; later ticks cannot revive the invalidated lease or touch recording', async t => {
  const f = await fixture(t), id = await f.seed(), { view, player } = f;
  await f.open(id);
  player.seek(1); await view.tick();
  f.recorder.start();
  const before = f.recorder.frames;
  const onChange = new Event('storage');
  Object.assign(onChange, { key: `kinelab_session_data_${id}`, storageArea: f.storage });
  f.eventTarget.dispatchEvent(onChange);
  assert.equal(f.canvas.hidden, true);
  player.seek(4); await view.tick();
  assert.deepEqual(f.paints, [160]);
  assert.equal(f.recorder.isRecording, true);
  assert.equal(f.recorder.frames, before);
  await f.open(id); player.seek(3); await view.tick();
  assert.equal(f.paints.at(-1), 250);
  const waitingSeek = f.indexedDB.holdNext(PAYLOAD, f.captureId(id));
  const pending = view.tick(); // Keep the visible frame while revalidating this paused time.
  await waitingSeek.entered;
  view.revoke();
  assert.equal(f.canvas.hidden, true);
  waitingSeek.release(); await pending;
  assert.deepEqual(f.paints, [160, 250]);
  assert.equal(f.recorder.isRecording, true);
});

test('a successful delayed open cannot use pre-lease ticks or a timestamp that changed before readback', async t => {
  const f = await fixture(t), id = await f.seed(), { view, player } = f;
  const selected = await view.select(id, grant);
  player.loadSession(selected.baseRecord);
  const waitingOpen = f.holdDigest();
  const opening = view.open(selected, { ...grant, player });
  await waitingOpen.entered;
  player.seek(1); await view.tick();
  waitingOpen.release(); assert.equal(await opening, 'loaded');
  await tickTurn();
  assert.deepEqual(f.paints, []);
  const waitingSeek = f.indexedDB.holdNext(PAYLOAD, f.captureId(id));
  const pending = view.tick();
  await waitingSeek.entered;
  player.seek(3); // The stock clock moves before the caller delivers its tick.
  waitingSeek.release(); await pending;
  assert.deepEqual(f.paints, []);
  await view.tick();
  assert.deepEqual(f.paints, [250]);
});

test('canvas loss, render errors, player changes and native media mismatch fail clear', async t => {
  const f = await fixture(t), id = await f.seed();
  const { view, player } = f;
  await f.open(id); player.seek(1); await view.tick();
  f.lose(true); await view.tick();
  assert.equal(f.canvas.hidden, true);
  f.lose(false); f.fail(true); await view.tick();
  assert.equal(f.canvas.hidden, true);
  f.fail(false); await view.tick();
  assert.equal(f.canvas.hidden, false);
  player.attachVideoElement(Object.assign(new EventTarget(), { paused: true }));
  await view.tick();
  assert.equal(f.canvas.hidden, true);
  player.detachVideoElement(); await view.tick();
  assert.equal(f.canvas.hidden, true, 'removing a video does not restore a retired lease');
  await f.open(id); player.seek(1); await view.tick();
  f.indexedDB.rows(MEDIA).set(id, true);
  await view.tick();
  assert.equal(f.canvas.hidden, true);
  f.indexedDB.rows(MEDIA).delete(id);
  await view.tick();
  assert.equal(f.canvas.hidden, true);
  await f.open(id); player.seek(1); await view.tick();
  player.loadSession(structuredClone(player.session));
  await view.tick();
  assert.equal(f.canvas.hidden, true);
});
