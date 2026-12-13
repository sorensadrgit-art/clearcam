import test from 'node:test';
import assert from 'node:assert/strict';
import { followTransform, subjectBounds } from '../src/tracking/auto-frame.mjs';

test('follows a moving torso and reverses horizontal travel in a mirrored preview', () => {
  const bounds = { left: 0.15, right: 0.35, top: 0.35, bottom: 0.65, torsoPoints: 4 };
  assert.equal(followTransform(bounds, 1, 1, false), 'translate(12.50%, 0.00%) scale(1.250)');
  assert.equal(followTransform(bounds, 1, 2, true), 'translate(-6.25%, 0.00%) scale(1.250)');
  assert.equal(followTransform({ ...bounds, left: 0.65, right: 0.85 }, 1, 1, false),
    'translate(-12.50%, 0.00%) scale(1.250)');
test('gently follows a complete observed chain and reverses mirrored horizontal travel', () => {
  const bounds = { left: 0.15, right: 0.35, top: 0.35, bottom: 0.65, torsoPoints: 4, completeChain: true };
  assert.equal(followTransform(bounds, 1, 1, false), 'translate(6.00%, 0.00%) scale(1.120)');
  assert.equal(followTransform(bounds, 1, 2, true), 'translate(-3.00%, 0.00%) scale(1.120)');
  assert.equal(followTransform({ ...bounds, left: 0.65, right: 0.85 }, 1, 1, false),
    'translate(-6.00%, 0.00%) scale(1.120)');
});

test('ignores unreliable outliers and requires torso evidence to acquire a subject', () => {
  const points = [];
  points[11] = { x: 0.4, y: 0.3 };
  points[23] = { x: 0.45, y: 0.6, presence: 0.1 };
  points[27] = { x: 0.5, y: 0.8 };
  const bounds = subjectBounds(points, 0.55);
  assert.equal(bounds.torsoPoints, 1);
  assert.equal(followTransform(bounds, 1, 1, false), null);
  assert.equal(subjectBounds(null, 0.55), null);
});

test('keeps the full frame for a person already filling the view', () => {
  assert.equal(followTransform({ left: 0.1, right: 0.45, top: 0, bottom: 1, torsoPoints: 4 }, 1, 1, false),
    'translate(0.00%, 0.00%) scale(1.000)');
});

// The box itself was never checked, only its torsoPoints count: the min/max accumulation is
// the part a landmark-order or threshold change would break silently. Point 23 must sit OUTSIDE
// 11 and 27 on x: an interior point leaves the box identical whether or not it was dropped, so
// the assertion would pass even if the threshold were ignored.
test('boxes the reliable landmarks and drops the ones under threshold', () => {
  const points = [];
  points[11] = { x: 0.4, y: 0.3 };
  points[23] = { x: 0.6, y: 0.6, presence: 0.1 };
  points[27] = { x: 0.5, y: 0.8 };
  const bounds = subjectBounds(points, 0.55);
  // 23 is below the threshold, so the box stops at 27's 0.5 instead of reaching 23's 0.6.
  assert.deepEqual(
    { left: bounds.left, right: bounds.right, top: bounds.top, bottom: bounds.bottom },
    { left: 0.4, right: 0.5, top: 0.3, bottom: 0.8 });
  assert.equal(bounds.torsoPoints, 1);

  // Same points with 23 trusted: the box has to grow to it. Without this half, the assertion
  // above cannot tell "dropped an unreliable point" from "never looked at index 23 at all".
  points[23] = { x: 0.6, y: 0.6, presence: 0.9 };
  const trusted = subjectBounds(points, 0.55);
  assert.equal(trusted.right, 0.6);
  assert.equal(trusted.bottom, 0.8);
  assert.equal(trusted.torsoPoints, 2);
});

// video.videoWidth is 0 until metadata loads, so the first frames would divide by zero and
// hand the transform NaN.
test('refuses to frame before the video has dimensions', () => {
  const bounds = { left: 0.15, right: 0.35, top: 0.35, bottom: 0.65, torsoPoints: 4 };
  assert.equal(followTransform(bounds, 0, 1, false), null);
  assert.equal(followTransform(bounds, 1, 0, false), null);
  assert.equal(followTransform(bounds, NaN, 1, false), null);
});

// Every case above centres the subject at y 0.5, which makes dy constant zero and leaves the
// vertical path untested. Mirror is not applied to y: only x flips.
test('follows vertical movement inside the available travel', () => {
  // At 1.25x, travel is limited to 12.5% on each axis.
  assert.equal(followTransform({ left: 0.3, right: 0.5, top: 0.1, bottom: 0.3, torsoPoints: 4 }, 1, 1, false),
    'translate(12.50%, 12.50%) scale(1.250)');
  // A short offset stays unsaturated: y 0.05 -> dy 6.25, and x is centred so dx stays 0.
  assert.equal(followTransform({ left: 0.4, right: 0.6, top: 0.35, bottom: 0.55, torsoPoints: 4 }, 1, 1, false),
    'translate(0.00%, 6.25%) scale(1.250)');
});

test('leaves room for movement and limits magnification when limbs disappear', () => {
  const bounds = { left: .4, right: .6, top: .15, bottom: .85, torsoPoints: 4 };
  assert.match(followTransform(bounds, 1, 1, false), /scale\(1\.000\)$/);
  assert.match(followTransform({ ...bounds, top: .4, bottom: .6 }, 1, 1, false), /scale\(1\.250\)$/);
  // The complete skeleton may nudge by at most 6% at the 1.12x zoom cap.
  assert.equal(followTransform({ left: 0.3, right: 0.5, top: 0.1, bottom: 0.3, torsoPoints: 4, completeChain: true }, 1, 1, false),
    'translate(6.00%, 6.00%) scale(1.120)');
  assert.equal(followTransform({ left: 0.4, right: 0.6, top: 0.25, bottom: 0.45, torsoPoints: 4, completeChain: true }, 1, 1, false),
    'translate(0.00%, 6.00%) scale(1.120)');
});
