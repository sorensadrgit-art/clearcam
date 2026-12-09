import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as turn } from 'node:timers/promises';
import { runInNewContext } from 'node:vm';
import { createFaceTracker } from '../src/anatomy/face-tracker.mjs';
import { createScheduler } from '../src/anatomy/inference-scheduler.mjs';
import { createObservation, isCurrentObservation } from '../src/anatomy/observation.mjs';

const FILESET = Object.freeze({ wasmLoaderPath: 'unused-loader', wasmBinaryPath: 'unused-binary' });
const MATRIX = [0, -2, 9, 3.25, 8, 5, -3, 12, -7, 14, 1, 0.5, 13, -1, 6, 4];
const FACE = { face: true };

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

async function waitForEntry(entered, operation) {
  assert.equal(await Promise.race([
    entered.promise.then(() => 'entered'), operation.then(() => 'finished'),
  ]), 'entered', 'provider must enter before the operation finishes');
}

function authored(jawOpen = 0.375) {
  const points = Array.from({ length: 478 }, (_, i) => ({ x: i / 480, y: i / 960, z: -i / 865 }));
  points[0] = { x: -0.125, y: 0.75, z: -0.5, visibility: 0.9, presence: 1, extra: 'ignored' };
  points[477] = { x: 1.125, y: -0.04, z: 0.52 };
  return {
    faceLandmarks: [points],
    facialTransformationMatrixes: [{ rows: 4, columns: 4, data: [...MATRIX] }],
    faceBlendshapes: [{ headIndex: 0, headName: '', categories: [
      { index: 7, categoryName: 'unrelated', displayName: 'jawOpen', score: 0.8 },
      { index: 19, categoryName: 'jawOpen', displayName: '', score: jawOpen },
    ] }],
  };
}

function packet(frameId = 4, timeMs = 180.25, { sessionToken = 7, quality = 'good', source = 'body',
  frame = Object.freeze({ width: 9, height: 4 }) } = {}) {
  const body = createObservation({ source, frameId, timeMs, sessionToken, quality, width: 721, height: 409,
    landmarks: { image: [{ x: 0.3, y: 0.5, z: -0.07 }], world: [{ x: 3, y: 1, z: -1 }] } });
  assert.ok(body);
  return { frame, body };
}

function runtime(createFromOptions) {
  return { load: () => ({ module: { FaceLandmarker: { createFromOptions } }, fileset: FILESET }) };
}

function fakeTracker(createFromOptions, options = { modelAssetBuffer: new Uint8Array([6, 1, 4]) }) {
  return createFaceTracker(runtime(createFromOptions), options);
}

function task(detectForVideo = () => authored(), close = () => {}) {
  return { detectForVideo, close };
}

const submit = (tracker, input) => tracker.detect(input, input.body.timeMs);

function assertOptions(options, bytes, delegate) {
  assert.deepEqual(options, {
    baseOptions: { modelAssetBuffer: new Uint8Array(bytes), delegate },
    runningMode: 'VIDEO', numFaces: 2, outputFaceBlendshapes: true, outputFacialTransformationMatrixes: true,
  });
}

test('explicit init is lazy, coalesced and requests the exact injected constructor options', async () => {
  const gate = deferred();
  const calls = [];
  let loads = 0;
  let loadReceiver;
  const FaceLandmarker = { createFromOptions(fileset, options) { calls.push({ receiver: this, fileset, options }); return task(); } };
  const injected = { load() { loads++; loadReceiver = this; return gate.promise; } };
  const modelAssetBuffer = new Uint8Array([1, 2, 3]);
  const tracker = createFaceTracker(injected, { modelAssetBuffer });
  assert.deepEqual(Object.keys(tracker).sort(), ['close', 'detect', 'init', 'poseFor']);
  assert.equal(await submit(tracker, packet()), null);
  assert.equal(loads, 0);

  modelAssetBuffer[0] = 5;
  const first = tracker.init();
  assert.equal(tracker.init(), first, 'the in-progress init promise must be shared');
  modelAssetBuffer.fill(99);
  assert.equal(await submit(tracker, packet()), null, 'inactive while init is pending');
  assert.deepEqual(calls, []);
  gate.resolve({ module: { FaceLandmarker }, fileset: FILESET });
  assert.equal(await first, true, 'available fake task should initialize');
  assert.equal(await tracker.init(), true);
  assert.equal(loads, 1);
  assert.equal(loadReceiver, injected);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].receiver, FaceLandmarker);
  assert.equal(calls[0].fileset, FILESET);
  assertOptions(calls[0].options, [5, 2, 3], 'GPU');
  assert.notEqual(calls[0].options.baseOptions.modelAssetBuffer, modelAssetBuffer);
  tracker.close();
});

test('T12-I1 binds the supplied array and delegate, but snapshots bytes only at explicit init', async () => {
  const entered = deferred();
  const release = deferred();
  const requests = [];
  const original = Uint8Array.of(1, 2);
  const replacement = Uint8Array.of(8, 9);
  const options = { modelAssetBuffer: original, preferredDelegate: 'CPU' };
  const FaceLandmarker = { createFromOptions(_fileset, request) { requests.push(request); return task(); } };
  let loads = 0;
  const tracker = createFaceTracker({ load() {
    loads++;
    original[1] = 11; // Even edits during runtime.load must miss the init snapshot.
    entered.resolve();
    return release.promise;
  } }, options);
  assert.equal(loads, 0);
  original[0] = 5;
  options.modelAssetBuffer = replacement;
  options.preferredDelegate = 'GPU';

  const opening = tracker.init();
  await waitForEntry(entered, opening);
  assert.equal(loads, 1);
  assert.deepEqual(requests, []);
  original[0] = 99;
  replacement[1] = 17;
  release.resolve({ module: { FaceLandmarker }, fileset: FILESET });
  assert.equal(await opening, true);
  assert.equal(requests.length, 1);
  assertOptions(requests[0], [5, 2], 'CPU');
  tracker.close();
});

test('T12-I1 adding a buffer after creation cannot enable a tracker created without one', async () => {
  const options = { preferredDelegate: 'CPU' };
  const injected = runtime(() => task());
  let loads = 0;
  const tracker = createFaceTracker({ load() { loads++; return injected.load(); } }, options);
  assert.equal(loads, 0);
  options.modelAssetBuffer = Uint8Array.of(3);
  assert.deepEqual({ ready: await tracker.init(), loads }, { ready: false, loads: 0 });
  tracker.close();
});

test('T12-I1 the default delegate is bound at creation, before the caller adds an override', async () => {
  const options = { modelAssetBuffer: Uint8Array.of(4) };
  const requests = [];
  const tracker = fakeTracker((_fileset, request) => { requests.push(request); return task(); }, options);
  options.preferredDelegate = 'CPU';
  assert.equal(await tracker.init(), true);
  assert.equal(requests.length, 1);
  assertOptions(requests[0], [4], 'GPU');
  tracker.close();
});

test('GPU rejection permits one CPU request after settlement with independent init-time bytes', async () => {
  const entered = deferred();
  const gpu = deferred();
  const attempts = [];
  const events = [];
  const modelAssetBuffer = new Uint8Array([21, 34]);
  const tracker = fakeTracker((fileset, options) => {
    const { delegate } = options.baseOptions;
    attempts.push({ fileset, options });
    events.push(delegate);
    if (delegate === 'GPU') { entered.resolve(); return gpu.promise; }
    return task(undefined, () => events.push('CPU closed'));
  }, { modelAssetBuffer });
  const opening = tracker.init();
  await waitForEntry(entered, opening);
  assert.deepEqual(events, ['GPU']);
  assertOptions(attempts[0].options, [21, 34], 'GPU');
  const gpuBytes = attempts[0].options.baseOptions.modelAssetBuffer;
  gpuBytes.fill(55);
  modelAssetBuffer.fill(99);
  events.push('GPU rejected');
  gpu.reject(new Error('authored GPU rejection'));
  assert.equal(await opening, true);
  assert.equal(await tracker.init(), true);
  tracker.close();
  assert.deepEqual(events, ['GPU', 'GPU rejected', 'CPU', 'CPU closed']);
  assert.ok(attempts.every(attempt => attempt.fileset === FILESET));
  assertOptions(attempts[1].options, [21, 34], 'CPU');
  assert.notEqual(attempts[1].options.baseOptions.modelAssetBuffer, gpuBytes);
});

test('CPU preference never requests GPU, and construction failure latches', async () => {
  const options = [];
  const modelAssetBuffer = runInNewContext('new Uint8Array([8, 13])');
  const tracker = fakeTracker((_fileset, request) => {
    options.push(request);
    throw new Error('authored CPU failure');
  }, { modelAssetBuffer, preferredDelegate: 'CPU' });
  assert.equal(await tracker.init(), false);
  assert.equal(await tracker.init(), false);
  assert.equal(await submit(tracker, packet()), null);
  assert.equal(options.length, 1);
  assertOptions(options[0], [8, 13], 'CPU');
  tracker.close();
});

test('missing or malformed configuration cannot load the runtime', async () => {
  let loads = 0;
  const badBytes = [undefined, null, [], [1], new Uint8Array(0), new Uint8ClampedArray([1]),
    new DataView(new ArrayBuffer(1)), new ArrayBuffer(1), Object.create(Uint8Array.prototype)];
  const badOptions = [undefined, null,
    { get modelAssetBuffer() { throw new Error('unreadable buffer'); } },
    { modelAssetBuffer: Uint8Array.of(1), get preferredDelegate() { throw new Error('unreadable delegate'); } },
    ...badBytes.map(modelAssetBuffer => ({ modelAssetBuffer })),
    ...['gpu', 'Auto', null, 1, new String('GPU')].map(preferredDelegate => ({
      modelAssetBuffer: new Uint8Array([1]), preferredDelegate,
    }))];
  for (const options of badOptions) {
    const tracker = createFaceTracker({ load() { loads++; } }, options);
    assert.equal(await tracker.init(), false);
    assert.equal(await tracker.init(), false);
    tracker.close();
  }
  assert.equal(loads, 0);
});

test('unavailable runtime loads once and cannot start construction', async () => {
  const modelAssetBuffer = new Uint8Array([7]);
  const missing = createFaceTracker(null, { modelAssetBuffer });
  assert.equal(await missing.init(), false);
  let loads = 0;
  let factories = 0;
  const cases = [() => Promise.reject(new Error('no runtime')), () => ({}),
    () => ({ module: { FaceLandmarker: { createFromOptions: 17 } }, fileset: FILESET }),
    () => ({ module: { FaceLandmarker: { createFromOptions() { factories++; } } } })];
  for (const result of cases) {
    const tracker = createFaceTracker({ load() { loads++; return result(); } }, { modelAssetBuffer });
    assert.equal(await tracker.init(), false);
    assert.equal(await tracker.init(), false);
    tracker.close();
  }
  assert.equal(loads, cases.length);
  assert.equal(factories, 0);
});

test('malformed tasks fail closed, retire if closable and do not trigger CPU fallback', async () => {
  for (const kind of ['no detect', 'throwing detect accessor', 'no close']) {
    const delegates = [];
    let closes = 0;
    const tracker = fakeTracker((_fileset, options) => {
      delegates.push(options.baseOptions.delegate);
      if (kind === 'no close') return { detectForVideo: () => authored() };
      const malformed = { close() { closes++; tracker.close(); } };
      if (kind === 'throwing detect accessor') Object.defineProperty(malformed, 'detectForVideo', {
        get() { throw new Error('broken fake task'); },
      });
      return malformed;
    });
    assert.equal(await tracker.init(), false, kind);
    assert.equal(await tracker.init(), false, kind);
    tracker.close();
    assert.deepEqual(delegates, ['GPU'], kind);
    assert.equal(closes, kind === 'no close' ? 0 : 1, kind);
  }
});

test('close before or during load resolves init false without starting construction', async () => {
  let loads = 0;
  let factories = 0;
  const loading = deferred();
  const injected = { load() { loads++; return loading.promise; } };
  const options = { modelAssetBuffer: new Uint8Array([8]) };
  const never = createFaceTracker(injected, options);
  never.close();
  assert.equal(await never.init(), false);
  assert.equal(loads, 0);

  const tracker = createFaceTracker(injected, options);
  const opening = tracker.init();
  const coalesced = tracker.init();
  assert.equal(loads, 1);
  tracker.close();
  assert.equal(await opening, false, 'must settle before the load is released');
  assert.equal(await coalesced, false);
  loading.resolve({ module: { FaceLandmarker: { createFromOptions() { factories++; } } }, fileset: FILESET });
  await loading.promise;
  assert.equal(await tracker.init(), false);
  assert.equal(factories, 0);
});

test('close during construction retires a late task once and suppresses fallback on late rejection', async () => {
  for (const outcome of ['resolve', 'reject']) {
    const entered = deferred();
    const construction = deferred();
    const retired = deferred();
    const delegates = [];
    let closes = 0;
    let detected = 0;
    const tracker = fakeTracker((_fileset, options) => {
      delegates.push(options.baseOptions.delegate);
      entered.resolve();
      return construction.promise;
    });
    const opening = tracker.init();
    await waitForEntry(entered, opening);
    tracker.close();
    assert.equal(await opening, false, 'must settle before the construction is released');
    assert.equal(await submit(tracker, packet()), null);
    assert.equal(closes, 0);
    if (outcome === 'resolve') {
      construction.resolve(task(() => { detected++; return authored(); }, () => {
        closes++;
        tracker.close();
        retired.resolve();
      }));
      await retired.promise;
    } else {
      construction.reject(new Error('late GPU error'));
      await construction.promise.then(assert.fail, () => {});
    }
    tracker.close();
    assert.equal(await tracker.init(), false);
    assert.equal(await submit(tracker, packet()), null);
    assert.equal(detected, 0);
    assert.equal(closes, outcome === 'resolve' ? 1 : 0);
    assert.deepEqual(delegates, ['GPU']);
  }
});

test('a face snapshot is a genuine T05 observation; matrix and jaw side metadata are frozen and private', async () => {
  const raw = authored(0);
  let args;
  let receiver;
  const provider = task(function (...values) { receiver = this; args = values; return raw; });
  // Selecting jaw by name must not read an unrelated category's score.
  Object.defineProperty(raw.faceBlendshapes[0].categories[0], 'score', { get() { assert.fail('unrelated score read'); } });
  const tracker = fakeTracker(() => provider);
  const otherTracker = fakeTracker(() => task());
  assert.equal(await tracker.init(), true);
  assert.equal(await otherTracker.init(), true);
  const offered = packet(81, 117.625, { sessionToken: Number.MAX_SAFE_INTEGER, quality: 'partial' });
  const observation = await submit(tracker, offered);
  assert.equal(receiver, provider);
  assert.equal(args.length, 2);
  assert.equal(args[0], offered.frame);
  assert.equal(args[1], 117.625);
  assert.ok(isCurrentObservation(observation, { sessionToken: Number.MAX_SAFE_INTEGER, nowMs: 117.625 }));
  const { landmarks, ...metadata } = observation;
  assert.deepEqual(metadata, { sessionToken: Number.MAX_SAFE_INTEGER, frameId: 81, timeMs: 117.625,
    source: 'face', width: 721, height: 409, quality: 'partial' });
  assert.deepEqual(Object.keys(landmarks).sort(), ['image', 'world']);
  assert.equal(landmarks.world, null);
  assert.equal(landmarks.image.length, 478);
  assert.deepEqual(landmarks.image[0], { x: -0.125, y: 0.75, z: -0.5, visibility: 0.9, presence: 1 });
  assert.deepEqual(landmarks.image[477], { x: 1.125, y: -0.04, z: 0.52 });
  assert.ok([observation, landmarks, landmarks.image, landmarks.image[0]].every(Object.isFrozen));
  const pose = tracker.poseFor(observation);
  assert.deepEqual(pose, { matrix: MATRIX, jawOpen: 0 });
  assert.equal(Object.getPrototypeOf(pose.matrix), Array.prototype);
  assert.ok(Object.isFrozen(pose) && Object.isFrozen(pose.matrix));
  assert.throws(() => { pose.matrix[0] = 4; }, TypeError);
  assert.throws(() => { pose.jawOpen = 1; }, TypeError);
  assert.equal(tracker.poseFor(createObservation(observation)), null);
  assert.equal(tracker.poseFor({ ...observation }), null);
  assert.equal(tracker.poseFor(null), null);
  assert.equal(otherTracker.poseFor(observation), null);

  raw.faceLandmarks[0][0].x = 444;
  raw.facialTransformationMatrixes[0].data[1] = 555;
  raw.faceBlendshapes[0].categories[1].score = 1;
  assert.deepEqual(pose, { matrix: MATRIX, jawOpen: 0 });
  assert.equal(landmarks.image[0].x, -0.125);
  const next = await submit(tracker, packet(82, 118, { sessionToken: Number.MAX_SAFE_INTEGER }));
  assert.equal(next.quality, 'good');
  assert.equal(tracker.poseFor(next).jawOpen, 1);
  tracker.close();
  for (const snapshot of [observation, next]) assert.equal(tracker.poseFor(snapshot), null);
  assert.equal(pose.jawOpen, 0, 'a previously returned immutable copy is not altered');
  otherTracker.close();
});

test('only branded non-lost body packets with matched timestamps bind the token and monotonic watermarks', async () => {
  const calls = [];
  const tracker = fakeTracker(() => task((...args) => { calls.push(args); return authored(); }));
  assert.equal(await tracker.init(), true);
  const offered = packet();
  const invalid = [null, { ...offered, frame: null }, { ...offered, frame: 'not a frame' },
    { ...offered, body: { ...offered.body } }, { ...offered, body: null },
    packet(4, 180.25, { quality: 'lost' }), packet(4, 180.25, { source: 'face' }),
    { get frame() { throw new Error('bad packet'); }, body: offered.body }];
  for (const bad of invalid) assert.equal(await tracker.detect(bad, 180.25), null);
  for (const wrongTime of [180, '180.25', Infinity, undefined]) assert.equal(await tracker.detect(offered, wrongTime), null);
  assert.deepEqual(calls, []);

  const first = packet(0, 0, { sessionToken: 0 });
  const second = packet(4, 8.25, { sessionToken: 0 });
  assert.equal((await submit(tracker, first)).sessionToken, 0);
  assert.equal(await submit(tracker, first), null);
  assert.ok(await submit(tracker, second));
  for (const bad of [packet(4, 9, { sessionToken: 0 }), packet(3, 9, { sessionToken: 0 }),
    packet(5, 8.25, { sessionToken: 0 }), packet(5, 8, { sessionToken: 0 }),
    packet(5, 9, { sessionToken: 1 })]) assert.equal(await submit(tracker, bad), null);
  assert.deepEqual(calls, [[first.frame, 0], [second.frame, 8.25]]);
  tracker.close();
  assert.equal(await submit(tracker, packet(5, 9, { sessionToken: 0 })), null);
  assert.equal(calls.length, 2);
});

test('one in-flight submission rejects overlapping and reentrant detect without queuing or consuming their IDs', async () => {
  const entered = deferred();
  const release = deferred();
  const timestamps = [];
  const first = packet(1, 8);
  const overlap = packet(2, 9);
  let nested;
  const tracker = fakeTracker(() => task((_frame, time) => {
    timestamps.push(time);
    if (time === 8) {
      nested = submit(tracker, overlap);
      entered.resolve();
      return release.promise;
    }
    return authored();
  }));
  assert.equal(await tracker.init(), true);
  const running = submit(tracker, first);
  await waitForEntry(entered, running);
  assert.equal(await nested, null);
  assert.equal(await submit(tracker, overlap), null);
  assert.deepEqual(timestamps, [8]);
  release.resolve(authored());
  assert.equal((await running).frameId, 1);
  assert.deepEqual(timestamps, [8], 'settlement must not pump overlapping input');
  assert.equal((await submit(tracker, overlap)).frameId, 2);
  assert.deepEqual(timestamps, [8, 9]);
  tracker.close();
});

function assertLoss(tracker, submitted, actual, description) {
  const { sessionToken, frameId, timeMs, width, height } = submitted.body;
  assert.ok(isCurrentObservation(actual, { sessionToken, nowMs: timeMs }), description);
  assert.deepEqual(actual, { source: 'face', sessionToken, frameId, timeMs, width, height,
    quality: 'lost', landmarks: { image: [], world: null } }, description);
  assert.equal(tracker.poseFor(actual), null, description);
}

test('blank, multiple, sparse and invalid authored results publish fresh loss without guessing geometry or jaw', async () => {
  const cases = [
    ['blank', r => { r.faceLandmarks.length = 0; r.faceBlendshapes.length = 0; r.facialTransformationMatrixes.length = 0; }],
    ['two coherent faces', r => { for (const values of Object.values(r)) values.push(values[0]); }],
    ['missing group', r => { r.faceBlendshapes.length = 0; }],
    ['extra group', r => { r.faceBlendshapes.push(r.faceBlendshapes[0]); }],
    ['sparse face row', r => { delete r.faceLandmarks[0]; }],
    ['sparse group', r => { delete r.faceBlendshapes[0]; }],
    ['sparse transform', r => { delete r.facialTransformationMatrixes[0]; }],
    ['short face', r => { r.faceLandmarks[0].pop(); }],
    ['long face', r => { r.faceLandmarks[0].push(r.faceLandmarks[0][0]); }],
    ['partial face point', r => { r.faceLandmarks[0][1] = null; }],
    ['sparse face point', r => { delete r.faceLandmarks[0][19]; }],
    ['inherited face point', r => {
      delete r.faceLandmarks[0][2];
      Object.setPrototypeOf(r.faceLandmarks[0], { 2: { x: 0, y: 0, z: 0 } });
    }],
    ['missing coordinate', r => { delete r.faceLandmarks[0][19].z; }],
    ['non-finite coordinate', r => { r.faceLandmarks[0][19].x = NaN; }],
    ['nonnumeric coordinate', r => { r.faceLandmarks[0][19].y = '0.2'; }],
    ['extra transform', r => { r.facialTransformationMatrixes.push(r.facialTransformationMatrixes[0]); }],
    ['wrong rows', r => { r.facialTransformationMatrixes[0].rows = 2; }],
    ['wrong columns', r => { r.facialTransformationMatrixes[0].columns = 8; }],
    ['short matrix', r => { r.facialTransformationMatrixes[0].data.pop(); }],
    ['long matrix', r => { r.facialTransformationMatrixes[0].data.push(0); }],
    ['sparse matrix', r => { delete r.facialTransformationMatrixes[0].data[10]; }],
    ['non-finite matrix', r => { r.facialTransformationMatrixes[0].data[10] = Infinity; }],
    ['nonnumeric matrix', r => { r.facialTransformationMatrixes[0].data[10] = '1'; }],
    ['missing jaw', r => { r.faceBlendshapes[0].categories.pop(); }],
    ['duplicate jaw', r => { r.faceBlendshapes[0].categories.push(r.faceBlendshapes[0].categories[1]); }],
    ['sparse categories', r => { delete r.faceBlendshapes[0].categories[0]; }],
    ['jaw below zero', r => { r.faceBlendshapes[0].categories[1].score = -0.01; }],
    ['jaw above one', r => { r.faceBlendshapes[0].categories[1].score = 1.01; }],
    ['non-finite jaw', r => { r.faceBlendshapes[0].categories[1].score = NaN; }],
    ['nonnumeric jaw', r => { r.faceBlendshapes[0].categories[1].score = '0.3'; }],
    ['throwing result access', r => { Object.defineProperty(r, 'faceLandmarks', { get() { throw new Error('bad result'); } }); }],
  ];
  let raw = null;
  let calls = 0;
  const tracker = fakeTracker(() => task(() => { calls++; return raw; }));
  assert.equal(await tracker.init(), true);
  const first = packet(0, 0);
  assertLoss(tracker, first, await submit(tracker, first), 'null result');
  for (const [i, [name, mutate]] of cases.entries()) {
    raw = authored();
    mutate(raw);
    const next = packet(i + 1, i + 1);
    assertLoss(tracker, next, await submit(tracker, next), name);
  }
  raw = authored();
  const observation = await submit(tracker, packet(cases.length + 1, cases.length + 1));
  assert.equal(tracker.poseFor(observation).jawOpen, 0.375);
  assert.equal(calls, cases.length + 2);
  tracker.close();
});

test('sync and async detect errors publish fresh loss only for accepted submissions', async () => {
  const calls = [];
  const tracker = fakeTracker(() => task((_frame, time) => {
    calls.push(time);
    if (time === 100) throw new Error('sync detection failure');
    if (time === 101) return Promise.reject(new Error('async detection failure'));
    return authored();
  }));
  assert.equal(await tracker.init(), true);
  const first = packet(1, 100);
  const second = packet(2, 101);
  assertLoss(tracker, first, await submit(tracker, first), 'synchronous failure');
  assert.equal(await submit(tracker, packet(4, 103, { sessionToken: 8 })), null);
  assert.equal(await submit(tracker, packet(1, 100)), null);
  assertLoss(tracker, second, await submit(tracker, second), 'asynchronous failure');
  assert.equal(await submit(tracker, packet(2, 102)), null);
  assert.ok(await submit(tracker, packet(3, 102)));
  assert.deepEqual(calls, [100, 101, 102]);
  tracker.close();
});

test('close during detect defers task retirement and drops late success or rejection', async () => {
  for (const outcome of ['resolve', 'reject']) {
    const entered = deferred();
    const release = deferred();
    const events = [];
    const frame = { close() { events.push('frame closed'); } };
    let settled = false;
    const tracker = fakeTracker(() => task(async borrowed => {
      assert.equal(borrowed, frame);
      tracker.close(); // Reentrant close from inside the provider.
      entered.resolve();
      try { return await release.promise; } finally { events.push('provider settled'); }
    }, () => { events.push('task closed'); tracker.close(); }));
    assert.equal(await tracker.init(), true);
    const pending = submit(tracker, packet(1, 100, { frame }));
    void pending.then(() => { settled = true; events.push('result resolved'); });
    await waitForEntry(entered, pending);
    tracker.close();
    assert.equal(await tracker.init(), false);
    assert.equal(await submit(tracker, packet(2, 101)), null);
    assert.equal(settled, false, 'the borrowed frame cannot be released early');
    assert.deepEqual(events, []);
    if (outcome === 'resolve') release.resolve(authored());
    else release.reject(new Error('late detect error'));
    assert.equal(await pending, null);
    tracker.close();
    assert.deepEqual(events, ['provider settled', 'task closed', 'result resolved']);
  }
});

test('reentrant close while copying a result invalidates the observation and closes the task once', async () => {
  let closes = 0;
  let invalidated;
  const raw = authored();
  let result = raw;
  const tracker = fakeTracker(() => task(() => result, () => { closes++; invalidated = tracker.poseFor(first); tracker.close(); }));
  assert.equal(await tracker.init(), true);
  const first = await submit(tracker, packet(1, 100));
  assert.ok(tracker.poseFor(first));
  let landmarkReads = 0;
  Object.defineProperty(raw.faceLandmarks[0][0], 'x', { get() { landmarkReads++; return 0.5; } });
  const matrixes = raw.facialTransformationMatrixes;
  result = { ...raw, get facialTransformationMatrixes() { tracker.close(); return matrixes; } };
  assert.equal(await submit(tracker, packet(2, 101)), null);
  assert.equal(landmarkReads, 0, 'do not start copying landmarks after reentrant cancellation');
  tracker.close();
  assert.equal(invalidated, null, 'invalidate side metadata before invoking cleanup');
  assert.equal(closes, 1);
});

test('sync throws and rejected cleanup promises stay detached without reading public catch', async () => {
  let catchReads = 0;
  for (const mode of ['throw', 'reject']) {
    const cleanup = deferred();
    Object.defineProperty(cleanup.promise, 'catch', { get() { catchReads++; throw new Error('shadowed catch'); } });
    let closes = 0;
    let reentrantInit;
    const tracker = fakeTracker(() => task(undefined, () => {
      closes++;
      tracker.close();
      reentrantInit = tracker.init();
      if (mode === 'throw') throw new Error('sync cleanup error');
      return cleanup.promise;
    }));
    assert.equal(await tracker.init(), true);
    tracker.close();
    tracker.close();
    assert.equal(await reentrantInit, false);
    assert.equal(closes, 1);
    if (mode === 'reject') cleanup.reject(new Error('async cleanup error'));
  }
  await turn(); // Give the strict unhandled-rejections check a turn after the deliberate rejection.
  assert.equal(catchReads, 0);
});

test('T08 publishes the adapter observation and alone releases the borrowed frame after SDK settlement', async () => {
  let now = 100;
  const events = [];
  const published = [];
  const errors = [];
  const frames = [1, 2].map(id => {
    const entered = deferred(), allowResult = deferred(), released = deferred();
    const frame = { close() { events.push(`frame close ${id}`); released.resolve(); } };
    return { entered, allowResult, released, frame, id };
  });
  const detected = [];
  let runCompletion;
  const tracker = fakeTracker(() => task(async (frame, timeMs) => {
    const expected = frames[timeMs === 100 ? 0 : 1];
    detected.push([frame, timeMs]);
    events.push(`provider enter ${expected.id}`);
    expected.entered.resolve();
    const result = await expected.allowResult.promise;
    events.push(`provider done ${expected.id}`);
    return result;
  }, () => events.push('task close')));
  assert.equal(await tracker.init(), true);
  const scheduler = createScheduler({
    clock: () => now,
    run(source, input) {
      assert.equal(source, 'face');
      assert.ok(Object.isFrozen(input));
      return (runCompletion = submit(tracker, input));
    },
    disposeFrame(frame) { frame.close(); },
    onObservation(observation) { published.push(observation); },
    onError(error) { errors.push(error); },
  });
  scheduler.reset(7);
  scheduler.tick(FACE);
  const first = packet(5, 100, { frame: frames[0].frame });
  assert.equal(scheduler.offer(first), true);
  scheduler.tick(FACE);
  await frames[0].entered.promise;
  assert.deepEqual(events, ['provider enter 1']);
  frames[0].allowResult.resolve(authored(0.6));
  await frames[0].released.promise;
  assert.equal(published.length, 1);
  assert.equal(published[0], await runCompletion);
  assert.ok(isCurrentObservation(published[0], { sessionToken: 7, nowMs: 100 }));
  assert.deepEqual([published[0].source, published[0].frameId, published[0].timeMs], ['face', 5, 100]);
  assert.equal(tracker.poseFor(published[0]).jawOpen, 0.6);

  now = 200;
  const second = packet(6, 200, { frame: frames[1].frame });
  assert.equal(scheduler.offer(second), true);
  scheduler.tick(FACE);
  await frames[1].entered.promise;
  scheduler.dispose();
  tracker.close();
  assert.deepEqual(events, ['provider enter 1', 'provider done 1', 'frame close 1', 'provider enter 2']);
  assert.equal(tracker.poseFor(published[0]), null);
  frames[1].allowResult.resolve(authored(0.7));
  await frames[1].released.promise;
  assert.equal(await runCompletion, null);
  assert.deepEqual(events, ['provider enter 1', 'provider done 1', 'frame close 1', 'provider enter 2',
    'provider done 2', 'task close', 'frame close 2']);
  assert.deepEqual(detected, [[first.frame, 100], [second.frame, 200]]);
  assert.equal(published.length, 1);
  assert.deepEqual(errors, []);
});
