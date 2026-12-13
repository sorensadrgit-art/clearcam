import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultFramingAssistant as framing } from '../src/tracking/framing-assistant.mjs';

const pose = () => Array.from({ length: 33 }, () => ({x: .5, y: .5, visibility: .9}));
const check = (points, joint = 'Knee', side = 'auto') =>
  framing.evaluate(points, 'free', { joint, side, setupGuidance: false });

test('free knee framing notices cropped ankles even with clear shoulders', () => {
  const p = pose();
  p[27].y = 1.2;
  p[28].y = 1.3;
  assert.equal(check(p).status, 'inadequate');
  assert.match(check(p).guidance, /tilt.*down/i);
  assert.equal(check(p, 'Hip').status, 'optimal');
  assert.equal(check(p, 'Elbow').status, 'optimal');
  assert.equal(check(null).status, 'inadequate');
});

test('free framing respects selected side and cannot combine opposite limbs', () => {
  const p = pose();
  p[25].visibility = .69;
  assert.equal(check(p).status, 'optimal');
  assert.match(check(p, 'Knee', 'left').guidance, /left knee/);
  p[28].isStale = true;
  assert.equal(check(p).status, 'inadequate');
  p[25].visibility = .7;
  assert.equal(check(p).status, 'optimal');
  p[13].presence = .2;
  assert.equal(check(p, 'Shoulder', 'left').status, 'inadequate');
  assert.equal(check(p, 'Shoulder', 'right').status, 'optimal');
});
