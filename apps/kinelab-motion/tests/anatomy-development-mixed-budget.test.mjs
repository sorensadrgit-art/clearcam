import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { setImmediate as turn, setTimeout as wait } from 'node:timers/promises';
import { createDevelopmentMixedBudget } from '../src/anatomy/dev-detached-mixed-budget.mjs';
import { createObservation } from '../src/anatomy/observation.mjs';
import { getJointAngles3D } from '../src/biomechanics/angle-calculations.mjs';

const origin = 'https://mixed.example.test';
const keys = ['sdk', 'wasmLoader', 'wasmBinary', 'faceModel', 'handModel'];
const names = ['sdk.mjs', 'loader.js', 'sdk.wasm', 'face.task', 'hand.task'];
const paths = names.map(name => `assets/anatomy/vision/${name}`);
const pin = (key, i) => [key, { path: paths[i], bytes: 1, sha256: createHash('sha256').update(Uint8Array.of(i)).digest('hex') }];
const manifest = () => ({ version: 1, sdkVersion: '1.2.3', resources: Object.fromEntries(keys.map(pin)) });
const active = { visible: true, viewportWidth: 320, viewportHeight: 320, mirrored: false };
const faceOutput = () => ({
  faceLandmarks: [Array.from({ length: 478 }, () => ({ x: 0.25, y: 0.5, z: 0 }))],
  faceBlendshapes: [{ categories: [{ categoryName: 'jawOpen', score: 0.25 }] }],
  facialTransformationMatrixes: [{ rows: 4, columns: 4, data: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] }],
});

function bodyFrame(frameId, timeMs, quality = 'good') {
  const image = Array(33).fill(null), world = Array(33).fill(null);
  for (const [slot, x, y] of [[11, 8, 8], [12, 24, 8], [13, 5, 12], [14, 27, 14],
    [15, 3, 19], [16, 29, 21], [23, 12, 16], [24, 20, 16], [25, 11, 22], [26, 21, 23], [27, 10, 29], [28, 22, 30]]) {
    image[slot] = { x: x / 32, y: y / 32, z: 0 };
    world[slot] = { x: x / 16 - 1, y: y / 16 - 1, z: 0 };
  }
  const body = createObservation({ source: 'body', sessionToken: 7, frameId, timeMs, width: 8, height: 6,
    quality, landmarks: { image, world } });
  assert.ok(body);
  return body;
}

async function until(predicate, message) {
  const deadline = performance.now() + 2500;
  while (!predicate()) {
    assert.ok(performance.now() < deadline, message);
    await wait(5);
  }
}

function harness() {
  let time = 0, paints = 0, clears = 0, allocations = 0, pixels = false;
  const hooks = {}, starts = [], released = [], taken = [], closed = [], packs = [], reads = [];
  const events = [];
  const ctx = { save() {}, restore() {}, setTransform() {}, beginPath() {}, rect() {}, clip() {},
    moveTo() {}, lineTo() {}, arc() {}, fill() {},
    stroke() { hooks.stroke?.(); paints++; pixels = true; events.push('paint'); },
    clearRect() { clears++; pixels = false; events.push('clear'); },
  };
  const canvas = { width: 1, height: 1, ownerDocument: { defaultView: { devicePixelRatio: 2 } },
    getContext(kind) { assert.equal(kind, '2d'); allocations++; hooks.context?.(); return ctx; } };
  const video = { videoWidth: 8, videoHeight: 6, clientWidth: 320, clientHeight: 320 };
  const view = { ...active };
  const mixed = createDevelopmentMixedBudget({ developmentFixture: true, sessionToken: 7, clock() { hooks.clock?.(); return time; },
    canvas, video, vision: { origin, manifest: manifest(), reviewedManifest: manifest(),
      fetch(url) {
        const i = paths.indexOf(new URL(url).pathname.slice(1));
        assert.equal(url, `${origin}/${paths[i]}`, 'no ambient network or unpinned transport');
        reads.push(i);
        const response = new Response(Uint8Array.of(i));
        Object.defineProperty(response, 'url', { value: url });
        return response;
      },
      createRuntime() {
        const generation = packs.length + 1;
        const task = source => ({ createFromOptions() { return {
          detectForVideo(frame, sourceTime) {
            assert.equal(source, 'face', 'only the selected fixture lane may infer');
            const done = mixed.beginInference(frame.id);
            return new Promise((resolve, reject) => starts.push({ frame, sourceTime, startTime: time, finish(at, kind, duplicate = false) {
              time = at;
              done();
              if (duplicate) done();
              if (kind === 'reject') reject(new Error('synthetic detector rejection'));
              else resolve(kind === 'null' ? null : faceOutput());
            } }));
          },
          close() { closed.push([generation, source]); },
        }; } });
        packs.push({ generation, released: false });
        return { module: { FaceLandmarker: task('face'), HandLandmarker: task('hand') }, fileset: {},
          release() { assert.equal(packs[generation - 1].released, false); packs[generation - 1].released = true; } };
      },
    } });
  function input(body, expected = body) {
    const id = body.frameId, { width, height } = body;
    const frame = { id, width, height, rgba: new Uint8Array(width * height * 4) };
    return exact => {
      assert.equal(exact, expected, 'the producer receives the exact completed Body');
      taken.push(id);
      return { frame, body, dispose() { released.push(id); events.push(`release:${id}`); hooks.release?.(id); } };
    };
  }
  function tick(at, body, takeOwnedFrame) {
    time = at;
    return mixed.tick({ ...view, body, takeOwnedFrame });
  }
  async function ready(at = time) {
    tick(at);
    await until(() => mixed.visionStatus === 'ready', 'pinned fake pack did not become ready');
    tick(at);
  }
  return { mixed, canvas, video, view, input, starts, taken, released, closed, packs, reads, tick, ready, hooks, events,
    get paints() { return paints; }, get clears() { return clears; }, get allocations() { return allocations; },
    get pixels() { return pixels; } };
}

test('slow fixture inference reduces optional start rate and guide detail without moving Body layout slots or core results', { timeout: 6000 }, async t => {
  const h = harness();
  t.after(h.mixed.dispose);
  assert.equal(createDevelopmentMixedBudget({ get clock() { assert.fail('implicit opt-in'); } }), null);
  assert.equal(h.allocations, 0);
  assert.deepEqual(h.reads, []);
  await h.ready();
  let id = 0;
  const rows = [], baseline = [];
  function submit(at) {
    const body = bodyFrame(++id, at);
    const angles = () => JSON.stringify(getJointAngles3D(body.landmarks.world));
    baseline.push(angles());
    const result = h.tick(at, body, h.input(body));
    rows.push(angles());
    return { body, result };
  }
  for (const at of [100, 200, 300]) {
    const { body, result } = submit(at);
    assert.equal(result.guides.groups.length, 7);
    await turn();
    h.starts.at(-1).finish(at + 13);
    await turn();
    const observed = h.mixed.read(body);
    assert.deepEqual([observed?.frameId, observed?.timeMs, observed?.sessionToken, observed?.quality],
      [body.frameId, at, 7, 'good']);
    assert.equal(h.mixed.read(bodyFrame(body.frameId, at)), null);
  }
  assert.deepEqual(h.starts.map(run => run.startTime), [100, 200, 300]);
  assert.equal(h.paints, 3);
  assert.equal(h.canvas.width, 480, 'stock Body retains its own cost-based DPR/LOD policy');

  Object.assign(h.video, { clientWidth: 340 });
  assert.equal(submit(350).result.bodyVisible, false, 'layout churn retires old pixels without a new paint');
  Object.assign(h.video, { clientWidth: 360 });
  h.view.viewportWidth = 360;
  h.view.mirrored = true;
  assert.equal(submit(399).result.guides, null);
  assert.equal(h.paints, 3, 'inference backoff does not bypass the existing Body clock');
  const low = submit(400).result;
  assert.equal(low.bodyVisible, true);
  assert.deepEqual(low.guides.groups.map(group => group.id), ['left-hip-region', 'right-hip-region', 'left-thigh', 'right-thigh']);
  assert.equal(h.canvas.width, 540, 'only the latest layout reaches the admitted Body paint');
  assert.equal(h.paints, 4);
  const newest = submit(499).body;
  await turn();
  assert.equal(h.starts.length, 3, 'the 100 ms inference slot no longer dispatches after backoff');
  h.tick(500, newest);
  await turn();
  assert.deepEqual(h.starts.slice(3).map(run => [run.frame.id, run.sourceTime, run.startTime]), [[newest.frameId, 499, 500]]);
  h.starts.at(-1).finish(513);
  await turn();
  for (const at of [700, 900]) {
    submit(at);
    await turn();
    h.starts.at(-1).finish(at + 13);
    await turn();
  }
  assert.deepEqual(h.starts.map(run => run.startTime), [100, 200, 300, 500, 700, 900]);
  const afterSuspend = submit(1000).result;
  assert.deepEqual(afterSuspend, { bodyVisible: false, guides: null });
  await until(() => h.packs[0].released, 'suspension did not release the pinned runtime pack');
  h.view.visible = false;
  submit(1100);
  h.view.visible = true;
  assert.deepEqual(submit(1200).result, afterSuspend, 'visibility does not reset budget suspension');
  assert.equal(h.packs.length, 1);
  assert.deepEqual(h.closed.slice().sort(), [[1, 'face'], [1, 'hand']]);
  assert.deepEqual(rows, baseline);
  assert.ok(Object.values(JSON.parse(rows[0])).some(Number.isFinite), 'the core comparison must include measured angles');
});

test('mixed ticks keep one latest pending lease, retire optional pixels/pack on hide, and preserve the exact inference clock on show', { timeout: 6000 }, async t => {
  const h = harness();
  t.after(h.mixed.dispose);
  await h.ready();
  const first = bodyFrame(1, 100);
  h.tick(100, first, h.input(first));
  await turn();
  for (let id = 2; id <= 101; id++) {
    const body = bodyFrame(id, 100 + id);
    h.tick(body.timeMs, body, h.input(body));
  }
  assert.deepEqual(h.released, h.taken.slice(1, -1));
  assert.equal(h.starts.length, 1);
  h.starts[0].finish(201);
  await turn();
  assert.equal(h.starts.length, 1, 'settlement alone cannot dispatch the latest pending lease');
  assert.equal(h.mixed.read(first), null);
  h.tick(221, bodyFrame(101, 201)); // Equal stamp cannot substitute for the admitted Body.
  await turn();
  assert.deepEqual(h.starts.map(run => [run.frame.id, run.sourceTime, run.startTime]), [[1, 100, 100], [101, 201, 221]]);
  const pending = bodyFrame(102, 225);
  h.tick(225, pending, h.input(pending));
  const beforeHide = h.clears;
  h.view.visible = false;
  assert.deepEqual(h.tick(230, pending, () => assert.fail('hidden must not take a lease')), { bodyVisible: false, guides: null });
  assert.equal(h.clears, beforeHide + 1);
  assert.equal(h.released.at(-1), 102);
  assert.ok(!h.released.includes(101));
  assert.equal(h.packs[0].released, false, 'pack must not close before its borrowed frame settles');
  h.starts[1].finish(235);
  await until(() => h.packs[0].released, 'hide did not retire the fake pack');
  assert.equal(h.released.at(-1), 101);
  assert.equal(h.mixed.read(pending), null);

  h.view.visible = true;
  await h.ready(240);
  const restart = bodyFrame(103, 249);
  h.tick(249, restart, h.input(restart));
  h.tick(320, restart);
  await turn();
  assert.equal(h.starts.length, 2, 'same-token hide did not reset the 100 ms scheduler clock');
  h.tick(321, restart);
  await turn();
  assert.deepEqual(h.starts.map(run => run.startTime), [100, 221, 321]);
  const queued = bodyFrame(104, 323);
  h.tick(323, queued, h.input(queued));
  const beforeStop = h.clears;
  h.mixed.dispose();
  h.mixed.dispose();
  assert.equal(h.clears, beforeStop + 1);
  assert.equal(h.released.at(-1), 104);
  assert.equal(h.packs[1].released, false);
  h.starts[2].finish(350);
  await until(() => h.packs[1].released, 'terminal stop did not retire the fake pack');
  assert.deepEqual(h.released.slice().sort((a, b) => a - b), h.taken);
  assert.deepEqual(h.closed.slice().sort(), [[1, 'face'], [1, 'hand'], [2, 'face'], [2, 'hand']]);
  assert.deepEqual(h.tick(400, queued, () => assert.fail('stopped must not take a lease')), { bodyVisible: false, guides: null });
  assert.equal(h.starts.length, 3);
});

const hidden = { visible: false };
const hiddenResult = { bodyVisible: false, guides: null };

// The fourth clock read is native scheduler.tick's admission check: wrapper,
// T08 offer, native offer, native tick. Revoke while T08 is transitioning.
test('hide during dispatch admission revokes T08 before its queued microtask', { timeout: 6000 }, async t => {
  const h = harness();
  t.after(h.mixed.dispose);
  await h.ready();
  const body = bodyFrame(1, 100);
  let reads = 0, nested;
  h.hooks.clock = () => {
    if (++reads !== 4) return;
    delete h.hooks.clock;
    nested = h.mixed.tick(hidden);
    assert.equal(h.mixed.read(body), null);
  };
  assert.deepEqual(h.tick(100, body, h.input(body)), hiddenResult);
  assert.deepEqual(nested, hiddenResult);
  assert.equal(reads, 4);
  assert.deepEqual(h.released, [1], 'retire the lease before returning to the caller');
  assert.equal(h.mixed.visionStatus, 'off');
  await until(() => h.packs[0].released, 'withdrawn pack stayed live');
  assert.deepEqual(h.starts, [], 'a revoked dispatch must not borrow');
  assert.equal(h.mixed.read(body), null);
  assert.equal(h.pixels, false);
  h.mixed.tick(hidden);
  assert.deepEqual(h.released, [1], 'repeat hide cannot retire the lease again');
});

test('hide during first getContext cannot enable Vision or paint a superseded Body', { timeout: 6000 }, async t => {
  const h = harness();
  t.after(h.mixed.dispose);
  h.hooks.context = () => {
    delete h.hooks.context;
    h.mixed.tick(hidden);
  };
  const first = bodyFrame(1, 100);
  assert.deepEqual(h.tick(100, first, h.input(first)), hiddenResult);
  await turn();
  assert.equal(h.mixed.visionStatus, 'off');
  assert.deepEqual(h.reads, []);
  assert.deepEqual(h.taken, []);
  assert.equal(h.pixels, false);
  assert.equal(h.paints, 0);
  await h.ready(200);
  const next = bodyFrame(2, 200);
  assert.equal(h.tick(200, next, h.input(next)).guides.groups.length, 7);
  await turn();
  h.starts[0].finish(201);
  await turn();
  assert.deepEqual(h.released, [2]);
  assert.equal(h.mixed.read(next)?.frameId, 2);
});

test('hidden completions count once per live source across reject, null and success', { timeout: 6000 }, async t => {
  const h = harness();
  t.after(h.mixed.dispose);
  await h.ready();
  for (const [id, at, kind] of [[1, 100, 'reject'], [2, 200, 'null'], [3, 300, 'valid']]) {
    const body = bodyFrame(id, at);
    assert.equal(h.tick(at, body, h.input(body)).guides.groups.length, 7, 'duplicates must not advance the tier early');
    await turn();
    assert.equal(h.starts.length, id);
    h.mixed.tick(hidden);
    assert.equal(h.packs[id - 1].released, false);
    assert.ok(!h.released.includes(id), 'borrow remains owned after hide');
    h.starts.at(-1).finish(at + 13, kind, true);
    await until(() => h.packs[id - 1].released, 'old pack did not drain');
    assert.deepEqual(h.released, h.taken);
    assert.equal(h.mixed.read(body), null, 'counting a late finish must not publish it');
    await h.ready(at + 14);
  }
  const latest = bodyFrame(4, 400);
  assert.equal(h.tick(400, latest, h.input(latest)).guides.groups.length, 4);
  h.tick(499, latest);
  await turn();
  assert.equal(h.starts.length, 3);
  h.tick(500, latest);
  await turn();
  assert.deepEqual(h.starts.map(run => [run.frame.id, run.sourceTime, run.startTime]),
    [[1, 100, 100], [2, 200, 200], [3, 300, 300], [4, 400, 500]]);
  h.mixed.dispose();
  h.hooks.clock = () => assert.fail('a disposed owner may not sample its budget clock');
  h.starts[3].finish(513, 'valid', true);
  await until(() => h.packs[3].released, 'disposed pack did not drain');
  assert.deepEqual(h.released, [1, 2, 3, 4]);
  assert.equal(h.mixed.read(latest), null);
});

test('hide during a stroke clears after paint and rejects a reentrant show during lease release', { timeout: 6000 }, async t => {
  const h = harness();
  t.after(h.mixed.dispose);
  await h.ready();
  const body = bodyFrame(1, 100), next = bodyFrame(2, 110);
  h.hooks.stroke = () => {
    delete h.hooks.stroke;
    assert.deepEqual(h.mixed.tick(hidden), hiddenResult);
    assert.equal(h.mixed.visionStatus, 'off', 'public state fences immediately');
  };
  h.hooks.release = () => {
    assert.deepEqual(h.tick(110, next, () => assert.fail('cannot acquire while withdrawing')), hiddenResult);
  };
  assert.deepEqual(h.tick(100, body, h.input(body)), hiddenResult);
  assert.deepEqual(h.events, ['paint', 'release:1', 'clear']);
  assert.equal(h.pixels, false);
  await until(() => h.packs[0].released, 'renderer-triggered hide did not drain');
  assert.deepEqual(h.starts, []);
  assert.deepEqual(h.taken, [1]);
  h.mixed.tick(hidden);
  assert.equal(h.clears, 1);
});

test('read cannot return a completed observation when its clock hides the fixture', async t => {
  const h = harness();
  t.after(h.mixed.dispose);
  await h.ready();
  const body = bodyFrame(1, 100);
  h.tick(100, body, h.input(body));
  await turn();
  h.starts[0].finish(101);
  await turn();
  assert.equal(h.mixed.read(body)?.frameId, 1);
  h.hooks.clock = () => {
    delete h.hooks.clock;
    h.mixed.tick(hidden);
  };
  assert.equal(h.mixed.read(body), null);
  assert.equal(h.mixed.visionStatus, 'off');
  assert.equal(h.pixels, false);
  assert.deepEqual(h.released, [1]);
});
