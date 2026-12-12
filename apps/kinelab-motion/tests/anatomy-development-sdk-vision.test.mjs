import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { AnatomyController } from '../src/anatomy/controller.mjs';
import { createScheduler } from '../src/anatomy/inference-scheduler.mjs';
import { createObservation, isCurrentObservation } from '../src/anatomy/observation.mjs';

async function ownerFactory() {
  const { createOptionalVisionOwner } = await import('../src/anatomy/optional-vision-owner.mjs');
  return createOptionalVisionOwner;
}

const origin = 'https://motion.example.test';
const inputs = {
  sdk: ['vision.mjs', new Uint8Array([11, 12])],
  wasmLoader: ['vision_wasm_internal.js', new Uint8Array([21, 22])],
  wasmBinary: ['vision_wasm_internal.wasm', new Uint8Array([31, 32])],
  faceModel: ['face.task', new Uint8Array([41, 42])],
  handModel: ['hand.task', new Uint8Array([51, 52])],
};
const route = name => `/assets/anatomy/vision/${name}`;
const modelRoutes = [route('face.task'), route('hand.task')];
const sdkRoutes = [route('vision.mjs'), route('vision_wasm_internal.js'), route('vision_wasm_internal.wasm')];
const points = count => Array.from({ length: count }, () => ({ x: 0.25, y: 0.4, z: 0.1 }));
const faceResult = () => ({
  faceLandmarks: [points(478)], faceBlendshapes: [{ categories: [{ categoryName: 'jawOpen', score: 0.25 }] }],
  facialTransformationMatrixes: [{ rows: 4, columns: 4, data: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] }],
});
const handResult = () => ({
  landmarks: [points(21)], worldLandmarks: [points(21)], handedness: [[{ categoryName: 'Left', score: 0.9 }]],
});

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function manifest() {
  return { version: 1, sdkVersion: '1.2.3', resources: Object.fromEntries(Object.entries(inputs).map(([id, [name, data]]) => [
    id, { path: route(name).slice(1), bytes: data.length, sha256: createHash('sha256').update(data).digest('hex') },
  ])) };
}

function response(url, data, init) {
  const value = new Response(data, init);
  Object.defineProperty(value, 'url', { value: url });
  return value;
}

const packet = (sessionToken, frameId = 1, timeMs = 100) => ({
  frame: { close() { assert.fail('The owner must not close the borrowed frame'); } },
  body: createObservation({ source: 'body', sessionToken, frameId, timeMs, quality: 'good', width: 640, height: 480,
    landmarks: { image: points(33), world: null } }),
});

function harness({ onFetch, onRuntime, onConstruct, results = {}, failClose, onRelease } = {}) {
  const calls = { requests: [], runtimes: [], tasks: [], detects: [], closes: [], releases: [], events: [] };
  const fileset = Object.freeze({ label: 'qualified fake fileset' });
  const task = (source, delegate) => ({
    detectForVideo(frame, ms) {
      calls.detects.push({ source, frame, ms });
      return results[source] ? results[source]() : source === 'face' ? faceResult() : handResult();
    },
    close() {
      calls.closes.push([source, delegate]);
      calls.events.push(`close ${source}`);
      return failClose?.(source);
    },
  });
  const make = source => ({
    createFromOptions(usedFileset, options) {
      assert.equal(usedFileset, fileset);
      const { delegate } = options.baseOptions;
      calls.tasks.push({ source, options });
      return onConstruct ? onConstruct(source, delegate, () => task(source, delegate)) : task(source, delegate);
    },
  });
  const config = {
    origin, manifest: manifest(), reviewedManifest: manifest(),
    fetch(url, init) {
      const path = new URL(url).pathname;
      calls.requests.push({ url, path, init });
      if (path === modelRoutes[0]) init.signal.addEventListener('abort', () => calls.events.push('abort'));
      const item = Object.values(inputs).find(([name]) => route(name) === path);
      assert.ok(item, `unexpected fetch: ${path}`);
      const getResponse = () => response(url, item[1]);
      return onFetch ? onFetch(path, url, getResponse) : getResponse();
    },
    createRuntime(pinned, cancellation) {
      const attempt = calls.runtimes.push({ pinned, cancellation });
      const makeRuntime = () => {
        const module = { FaceLandmarker: make('face'), HandLandmarker: make('hand') };
        if (!onRelease) return { module, fileset, stateless: true };
        const lease = { module, fileset, release() {
          assert.equal(this, lease);
          calls.releases.push(attempt);
          return onRelease(attempt);
        } };
        return lease;
      };
      return onRuntime ? onRuntime(makeRuntime) : makeRuntime();
    },
  };
  return { config, calls };
}

const attempts = calls => calls.tasks.map(({ source, options }) => [source, options.baseOptions.delegate]);

test('optional module stays unavailable without an independently reviewed whole pack', async () => {
  const make = await ownerFactory();
  const { config, calls } = harness();
  const partial = manifest();
  delete partial.resources.handModel;
  const remote = manifest();
  remote.resources.sdk.path = 'https://bad.example/assets/anatomy/vision/vision.mjs';
  const encoded = manifest();
  encoded.resources.handModel.path = 'assets/anatomy/%2e%2e/hand.task';
  const wrongPin = manifest();
  wrongPin.resources.wasmBinary.sha256 = '0'.repeat(64);
  const alias = manifest();
  alias.resources.sdk = config.reviewedManifest.resources.sdk;
  for (const input of [undefined, { ...config, manifest: null }, { ...config, manifest: partial },
    { ...config, manifest: remote, reviewedManifest: structuredClone(remote) },
    { ...config, manifest: encoded, reviewedManifest: structuredClone(encoded) },
    { ...config, manifest: wrongPin }, { ...config, manifest: alias },
    { ...config, reviewedManifest: config.manifest }, { ...config, createRuntime: '/some.mjs' },
    { ...config, origin: 'http://non-loopback.example.test' }]) {
    const owner = make(input);
    assert.equal(owner.status, 'unavailable');
    assert.equal(await owner.enable(1), false);
    assert.equal(await owner.run('face', packet(1)), null);
    owner.stop();
  }
  assert.equal(calls.requests.length + calls.runtimes.length + calls.tasks.length, 0);
});

test('opt-in opens one pinned shared runtime; the reviewed adapters still own VIDEO tasks and results', async () => {
  const make = await ownerFactory();
  const { config, calls } = harness({ onConstruct(source, delegate, makeTask) {
    if (source === 'face' && delegate === 'GPU') throw new Error('GPU unavailable');
    return makeTask();
  }, failClose: () => Promise.reject(new Error('SDK close diagnostic')) });
  const owner = make(config);
  config.manifest.resources.sdk.path = 'assets/anatomy/accidental-change.mjs';
  config.reviewedManifest.resources.handModel.sha256 = '0'.repeat(64);
  assert.equal(owner.status, 'disabled');
  assert.equal(await owner.enable(-1), false);
  assert.equal(calls.requests.length, 0);
  const ready = owner.enable(7);
  assert.strictEqual(owner.enable(7), ready);
  assert.equal(await ready, true);
  assert.equal(owner.status, 'ready');
  assert.deepEqual(calls.requests.map(row => row.path), [...modelRoutes, ...sdkRoutes]);
  for (const { url, path, init } of calls.requests) {
    assert.equal(url, origin + path);
    const { signal, ...request } = init;
    assert.ok(signal instanceof AbortSignal);
    assert.deepEqual(request, { method: 'GET', mode: 'same-origin', credentials: 'omit', redirect: 'error',
      referrerPolicy: 'no-referrer', cache: 'no-store' });
  }
  assert.equal(calls.runtimes.length, 1);
  assert.equal(calls.runtimes[0].cancellation.aborted, false);
  assert.equal(calls.runtimes[0].cancellation.addEventListener, undefined, 'SDK code does not get a native abort event');
  assert.deepEqual(Object.fromEntries(Object.entries(calls.runtimes[0].pinned).map(([key, bytes]) => [key, [...bytes]])),
    { sdk: [11, 12], wasmLoader: [21, 22], wasmBinary: [31, 32] });
  assert.deepEqual(attempts(calls).filter(([source]) => source === 'face'), [['face', 'GPU'], ['face', 'CPU']]);
  assert.deepEqual(attempts(calls).filter(([source]) => source === 'hand'), [['hand', 'GPU']]);
  for (const { source, options } of calls.tasks) {
    assert.equal(options.runningMode, 'VIDEO');
    assert.equal(Object.hasOwn(options.baseOptions, 'modelAssetPath'), false);
    assert.deepEqual([...options.baseOptions.modelAssetBuffer], source === 'face' ? [41, 42] : [51, 52]);
    if (source === 'face') {
      assert.equal(options.numFaces, 2);
      assert.equal(options.outputFaceBlendshapes, true);
      assert.equal(options.outputFacialTransformationMatrixes, true);
    } else assert.equal(options.numHands, 2);
  }
  assert.equal(await owner.run('face', packet(6)), null);
  assert.equal(await owner.run('pose', packet(7)), null);
  const sample = packet(7);
  const face = await owner.run('face', sample);
  const hand = await owner.run('hand', sample);
  assert.equal(face.source, 'face');
  assert.equal(owner.poseFor(face).jawOpen, 0.25);
  assert.equal(hand.source, 'hand');
  assert.equal(owner.handsFor(hand)[0].handedness, 'left');
  assert.deepEqual(calls.detects.map(({ frame, ms }) => [frame, ms]), [[sample.frame, 100], [sample.frame, 100]]);
  owner.stop();
  owner.disable();
  await nextTurn();
  assert.equal(calls.runtimes[0].cancellation.aborted, true);
  assert.deepEqual(calls.events, ['close face', 'close hand', 'abort']);
  assert.equal(owner.status, 'disabled');
  assert.equal(await owner.enable(6), false);
  assert.equal(owner.poseFor(face), null);
  assert.equal(owner.handsFor(hand), null);
  assert.equal(await owner.run('face', packet(7, 2, 200)), null);
  assert.equal(calls.detects.length, 2);
});

test('rejects model digest, redirects, final URL, and overlong bodies before SDK fetch', async () => {
  const make = await ownerFactory();
  for (const makeBadResponse of [
    url => response(url, new Uint8Array([99, 99])),
    url => { const value = response(url, inputs.faceModel[1]); Object.defineProperty(value, 'redirected', { value: true }); return value; },
    url => response(url.replace('face.task', 'other.task'), inputs.faceModel[1]),
    url => response(url, new Uint8Array([41, 42, 43])),
    url => response(url, inputs.faceModel[1], { status: 206 }),
  ]) {
    const { config, calls } = harness({ onFetch: (path, url, good) => path === modelRoutes[0] ? makeBadResponse(url) : good() });
    const owner = make(config);
    assert.equal(await owner.enable(4), false);
    assert.equal(owner.status, 'unavailable');
    assert.equal(await owner.enable(4), false);
    assert.deepEqual(calls.requests.map(row => row.path), modelRoutes);
    assert.deepEqual(calls.runtimes, []);
    assert.deepEqual(calls.tasks, []);
  }
});

test('tampered WASM never reaches the authorized runtime factory', async () => {
  const make = await ownerFactory();
  const { config, calls } = harness({ onFetch: (path, url, good) => path === sdkRoutes[2] ? response(url, new Uint8Array([0, 0])) : good() });
  const owner = make(config);
  assert.equal(await owner.enable(1), false);
  assert.equal(owner.status, 'unavailable');
  assert.deepEqual(calls.requests.map(row => row.path), [...modelRoutes, ...sdkRoutes]);
  assert.equal(calls.runtimes.length + calls.tasks.length, 0);
});

test('a document cannot redirect qualified traffic by supplying another origin', async () => {
  const make = await ownerFactory();
  const { config, calls } = harness();
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'location');
  Object.defineProperty(globalThis, 'location', { configurable: true, value: { origin } });
  try {
    const owner = make({ ...config, origin: 'https://other.example.test' });
    assert.equal(owner.status, 'unavailable');
    assert.equal(await owner.enable(1), false);
    assert.deepEqual(calls.requests, []);
  } finally {
    if (previous) Object.defineProperty(globalThis, 'location', previous);
    else delete globalThis.location;
  }
});

test('withdraw during model reads or runtime creation settles now and stops subsequent work', { timeout: 3000 }, async () => {
  const make = await ownerFactory();
  for (const phase of ['model', 'runtime']) {
    const began = deferred();
    const pending = deferred();
    const { config, calls } = harness(phase === 'model' ? {
      onFetch(path, _url, good) {
        if (path !== modelRoutes[0]) return good();
        began.resolve(good);
        return pending.promise;
      },
    } : { onRuntime(create) { began.resolve(create); return pending.promise; } });
    const owner = make(config);
    const ready = owner.enable(1);
    const late = await began.promise;
    owner.disable();
    assert.equal(await ready, false);
    assert.equal(owner.status, 'disabled');
    pending.resolve(late());
    await nextTurn();
    assert.deepEqual(calls.requests.map(row => row.path), phase === 'model' ? modelRoutes : [...modelRoutes, ...sdkRoutes]);
    assert.equal(calls.runtimes.length, phase === 'model' ? 0 : 1);
    assert.deepEqual(calls.tasks, []);
  }
});

test('late GPU tasks drain, including async close, before replacement starts', { timeout: 3000 }, async () => {
  const make = await ownerFactory();
  const oldFace = deferred();
  const oldHand = deferred();
  const bothEntered = deferred();
  const closeEntered = deferred();
  const finishClose = deferred();
  let lateFace;
  let waiting = true;
  const { config, calls } = harness({
    onConstruct(source, delegate, makeTask) {
      if (!waiting || delegate !== 'GPU') return makeTask();
      if (source === 'face') { lateFace = makeTask; return oldFace.promise; }
      bothEntered.resolve();
      return oldHand.promise;
    },
    failClose() {
      if (calls.runtimes.length !== 1) return;
      closeEntered.resolve();
      return finishClose.promise;
    },
    onRelease() {},
  });
  const owner = make(config);
  const old = owner.enable(1);
  await bothEntered.promise;
  assert.equal(calls.runtimes.length, 1);
  assert.deepEqual(attempts(calls), [['face', 'GPU'], ['hand', 'GPU']]);
  owner.stop();
  assert.equal(await old, false);
  waiting = false;
  const fresh = owner.enable(2);
  await nextTurn();
  assert.equal(calls.requests.length, 5, 'a parked request must not read pins during the old constructors');
  oldFace.resolve(lateFace());
  await closeEntered.promise;
  oldHand.reject(new Error('late GPU failure'));
  await nextTurn();
  assert.deepEqual(attempts(calls), [['face', 'GPU'], ['hand', 'GPU']]);
  assert.deepEqual(calls.closes, [['face', 'GPU']]);
  assert.deepEqual(calls.releases, [], 'the task still borrows its runtime during close');
  finishClose.resolve();
  assert.equal(await fresh, true);
  assert.deepEqual(attempts(calls), [['face', 'GPU'], ['hand', 'GPU'], ['face', 'GPU'], ['hand', 'GPU']]);
  assert.deepEqual(calls.closes, [['face', 'GPU']]);
  assert.deepEqual(calls.releases, [1]);
  assert.equal(calls.runtimes.length, 2);
  assert.equal((await owner.run('face', packet(2))).source, 'face');
  owner.disable();
  await nextTurn();
  assert.deepEqual(calls.closes, [['face', 'GPU'], ['face', 'GPU'], ['hand', 'GPU']]);
  assert.deepEqual(calls.releases, [1, 2]);
});

test('one terminal constructor failure withdraws the still-pending sibling', { timeout: 3000 }, async () => {
  const make = await ownerFactory();
  const pending = deferred();
  let lateHand;
  const { config, calls } = harness({
    onConstruct(source, _delegate, makeTask) {
      if (source === 'face') throw new Error('both face delegates failed');
      lateHand = makeTask;
      return pending.promise;
    },
    onRelease() {},
  });
  const owner = make(config);
  assert.equal(await owner.enable(5), false);
  assert.equal(owner.status, 'unavailable');
  assert.deepEqual(calls.releases, []);
  pending.resolve(lateHand());
  await nextTurn();
  assert.deepEqual(calls.closes, [['hand', 'GPU']]);
  assert.deepEqual(calls.releases, [1]);
});

test('a replacement session retires an already-started CPU fallback if it finishes late', { timeout: 3000 }, async () => {
  const make = await ownerFactory();
  const waiting = deferred();
  const entered = deferred();
  let first = true;
  const { config, calls } = harness({ onConstruct(source, delegate, makeTask) {
    if (first && source === 'face') {
      if (delegate === 'GPU') throw new Error('GPU initialization failed');
      entered.resolve(makeTask);
      return waiting.promise;
    }
    return makeTask();
  } });
  const owner = make(config);
  const old = owner.enable(1);
  const complete = await entered.promise;
  first = false;
  const fresh = owner.enable(2);
  assert.equal(await old, false);
  await nextTurn();
  assert.equal(calls.requests.length, 5, 'the cancelled CPU fallback still occupies the slot');
  assert.deepEqual(attempts(calls).filter(([source]) => source === 'face'), [['face', 'GPU'], ['face', 'CPU']]);
  waiting.resolve(complete());
  assert.equal(await fresh, true);
  assert.deepEqual(calls.closes, [['hand', 'GPU'], ['face', 'CPU']]);
  assert.equal((await owner.run('hand', packet(2))).source, 'hand');
  owner.stop();
});

test('in-flight detection retains its borrow until the adapter settles, but cannot publish after Stop', { timeout: 3000 }, async () => {
  const make = await ownerFactory();
  const pending = deferred();
  const { config, calls } = harness({ results: { face: () => pending.promise } });
  const owner = make(config);
  assert.equal(await owner.enable(3), true);
  const offer = owner.run('face', packet(3));
  assert.equal(calls.detects.length, 1);
  owner.stop();
  assert.deepEqual(calls.closes, [['hand', 'GPU']]);
  pending.resolve(faceResult());
  assert.equal(await offer, null);
  assert.deepEqual(calls.closes, [['hand', 'GPU'], ['face', 'GPU']]);
});

test('fresh accepted no-face clears the previous face in scheduler/controller before it ages out', { timeout: 3000 }, async () => {
  const make = await ownerFactory();
  let nowMs = 100;
  let result = faceResult();
  const { config, calls } = harness({ results: { face: () => result } });
  const owner = make(config);
  const drawn = [];
  const published = [];
  const released = [];
  const ctrl = new AnatomyController({ clock: () => nowMs, createRenderer: () => ({
    draw({ observations }) { drawn.push(observations.map(o => `${o.source}:${o.frameId}`)); },
    clear() { assert.fail('body remains visible'); }, dispose() {},
  }) });
  ctrl.setConfig({ enabled: true, mode: 'anatomy' });
  assert.equal(await ctrl.attach({ video: {}, canvas: {}, sessionToken: 1 }), true);
  assert.equal(await owner.enable(1), true);
  const scheduler = createScheduler({ clock: () => nowMs, run: owner.run,
    disposeFrame(frame) { frame.close(); },
    onObservation(o) { published.push(o); ctrl.offerFrame(o); },
  });
  scheduler.reset(1);
  scheduler.tick({ face: true });
  const frames = [];
  for (const [frameId, timeMs] of [[1, 100], [2, 220]]) {
    nowMs = timeMs;
    if (frameId === 2) result = { faceLandmarks: [] };
    const { body } = packet(1, frameId, timeMs);
    const frame = { close() { released.push(frame); } };
    frames.push(frame);
    ctrl.offerFrame(body);
    assert.equal(scheduler.offer({ body, frame }), true);
    scheduler.tick({ face: true });
    await nextTurn();
    ctrl.render(nowMs);
  }
  assert.deepEqual(calls.detects.map(row => row.frame), frames);
  assert.deepEqual(released, frames, 'scheduler alone closes each frame exactly once');
  assert.deepEqual(drawn, [['body:1', 'face:1'], ['body:2']], 'frame 1 is only 120 ms old when face disappears');
  assert.equal(published.length, 2);
  const [, loss] = published;
  assert.ok(isCurrentObservation(loss, { sessionToken: 1, nowMs }));
  assert.deepEqual(loss, { source: 'face', sessionToken: 1, frameId: 2, timeMs: 220, width: 640, height: 480,
    quality: 'lost', landmarks: { image: [], world: null } });
  assert.equal(owner.poseFor(loss), null);

  const late = deferred();
  result = late.promise;
  nowMs = 340;
  const delayed = { ...packet(1, 3, nowMs), frame: { close() { released.push(delayed.frame); } } };
  assert.equal(scheduler.offer(delayed), true);
  scheduler.tick({ face: true });
  await nextTurn();
  assert.equal(calls.detects.at(-1).frame, delayed.frame);
  assert.deepEqual(released, frames);
  nowMs = 591; // Detection started on time but its result has aged out (251 ms).
  late.resolve({ faceLandmarks: [] });
  await nextTurn();
  const stale = { ...packet(1, 4, 341), frame: { close() { released.push(stale.frame); } } };
  nowMs = 592;
  assert.equal(scheduler.offer(stale), false);
  assert.equal(calls.detects.length, 3);
  assert.equal(published.length, 2, 'neither an expired result nor a refused input publishes a loss');
  assert.deepEqual(released, [...frames, delayed.frame, stale.frame]);
  scheduler.dispose();
  ctrl.dispose();
  owner.stop();
});

test('a stuck provider and its late lease allow only the latest waiting generation to start', { timeout: 3000 }, async () => {
  const make = await ownerFactory();
  const entered = deferred(), provider = deferred(), releasing = deferred(), done = deferred();
  let first = true;
  const { config, calls } = harness({
    onRuntime(build) {
      if (!first) return build();
      first = false;
      entered.resolve(build);
      return provider.promise;
    },
    onRelease(attempt) {
      if (attempt !== 1) return;
      releasing.resolve();
      return done.promise;
    },
  });
  const owner = make(config);
  const initial = owner.enable(1);
  const late = await entered.promise;
  owner.stop();
  assert.equal(await initial, false);
  assert.equal(calls.runtimes[0].cancellation.aborted, true);
  const superseded = owner.enable(2);
  const withdrawn = owner.enable(3);
  assert.equal(await superseded, false);
  owner.disable();
  assert.equal(await withdrawn, false);
  await nextTurn();
  assert.equal(owner.status, 'disabled');
  assert.equal(calls.requests.length, 5);
  const latest = owner.enable(4);
  assert.equal(owner.enable(4), latest);
  await nextTurn();
  assert.equal(calls.runtimes.length, 1);
  assert.equal(calls.requests.length, 5, 'a pending provider does not start work for the waiting generation');
  assert.equal(await owner.run('face', packet(4)), null);
  provider.resolve(late());
  await releasing.promise;
  await nextTurn();
  assert.equal(calls.requests.length, 5, 'a pending runtime release still holds the slot');
  assert.deepEqual(calls.releases, [1]);
  assert.deepEqual(calls.tasks, [], 'the late provider lease was never used');
  done.resolve();
  assert.equal(await latest, true);
  assert.equal(calls.runtimes.length, 2);
  assert.equal(calls.tasks.length, 2);
  assert.equal(calls.requests.length, 10);
  owner.stop();
  owner.disable();
  await nextTurn();
  assert.deepEqual(calls.releases, [1, 2]);
});

test('invalid runtime bindings release claimed leases while an unlabeled binding or reused lease stays unavailable', { timeout: 3000 }, async () => {
  const make = await ownerFactory();
  let late;
  const { config, calls } = harness({
    onRuntime(build) {
      if (calls.runtimes.length === 1) {
        const { module, fileset } = build();
        return { module, fileset }; // Neither an exclusive lease nor explicitly stateless.
      }
      if (calls.runtimes.length === 2) {
        late = build();
        late.fileset = null;
      }
      return late;
    },
    onRelease() { return Promise.reject(new Error('settled runtime release diagnostic')); },
  });
  const owner = make(config);
  assert.equal(await owner.enable(1), false);
  assert.equal(await owner.enable(2), false);
  await nextTurn();
  assert.deepEqual(calls.releases, [2], 'an invalid leased binding is released');
  late.fileset = {}; // Even structurally repaired, it is a spent lease.
  assert.equal(await owner.enable(3), false);
  owner.stop();
  await nextTurn();
  assert.deepEqual(calls.releases, [2], 'the spent lease is not released twice');
  assert.deepEqual(calls.tasks, []);
});

for (const mode of ['fulfills', 'fulfills after withdrawal', 'rejects after withdrawal']) {
  test(`a native Vision Promise with undefined constructor ${mode}`, { timeout: 3000 }, async () => {
    const make = await ownerFactory();
    const started = deferred(), completion = deferred();
    const live = mode === 'fulfills', rejects = mode === 'rejects after withdrawal';
    const { config, calls } = harness({
      onRuntime(build) {
        started.resolve(build);
        return Object.defineProperty(completion.promise, 'constructor', { value: undefined });
      },
      onRelease() {},
    });
    const owner = make(config);
    const readiness = owner.enable(1);
    try {
      const build = await started.promise;
      if (!live) {
        owner.stop();
        assert.equal(await readiness, false, 'Stop must not wait for the provider');
      }
      if (rejects) completion.reject(new Error('delayed Vision provider rejection'));
      else completion.resolve(build());
      assert.equal(await readiness, live, 'a live native fulfillment must be adopted');
      assert.equal(calls.tasks.length, live ? 2 : 0);
    } finally { owner.stop(); }
    await nextTurn();
    assert.deepEqual(calls.releases, rejects ? [] : [1], 'the original fulfilled lease must release once');
  });
}

for (const mode of ['throwing accessor', 'inherited callable', 'counterfeit default-species accessor']) {
  test(`a direct runtime lease with ${mode} then is released without assimilation`, { timeout: 3000 }, async () => {
    const make = await ownerFactory();
    let probes = 0;
    const { config, calls } = harness({
      onRuntime(build) {
        const lease = build();
        if (mode !== 'inherited callable') {
          const counterfeit = mode === 'counterfeit default-species accessor';
          if (counterfeit) Object.setPrototypeOf(lease, Promise.prototype); // No Promise slots.
          Object.defineProperty(lease, 'constructor', { value: counterfeit ? undefined : Promise });
          Object.defineProperty(lease, 'then', { get() { probes++; throw new Error('raw runtime then'); } });
        } else Object.setPrototypeOf(lease, { then(resolve) {
          probes++;
          resolve({ module: lease.module, fileset: lease.fileset, stateless: true });
        } });
        return lease;
      },
      onRelease() {},
    });
    const owner = make(config);
    const ready = await owner.enable(1);
    owner.stop();
    owner.stop();
    await nextTurn();
    assert.deepEqual({ ready, probes, releases: calls.releases, tasks: calls.tasks.length },
      { ready: false, probes: 0, releases: [1], tasks: 0 });
  });
}

test('Stop unlocks the Vision reader promptly but the source cancel still owns the lane', { timeout: 3000 }, async () => {
  const make = await ownerFactory();
  const began = deferred(), sourceCleanup = deferred();
  let cancels = 0;
  const body = new ReadableStream({
    pull() { began.resolve(); },
    cancel() { cancels++; return sourceCleanup.promise; },
  }, { highWaterMark: 0 });
  const { config, calls } = harness({ onFetch(_path, url, good) {
    return calls.requests.length === 1 ? response(url, body) : good();
  } });
  const owner = make(config);
  try {
    const initial = owner.enable(1);
    await began.promise;
    assert.equal(body.locked, true);
    owner.stop();
    assert.equal(await initial, false);
    assert.equal(owner.status, 'disabled');
    const fresh = owner.enable(2);
    await nextTurn();
    assert.deepEqual({ locked: body.locked, cancels }, { locked: false, cancels: 1 });
    assert.deepEqual(calls.requests.map(row => row.path), modelRoutes, 'unlock must not free the Vision slot');
    assert.equal(await owner.run('face', packet(2)), null);
    sourceCleanup.resolve();
    assert.equal(await fresh, true);
    assert.equal(calls.runtimes.length, 1);
  } finally {
    sourceCleanup.resolve();
    owner.stop();
  }
});

for (const failure of ['oversize chunk', 'HTTP 206']) {
  test(`Vision drains the ${failure} body and a late sibling body before replacement`, { timeout: 3000 }, async () => {
    const make = await ownerFactory();
    const badCleanup = deferred(), lateCleanup = deferred(), lateFetch = deferred();
    const cancels = [];
    let lateUrl;
    const bad = new ReadableStream({
      start(controller) { if (failure === 'oversize chunk') controller.enqueue(Uint8Array.of(1, 2, 3)); },
      cancel() { cancels.push('bad'); return badCleanup.promise; },
    }, { highWaterMark: 0 });
    const late = new ReadableStream({
      cancel() { cancels.push('late'); return lateCleanup.promise; },
    }, { highWaterMark: 0 });
    const { config, calls } = harness({ onFetch(_path, url, good) {
      if (calls.requests.length === 1) return response(url, bad, { status: failure === 'HTTP 206' ? 206 : 200 });
      if (calls.requests.length === 2) { lateUrl = url; return lateFetch.promise; }
      return good();
    } });
    const owner = make(config);
    try {
      assert.equal(await owner.enable(1), false, 'body failure must veto readiness before source cleanup');
      assert.equal(owner.status, 'unavailable');
      assert.equal(bad.locked, false);
      const fresh = owner.enable(2);
      await nextTurn();
      assert.deepEqual(calls.requests.map(row => row.path), modelRoutes, 'a pending response holds the lane');
      lateFetch.resolve(response(lateUrl, late));
      await nextTurn();
      assert.deepEqual(cancels, ['bad', 'late']);
      assert.equal(late.locked, false);

      // Settle in opposite orders to prove either outstanding cancel holds the lane.
      if (failure === 'HTTP 206') badCleanup.reject(new Error('source cancel rejected'));
      else lateCleanup.resolve();
      await nextTurn();
      assert.deepEqual(calls.requests.map(row => row.path), modelRoutes, 'the remaining source cancel holds the lane');
      badCleanup.resolve();
      lateCleanup.resolve();
      assert.equal(await fresh, true);
      assert.equal(calls.runtimes.length, 1);
    } finally {
      lateFetch.resolve(null);
      badCleanup.resolve();
      lateCleanup.resolve();
      owner.stop();
    }
  });
}

test('terminal pin failure settles readiness before the remaining optional read drains', { timeout: 3000 }, async () => {
  const make = await ownerFactory();
  const sibling = deferred();
  let lateResponse;
  const { config, calls } = harness({ onFetch(path, url, good) {
    if (calls.requests.length === 1) return response(url, Uint8Array.of(0, 0));
    if (calls.requests.length === 2 && path === modelRoutes[1]) {
      lateResponse = good;
      return sibling.promise;
    }
    return good();
  } });
  const owner = make(config);
  assert.equal(await owner.enable(1), false);
  assert.equal(owner.status, 'unavailable');
  const fresh = owner.enable(2);
  await nextTurn();
  assert.deepEqual(calls.requests.map(row => row.path), modelRoutes);
  sibling.resolve(lateResponse());
  assert.equal(await fresh, true);
  assert.equal(calls.runtimes.length, 1);
  owner.stop();
});

test('after Stop the scheduler returns its borrow before async task close and runtime release finish', { timeout: 3000 }, async () => {
  const make = await ownerFactory();
  for (const source of ['face', 'hand']) {
    const entered = deferred(), detecting = deferred(), closing = deferred(), closeDone = deferred(), releaseDone = deferred();
    const released = [], published = [];
    const { config, calls } = harness({
      results: { [source]: () => { entered.resolve(); return detecting.promise; } },
      failClose(kind) {
        if (kind !== source || calls.runtimes.length !== 1) return;
        closing.resolve();
        return closeDone.promise;
      },
      onRelease(attempt) { if (attempt === 1) return releaseDone.promise; },
    });
    const owner = make(config);
    assert.equal(await owner.enable(1), true);
    const scheduler = createScheduler({ clock: () => 100, run: owner.run,
      disposeFrame(frame) { frame.close(); }, onObservation(o) { published.push(o); },
    });
    scheduler.reset(1);
    scheduler.tick({ [source]: true });
    const frame = { close() { released.push(frame); } };
    const input = { ...packet(1), frame };
    assert.equal(scheduler.offer(input), true);
    scheduler.tick({ [source]: true });
    await entered.promise;
    owner.stop();
    const fresh = owner.enable(2);
    await nextTurn();
    assert.deepEqual(released, [], 'an unsettled detector owns its borrow');
    assert.deepEqual(calls.closes.map(([kind]) => kind), [source === 'face' ? 'hand' : 'face']);
    assert.deepEqual(calls.releases, []);
    assert.equal(calls.requests.length, 5);
    detecting.resolve({}); // Accepted but unusable; after Stop this must not publish, even as loss.
    await closing.promise;
    await nextTurn();
    assert.deepEqual(released, [input.frame], 'the frame is returned exactly once before task close settles');
    assert.deepEqual(published, []);
    assert.deepEqual(calls.releases, []);
    closeDone.resolve();
    await nextTurn();
    assert.deepEqual(calls.releases, [1]);
    assert.equal(calls.requests.length, 5);
    releaseDone.resolve();
    assert.equal(await fresh, true);
    scheduler.dispose();
    owner.stop();
    await nextTurn();
    assert.deepEqual(released, [input.frame]);
    assert.deepEqual(calls.releases, [1, 2]);
    assert.deepEqual(calls.closes.map(([kind]) => kind), [source === 'face' ? 'hand' : 'face', source, 'face', 'hand']);
  }
});
