import assert from 'node:assert/strict';
import test from 'node:test';
import { createScheduler } from '../src/anatomy/inference-scheduler.mjs';
import { createObservation, isCurrentObservation } from '../src/anatomy/observation.mjs';
import * as adapter from '../src/anatomy/hand-tracker.mjs';

const { createHandTracker } = adapter;
const options = () => ({ modelAssetBuffer: new Uint8Array([1, 2, 3]) });
const turn = () => new Promise(setImmediate);

function packet(frameId = 1, timeMs = 100.25, overrides = {}, frame = {}) {
  return {
    frame,
    body: createObservation({
      source: 'body', sessionToken: 0, frameId, timeMs, quality: 'good', width: 640, height: 480,
      landmarks: { image: [{ x: 0.5, y: 0.25, z: 0 }] }, ...overrides,
    }),
  };
}

function points(x = 0.2) {
  return Array.from({ length: 21 }, (_, i) => ({
    x, y: i / 32, z: -0.1, visibility: 0.8, presence: 0.9,
  }));
}

function result(...rows) {
  const handedness = rows.map(([, categoryName, score]) => [{ index: 0, displayName: '', categoryName, score }]);
  return { landmarks: rows.map(([image]) => image), handedness, handednesses: handedness, worldLandmarks: [] };
}

const good = () => result([points(), 'Right', 0.9]);

function runtimeWith(createFromOptions, fileset = {}) {
  return { load: () => ({ module: { HandLandmarker: { createFromOptions } }, fileset }) };
}

function withDetector(detectForVideo, close = () => {}) {
  return createHandTracker(runtimeWith(() => ({ detectForVideo, close })), options());
}

async function enteredBefore(entered, operation) {
  assert.equal(await Promise.race([entered.promise.then(() => true), operation.then(() => false)]), true,
    'provider must enter while the borrower is still waiting');
}

function assertHand(observation, body, quality, length) {
  assert.ok(isCurrentObservation(observation, { sessionToken: body.sessionToken, nowMs: body.timeMs }),
    'must be a genuine T05 observation at the source time');
  const { sessionToken, frameId, timeMs, width, height } = body;
  assert.deepEqual(
    [observation.source, observation.sessionToken, observation.frameId, observation.timeMs,
      observation.width, observation.height, observation.quality],
    ['hand', sessionToken, frameId, timeMs, width, height, quality],
  );
  assert.equal(observation.landmarks.image.length, length);
  assert.equal(observation.landmarks.world, null);
  assert.ok(Object.isFrozen(observation) && Object.isFrozen(observation.landmarks.image));
}

function assertLoss(tracker, carrier, body) {
  assertHand(carrier, body, 'lost', 0);
  const batch = tracker.handsFor(carrier);
  assert.deepEqual(batch, []);
  assert.ok(Object.isFrozen(batch));
}

function trapCatch(promise, onRead) {
  return Object.defineProperty(promise, 'catch', { get() { onRead(); throw new Error('public catch accessed'); } });
}

test('explicit init is lazy and coalesced, opens one task with the exact VIDEO options', async () => {
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const fileset = {};
  let loads = 0;
  let closes = 0;
  const HandLandmarker = {
    createFromOptions(...args) {
      entered.resolve({ receiver: this, args });
      return release.promise;
    },
  };
  const runtime = {
    load() {
      assert.strictEqual(this, runtime);
      loads++;
      return { module: { HandLandmarker }, fileset };
    },
  };
  const tracker = createHandTracker(runtime, { ...options(), numHands: 9, modelAssetPath: 'ignored' });
  assert.deepEqual(Object.keys(adapter), ['createHandTracker']);
  assert.deepEqual(Object.keys(tracker).sort(), ['close', 'detect', 'handsFor', 'init']);
  assert.equal(loads, 0);
  const input = packet();
  assert.equal(await tracker.detect(input, input.body.timeMs), null);
  const ready = tracker.init();
  assert.strictEqual(tracker.init(), ready);
  await enteredBefore(entered, ready);
  const { receiver, args } = await entered.promise;
  assert.strictEqual(receiver, HandLandmarker);
  assert.strictEqual(args[0], fileset);
  assert.deepEqual(args, [fileset, {
    runningMode: 'VIDEO', numHands: 2, baseOptions: { modelAssetBuffer: new Uint8Array([1, 2, 3]), delegate: 'GPU' },
  }]);
  assert.equal(await tracker.detect(input, input.body.timeMs), null);
  release.resolve({ detectForVideo: good, close() { closes++; } });
  assert.equal(await ready, true);
  assert.strictEqual(tracker.init(), ready);
  assert.equal(loads, 1);
  tracker.close();
  tracker.close();
  assert.equal(closes, 1);
  assert.equal(await tracker.init(), false);
  assert.equal(await tracker.detect(input, input.body.timeMs), null);
});

test('bound options and init-time bytes survive reentrant load and a mutating GPU attempt', async () => {
  const gpuEntered = Promise.withResolvers();
  const gpuRelease = Promise.withResolvers();
  const source = new Uint8Array([1, 2, 3]);
  let configured = source;
  let preferred;
  let bufferReads = 0;
  let delegateReads = 0;
  const supplied = {
    get modelAssetBuffer() { bufferReads++; return configured; },
    get preferredDelegate() { delegateReads++; return preferred; },
  };
  const attempts = [];
  let access = 0;
  let reentered;
  const fake = runtimeWith((_, { baseOptions: { delegate, modelAssetBuffer: bytes } }) => {
    attempts.push({ delegate, bytes, values: [...bytes] });
    if (delegate === 'GPU') {
      bytes.fill(0);
      gpuEntered.resolve();
      return gpuRelease.promise;
    }
    return { detectForVideo: good, close() {} };
  });
  const runtime = {
    get load() {
      access++;
      source[1] = 80;
      reentered = tracker.init();
      return fake.load;
    },
  };
  const tracker = createHandTracker(runtime, supplied);
  assert.equal(access, 0);
  assert.deepEqual([bufferReads, delegateReads], [1, 1]);
  configured = new Uint8Array([7, 8, 9]);
  preferred = 'CPU';
  source[0] = 4;
  const ready = tracker.init();
  assert.strictEqual(reentered, ready);
  await enteredBefore(gpuEntered, ready);
  assert.equal(attempts.length, 1);
  gpuRelease.reject(new Error('fake GPU construction rejection'));
  assert.equal(await ready, true);
  assert.deepEqual(attempts.map(({ delegate, values }) => [delegate, values]), [['GPU', [4, 2, 3]], ['CPU', [4, 2, 3]]]);
  assert.notStrictEqual(attempts[0].bytes.buffer, attempts[1].bytes.buffer);
  assert.notStrictEqual(attempts[1].bytes.buffer, source.buffer);
  assert.deepEqual([...source], [4, 80, 3]);
  assert.deepEqual([bufferReads, delegateReads, access], [1, 1, 1]);
  tracker.close();
});

test('a reentrant close in the load accessor resolves the init latch without calling the provider', async () => {
  let reads = 0;
  let calls = 0;
  let inside;
  const tracker = createHandTracker({
    get load() {
      reads++;
      inside = tracker.init();
      tracker.close();
      return () => { calls++; };
    },
  }, options());
  const init = tracker.init();
  assert.strictEqual(inside, init);
  assert.equal(await init, false);
  assert.deepEqual([reads, calls], [1, 0]);
  assert.equal(await tracker.init(), false);
});

test('missing, malformed, and throwing options do not touch the runtime', async () => {
  let accesses = 0;
  const runtime = { get load() { accesses++; return () => {}; } };
  const unconfigured = {};
  const off = createHandTracker(runtime, unconfigured);
  Object.assign(unconfigured, options());
  for (const supplied of [undefined, null, { ...options(), preferredDelegate: 'cpu' },
    ...[[], new Uint8Array(), new Uint8ClampedArray([1]), new DataView(new ArrayBuffer(1)),
      { [Symbol.toStringTag]: 'Uint8Array', 0: 1, length: 1 }].map(modelAssetBuffer => ({ modelAssetBuffer })),
    { get modelAssetBuffer() { throw new Error('options getter'); } },
  ]) {
    const tracker = createHandTracker(runtime, supplied);
    assert.equal(await tracker.init(), false);
    assert.equal(await tracker.init(), false);
  }
  assert.equal(await off.init(), false);
  assert.equal(accesses, 0);
});

test('CPU preference never tries GPU, even on failure, and unavailable runtime latches', async () => {
  const attempts = [];
  const tracker = createHandTracker(runtimeWith((_, opts) => {
    attempts.push(opts.baseOptions.delegate);
    throw new Error('fake CPU constructor failure');
  }), { ...options(), preferredDelegate: 'CPU' });
  const failed = tracker.init();
  assert.equal(await failed, false);
  assert.strictEqual(tracker.init(), failed);
  assert.deepEqual(attempts, ['CPU']);
  for (const load of [() => Promise.reject(new Error('fake load failure')), () => ({ module: {} })]) {
    let loads = 0;
    const unavailable = createHandTracker({ load() { loads++; return load(); } }, options());
    const ready = unavailable.init();
    assert.equal(await ready, false);
    assert.strictEqual(unavailable.init(), ready);
    assert.equal(loads, 1);
  }
});

test('a malformed GPU task is retired once without fallback, even if its cleanup rejects', async () => {
  const releaseClose = Promise.withResolvers();
  const attempts = [];
  let closes = 0;
  let catchReads = 0;
  const task = {
    get detectForVideo() { throw new Error('malformed detect accessor'); },
    close() {
      assert.strictEqual(this, task);
      closes++;
      return trapCatch(releaseClose.promise, () => { catchReads++; });
    },
  };
  const tracker = createHandTracker(runtimeWith((_, opts) => {
    attempts.push(opts.baseOptions.delegate);
    return task;
  }), options());
  const ready = tracker.init();
  assert.equal(await ready, false);
  assert.strictEqual(tracker.init(), ready);
  assert.deepEqual(attempts, ['GPU']);
  tracker.close();
  tracker.close();
  assert.equal(closes, 1);
  releaseClose.reject(new Error('fake cleanup rejection'));
  await turn();
  assert.equal(catchReads, 0);
});

test('close before or during load prevents construction and ignores late loaded values', async () => {
  let calls = 0;
  const unopened = createHandTracker({ load() { calls++; } }, options());
  unopened.close();
  assert.equal(await unopened.init(), false);
  assert.equal(calls, 0);

  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const tracker = createHandTracker({ load() { entered.resolve(); return release.promise; } }, options());
  const ready = tracker.init();
  await enteredBefore(entered, ready);
  tracker.close();
  assert.equal(await ready, false);
  let reads = 0;
  release.resolve({ get module() { reads++; } });
  await turn();
  assert.equal(reads, 0);
});

test('close during GPU construction retires late success once and suppresses late fallback', async () => {
  for (const fails of [false, true]) {
    const entered = Promise.withResolvers();
    const release = Promise.withResolvers();
    const attempts = [];
    let closes = 0;
    const tracker = createHandTracker(runtimeWith((_, opts) => {
      attempts.push(opts.baseOptions.delegate);
      entered.resolve();
      return release.promise;
    }), options());
    const ready = tracker.init();
    await enteredBefore(entered, ready);
    tracker.close();
    assert.equal(await ready, false);
    assert.equal(closes, 0);
    if (fails) release.reject(new Error('late GPU rejection'));
    else release.resolve({ detectForVideo: good, close() { closes++; throw new Error('fake sync cleanup throw'); } });
    await turn();
    tracker.close();
    assert.deepEqual(attempts, ['GPU']);
    assert.equal(closes, fails ? 0 : 1);
  }
});

test('a single hand is frozen, T05-branded and copied from canonical unmirrored fields only', async () => {
  const image = points(-0.125);
  delete image[1].presence;
  const authored = result([image, 'Right', 0.75]);
  for (const ignored of ['handednesses', 'worldLandmarks']) {
    Object.defineProperty(authored, ignored, { get() { assert.fail(`read ignored ${ignored}`); } });
  }
  const tracker = withDetector(() => authored);
  const other = withDetector(() => authored);
  assert.equal(await tracker.init(), true);
  assert.equal(await other.init(), true);
  const input = packet(7, 515.375, { quality: 'partial', width: 720, height: 1280 });
  const carrier = await tracker.detect(input, 515.375);
  assertHand(carrier, input.body, 'partial', 21);
  const batch = tracker.handsFor(carrier);
  assert.equal(batch.length, 1);
  const [hand] = batch;
  assert.deepEqual(Object.keys(hand).sort(), ['handedness', 'observation', 'score']);
  assertHand(hand.observation, input.body, 'partial', 21);
  assert.equal(hand.handedness, 'right');
  assert.equal(hand.score, 0.75);
  assert.ok(Object.isFrozen(batch) && Object.isFrozen(hand) && Object.isFrozen(hand.observation.landmarks.image[0]));
  assert.deepEqual(hand.observation.landmarks.image[0], { x: -0.125, y: 0, z: -0.1, visibility: 0.8, presence: 0.9 });
  assert.equal(Object.hasOwn(hand.observation.landmarks.image[1], 'presence'), false);
  image[0].x = 0.99;
  authored.handedness[0][0].score = 0;
  assert.equal(hand.observation.landmarks.image[0].x, -0.125);
  assert.equal(hand.score, 0.75);
  assert.strictEqual(tracker.handsFor(carrier), batch);
  const foreign = await other.detect(input, 515.375);
  assertHand(foreign, input.body, 'partial', 21);
  for (const unknown of [undefined, {}, { ...carrier }, input.body, foreign]) assert.equal(tracker.handsFor(unknown), null);
  assert.equal(other.handsFor(carrier), null);
  tracker.close();
  assert.equal(tracker.handsFor(carrier), null);
  other.close();
});

test('malformed parallel rows publish a new empty loss, never promote the valid sibling', async () => {
  const two = () => result([points(), 'Right', 0.9], [points(0.8), 'Left', 0.8]);
  const inherited = Object.assign(Object.create(Array.prototype), { 1: two().landmarks[1] });
  const sparseOuter = two();
  Object.setPrototypeOf(sparseOuter.landmarks, inherited);
  delete sparseOuter.landmarks[1];
  const cases = [
    ['null result', () => null],
    ['undefined result', () => undefined],
    ['blank result', () => result()],
    ['legacy only', () => ({ landmarks: [points()], handednesses: good().handedness })],
    ['more than two', () => result([points(), 'Right', 1], [points(), 'Left', 1], [points(), 'Left', 1])],
    ['shorter handedness table', () => { const r = two(); r.handedness.pop(); return r; }],
    ['longer handedness table', () => { const r = good(); r.handedness.push(r.handedness[0]); return r; }],
    ['inherited parallel row', () => sparseOuter],
    ['sparse handedness table', () => { const r = two(); delete r.handedness[1]; return r; }],
    ['short point row', () => { const r = two(); r.landmarks[1].pop(); return r; }],
    ['long point row', () => { const r = two(); r.landmarks[1].push(r.landmarks[1][0]); return r; }],
    ['sparse point row', () => { const r = two(); delete r.landmarks[1][1]; return r; }],
    ['null point', () => { const r = two(); r.landmarks[1][1] = null; return r; }],
    ['non-finite coordinate', () => { const r = two(); r.landmarks[1][1].z = Infinity; return r; }],
    ['out-of-range optional confidence', () => { const r = two(); r.landmarks[1][1].presence = 1.1; return r; }],
    ['throwing point', () => {
      const r = two();
      Object.defineProperty(r.landmarks[1][1], 'x', { get() { throw new Error('bad coordinate'); } });
      return r;
    }],
    ['empty category row', () => { const r = two(); r.handedness[1] = []; return r; }],
    ['sparse category row', () => { const r = two(); delete r.handedness[1][0]; return r; }],
    ['too many categories', () => { const r = two(); r.handedness[1].push(r.handedness[0][0]); return r; }],
    ['bad case', () => result([points(), 'left', 0.9])],
    ...[NaN, Infinity, -0.01, 1.01, '0.9'].map(score => [`bad score ${score}`, () => result([points(), 'Right', score])]),
  ];
  let next = good;
  const tracker = withDetector(() => next());
  assert.equal(await tracker.init(), true);
  const first = packet();
  let previous = await tracker.detect(first, first.body.timeMs);
  assertHand(previous, first.body, 'good', 21);
  for (const [i, [label, fixture]] of cases.entries()) {
    next = fixture;
    const input = packet(i + 2, 110 + i);
    const carrier = await tracker.detect(input, input.body.timeMs);
    assert.notStrictEqual(carrier, previous, label);
    assertLoss(tracker, carrier, input.body);
    assert.ok(isCurrentObservation(carrier, { sessionToken: 0, nowMs: input.body.timeMs, previous }), label);
    previous = carrier;
  }
  next = good;
  const recovered = packet(cases.length + 2, 200);
  assertHand(await tracker.detect(recovered, 200), recovered.body, 'good', 21);
  tracker.close();
});

test('provider throws and rejections produce fresh loss and still consume the submission', async () => {
  let calls = 0;
  const tracker = withDetector(() => {
    calls++;
    if (calls === 2) throw new Error('fake detect throw');
    if (calls === 3) return Promise.reject(new Error('fake detect rejection'));
    return good();
  });
  assert.equal(await tracker.init(), true);
  const first = packet();
  assertHand(await tracker.detect(first, first.body.timeMs), first.body, 'good', 21);
  for (const id of [2, 3]) {
    const input = packet(id, id * 110);
    assertLoss(tracker, await tracker.detect(input, input.body.timeMs), input.body);
    assert.equal(await tracker.detect(input, input.body.timeMs), null);
  }
  const next = packet(4, 440);
  assertHand(await tracker.detect(next, 440), next.body, 'good', 21);
  assert.equal(calls, 4);
  tracker.close();
});

test('only genuine same-timestamp non-lost body submissions bind strict per-session watermarks', async () => {
  let calls = 0;
  const tracker = withDetector(() => { calls++; return good(); });
  assert.equal(await tracker.init(), true);
  const other = packet(99, 401, { sessionToken: 9 });
  const rejected = [
    [null, 401], [{ get frame() { throw new Error('bad packet getter'); } }, 401],
    [{ ...other, body: { ...other.body } }, 401],
    [packet(99, 401, { sessionToken: 9, quality: 'lost' }), 401],
    [packet(99, 401, { sessionToken: 9, source: 'face' }), 401],
    [other, 402], [other, undefined], [other, '401'],
    ...[null, undefined, 1, () => {}].map(frame => [{ ...other, frame }, 401]),
  ];
  for (const args of rejected) assert.equal(await tracker.detect(...args), null);
  assert.equal(calls, 0);
  const first = packet(1, 101);
  assertHand(await tracker.detect(first, 101), first.body, 'good', 21);
  for (const stale of [other, packet(1, 102), packet(0, 102), packet(2, 101), packet(3, 100)]) {
    assert.equal(await tracker.detect(stale, stale.body.timeMs), null);
  }
  const next = packet(2, 102);
  assertHand(await tracker.detect(next, 102), next.body, 'good', 21);
  assert.equal(calls, 2);
  tracker.close();
});

test('single flight rejects packet and detector reentry without consuming the next input', async () => {
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const current = packet();
  const next = packet(2, 205);
  let fromPacket;
  let fromDetector;
  let calls = 0;
  let catchReads = 0;
  const tracker = withDetector(() => {
    if (++calls !== 1) return good();
    fromDetector = tracker.detect(next, 205);
    entered.resolve();
    return trapCatch(release.promise, () => { catchReads++; });
  });
  assert.equal(await tracker.init(), true);
  const pending = tracker.detect({ body: current.body, get frame() {
    fromPacket = tracker.detect(next, 205);
    return current.frame;
  } }, current.body.timeMs);
  await enteredBefore(entered, pending);
  assert.equal(await fromPacket, null);
  assert.equal(await fromDetector, null);
  assert.equal(await tracker.detect(next, 205), null);
  assert.equal(calls, 1);
  release.resolve(good());
  assertHand(await pending, current.body, 'good', 21);
  assertHand(await tracker.detect(next, 205), next.body, 'good', 21);
  assert.deepEqual([calls, catchReads], [2, 0]);
  tracker.close();
});

test('reentrant close while copying a result prevents a hand or loss publication', async () => {
  let closes = 0;
  const tracker = withDetector(() => {
    const authored = good();
    Object.defineProperty(authored.landmarks[0][0], 'x', { get() { tracker.close(); return 0.3; } });
    return authored;
  }, () => { closes++; });
  assert.equal(await tracker.init(), true);
  const input = packet();
  assert.equal(await tracker.detect(input, input.body.timeMs), null);
  tracker.close();
  assert.equal(closes, 1);
  assert.equal(await tracker.init(), false);
});

test('T08 publishes real T05 carriers for one, two and fresh loss, then alone disposes each frame', async () => {
  const published = [];
  const errors = [];
  let active;
  let now = 400;
  let returned;
  const detector = {
    async detectForVideo(...args) {
      active.events.push('entered');
      active.entered.resolve({ args, receiver: this });
      const authored = await active.release.promise;
      active.events.push('provider-settling');
      return authored;
    },
    close() {},
  };
  const tracker = createHandTracker(runtimeWith(() => detector), options());
  assert.equal(await tracker.init(), true);
  const scheduler = createScheduler({
    clock: () => now,
    async run(source, input) {
      assert.equal(source, 'hand');
      returned = await tracker.detect(input, input.body.timeMs);
      return returned;
    },
    onObservation(carrier) { active.events.push('published'); published.push(carrier); },
    disposeFrame(frame) { active.events.push('scheduler-dispose'); frame.close(); active.disposed.resolve(frame); },
    onError(error) { errors.push(error); },
  });
  scheduler.reset(10);
  const malformed = result([points(), 'Right', 1], [points(), 'Left', 1]);
  delete malformed.handedness[1];
  const authored = [good(), result([points(0.84), 'Left', 0], [points(0.12), 'Left', 1]), malformed];
  for (const [i, fixture] of authored.entries()) {
    now = 400 + 100 * i;
    let closes = 0;
    const frame = { close() { closes++; } };
    const input = packet(i + 1, now, { sessionToken: 10, quality: 'partial', width: 800, height: 600 }, frame);
    active = { entered: Promise.withResolvers(), release: Promise.withResolvers(), disposed: Promise.withResolvers(), events: [] };
    scheduler.tick({ hand: true });
    assert.equal(scheduler.offer(input), true);
    scheduler.tick({ hand: true });
    await enteredBefore(active.entered, active.disposed.promise);
    const { args, receiver } = await active.entered.promise;
    assert.strictEqual(receiver, detector);
    assert.equal(args.length, 2);
    assert.strictEqual(args[0], frame);
    assert.equal(args[1], now);
    assert.deepEqual([closes, published.length], [0, i]);
    active.release.resolve(fixture);
    assert.strictEqual(await active.disposed.promise, frame);
    assert.deepEqual(active.events, ['entered', 'provider-settling', 'published', 'scheduler-dispose']);
    assert.deepEqual(errors, []);
    assert.deepEqual([closes, published.length], [1, i + 1]);
    assert.strictEqual(published[i], returned);
    if (i === 2) {
      assertLoss(tracker, returned, input.body);
      assert.ok(isCurrentObservation(returned, { sessionToken: 10, nowMs: now, previous: published[1] }));
      continue;
    }
    assertHand(returned, input.body, 'partial', 21 * (i + 1));
    const hands = tracker.handsFor(returned);
    assert.ok(Object.isFrozen(hands));
    assert.deepEqual(hands.map(({ handedness, score }) => [handedness, score]), i === 0 ? [['right', 0.9]] : [['left', 0], ['left', 1]]);
    for (const hand of hands) assertHand(hand.observation, input.body, 'partial', 21);
    if (i === 1) {
      assert.deepEqual(returned.landmarks.image.map(point => point.x), [...Array(21).fill(0.84), ...Array(21).fill(0.12)]);
      assert.deepEqual(hands.map(hand => hand.observation.landmarks.image[0].x), [0.84, 0.12]);
      assert.ok(hands.every(hand => hand.observation !== returned));
    }
  }
  scheduler.dispose();
  tracker.close();
});

test('late success or rejection after close cannot publish or release a T08 frame before provider settlement', async () => {
  for (const fails of [false, true]) {
    const entered = Promise.withResolvers();
    const release = Promise.withResolvers();
    const disposed = Promise.withResolvers();
    const cleanup = Promise.withResolvers();
    const events = [];
    const errors = [];
    const publications = [];
    let frameCloses = 0;
    let catchReads = 0;
    let lateReads = 0;
    const frame = { close() { frameCloses++; } };
    const tracker = withDetector(async () => {
      events.push('entered');
      entered.resolve();
      try { return await release.promise; }
      finally { events.push('provider-settling'); }
    }, () => {
      events.push('task-close');
      return trapCatch(cleanup.promise, () => { catchReads++; });
    });
    assert.equal(await tracker.init(), true);
    const input = packet(1, 300, {}, frame);
    const scheduler = createScheduler({
      clock: () => 300,
      async run(_, borrowed) {
        const carrier = await tracker.detect(borrowed, 300);
        events.push(carrier === null ? 'no-result' : 'stale-result');
        return carrier;
      },
      onObservation(carrier) { publications.push(carrier); },
      onError(error) { errors.push(error); },
      disposeFrame(owned) { events.push('scheduler-dispose'); owned.close(); disposed.resolve(owned); },
    });
    scheduler.reset(0);
    scheduler.tick({ hand: true });
    assert.equal(scheduler.offer(input), true);
    scheduler.tick({ hand: true });
    await enteredBefore(entered, disposed.promise);
    tracker.close();
    tracker.close();
    assert.equal(await tracker.init(), false);
    assert.equal(await tracker.detect(input, 300), null);
    assert.deepEqual(events, ['entered']);
    assert.equal(frameCloses, 0);
    if (fails) release.reject(new Error('late fake inference rejection'));
    else release.resolve({ get landmarks() { lateReads++; return good().landmarks; }, handedness: good().handedness });
    // Keep T08 active: it would publish a branded late carrier if the adapter returned one.
    assert.strictEqual(await disposed.promise, frame);
    assert.deepEqual(events, ['entered', 'provider-settling', 'task-close', 'no-result', 'scheduler-dispose']);
    assert.deepEqual([frameCloses, lateReads, publications.length, errors.length], [1, 0, 0, 0]);
    // Detector cleanup is detached; disposal did not have to await its result.
    cleanup.reject(new Error('late fake cleanup rejection'));
    await turn();
    assert.equal(catchReads, 0);
    tracker.close();
    scheduler.dispose();
    assert.equal(frameCloses, 1);
  }
});
