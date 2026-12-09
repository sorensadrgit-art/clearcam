import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { setImmediate as turn, setTimeout as wait } from 'node:timers/promises';
import { runInNewContext } from 'node:vm';
import { createObservation } from '../src/anatomy/observation.mjs';
import { createDevOptionalVisionScheduler } from '../src/anatomy/dev-optional-vision-scheduler.mjs';

const FACE = { face: true };
const HAND = { hand: true };
const BOTH = { face: true, hand: true };
const origin = 'https://motion.example.test';
const pins = new Map(Object.entries({
  sdk: ['vision.mjs', 11], wasmLoader: ['loader.js', 21], wasmBinary: ['vision.wasm', 31],
  faceModel: ['face.task', 41], handModel: ['hand.task', 51],
}).map(([key, [name, byte]]) => [key, [`assets/anatomy/vision/${name}`, Uint8Array.of(byte)]]));
const manifest = () => ({ version: 1, sdkVersion: '1.2.3', resources: Object.fromEntries(
  [...pins].map(([key, [path, bytes]]) => [key, { path, bytes: 1, sha256: createHash('sha256').update(bytes).digest('hex') }]),
) });
const points = count => Array.from({ length: count }, () => ({ x: 0.25, y: 0.5, z: 0 }));
const face = () => ({ faceLandmarks: [points(478)], faceBlendshapes: [{ categories: [{ categoryName: 'jawOpen', score: 0.25 }] }],
  facialTransformationMatrixes: [{ rows: 4, columns: 4, data: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] }] });
const hand = () => ({ landmarks: [points(21)], worldLandmarks: [points(21)], handedness: [[{ categoryName: 'Left', score: 0.9 }]] });
const sample = (frameId, timeMs, sessionToken = 7, quality = 'good') => createObservation({
  source: 'body', frameId, timeMs, sessionToken, width: 2, height: 1, quality,
  landmarks: { image: points(33), world: null },
});
const releaseOrder = rows => rows.map(({ id }) => id);

function harness({ run, loadRuntime, mutateBytes } = {}) {
  const calls = { clocks: 0, take: [], release: [], fetch: [], runtime: [], build: [], detect: [], close: [], end: [] };
  let time = 100, clockHook;
  const vision = { origin, manifest: manifest(), reviewedManifest: manifest(),
    fetch(url) {
      const path = new URL(url).pathname.slice(1);
      const entry = [...pins.values()].find(([pinned]) => pinned === path);
      assert.equal(url, `${origin}/${path}`);
      assert.ok(entry, 'fixture transport cannot reach an unpinned path');
      calls.fetch.push(path);
      const response = new Response(mutateBytes?.(path) ?? entry[1]);
      Object.defineProperty(response, 'url', { value: url });
      return response;
    },
    createRuntime(bytes, cancellation) {
      calls.runtime.push({ bytes, cancellation });
      const id = calls.runtime.length;
      const fileset = {};
      const task = source => ({ createFromOptions(usedFileset, options) {
        calls.build.push({ id, source, usedFileset, options });
        assert.equal(usedFileset, fileset);
        return {
          detectForVideo(frame, ms) {
            calls.detect.push({ id, source, frame, ms });
            return run ? run(source, frame) : source === 'face' ? face() : hand();
          },
          close() { calls.close.push([id, source]); },
        };
      } });
      const lease = { module: { FaceLandmarker: task('face'), HandLandmarker: task('hand') }, fileset,
        release() { calls.end.push(id); } };
      return loadRuntime ? loadRuntime(id, lease) : lease;
    },
  };
  const options = { developmentFixture: true, vision, clock() {
    calls.clocks++;
    const hook = clockHook;
    clockHook = undefined;
    hook?.();
    return time;
  } };
  const adapter = createDevOptionalVisionScheduler(options);
  function frame(body, id = body.frameId) {
    const generated = { id, width: body.width, height: body.height, rgba: Uint8Array.of(id % 256, 64, 80, 255, 8, 16, 32, 255) };
    const released = () => { calls.release.push(generated); };
    return { generated, take(core) {
      assert.equal(core, body, 'handoff receives the completed Body, not a copied stamp');
      calls.take.push(generated);
      return { body, frame: generated, dispose: released };
    } };
  }
  return { adapter, options, calls, frame, at: now => { time = now; }, onClock: hook => { clockHook = hook; } };
}

async function pumpUntil(predicate, label) {
  // A turn count can expire before WebCrypto's worker completes a fixture pin.
  const deadline = performance.now() + 2_000;
  while (!predicate()) {
    if (performance.now() >= deadline) assert.fail(label);
    await wait(5);
  }
}

async function start(adapter, flags = BOTH, token = 7) {
  adapter.reset(token);
  assert.equal(adapter.tick(flags), undefined, 'startup cannot return a Promise to core');
  await pumpUntil(() => adapter.status === 'ready', 'pinned fixture provider should become ready');
  adapter.tick(flags);
}

const timeout = { timeout: 5000 };

test('a caller tick after completed Body runs only the enabled source through the pinned owner', timeout, async () => {
  const { adapter, calls, frame } = harness();
  await start(adapter, FACE);
  const body = sample(1, 100);
  const input = frame(body);
  assert.equal(adapter.offer(body, input.take), true);
  await turn();
  assert.deepEqual(calls.detect, [], 'offer alone cannot run inference');
  assert.equal(adapter.tick(FACE), undefined);
  assert.deepEqual(calls.detect, [], 'the caller core stack is not blocked by optional inference');
  assert.equal(adapter.read('face', body), null);
  await turn();
  assert.deepEqual(calls.fetch, ['face.task', 'hand.task', 'vision.mjs', 'loader.js', 'vision.wasm']
    .map(name => `assets/anatomy/vision/${name}`), 'owner startup verifies both model pins even when only Face is visible');
  assert.deepEqual(Object.fromEntries(Object.entries(calls.runtime[0].bytes).map(([key, bytes]) => [key, [...bytes]])),
    { sdk: [11], wasmLoader: [21], wasmBinary: [31] });
  assert.deepEqual(calls.build.map(({ source, options }) => [source, options.runningMode, [...options.baseOptions.modelAssetBuffer]]),
    [['face', 'VIDEO', [41]], ['hand', 'VIDEO', [51]]]);
  assert.deepEqual(calls.detect, [{ id: 1, source: 'face', frame: input.generated, ms: 100 }]);
  assert.deepEqual(calls.release, [input.generated]);
  const result = adapter.read('face', body);
  assert.deepEqual([result.source, result.sessionToken, result.frameId, result.timeMs, result.landmarks.image.length], ['face', 7, 1, 100, 478]);
  assert.equal(adapter.read('face', sample(1, 100)), null, 'even a newly branded equal Body is not the same handoff');
  assert.equal(adapter.read('hand', body), null);
  adapter.dispose();
});

test('OFF, hidden, invalid demand and a loading owner never acquire frames', timeout, async () => {
  const { adapter, options, calls } = harness();
  const body = sample(1, 100);
  let forbidden = 0;
  const take = () => { forbidden++; };
  const inheritedGate = Object.assign(Object.create({ developmentFixture: true }), { clock: options.clock, vision: options.vision });
  const accessorGate = { ...options, get developmentFixture() { forbidden++; return true; } };
  for (const scheduler of [adapter, createDevOptionalVisionScheduler(inheritedGate), createDevOptionalVisionScheduler(accessorGate),
    createDevOptionalVisionScheduler({ ...options, developmentFixture: 'true' })]) {
    scheduler.reset(7);
    scheduler.tick(scheduler === adapter ? { ...Object.create(FACE), hand: 'true', get face() { forbidden++; return true; } } : BOTH);
    assert.equal(scheduler.offer(body, take), false);
    assert.equal(scheduler.read('face', body), null);
  }
  await turn();
  assert.equal(forbidden, 0);
  assert.deepEqual(calls, { clocks: 0, take: [], release: [], fetch: [], runtime: [], build: [], detect: [], close: [], end: [] });
  adapter.tick(FACE);
  assert.equal(adapter.offer(body, take), false);
  await pumpUntil(() => adapter.status === 'ready', 'provider did not start');
  assert.equal(adapter.offer(body, take), false, 'readiness cannot activate inference without a new caller tick');
  adapter.tick({});
  assert.equal(adapter.offer(body, take), false);
  await turn();
  assert.equal(forbidden, 0);
  assert.equal(calls.clocks, 0);
  assert.deepEqual(calls.detect, []);
  assert.deepEqual(calls.end, [1]);
  adapter.dispose();
});

test('only the exact Body and an explicit exclusive owned-frame handoff are admitted', timeout, async () => {
  const { adapter, calls, frame } = harness();
  await start(adapter, HAND);
  const body = sample(1, 100);
  const wanted = frame(body, 101);
  assert.equal(adapter.offer(body, { body, frame: wanted.generated, stamp: { ...body } }), false);
  const copiedBody = { ...body };
  let invalidTakes = 0;
  for (const wrong of [copiedBody, sample(1, 100, 6), sample(1, 100, 8), sample(1, 101)]) {
    assert.equal(adapter.offer(wrong, () => { invalidTakes++; }), false);
  }
  assert.equal(invalidTakes, 0);
  const wrongBody = sample(1, 100);
  const other = frame(wrongBody, 102);
  assert.equal(adapter.offer(body, () => other.take(wrongBody)), false);
  const badFrame = frame(body, 103);
  badFrame.generated.rgba = Uint8Array.of(1, 2, 3, 255);
  assert.equal(adapter.offer(body, badFrame.take), false, 'a short pixel buffer cannot reach the detector');
  assert.deepEqual(releaseOrder(calls.release), [102, 103]);
  assert.equal(adapter.offer(body, wanted.take), true);
  assert.equal(adapter.offer(body, wanted.take), false, 'the same resource cannot transfer twice');
  adapter.tick(HAND);
  await turn();
  assert.deepEqual(calls.detect, [{ id: 1, source: 'hand', frame: wanted.generated, ms: 100 }]);
  assert.deepEqual(releaseOrder(calls.release), [102, 103, 101]);
  assert.equal(adapter.read('hand', body).landmarks.image.length, 21);
  adapter.dispose();
});

test('120 offers during a borrow keep only the latest pending frame; old results cannot publish', timeout, async () => {
  const blocked = Promise.withResolvers();
  const { adapter, calls, frame, at } = harness({ run: (_source, generated) => generated.id === 1 ? blocked.promise : face() });
  await start(adapter, FACE);
  const first = sample(1, 100);
  const initial = frame(first);
  assert.equal(adapter.offer(first, initial.take), true);
  adapter.tick(FACE);
  await pumpUntil(() => calls.detect.length === 1, 'first frame never started');
  let newest;
  for (let id = 2; id <= 121; id++) {
    at(100 + id);
    newest = sample(id, 100 + id);
    assert.equal(adapter.offer(newest, frame(newest).take), true);
    adapter.tick(FACE);
  }
  assert.equal(calls.take.length, 121);
  assert.deepEqual(releaseOrder(calls.release), Array.from({ length: 119 }, (_, i) => i + 2));
  assert.equal(calls.detect.length, 1);
  blocked.resolve(face());
  await turn();
  assert.equal(adapter.read('face', first), null);
  assert.equal(adapter.read('face', newest), null);
  assert.equal(calls.detect.length, 1, 'settlement cannot dispatch without another caller tick');
  adapter.tick(FACE);
  await turn();
  assert.deepEqual(calls.detect.map(({ frame, ms }) => [frame.id, ms]), [[1, 100], [121, 221]]);
  assert.deepEqual(releaseOrder(calls.release).slice(-2), [1, 121]);
  assert.equal(new Set(calls.release).size, 121);
  assert.equal(adapter.read('face', newest).frameId, 121);
  at(471);
  assert.equal(adapter.read('face', newest).frameId, 121);
  at(472);
  assert.equal(adapter.read('face', newest), null, 'reading without new ticks still checks expiry');
  adapter.dispose();
});

test('cadence and a per-source hide fence a late result without cancelling the visible sibling', timeout, async () => {
  const blocked = Promise.withResolvers();
  const { adapter, calls, frame, at } = harness({ run: (source, value) => source === 'hand' ? hand() : value.id === 2 ? blocked.promise : face() });
  await start(adapter);
  const first = sample(1, 100);
  adapter.offer(first, frame(first).take);
  adapter.tick(BOTH);
  await turn();
  assert.deepEqual(calls.detect.map(({ source }) => source), ['face', 'hand']);
  at(199);
  const second = sample(2, 199);
  adapter.offer(second, frame(second).take);
  assert.equal(adapter.read('face', first), null, 'new admission invalidates older already-published results');
  adapter.tick(BOTH);
  await turn();
  assert.equal(calls.detect.length, 2, 'cadence cannot run at 99 ms');
  at(200);
  adapter.tick(BOTH);
  await pumpUntil(() => calls.detect.length === 3, 'inclusive 100 ms cadence did not start');
  adapter.tick(HAND);
  adapter.tick(BOTH);
  assert.deepEqual(releaseOrder(calls.release), [1]);
  blocked.resolve(face());
  await turn();
  assert.deepEqual(calls.detect.map(({ source, frame }) => [source, frame.id]), [['face', 1], ['hand', 1], ['face', 2], ['hand', 2]]);
  assert.equal(adapter.read('face', second), null);
  assert.equal(adapter.read('hand', second).frameId, 2);
  assert.deepEqual(releaseOrder(calls.release), [1, 2]);
  assert.equal(calls.runtime.length, 1, 'hiding Face cannot restart the shared owner while Hand is visible');
  adapter.tick(FACE);
  assert.equal(adapter.read('hand', second), null, 'hide removes an already-published result synchronously');
  adapter.dispose();
});

test('reset cancels pending work, holds the in-flight borrow, and resumes only the latest generation', timeout, async () => {
  const blocked = Promise.withResolvers();
  const { adapter, calls, frame, at } = harness({ run: (_source, value) => value.id === 71 ? blocked.promise : face() });
  await start(adapter, FACE);
  const first = sample(1, 100);
  adapter.offer(first, frame(first, 71).take);
  adapter.tick(FACE);
  await pumpUntil(() => calls.detect.length === 1, 'provider did not borrow first frame');
  at(110);
  const pending = sample(2, 110);
  adapter.offer(pending, frame(pending, 72).take);
  adapter.reset(8);
  assert.deepEqual(releaseOrder(calls.release), [72]);
  assert.equal(adapter.read('face', first), null);
  adapter.tick(FACE);
  adapter.reset(9);
  adapter.tick(FACE);
  adapter.reset(8);
  assert.equal(adapter.offer(pending, frame(pending).take), false);
  await turn();
  assert.deepEqual(calls.end, []);
  assert.equal(calls.fetch.length, 5, 'cancellation does not overlap provider leases');
  blocked.resolve(face());
  await pumpUntil(() => adapter.status === 'ready', 'latest replacement never became ready');
  assert.deepEqual(releaseOrder(calls.release), [72, 71]);
  assert.deepEqual(calls.end, [1]);
  assert.equal(calls.runtime.length, 2);
  assert.equal(calls.runtime[0].cancellation.aborted, true);
  assert.equal(adapter.read('face', first), null);
  adapter.tick(FACE);
  const replacement = sample(1, 110, 9);
  assert.equal(adapter.offer(replacement, frame(replacement, 91).take), true);
  adapter.tick(FACE);
  await turn();
  assert.equal(adapter.read('face', replacement).sessionToken, 9);
  assert.deepEqual(releaseOrder(calls.release), [72, 71, 91]);
  adapter.dispose();
  adapter.dispose();
  await turn();
  assert.deepEqual(calls.end, [1, 2]);
  assert.deepEqual(calls.close.slice().sort(), [[1, 'face'], [1, 'hand'], [2, 'face'], [2, 'hand']]);
  assert.equal(adapter.read('face', replacement), null);
  adapter.reset(10);
  adapter.tick(FACE);
  assert.equal(adapter.offer(replacement, () => assert.fail('disposed adapter cannot acquire')), false);
});

test('hide during startup retires late work and an invalid pin never reaches the fake SDK', timeout, async () => {
  const late = Promise.withResolvers();
  const { adapter, calls } = harness({ loadRuntime: (_id, lease) => late.promise.then(() => lease) });
  adapter.reset(7);
  adapter.tick(FACE);
  await pumpUntil(() => calls.runtime.length === 1, 'owner never reached held fixture startup');
  adapter.tick({});
  assert.equal(adapter.status, 'off');
  assert.equal(calls.runtime[0].cancellation.aborted, true);
  late.resolve();
  await pumpUntil(() => calls.end.length === 1, 'late lease was not retired');
  assert.deepEqual(calls.build, []);
  assert.deepEqual(calls.end, [1]);
  adapter.dispose();

  const bad = harness({ mutateBytes: path => path.endsWith('face.task') ? Uint8Array.of(99) : undefined });
  bad.adapter.reset(7);
  bad.adapter.tick(FACE);
  await pumpUntil(() => bad.adapter.status === 'unavailable', 'tampered pin never failed closed');
  assert.equal(bad.adapter.offer(sample(1, 100), () => assert.fail('unavailable owner cannot acquire')), false);
  assert.equal(bad.calls.fetch.length, 2);
  assert.deepEqual(bad.calls.runtime, []);
  bad.adapter.dispose();
});

test('a new completed Body loss fences old publication even with no frame to acquire', timeout, async () => {
  const { adapter, frame, at, calls } = harness();
  await start(adapter, FACE);
  const first = sample(1, 100);
  adapter.offer(first, frame(first).take);
  adapter.tick(FACE);
  await turn();
  assert.equal(adapter.read('face', first).frameId, 1);
  at(101);
  assert.equal(adapter.offer(sample(2, 101, 7, 'lost')), false);
  assert.equal(adapter.read('face', first), null, 'core loss retracts the published observation immediately');
  at(200);
  const newer = sample(3, 200);
  adapter.offer(newer, frame(newer).take);
  adapter.tick(FACE); // The queued microtask has not started yet.
  at(201);
  const loss = sample(4, 201, 7, 'lost');
  assert.equal(adapter.offer(loss, () => { calls.take.push('must not acquire loss'); }), false);
  assert.equal(adapter.read('face', loss), null);
  await turn();
  assert.deepEqual(calls.detect.map(({ frame }) => frame.id), [1]);
  assert.deepEqual(releaseOrder(calls.take), [1, 3]);
  assert.deepEqual(releaseOrder(calls.release), [1, 3]);
  adapter.dispose();
});

test('hide cancels queued dispatch before the next microtask and returns the frame once', timeout, async () => {
  const { adapter, calls, frame } = harness();
  await start(adapter);
  const body = sample(1, 100);
  const input = frame(body);
  assert.equal(adapter.offer(body, input.take), true);
  adapter.tick(BOTH);
  adapter.tick({});
  assert.deepEqual(calls.release, [input.generated]);
  await turn();
  assert.deepEqual(calls.detect, []);
  assert.equal(adapter.read('face', body), null);
  assert.equal(adapter.read('hand', body), null);
  assert.deepEqual(calls.end, [1]);
  adapter.dispose();
  assert.deepEqual(calls.release, [input.generated]);
});

test('hide during handoff retires the transfer exactly once without starting either detector', timeout, async () => {
  const { adapter, calls, frame } = harness();
  await start(adapter);
  const body = sample(1, 100);
  const input = frame(body);
  assert.equal(adapter.offer(body, core => {
    const owned = input.take(core);
    adapter.tick({});
    return { ...owned, dispose() { owned.dispose(); return Promise.reject(new Error('fixture cleanup failure')); } };
  }), false);
  assert.deepEqual(calls.release, [input.generated]);
  await turn();
  assert.deepEqual(calls.detect, []);
  assert.deepEqual(calls.end, [1]);
  await start(adapter);
  assert.equal(adapter.offer(body, input.take), false, 'a retired resource cannot be transferred again');
  adapter.dispose();
  assert.deepEqual(calls.release, [input.generated]);
});

test('Round 1: terminal dispose requested from the tick clock stops queued work', timeout, async t => {
  const { adapter, calls, frame, onClock } = harness();
  t.after(() => adapter.dispose());
  await start(adapter, FACE);
  const one = sample(1, 100);
  assert.equal(adapter.offer(one, frame(one).take), true);
  onClock(() => adapter.dispose());
  adapter.tick(FACE);
  await turn();
  assert.deepEqual({ status: adapter.status, detect: calls.detect, released: releaseOrder(calls.release), end: calls.end },
    { status: 'off', detect: [], released: [1], end: [1] });
});

test('Round 1: a disposer requesting terminal stop during hide cannot reopen the lane', timeout, async t => {
  const { adapter, calls, frame } = harness();
  t.after(() => adapter.dispose());
  await start(adapter, FACE);
  const one = sample(1, 100);
  const take = frame(one).take;
  assert.equal(adapter.offer(one, body => {
    const lease = take(body);
    return { ...lease, dispose() { lease.dispose(); adapter.dispose(); } };
  }), true);
  adapter.tick({});
  await pumpUntil(() => calls.end.length === 1, 'first runtime must retire');
  adapter.tick(FACE);
  await turn();
  assert.deepEqual([adapter.status, calls.fetch.length, releaseOrder(calls.release)], ['off', 5, [1]]);
});

test('Round 1: loss reported by a throwing superseded disposer retracts the replacement', timeout, async t => {
  const { adapter, calls, frame, at } = harness();
  t.after(() => adapter.dispose());
  await start(adapter, FACE);
  const one = sample(1, 100), two = sample(2, 101), loss = sample(3, 102, 7, 'lost');
  let nested;
  const take = frame(one).take;
  assert.equal(adapter.offer(one, body => {
    const lease = take(body);
    return { ...lease, dispose() {
      lease.dispose();
      at(102);
      nested = adapter.offer(loss);
      throw new Error('generated disposer failed after notifying loss');
    } };
  }), true);
  at(101);
  adapter.offer(two, frame(two).take);
  assert.equal(nested, false);
  assert.deepEqual(releaseOrder(calls.release), [1, 2], 'both revoked transfers retire before any cadence tick');
  adapter.tick(FACE);
  await turn();
  assert.deepEqual(calls.detect, []);
  assert.equal(adapter.read('face', two), null);
});

for (const [now, expected] of [[199, [['face', 1], ['hand', 2]]],
  [200, [['face', 1], ['face', 2], ['hand', 2]]]]) {
  test(`Round 1: supersession preserves real starts and does not charge stale Hand at ${now} ms`, timeout, async t => {
    const blocked = Promise.withResolvers();
    const { adapter, calls, frame, at } = harness({ run: (source, value) => value.id === 1 && source === 'face'
      ? blocked.promise : source === 'face' ? face() : hand() });
    t.after(() => { blocked.resolve(face()); adapter.dispose(); });
    await start(adapter, BOTH);
    const one = sample(1, 100), two = sample(2, now);
    assert.equal(adapter.offer(one, frame(one).take), true);
    adapter.tick(BOTH);
    await pumpUntil(() => calls.detect.length === 1, 'Face did not borrow the frame');
    at(now);
    assert.equal(adapter.offer(two, frame(two).take), true);
    assert.deepEqual(calls.release, [], 'stale in-flight frame is still borrowed');
    blocked.resolve(face());
    await turn();
    assert.deepEqual(calls.detect.map(row => [row.source, row.frame.id]), [['face', 1]]);
    adapter.tick(BOTH);
    await turn();
    assert.deepEqual(calls.detect.map(row => [row.source, row.frame.id]), expected);
    assert.equal(adapter.read('hand', two)?.frameId, 2);
    assert.deepEqual(releaseOrder(calls.release), [1, 2]);
    assert.equal(calls.runtime.length, 1, 'supersession does not restart the provider');
  });
}

test('Round 1: a loss immediately cancels the exact queued lease before cadence is due', timeout, async t => {
  const { adapter, calls, frame, at } = harness();
  t.after(() => adapter.dispose());
  await start(adapter, FACE);
  const one = sample(1, 100), two = sample(2, 110), loss = sample(3, 111, 7, 'lost');
  assert.equal(adapter.offer(one, frame(one).take), true);
  adapter.tick(FACE);
  await turn();
  at(110);
  assert.equal(adapter.offer(two, frame(two).take), true);
  at(111);
  assert.equal(adapter.offer(loss), false);
  assert.deepEqual(releaseOrder(calls.release), [1, 2]);
  adapter.tick(FACE);
  await turn();
  assert.equal(calls.detect.length, 1);
  assert.equal(adapter.read('face', one), null);
});

test('Round 1: hide and re-show preserve the same-token Body watermark', timeout, async t => {
  const { adapter, calls, frame, at } = harness();
  t.after(() => adapter.dispose());
  await start(adapter, FACE);
  const one = sample(1, 100), two = sample(2, 110), loss = sample(3, 111, 7, 'lost');
  assert.equal(adapter.offer(one, frame(one).take), true);
  adapter.tick(FACE);
  await turn();
  at(110);
  assert.equal(adapter.offer(two), false);
  at(111);
  assert.equal(adapter.offer(loss), false);
  adapter.tick({});
  adapter.tick(FACE);
  await pumpUntil(() => adapter.status === 'ready', 're-show did not finish');
  at(200);
  adapter.tick(FACE);
  assert.equal(adapter.offer(two, frame(two).take), false, 'stale Body cannot acquire a second lease');
  assert.deepEqual(releaseOrder(calls.take), [1]);
  adapter.tick(FACE);
  await turn();
  assert.equal(calls.detect.length, 1);
  assert.equal(adapter.read('face', two), null);
});

test('Round 1: rejected native async handoff is contained and never transfers a frame', timeout, async t => {
  const { adapter, calls, frame } = harness();
  t.after(() => adapter.dispose());
  await start(adapter, FACE);
  const one = sample(1, 100);
  assert.equal(adapter.offer(one, async () => { throw new Error('invalid asynchronous fixture handoff'); }), false);
  await turn();
  assert.deepEqual(calls.release, []);
  assert.equal(adapter.offer(one, frame(one).take), true);
  adapter.tick(FACE);
  await turn();
  assert.equal(adapter.read('face', one)?.frameId, 1);
});

test('Round 2: strict rejection from a foreign native Promise is contained without reading its then property', timeout, async t => {
  const { adapter, calls } = harness();
  t.after(() => adapter.dispose());
  await start(adapter, FACE);
  const one = sample(1, 100);
  const rejected = runInNewContext('Promise.reject(new Error("foreign fixture handoff rejected"))');
  let thenReads = 0;
  Object.defineProperty(rejected, 'then', { get() { thenReads++; throw new Error('must not assimilate'); } });
  assert.equal(adapter.offer(one, () => rejected), false);
  adapter.tick(FACE);
  await turn(); // Strict mode must not turn the original rejection into an uncaught error.
  assert.deepEqual([thenReads, adapter.read('face', one), calls.detect, calls.release], [0, null, [], []]);
});

test('Round 2: a decorated fulfilled foreign Promise cannot transfer or release a producer frame', timeout, async t => {
  const { adapter, calls, frame } = harness();
  t.after(() => adapter.dispose());
  await start(adapter, FACE);
  const one = sample(1, 100);
  const input = frame(one);
  const plainLease = runInNewContext('({ ...lease })', { lease: input.take(one) });
  const decorated = Object.assign(runInNewContext('Promise.resolve(lease)', { lease: plainLease }), plainLease);
  const accepted = adapter.offer(one, () => decorated);
  adapter.tick(FACE);
  await turn();
  assert.deepEqual({ accepted, detection: calls.detect, publication: adapter.read('face', one), disposal: calls.release },
    { accepted: false, detection: [], publication: null, disposal: [] });
  assert.equal(adapter.offer(one, () => plainLease), true, 'the original foreign plain lease is still producer-owned');
  adapter.tick(FACE);
  await turn();
  assert.deepEqual(calls.detect.map(row => row.frame), [input.generated]);
  assert.equal(adapter.read('face', one)?.frameId, 1);
  assert.deepEqual(calls.release, [input.generated]);
});

test('Round 2: invalid Promise carriers cannot invoke a foreign species hook or hide behind a null prototype', timeout, async t => {
  const { adapter, calls, frame } = harness();
  t.after(() => adapter.dispose());
  await start(adapter, FACE);
  const one = sample(1, 100);
  const lease = frame(one).take(one);
  let speciesReads = 0;
  const hostile = Object.assign(runInNewContext(`Object.defineProperty(Promise, Symbol.species,
    { get: touch }); Promise.resolve(1)`, { touch() { speciesReads++; throw new Error('must not call foreign species'); } }), lease);
  const stripped = Object.assign(Object.setPrototypeOf(runInNewContext('Promise.resolve(2)'), null), lease);
  const outcomes = [hostile, stripped].map(carrier => adapter.offer(one, () => carrier));
  adapter.tick(FACE);
  await turn();
  assert.deepEqual([outcomes, speciesReads, calls.detect, calls.release, adapter.read('face', one)],
    [[false, false], 0, [], [], null]);
  assert.equal(adapter.offer(one, () => lease), true);
});

test('Round 2: a plain thenable carrier is not assimilated or authorized through its lease fields', timeout, async t => {
  const { adapter, calls, frame } = harness();
  t.after(() => adapter.dispose());
  await start(adapter, FACE);
  const one = sample(1, 100);
  const lease = frame(one).take(one);
  let thenReads = 0, constructorReads = 0;
  const invalid = { ...lease, get then() { thenReads++; return () => {}; },
    get constructor() { constructorReads++; throw new Error('must not use constructor hook'); } };
  const accepted = adapter.offer(one, () => invalid);
  adapter.tick(FACE);
  await turn();
  assert.deepEqual([accepted, thenReads, constructorReads, calls.detect, calls.release, adapter.read('face', one)],
    [false, 0, 0, [], [], null]);
  assert.equal(adapter.offer(one, () => lease), true, 'refusal must not claim the decorated fields');
});
