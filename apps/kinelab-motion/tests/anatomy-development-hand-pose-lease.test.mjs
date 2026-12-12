import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandTracker } from '../src/anatomy/hand-tracker.mjs';
import { createObservation, isCurrentObservation } from '../src/anatomy/observation.mjs';
import { createHandPoseLease } from '../src/anatomy/dev-hand-pose-lease.mjs';
import { LANDMARKS } from '../src/biomechanics/landmark-indices.mjs';

const FILESET = Object.freeze({});
const SESSION = 7;
const TIME = 180.25;
const FRAME_ID = 4;
const IDENTITY = Object.freeze({ sessionToken: SESSION, frameId: FRAME_ID });
const STAMP = Object.freeze({
  sessionToken: SESSION, frameId: FRAME_ID, timeMs: TIME, poseGeneration: 0,
  sourceWidth: 640, sourceHeight: 480, width: 360, height: 270,
});

function bodyImage(leftX = 0.25, rightX = 0.75) {
  const image = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 0.9 }));
  image[LANDMARKS.LEFT_WRIST] = { x: leftX, y: 0.5, z: 0, visibility: 0.9 };
  image[LANDMARKS.RIGHT_WRIST] = { x: rightX, y: 0.5, z: 0, visibility: 0.9 };
  return image;
}

const STOCK = Object.freeze({
  landmarks: Object.freeze(bodyImage()),
  worldLandmarks: Object.freeze(bodyImage()),
});

function handPoints(wristX) {
  return Array.from({ length: 21 }, (_, i) => ({
    x: wristX, y: i === 0 ? 0.5 : 0.25, z: -0.1, visibility: 0.8, presence: 0.9,
  }));
}

function handPacket(...rows) {
  return {
    landmarks: rows.map(([image]) => image),
    handedness: rows.map(([, categoryName, score]) => [{ categoryName, score }]),
  };
}

function runtime(createFromOptions) {
  return { load: () => ({ module: { HandLandmarker: { createFromOptions } }, fileset: FILESET }) };
}

async function readyTracker(t, detectForVideo) {
  const tracker = createHandTracker(runtime(() => ({ detectForVideo, close() {} })), {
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
        source: 'hand', sessionToken: SESSION, frameId: FRAME_ID, timeMs: TIME,
        width: 640, height: 480, quality: 'good',
        landmarks: { image: handPoints(0.27) },
      }));
    },
  };
}

function countingAssociate() {
  const calls = [];
  function associate(hand, body, previous) {
    calls.push({ hand, body, previous });
    return null;
  }
  associate.calls = calls;
  return associate;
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

test('a matching Pose B1 lease publishes a hand observation and associates it', async t => {
  const video = { id: 'request-a' };
  const frame = Object.freeze({ owned: true });
  const seen = [];
  const tracker = await readyTracker(t, (source, timeMs) => {
    seen.push({ source, timeMs });
    return handPacket([handPoints(0.27), 'Left', 0.9]);
  });
  const broker = brokerWith({ frame, stamp: STAMP });
  const adapter = createHandPoseLease({ broker, tracker });
  const out = await adapter.detectForVideo(video, TIME, IDENTITY);
  assert.equal(broker.calls.length, 1);
  assert.equal(broker.calls[0].video, video);
  assert.deepEqual(seen, [{ source: frame, timeMs: TIME }]);
  assert.equal(out.result, STOCK);
  assert.equal(out.observation.source, 'hand');
  assert.equal(out.observation.sessionToken, SESSION);
  assert.equal(out.observation.frameId, FRAME_ID);
  assert.equal(out.observation.timeMs, TIME);
  assert.equal(out.observation.quality, 'good');
  assert.equal(out.observation.width, 640);
  assert.equal(out.observation.height, 480);
  assert.ok(isCurrentObservation(out.observation, { sessionToken: SESSION, nowMs: TIME }));
  const batch = tracker.handsFor(out.observation);
  assert.equal(batch.length, 1);
  assert.equal(batch[0].handedness, 'left');
  assert.equal(out.association.left.side, 'left');
  assert.equal(out.association.left.observation, batch[0].observation);
  assert.equal(out.association.right, null);
});

test('substituted video mismatch is silent, leaves stock inference unchanged, and does not throw', async () => {
  const requestA = { id: 'video-a' };
  const substitutedB = { id: 'video-b' };
  const tracker = countingTracker();
  const associate = countingAssociate();
  const broker = {
    calls: [],
    detectForVideo(video, timeMs, identity) {
      this.calls.push({ video, timeMs, identity });
      return { result: STOCK, lease: video === requestA ? { frame: { owned: true }, stamp: STAMP } : null };
    },
  };
  const adapter = createHandPoseLease({ broker, tracker, associate });
  const out = await adapter.detectForVideo(substitutedB, TIME, IDENTITY);
  assert.equal(out.observation, null);
  assert.equal(out.association, null);
  assert.equal(out.result, STOCK);
  assert.equal(tracker.calls.length, 0);
  assert.equal(associate.calls.length, 0);
  assert.equal(broker.calls.length, 1);
  assert.equal(broker.calls[0].video, substitutedB);
});

test('replaced capture-owner track mismatch is silent, leaves stock inference unchanged, and does not throw', async () => {
  const video = { id: 'same-handle' };
  const oldTrack = { kind: 'video', readyState: 'live', id: 'epoch-1' };
  const newTrack = { kind: 'video', readyState: 'live', id: 'epoch-2' };
  video.track = oldTrack;
  const tracker = countingTracker();
  const associate = countingAssociate();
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
  const adapter = createHandPoseLease({ broker, tracker, associate });
  video.track = newTrack;
  const out = await adapter.detectForVideo(video, TIME, IDENTITY);
  assert.equal(out.observation, null);
  assert.equal(out.association, null);
  assert.equal(out.result, STOCK);
  assert.equal(tracker.calls.length, 0);
  assert.equal(associate.calls.length, 0);
  assert.equal(broker.calls[0].track, newTrack);
});

test('ambiguous two-hand association and same-stamp loss stay closed', async t => {
  const video = { id: 'request-a' };
  const frame = Object.freeze({ owned: true });
  const tracker = await readyTracker(t, (source, timeMs) => {
    if (timeMs === TIME) {
      return handPacket(
        [handPoints(0.25), 'Left', 0.9],
        [handPoints(0.32), 'Left', 0.99],
      );
    }
    return { landmarks: [], handedness: [] };
  });
  const broker = {
    detectForVideo(_video, timeMs) {
      const stamp = timeMs === TIME
        ? STAMP
        : Object.freeze({ ...STAMP, frameId: FRAME_ID + 1, timeMs });
      return { result: STOCK, lease: { frame, stamp } };
    },
  };
  const adapter = createHandPoseLease({ broker, tracker });

  const ambiguous = await adapter.detectForVideo(video, TIME, IDENTITY);
  assert.equal(ambiguous.result, STOCK);
  assert.equal(ambiguous.observation.source, 'hand');
  assert.equal(ambiguous.observation.quality, 'good');
  assert.equal(tracker.handsFor(ambiguous.observation).length, 2);
  assert.equal(ambiguous.association.left, null);
  assert.equal(ambiguous.association.right, null);

  const lost = await adapter.detectForVideo(video, TIME + 10, {
    sessionToken: SESSION, frameId: FRAME_ID + 1,
  });
  assert.equal(lost.result, STOCK);
  assert.equal(lost.observation.quality, 'lost');
  assert.equal(lost.observation.source, 'hand');
  assert.equal(lost.observation.sessionToken, SESSION);
  assert.equal(lost.observation.frameId, FRAME_ID + 1);
  assert.equal(lost.observation.timeMs, TIME + 10);
  assert.deepEqual(lost.observation.landmarks, { image: [], world: null });
  assert.ok(isCurrentObservation(lost.observation, { sessionToken: SESSION, nowMs: TIME + 10 }));
  assert.deepEqual(tracker.handsFor(lost.observation), []);
  assert.equal(lost.association, null);
});
