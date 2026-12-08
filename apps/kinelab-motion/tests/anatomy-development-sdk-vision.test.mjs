import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { createObservation } from '../src/anatomy/observation.mjs';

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

function harness({ onFetch, onRuntime, onConstruct, results = {}, failClose } = {}) {
  const calls = { requests: [], runtimes: [], tasks: [], detects: [], closes: [], events: [] };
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
      calls.runtimes.push({ pinned, cancellation });
      const makeRuntime = () => ({
        module: { FaceLandmarker: make('face'), HandLandmarker: make('hand') }, fileset,
      });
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

test('withdraw after the shared fileset fences late GPU success and CPU fallback without retiring the replacement', { timeout: 3000 }, async () => {
  const make = await ownerFactory();
  const oldFace = deferred();
  const oldHand = deferred();
  const bothEntered = deferred();
  let lateFace;
  let waiting = true;
  const { config, calls } = harness({ onConstruct(source, delegate, makeTask) {
    if (!waiting || delegate !== 'GPU') return makeTask();
    if (source === 'face') { lateFace = makeTask; return oldFace.promise; }
    bothEntered.resolve();
    return oldHand.promise;
  } });
  const owner = make(config);
  const old = owner.enable(1);
  await bothEntered.promise;
  assert.equal(calls.runtimes.length, 1);
  assert.deepEqual(attempts(calls), [['face', 'GPU'], ['hand', 'GPU']]);
  owner.stop();
  assert.equal(await old, false);
  waiting = false;
  assert.equal(await owner.enable(2), true);
  oldFace.resolve(lateFace());
  oldHand.reject(new Error('late GPU failure'));
  await nextTurn();
  assert.deepEqual(attempts(calls), [['face', 'GPU'], ['hand', 'GPU'], ['face', 'GPU'], ['hand', 'GPU']]);
  assert.deepEqual(calls.closes, [['face', 'GPU']]);
  assert.equal(calls.runtimes.length, 2);
  assert.equal((await owner.run('face', packet(2))).source, 'face');
  owner.disable();
  assert.deepEqual(calls.closes, [['face', 'GPU'], ['face', 'GPU'], ['hand', 'GPU']]);
});

test('one terminal constructor failure withdraws the still-pending sibling', { timeout: 3000 }, async () => {
  const make = await ownerFactory();
  const pending = deferred();
  let lateHand;
  const { config, calls } = harness({ onConstruct(source, _delegate, makeTask) {
    if (source === 'face') throw new Error('both face delegates failed');
    lateHand = makeTask;
    return pending.promise;
  } });
  const owner = make(config);
  assert.equal(await owner.enable(5), false);
  assert.equal(owner.status, 'unavailable');
  pending.resolve(lateHand());
  await nextTurn();
  assert.deepEqual(calls.closes, [['hand', 'GPU']]);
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
  assert.equal(await fresh, true);
  waiting.resolve(complete());
  await nextTurn();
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
