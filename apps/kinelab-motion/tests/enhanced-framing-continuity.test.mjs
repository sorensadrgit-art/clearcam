import test from 'node:test';
import assert from 'node:assert/strict';
import { followTransform, subjectBounds } from '../src/tracking/auto-frame.mjs';
import { FramingAssistant } from '../src/tracking/framing-assistant.mjs';
import { PoseContinuity } from '../src/tracking/pose-continuity.mjs';
import { reliable } from '../src/biomechanics/angle-calculations.mjs';
import { SkeletonRenderer } from '../src/overlays/skeleton-renderer.mjs';

// Synthetic, normalized image coordinates. No user session data is embedded here.
function body({ scale = 1, dx = 0, dy = 0 } = {}) {
  const pose = Array.from({ length: 33 }, () => null);
  const positions = {
    0: [.5, .12], 7: [.47, .13], 8: [.53, .13],
    11: [.42, .25], 12: [.58, .25], 13: [.36, .4], 14: [.64, .4],
    15: [.32, .55], 16: [.68, .55], 23: [.44, .52], 24: [.56, .52],
    25: [.44, .7], 26: [.56, .7], 27: [.44, .88], 28: [.56, .88],
    29: [.43, .89], 30: [.57, .89], 31: [.4, .91], 32: [.6, .91],
  };
  for (const [index, [x, y]] of Object.entries(positions)) {
    pose[index] = { x: .5 + (x - .5) * scale + dx, y: .5 + (y - .5) * scale + dy,
      z: 0, visibility: .95, presence: .95 };
  }
  return pose;
}

test('framing regression: partial torso never triggers zoom around missing limbs', () => {
  const pose = body({ scale: .4 });
  for (const i of [13, 14, 15, 16, 25, 26, 27, 28, 29, 30, 31, 32]) pose[i] = null;
  const transform = followTransform(subjectBounds(pose, .55), 16 / 9, 16 / 9, false);
  assert.equal(transform, 'translate(0.00%, 0.00%) scale(1.000)');
});

test('framing regression: even a complete small skeleton cannot magnify above 1.12x', () => {
  const transform = followTransform(subjectBounds(body({ scale: .4 }), .55), 16 / 9, 16 / 9, false);
  assert.ok(Number(transform.match(/scale\(([^)]+)\)/)[1]) <= 1.12);
});

test('framing regression: confident off-frame ankles are missing, not usable body coverage', () => {
  const pose = body();
  for (const i of [27, 28, 29, 30, 31, 32]) pose[i].y = 1.2;
  const result = new FramingAssistant().evaluate(pose, 'squat');
  assert.equal(result.status, 'inadequate');
  assert.ok(result.missingSegments.includes('lowerBody'));
  assert.match(result.guidance, /lower|reposition|tilt/i);
});

test('framing regression: two visible knees cannot substitute for a hip-knee-ankle chain', () => {
  const pose = body();
  for (const i of [27, 28, 29, 30, 31, 32]) pose[i] = null;
  const result = new FramingAssistant().evaluate(pose, 'squat');
  assert.equal(result.status, 'inadequate');
  assert.equal(result.segments.lowerBody, false);
});

test('framing regression: shoulder guidance requires a complete same-side arm', () => {
  const pose = body();
  pose[14] = null; // right elbow
  pose[15] = null; // left wrist: remaining left elbow + right wrist cannot form a chain.
  const result = new FramingAssistant().evaluate(pose, 'shoulder_flexion');
  assert.equal(result.status, 'inadequate');
  assert.ok(result.missingSegments.includes('arms'));
});

test('framing regression: real nose and ear indices inform distance without fixed meters', () => {
  const result = new FramingAssistant().evaluate(body({ scale: .4 }), 'squat');
  assert.equal(result.segments.head, true);
  assert.match(result.guidance, /Move closer/);
  assert.doesNotMatch(result.guidance, /2.{0,2}3 m/);
});

test('framing preserves raised wrists and a wide stance instead of cropping extremities', () => {
  const pose = body();
  pose[15] = { ...pose[15], x: .02, y: .02 };
  pose[16] = { ...pose[16], x: .98, y: .02 };
  pose[31].x = .02;
  pose[32].x = .98;
  const snapshot = structuredClone(pose);
  const bounds = subjectBounds(pose, .55);
  assert.deepEqual([bounds.left, bounds.right, bounds.top], [.02, .98, .02]);
  assert.equal(followTransform(bounds, 16 / 9, 9 / 16, true), 'translate(0.00%, 0.00%) scale(1.000)');
  assert.deepEqual(pose, snapshot, 'display framing never mutates source coordinates');
});

test('framing preserves every observed point across portrait/landscape stages and mirroring', () => {
  for (const videoAspect of [9 / 16, 1, 4 / 3, 16 / 9]) {
    for (const stageAspect of [9 / 16, 1, 16 / 9, 21 / 9]) {
      for (const mirrored of [false, true]) {
        for (const dx of [-.14, 0, .14]) {
          const pose = body({ scale: .65, dx });
          const transform = followTransform(subjectBounds(pose, .55), videoAspect, stageAspect, mirrored);
          const [, tx, ty, zoom] = transform.match(/translate\(([-\d.]+)%, ([-\d.]+)%\) scale\(([-\d.]+)\)/).map(Number);
          assert.ok(zoom >= 1 && zoom <= 1.12);
          const width = Math.min(1, videoAspect / stageAspect);
          const height = Math.min(1, stageAspect / videoAspect);
          for (const point of pose.filter(Boolean)) {
            const x = .5 + width * ((mirrored ? 1 - point.x : point.x) - .5) * zoom + tx / 100;
            const y = .5 + height * (point.y - .5) * zoom + ty / 100;
            assert.ok(x >= 0 && x <= 1 && y >= 0 && y <= 1, `${videoAspect}/${stageAspect}: ${x},${y}`);
          }
        }
      }
    }
  }
});

test('framing permits one complete near-side leg while rejecting mixed-side fragments', () => {
  const assistant = new FramingAssistant();
  const pose = body();
  pose[26] = null; pose[28] = null;
  assert.equal(assistant.evaluate(pose, 'squat', { setupGuidance: false }).status, 'optimal');
  pose[27] = null; pose[28] = body()[28];
  assert.equal(assistant.evaluate(pose, 'squat').segments.lowerBody, false);
});

test('continuity holds only the missing joint and cannot qualify held points as measurements', () => {
  const pose = body();
  const snapshot = structuredClone(pose);
  const cache = new PoseContinuity();
  cache.observe(pose, 0);
  const missing = structuredClone(pose); missing[15] = null;
  cache.observe(missing, 33);
  const sample = cache.sample(40, missing);
  assert.deepEqual(sample.staleIndices, [15]);
  assert.equal(sample.landmarks[15].displayOnly, true);
  assert.equal(sample.landmarks[15].isReliable, false);
  assert.equal(sample.landmarks[15].visibility, 0);
  assert.equal(reliable(sample.landmarks[15]), false);
  assert.equal(sample.landmarks[13].isStale, false);
  assert.deepEqual(pose, snapshot);
});

test('continuity expires by 250ms and null observations never refresh the hold', () => {
  const cache = new PoseContinuity({ holdMs: 10000 });
  cache.observe(body(), 0);
  cache.observe(null, 100);
  cache.observe(null, 245);
  assert.ok(cache.sample(250).hasStale);
  assert.equal(cache.sample(251).landmarks, null);
  cache.observe(null, 300);
  assert.equal(cache.sample(301).landmarks, null);
});

test('continuity caps diagonal predicted displacement and resets velocity at reacquisition', () => {
  const cache = new PoseContinuity();
  const first = [{ x: .4, y: .4, z: 0, visibility: .9 }];
  const second = [{ ...first[0], x: .5, y: .5 }];
  cache.observe(first, 0); cache.observe(second, 33); cache.observe(null, 66);
  const predicted = cache.sample(150).landmarks[0];
  assert.ok(Math.hypot(predicted.x - .5, predicted.y - .5, predicted.z) <= .025000001);
  const reacquired = [{ ...first[0], x: .8, y: .7 }];
  cache.observe(reacquired, 500);
  assert.equal(cache.sample(500).hasStale, false);
  cache.observe(null, 533);
  assert.equal(cache.sample(540).landmarks[0].x, .8);
});

test('continuity rejects self-fed synthetic points and missing-confidence observations', () => {
  const cache = new PoseContinuity();
  cache.observe(body(), 0); cache.observe(null, 33);
  const held = cache.sample(50);
  cache.observe(held.landmarks, 200);
  assert.equal(cache.sample(251).landmarks, null);
  cache.reset();
  cache.observe([{ x: .5, y: .5 }], 0);
  assert.equal(cache.sample(0).landmarks, null);
});

test('continuity resets on backwards source clocks and explicit camera/session reset', () => {
  const cache = new PoseContinuity();
  cache.observe(body(), 200);
  cache.observe(null, 100);
  assert.equal(cache.sample(101).landmarks, null);
  cache.observe(body(), 300);
  assert.equal(cache.sample(299).landmarks, null);
  cache.observe(body(), 400);
  cache.reset();
  assert.equal(cache.sample(410).landmarks, null);
});

test('continuity uses fresh interpolation without mutating it and expires a stopped camera', () => {
  const cache = new PoseContinuity();
  const pose = body(); cache.observe(pose, 0);
  const interpolated = structuredClone(pose); interpolated[15].x += .01;
  const sample = cache.sample(40, interpolated);
  assert.equal(sample.landmarks[15].x, interpolated[15].x);
  assert.equal(interpolated[15].isStale, undefined);
  assert.equal(cache.sample(101, interpolated).hasStale, true);
  assert.equal(cache.sample(251, interpolated).landmarks, null);
});

test('held skeleton links are dashed/translucent and expired held links are not drawn', () => {
  const cache = new PoseContinuity();
  const pose = body(); cache.observe(pose, 0); cache.observe(null, 33);
  const held = cache.sample(50).landmarks;
  const strokes = []; let dash = [];
  const ctx = { save() {}, restore() {}, beginPath() {}, moveTo() {}, lineTo() {},
    setLineDash(value) { dash = value; },
    stroke() { strokes.push({ dash, style: this.strokeStyle, shadow: this.shadowBlur }); } };
  SkeletonRenderer.drawConnections(ctx, held, p => p);
  assert.ok(strokes.length > 0);
  assert.ok(strokes.every(s => s.dash.length === 2 && s.style.includes('0.35') && s.shadow === 0));
  strokes.length = 0;
  SkeletonRenderer.drawConnections(ctx, held.map(p => p ? { ...p, staleAgeMs: 251 } : null), p => p);
  assert.equal(strokes.length, 0);
});
