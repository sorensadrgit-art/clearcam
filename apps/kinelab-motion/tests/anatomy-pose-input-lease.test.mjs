import test from 'node:test';
import assert from 'node:assert/strict';
import { MediaPipeRunner } from '../src/tracking/mediapipe-runner.mjs';
import { createScheduler } from '../src/anatomy/inference-scheduler.mjs';
import { createObservation } from '../src/anatomy/observation.mjs';
import { createPoseInputBroker, disposePoseInputFrame } from '../src/anatomy/pose-input-broker.mjs';

const SESSION = 41;
const stamp = (frameId, sessionToken = SESSION) => ({ sessionToken, frameId });
const landmarks = [{ x: 0.6, y: 0.4, z: 0 }];
const worldLandmarks = [{ x: 1, y: 2, z: 3 }];

function fixture(t, inferencePreset = 'speed') {
  const allocations = [], draws = [], reads = [], calls = [];
  const flags = {};
  class Video {
    constructor(videoWidth = 640, videoHeight = 480, value = 29) {
      Object.assign(this, { videoWidth, videoHeight, value, readyState: 2 });
    }
  }
  class Context {
    constructor(canvas) { this.canvas = canvas; }
    isContextLost() { return flags.contextLost === true && this.canvas === allocations[0]; }
    getContextAttributes() { return { colorSpace: 'srgb', colorType: 'unorm8' }; }
    drawImage(source, x, y, width, height) {
      draws.push({ source, target: this.canvas, x, y, width, height });
      if (flags.drawThrows) throw flags.drawThrows;
      this.canvas.value = source.value;
    }
    getImageData(x, y, width, height) {
      reads.push(this.canvas);
      if (flags.readThrows) throw flags.readThrows;
      assert.deepEqual([x, y, width, height], [0, 0, this.canvas.width, this.canvas.height]);
      const data = new Uint8ClampedArray(width * height * 4).fill(this.canvas.value);
      for (let i = 3; i < data.length; i += 4) data[i] = flags.alpha ?? 255;
      return { width, height, colorSpace: 'srgb', data };
    }
    putImageData({ data }, x, y) {
      assert.deepEqual([x, y], [0, 0]);
      this.canvas.value = data[0] ^ (flags.lossyCopy ? 1 : 0);
    }
  }
  class Canvas {
    #width = 300;
    #height = 150;
    get width() { return this.#width; }
    set width(value) { this.#width = value; this.value = 0; }
    get height() { return this.#height; }
    set height(value) { this.#height = value; this.value = 0; }
    isConnected = false;
    value = 0;
    ctx = new Context(this);
    ownerDocument = document;
    getContext(type) { assert.equal(type, '2d'); return this.ctx; }
  }
  t.mock.method(globalThis, 'setTimeout', () => assert.fail('an exact input lease must not start a timer'));
  // Only the browser Canvas/video API and actual SDK invocation are doubled.
  const globals = { HTMLVideoElement: Video, HTMLCanvasElement: Canvas, CanvasRenderingContext2D: Context,
    document: { createElement(tag) {
      assert.equal(tag, 'canvas');
      if (flags.alias) return allocations[0];
      const canvas = new Canvas();
      allocations.push(canvas);
      return canvas;
    } },
  };
  for (const [key, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    t.after(() => original ? Object.defineProperty(globalThis, key, original) : delete globalThis[key]);
  }
  const runner = new MediaPipeRunner({ inferencePreset });
  runner.landmarker = {
    detectForVideo(source, timeMs) {
      calls.push({ source, timeMs, value: source.value, argc: arguments.length });
      if (flags.sdk) return flags.sdk();
      return { landmarks: [landmarks], worldLandmarks: [worldLandmarks] };
    },
    close() {},
  };
  const broker = createPoseInputBroker({ runner, sessionToken: SESSION });
  const request = (video = new Video(), timeMs = 12.75, frameId = 1, sessionToken = SESSION) =>
    broker.detectForVideo(video, timeMs, stamp(frameId, sessionToken));
  return { runner, broker, request, Video, allocations, draws, reads, calls, flags };
}

test('the lease carries the successful stock scaled pixels and exact capture stamp', t => {
  const { runner, broker, request, allocations, draws, reads, calls } = fixture(t);
  const identity = stamp(7);
  broker.setReady(true);
  const { result, lease } = broker.detectForVideo(new HTMLVideoElement(), 12.75, identity);
  assert.ok(lease, 'expected a same-call lease of the actual scaled Pose input');
  identity.frameId = 99;
  assert.deepEqual(lease.stamp, { sessionToken: SESSION, frameId: 7, timeMs: 12.75, poseGeneration: 0,
    sourceWidth: 640, sourceHeight: 480, width: 360, height: 270 });
  assert.ok(Object.isFrozen(lease.stamp));
  assert.notEqual(lease.frame, calls[0].source);
  assert.equal(lease.frame.value, 29);
  assert.equal(calls[0].value, 29);
  assert.equal(calls[0].timeMs, 12.75);
  assert.equal(calls[0].argc, 2);
  assert.equal(draws.length, 1, 'only the stock draw reads video');
  assert.equal(allocations.length, 2, 'one stock canvas and one owned copy');
  assert.equal(calls.length, 1);
  assert.equal(result.landmarks, landmarks);
  assert.equal(result.worldLandmarks, worldLandmarks);
  assert.deepEqual(Object.keys(result), ['landmarks', 'worldLandmarks']);
  assert.equal(reads[0], runner.offscreenCanvas);
  assert.equal(request(undefined, 13.75, 7).lease, null, 'a new time does not authorize a repeated ID');
  assert.equal(request(undefined, 12.75, 8).lease, null, 'a new ID does not authorize a repeated time');
  assert.equal(allocations.length, 2);
  disposePoseInputFrame(runner.offscreenCanvas);
  assert.equal(runner.offscreenCanvas.width, 360, 'the disposer does not touch stock pixels');
  disposePoseInputFrame(lease.frame);
  disposePoseInputFrame(lease.frame);
  assert.deepEqual([lease.frame.width, lease.frame.height], [0, 0]);
});

test('the stock call and unready/revoked requests perform no optional canvas work', t => {
  const { runner, broker, request, Video, calls, reads, allocations } = fixture(t);
  const video = new Video();
  let readinessReads = 0;
  Object.defineProperty(video, 'readyState', { get() { readinessReads++; return 2; } });
  const stock = runner.detectForVideo(video, 10);
  assert.equal(request(video, 11, 1).lease, null);
  broker.setReady(true);
  broker.setReady(false);
  assert.equal(request(video, 12, 2).lease, null);
  const counterfeit = { get claim() { assert.fail('read an unbranded opt-in'); } };
  const forged = runner.detectForVideo(video, 13, counterfeit);
  assert.deepEqual(stock, { landmarks, worldLandmarks });
  assert.deepEqual(forged, stock);
  assert.deepEqual(calls.map(x => [x.source, x.timeMs, x.argc]), [10, 11, 12, 13].map(ms => [allocations[0], ms, 2]));
  assert.equal(allocations.length, 1);
  assert.equal(readinessReads, 0);
  assert.deepEqual(reads, []);
  broker.setReady(true);
  runner.landmarker = null;
  assert.deepEqual(request(video, 14, 3), { result: { landmarks: null, worldLandmarks: null }, lease: null });
  assert.equal(calls.length, 4);
});

test('direct, adaptive-direct, headless and scaled-draw failure retain stock sources and deny leases', t => {
  const { runner, broker, request, Video, flags, calls, reads, draws, allocations } = fixture(t, 'direct');
  const video = new Video();
  broker.setReady(true);
  assert.equal(request(video, 11, 1).lease, null);
  runner.setInferencePreset('adaptive');
  runner.setSubjectExtent(0.2);
  assert.equal(request(video, 12, 2).lease, null);
  runner.setInferencePreset('speed');
  flags.drawThrows = new Error('unavailable pixels');
  assert.equal(request(video, 13, 3).lease, null);
  const doc = globalThis.document;
  try {
    delete globalThis.document;
    assert.equal(request(video, 14, 4).lease, null);
  } finally { globalThis.document = doc; }
  assert.deepEqual(calls.map(call => call.source), [video, video, video, video]);
  assert.equal(draws.length, 1);
  assert.equal(allocations.length, 1);
  assert.deepEqual(reads, []);
});

test('unsupported readback, an aliased target, and non-exact writeback fail closed', t => {
  const { runner, broker, request, Video, flags, calls, allocations } = fixture(t);
  broker.setReady(true);
  flags.readThrows = new Error('unavailable normalized readback');
  assert.equal(request(new Video(), 11, 1).lease, null);
  delete flags.readThrows;
  flags.alias = true;
  assert.equal(request(new Video(), 12, 2).lease, null);
  assert.equal(runner.offscreenCanvas.width, 360, 'alias denial cannot resize or dispose the stock canvas');
  delete flags.alias;
  flags.lossyCopy = true;
  assert.equal(request(new Video(), 13, 3).lease, null);
  assert.deepEqual([allocations.at(-1).width, allocations.at(-1).height], [0, 0]);
  assert.deepEqual(calls.map(call => call.value), [29, 29, 29]);
  delete flags.lossyCopy;
  const { lease } = request(new Video(), 14, 4);
  assert.ok(lease, 'a failed claim does not latch the next valid frame off');
  disposePoseInputFrame(lease.frame);
});

test('invalid identity, dimensions, pose/video readiness and oversize cannot trigger a copy', t => {
  const { runner, broker, request, Video, flags, calls, draws, reads, allocations } = fixture(t, 'high');
  broker.setReady(true);
  assert.equal(request(new Video(), 10, 1, SESSION - 1).lease, null);
  assert.equal(request(new Video(), 11, -1).lease, null);
  assert.equal(request(new Video(), NaN, 3).lease, null);
  // An accessor is not an immutable frame stamp and must not run.
  const bad = { sessionToken: SESSION, get frameId() { assert.fail('read optional stamp accessor'); } };
  assert.equal(broker.detectForVideo(new Video(), 13, bad).lease, null);
  assert.equal(request(new Video(0, 480), 14, 4).lease, null); // stock still uses its default width
  const noFrameYet = new Video(); noFrameYet.readyState = 1;
  assert.equal(request(noFrameYet, 15, 5).lease, null);
  assert.equal(request(new Video(500, 1200), 16, 6).lease, null); // exceeds pixel area, not edge cap
  assert.equal(request(new Video(500, 1800), 17, 7).lease, null); // exceeds edge cap
  runner.isInitializing = true;
  assert.equal(request(new Video(), 18, 8).lease, null);
  runner.isInitializing = false;
  flags.contextLost = true;
  assert.equal(request(new Video(), 19, 9).lease, null);
  assert.equal(calls.length, 10);
  assert.equal(draws.length, 10, 'stock scaling is not narrowed by optional eligibility');
  assert.equal(allocations.length, 1);
  assert.deepEqual(reads, []);
});

test('an SDK exception is unchanged and retires the unpublished snapshot', t => {
  const { broker, request, flags, allocations, calls } = fixture(t);
  broker.setReady(true);
  const failed = new Error('Pose failed');
  flags.sdk = () => { throw failed; };
  assert.throws(() => request(), error => error === failed);
  assert.equal(calls.length, 1);
  assert.equal(allocations.length, 2, 'the pre-SDK copy was not published');
  assert.deepEqual([allocations[1].width, allocations[1].height], [0, 0]);
});

test('non-opaque input is unprovable even if normalized bytes appear to round-trip', t => {
  const { broker, request, flags, allocations, calls } = fixture(t);
  broker.setReady(true);
  flags.alpha = 128;
  assert.equal(request().lease, null);
  assert.equal(allocations.length, 1);
  assert.equal(calls[0].value, 29, 'stock still receives the scaled input');
});

test('observable SDK mutation of the scaled source invalidates the lease', t => {
  const { runner, broker, request, flags, allocations } = fixture(t);
  broker.setReady(true);
  flags.sdk = () => {
    runner.offscreenCanvas.value = 73;
    return { landmarks: [], worldLandmarks: [] };
  };
  assert.equal(request().lease, null);
  assert.deepEqual([allocations[1].width, allocations[1].height], [0, 0]);
  assert.equal(runner.offscreenCanvas.value, 73, 'optional processing cannot repair or replace the stock source');
});

test('a non-synchronous or malformed SDK completion does not certify a snapshot', t => {
  const { broker, request, flags, allocations } = fixture(t);
  broker.setReady(true);
  for (const [i, raw] of [Promise.resolve({ landmarks: [], worldLandmarks: [] }), {}, { landmarks: [], worldLandmarks: [],
    get then() { assert.fail('probed completion accessor'); } }].entries()) {
    flags.sdk = () => raw;
    assert.deepEqual(request(undefined, 13 + i, i + 1), { result: { landmarks: null, worldLandmarks: null }, lease: null });
    assert.deepEqual([allocations.at(-1).width, allocations.at(-1).height], [0, 0]);
  }
  flags.sdk = () => ({ landmarks: [], worldLandmarks: [] });
  const { lease } = request(undefined, 16, 4);
  assert.ok(lease, 'successful input does not imply that Pose found a subject');
  disposePoseInputFrame(lease.frame);
});

test('reentrant calls cannot claim the shared canvas for either inference', t => {
  const { runner, broker, request, Video, flags, allocations, calls } = fixture(t);
  broker.setReady(true);
  flags.sdk = () => {
    delete flags.sdk;
    const nested = request(new Video(640, 480, 71), 13, 2);
    assert.equal(nested.lease, null);
    return { landmarks: [landmarks], worldLandmarks: [worldLandmarks] };
  };
  assert.equal(request().lease, null);
  assert.deepEqual(calls.map(call => call.value), [29, 71]);
  assert.deepEqual([allocations[1].width, allocations[1].height], [0, 0]);

  flags.sdk = () => {
    delete flags.sdk;
    assert.equal(request(new Video(), 15, 3).lease, null, 'nested opt-in from an ordinary call is still reentry');
    return { landmarks: [], worldLandmarks: [] };
  };
  runner.detectForVideo(new Video(), 14);
  assert.equal(allocations.length, 2, 'reentry cannot allocate a second copy');
});

test('a nested two-argument stock call invalidates an outer opt-in', t => {
  const { runner, broker, request, Video, flags, calls, allocations } = fixture(t);
  broker.setReady(true);
  flags.sdk = () => {
    delete flags.sdk;
    runner.detectForVideo(new Video(640, 480, 88), 13);
    return { landmarks: [], worldLandmarks: [] };
  };
  assert.equal(request().lease, null);
  assert.deepEqual(calls.map(call => call.value), [29, 88]);
  assert.deepEqual([allocations[1].width, allocations[1].height], [0, 0]);
});

test('runner generation change and optional retirement prevent an in-flight handoff', t => {
  const { runner, broker, request, flags, calls, allocations, Video } = fixture(t);
  broker.setReady(true);
  const task = runner.landmarker;
  flags.sdk = () => {
    runner.close();
    return { landmarks: [landmarks], worldLandmarks: [worldLandmarks] };
  };
  assert.equal(request().lease, null);
  assert.deepEqual([allocations[1].width, allocations[1].height], [0, 0]);
  runner.landmarker = task;
  delete flags.sdk;
  assert.equal(request(undefined, 13, 2).lease, null, 'the old broker cannot follow a new Pose generation');
  const next = createPoseInputBroker({ runner, sessionToken: SESSION + 1 });
  next.setReady(true);
  flags.sdk = () => {
    next.close();
    return { landmarks: [landmarks], worldLandmarks: [worldLandmarks] };
  };
  assert.equal(next.detectForVideo(new Video(), 14, stamp(1, SESSION + 1)).lease, null);
  assert.deepEqual([allocations.at(-1).width, allocations.at(-1).height], [0, 0]);
  next.setReady(true);
  delete flags.sdk;
  assert.equal(next.detectForVideo(new Video(), 15, stamp(2, SESSION + 1)).lease, null);
  assert.equal(calls.length, 4, 'only the capture capability retires');
});

test('owned snapshots survive stock reuse/resize and transfer to scheduler disposal', async t => {
  const { runner, broker, request, Video, calls } = fixture(t);
  broker.setReady(true);
  let now = 100;
  const ran = [], released = [];
  const started = Promise.withResolvers();
  const finish = Promise.withResolvers();
  const drained = Promise.withResolvers();
  const scheduler = createScheduler({ clock: () => now,
    run(source, { frame, body }) {
      ran.push([source, body.frameId, frame.value]);
      started.resolve(frame);
      return finish.promise;
    },
    disposeFrame(frame) {
      released.push(frame);
      disposePoseInputFrame(frame);
      if (released.length === 3) drained.resolve();
    },
  });
  function offer({ result, lease }) {
    assert.ok(lease);
    const { frame, stamp: meta } = lease;
    const body = createObservation({ ...meta, width: meta.sourceWidth, height: meta.sourceHeight,
      source: 'body', quality: 'good', landmarks: { image: result.landmarks, world: result.worldLandmarks } });
    assert.equal(scheduler.offer({ body, frame }), true);
    return frame;
  }
  scheduler.reset(SESSION);
  scheduler.tick({ face: true });
  const one = offer(request(new Video(640, 480, 19), now, 1));
  runner.detectForVideo(new Video(640, 480, 21), ++now);
  assert.equal(calls[1].source, calls[0].source);
  assert.equal(one.value, 19);
  runner.setInferencePreset('balanced');
  const next = request(new Video(640, 480, 43), ++now, 2);
  assert.deepEqual([one.width, one.height, one.value], [360, 270, 19]);
  assert.deepEqual([next.lease.frame.width, next.lease.frame.height], [480, 360]);
  const two = offer(next);
  assert.deepEqual(released, [one]);
  assert.equal(one.width, 0);
  scheduler.tick({ face: true });
  assert.equal(await started.promise, two);
  assert.deepEqual(ran, [['face', 2, 43]]);
  const three = offer(request(new Video(), ++now, 3));
  broker.close();
  scheduler.reset(SESSION + 1);
  scheduler.dispose();
  runner.close();
  assert.deepEqual(released, [one, three]);
  assert.equal(three.width, 0, 'pending pixels do not survive Stop/reset');
  assert.equal(runner.offscreenCanvas, null);
  assert.deepEqual([two.width, two.height, two.value], [480, 360, 43], 'Stop cannot destroy a live scheduler borrow');
  finish.resolve();
  await drained.promise;
  assert.deepEqual(released, [one, three, two]);
  assert.equal(two.width, 0, 'the last pixels retire when the borrower settles');
});

test('a substituted draw video cannot inherit the requested capture stamp', t => {
  const { runner, broker, request, Video, draws, calls, reads } = fixture(t);
  const a = new Video(640, 480, 24);
  const b = new Video(640, 480, 91);
  const stockScale = runner._getScaledSource;
  runner._getScaledSource = function (video) {
    assert.equal(video, a);
    return stockScale.call(this, b);
  };
  broker.setReady(true);
  const { lease, result } = request(a, 3.25, 3);
  assert.equal(lease, null);
  assert.equal(draws[0].source, b);
  assert.equal(calls[0].value, 91);
  assert.equal(calls[0].argc, 2);
  assert.equal(result.landmarks, landmarks);
  assert.deepEqual(reads, [], 'source mismatch is rejected before readback');
});

test('a live track without a trusted capture owner fails closed', t => {
  const { broker, request, Video, calls, reads } = fixture(t);
  const video = new Video(640, 480, 24);
  const track = { kind: 'video', readyState: 'live' };
  video.srcObject = { getVideoTracks: () => [track] };
  broker.setReady(true);
  const { lease, result } = request(video, 3, 1);
  assert.equal(lease, null);
  assert.equal(calls[0].value, 24);
  assert.equal(calls[0].argc, 2);
  assert.equal(result.landmarks, landmarks);
  assert.deepEqual(reads, [], 'untrusted tracks are rejected before readback');
});

test('a capture-owner epoch binds the live track and denies replacement', t => {
  const { runner, Video, calls, reads } = fixture(t);
  const video = new Video(640, 480, 24);
  const oldTrack = { kind: 'video', readyState: 'live' };
  const newTrack = { kind: 'video', readyState: 'live' };
  const stream = { getVideoTracks: () => [oldTrack] };
  video.srcObject = stream;
  const broker = createPoseInputBroker({
    runner, sessionToken: SESSION,
    captureOwner: Object.freeze({ video, stream, track: oldTrack, epoch: 1 }),
  });
  broker.setReady(true);
  const first = broker.detectForVideo(video, 3, stamp(1));
  assert.ok(first.lease, 'the trusted owner may lease the current track');
  t.after(() => disposePoseInputFrame(first.lease.frame));
  const admittedReads = reads.length;
  assert.ok(admittedReads > 0);
  stream.getVideoTracks = () => [newTrack];
  video.value = 91;
  const second = broker.detectForVideo(video, 4, stamp(2));
  assert.equal(second.lease, null, 'a replacement track cannot inherit the capture token');
  assert.equal(second.result.landmarks, landmarks);
  assert.equal(calls[1].value, 91);
  assert.equal(calls[1].argc, 2);
  assert.equal(reads.length, admittedReads, 'track mismatch is rejected before readback');
  const otherStream = { getVideoTracks: () => [oldTrack] };
  stream.getVideoTracks = () => [oldTrack];
  video.srcObject = otherStream;
  video.value = 24;
  const third = broker.detectForVideo(video, 5, stamp(3));
  assert.equal(third.lease, null, 'a replacement stream cannot inherit the capture token');
  assert.equal(calls[2].argc, 2);
  assert.equal(reads.length, admittedReads);
});

test('replacing the capture track during Pose denies the unpublished lease', t => {
  const { runner, Video, flags, allocations, calls } = fixture(t);
  const video = new Video();
  const track = { kind: 'video', readyState: 'live' };
  const next = { kind: 'video', readyState: 'live' };
  const stream = { getVideoTracks: () => [track] };
  video.srcObject = stream;
  const broker = createPoseInputBroker({
    runner, sessionToken: SESSION,
    captureOwner: Object.freeze({ video, stream, track, epoch: 1 }),
  });
  broker.setReady(true);
  flags.sdk = () => {
    stream.getVideoTracks = () => [next];
    return { landmarks: [landmarks], worldLandmarks: [worldLandmarks] };
  };
  assert.equal(broker.detectForVideo(video, 12.75, stamp(1)).lease, null);
  assert.equal(calls[0].argc, 2);
  assert.deepEqual([allocations.at(-1).width, allocations.at(-1).height], [0, 0]);
});

test('extracted landmark fields that are not arrays deny the lease', t => {
  const { broker, request, flags, calls } = fixture(t);
  const malformed = {};
  flags.sdk = () => ({ landmarks: [malformed], worldLandmarks: [42] });
  broker.setReady(true);
  const { lease, result } = request();
  assert.equal(lease, null);
  assert.equal(result.landmarks, malformed);
  assert.equal(result.worldLandmarks, 42);
  assert.equal(calls[0].argc, 2);
});
