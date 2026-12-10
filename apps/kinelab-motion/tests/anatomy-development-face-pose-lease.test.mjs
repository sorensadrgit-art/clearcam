import test from 'node:test';
import assert from 'node:assert/strict';
import { createFaceTracker } from '../src/anatomy/face-tracker.mjs';
import { createObservation, isCurrentObservation } from '../src/anatomy/observation.mjs';
import { createFacePoseLease } from '../src/anatomy/dev-face-pose-lease.mjs';

const FILESET = Object.freeze({ wasmLoaderPath: 'unused-loader', wasmBinaryPath: 'unused-binary' });
const MATRIX = [0, -2, 9, 3.25, 8, 5, -3, 12, -7, 14, 1, 0.5, 13, -1, 6, 4];
const SESSION = 7;
const TIME = 180.25;
const FRAME_ID = 4;
const STOCK = Object.freeze({
  landmarks: Object.freeze([{ x: 0.3, y: 0.5, z: -0.07 }]),
  worldLandmarks: Object.freeze([{ x: 3, y: 1, z: -1 }]),
});
const STAMP = Object.freeze({
  sessionToken: SESSION, frameId: FRAME_ID, timeMs: TIME, poseGeneration: 0,
  sourceWidth: 640, sourceHeight: 480, width: 360, height: 270,
});
const IDENTITY = Object.freeze({ sessionToken: SESSION, frameId: FRAME_ID });

function authored() {
  const points = Array.from({ length: 478 }, (_, i) => ({ x: i / 480, y: i / 960, z: -i / 865 }));
  return {
    faceLandmarks: [points],
    facialTransformationMatrixes: [{ rows: 4, columns: 4, data: [...MATRIX] }],
    faceBlendshapes: [{ categories: [{ categoryName: 'jawOpen', score: 0.375 }] }],
  };
}

function runtime(createFromOptions) {
  return { load: () => ({ module: { FaceLandmarker: { createFromOptions } }, fileset: FILESET }) };
}

async function readyTracker(t, detectForVideo) {
  const tracker = createFaceTracker(runtime(() => ({ detectForVideo, close() {} })), {
    modelAssetBuffer: new Uint8Array([1, 4, 9]),
  });
  t.after(() => tracker.close());
  assert.equal(await tracker.init(), true);
  return tracker;
}

function countingTracker() {
  const calls = [];
  return {
    calls,
    detect(input, timestampMs) {
      calls.push({ input, timestampMs });
      return Promise.resolve(createObservation({
        source: 'face', sessionToken: SESSION, frameId: FRAME_ID, timeMs: TIME,
        width: 640, height: 480, quality: 'good',
        landmarks: { image: [{ x: 0, y: 0, z: 0 }] },
      }));
    },
  };
}

function brokerWith(lease) {
  const calls = [];
  return {
    calls,
    detectForVideo(video, timeMs, identity) {
      calls.push({ video, timeMs, identity });
      return { result: STOCK, lease };
    },
  };
}

test('a matching Pose B1 lease publishes a face observation from the leased frame', async t => {
  const video = { id: 'request-a' };
  const frame = Object.freeze({ owned: true });
  const seen = [];
  const tracker = await readyTracker(t, (source, timeMs) => {
    seen.push({ source, timeMs });
    return authored();
  });
  const broker = brokerWith({ frame, stamp: STAMP });
  const adapter = createFacePoseLease({ broker, tracker });
  const out = await adapter.detectForVideo(video, TIME, IDENTITY);
  assert.equal(broker.calls.length, 1);
  assert.equal(broker.calls[0].video, video);
  assert.deepEqual(seen, [{ source: frame, timeMs: TIME }]);
  assert.equal(out.result, STOCK);
  assert.equal(out.observation.source, 'face');
  assert.equal(out.observation.sessionToken, SESSION);
  assert.equal(out.observation.frameId, FRAME_ID);
  assert.equal(out.observation.timeMs, TIME);
  assert.equal(out.observation.quality, 'good');
  assert.equal(out.observation.width, 640);
  assert.equal(out.observation.height, 480);
  assert.ok(isCurrentObservation(out.observation, { sessionToken: SESSION, nowMs: TIME }));
});

test('substituted video mismatch is silent, leaves stock inference unchanged, and does not throw', async () => {
  const requestA = { id: 'video-a' };
  const substitutedB = { id: 'video-b' };
  const tracker = countingTracker();
  const broker = {
    calls: [],
    detectForVideo(video, timeMs, identity) {
      this.calls.push({ video, timeMs, identity });
      // Pose B1 denies a lease when the drawn source is not the requested video.
      return { result: STOCK, lease: video === requestA ? { frame: { owned: true }, stamp: STAMP } : null };
    },
  };
  const adapter = createFacePoseLease({ broker, tracker });
  const out = await adapter.detectForVideo(substitutedB, TIME, IDENTITY);
  assert.equal(out.observation, null);
  assert.equal(out.result, STOCK);
  assert.equal(tracker.calls.length, 0);
  assert.equal(broker.calls.length, 1);
  assert.equal(broker.calls[0].video, substitutedB);
});

test('replaced capture-owner track mismatch is silent, leaves stock inference unchanged, and does not throw', async () => {
  const video = { id: 'same-handle' };
  const oldTrack = { kind: 'video', readyState: 'live', id: 'epoch-1' };
  const newTrack = { kind: 'video', readyState: 'live', id: 'epoch-2' };
  video.track = oldTrack;
  const tracker = countingTracker();
  const broker = {
    calls: [],
    detectForVideo(source, timeMs, identity) {
      this.calls.push({ source, timeMs, identity, track: source.track });
      return {
        result: STOCK,
        lease: source.track === oldTrack ? { frame: { owned: true }, stamp: STAMP } : null,
      };
    },
  };
  const adapter = createFacePoseLease({ broker, tracker });
  video.track = newTrack;
  const out = await adapter.detectForVideo(video, TIME, IDENTITY);
  assert.equal(out.observation, null);
  assert.equal(out.result, STOCK);
  assert.equal(tracker.calls.length, 0);
  assert.equal(broker.calls[0].track, newTrack);
});

test('same-stamp face loss stays loss when the Pose B1 lease matches', async t => {
  const video = { id: 'request-a' };
  const frame = Object.freeze({ owned: true });
  const tracker = await readyTracker(t, () => ({
    faceLandmarks: [], facialTransformationMatrixes: [], faceBlendshapes: [],
  }));
  const broker = brokerWith({ frame, stamp: STAMP });
  const adapter = createFacePoseLease({ broker, tracker });
  const out = await adapter.detectForVideo(video, TIME, IDENTITY);
  assert.equal(out.result, STOCK);
  assert.equal(out.observation.quality, 'lost');
  assert.equal(out.observation.source, 'face');
  assert.equal(out.observation.sessionToken, SESSION);
  assert.equal(out.observation.frameId, FRAME_ID);
  assert.equal(out.observation.timeMs, TIME);
  assert.deepEqual(out.observation.landmarks, { image: [], world: null });
  assert.ok(isCurrentObservation(out.observation, { sessionToken: SESSION, nowMs: TIME }));
  assert.equal(tracker.poseFor(out.observation), null);
});
