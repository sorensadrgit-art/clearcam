import test from 'node:test';
import assert from 'node:assert/strict';
import { PoseContinuity } from '../src/tracking/pose-continuity.mjs';
import { trackingStatus } from '../src/biomechanics/angle-calculations.mjs';
import { FramingAssistant } from '../src/tracking/framing-assistant.mjs';
import { deriveGuidedRom } from '../src/ui/guided-rom.mjs';

const pose = () => Array.from({length:33}, (_,i) => ({
  x:i%2 ? .35 : .65, y:i === 0 ? .15 : .4, visibility:[0,11,12,13].includes(i) ? .95 : 0,
}));

test('cropped portrait retains an upper body lock while knee tracking stays paused', () => {
  const c = new PoseContinuity(), points = pose();
  assert.equal(trackingStatus(points, .55, 'squat'), 'lost');
  c.observe(points, 0);
  assert.equal(c.bodyLock(0), 'visible');
  const framing = new FramingAssistant().evaluate(points,'squat');
  const model = deriveGuidedRom({live:true, usable:false, rejected:true, framing, bodyLock:c.bodyLock(0)});
  assert.match(model.status, /show.*feet/i);
  assert.equal(model.value, null);
  assert.equal(model.progress, null);
  c.observe(null, 70);
  assert.equal(c.bodyLock(70), 'recovering');
  assert.equal(c.bodyLock(251), 'lost');
  c.observe(points, 300);
  assert.equal(c.bodyLock(300), 'visible');
  c.reset();
  assert.equal(c.bodyLock(301), 'lost');
});

test('isolated, stale, offscreen or mixed-frame points cannot create a lock', () => {
  for (const patch of [{isStale:true},{wasOutlier:true},{displayOnly:true},{x:-.1},{visibility:.1}]) {
    const c = new PoseContinuity(), points = pose();
    Object.assign(points[12],patch);
    points[13].visibility = 0;
    c.observe(points, 0);
    assert.equal(c.bodyLock(0), 'lost');
    c.observe(points.map((p,i)=>({...p,visibility:i===12?1:0})), 80);
    assert.equal(c.bodyLock(80), 'lost');
  }
});

test('side turn retains a torso anchor with both hips and one shoulder', () => {
  const c = new PoseContinuity();
  for (const side of [11, 12]) {
    const points = pose().map((p,i) => ({...p, y:i>=23 ? .85 : .25,
      visibility:[side,23,24].includes(i) ? .9 : 0}));
    c.observe(points, side * 50);
    assert.equal(c.bodyLock(side * 50), 'visible');
    const held = c.sample(side * 50 + 140);
    assert.equal(held.landmarks[side].displayOnly, true);
    assert.equal(held.landmarks[side].visibility, 0);
  }
  c.observe(null, 610);
  assert.equal(c.bodyLock(850), 'recovering');
  assert.equal(c.bodyLock(851), 'lost');
});
