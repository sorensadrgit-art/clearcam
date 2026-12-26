import test from 'node:test';
import assert from 'node:assert/strict';
import { angleDisplayScale } from '../src/overlays/overlay-renderer.mjs';
import { AngleArcRenderer, visibleArea } from '../src/overlays/angle-arc-renderer.mjs';

test('phone type tracks contained video size and selected scale', () => {
  const canvas = { width: 1920, height: 1080, clientWidth: 320, clientHeight: 260 };
  assert.ok(Math.abs(angleDisplayScale(canvas, 1, 'large') * 14 / 6 - 18) < 1e-8);
  canvas.clientHeight = 108;
  assert.ok(Math.abs(angleDisplayScale(canvas, 1, 'xl') * 14 / 10 - 22) < 1e-8);
  assert.equal(angleDisplayScale(canvas, 1, 'compact'), 1);
});

test('crowded knees stay in view without overlapping badges', () => {
  const boxes = [];
  const ctx = { save(){}, restore(){}, measureText: () => ({width: 44}), beginPath(){},
    fill(){}, stroke(){}, fillText(){}, roundRect(...args){ boxes.push(args); } };
  AngleArcRenderer.drawLabels(ctx, Array(33).fill({x: 1, y: 2, visibility: 1}),
    {leftKnee: 92, rightKnee: 93}, p => p, 300, 165, {scale: 1.5});
  assert.equal(boxes.length, 2);
  assert.ok(boxes[1][1] >= boxes[0][1] + boxes[0][3]);
});

test('the practised joint is labelled first and larger; without one, every label is equal', () => {
  const draw = focusJoint => {
    const labels = [];
    const ctx = { save(){}, restore(){}, measureText: () => ({width: 44}), beginPath(){}, fill(){}, stroke(){},
      roundRect(){}, fillText(text){ labels.push([text, parseFloat(this.font.split(' ')[1])]); } };
    AngleArcRenderer.drawLabels(ctx, Array.from({length: 33}, (_, i) => ({x: i * 200, y: 200, visibility: 1})),
      {leftKnee: 90, leftHip: 100, leftElbow: 110}, p => p, 9000, 900, {scale: 2, focusJoint, kneeRange: {short: '±35°'}});
    return labels;
  };
  const focused = draw('Knee'), equal = draw(null);
  assert.equal(focused.length, 3);
  assert.equal(focused[0][0], '90° ±35°');
  assert.ok(focused.slice(1).every(([, size]) => size < focused[0][1]));
  assert.equal(new Set(equal.map(([, size]) => size)).size, 1);
  assert.equal(equal[0][1], focused[0][1]);
});

test('large phone arcs stay inside short projected limb segments', () => {
  const radii = [];
  const ctx = { save(){}, restore(){}, beginPath(){}, moveTo(){}, arc(x,y,r){radii.push(r);},
    closePath(){}, fill(){}, stroke(){} };
  const pose = Array.from({length:33}, (_,i) => ({x:i*10,y:20,visibility:1}));
  AngleArcRenderer.drawArcs(ctx, pose, {leftKnee:90}, p => p, {scale:4});
  assert.equal(radii.length, 2);
  assert.ok(radii.every(r => r > 0 && r <= 10));
});

test('labels stay inside the part of the picture that zoom leaves on screen', t => {
  const saved = [globalThis.DOMMatrix, globalThis.getComputedStyle];
  t.after(() => { [globalThis.DOMMatrix, globalThis.getComputedStyle] = saved; });
  let now;
  globalThis.getComputedStyle = () => ({ transform: now });
  globalThis.DOMMatrix = class { constructor([a, e, f]) { Object.assign(this, { a, e, f }); } };
  // The stage shows 400 x 225 of a 1600 x 900 picture, so one screen pixel is four canvas pixels.
  const layer = { clientWidth: 400, clientHeight: 225, style: {} };
  const canvas = { closest: () => layer };
  const area = (current, end) => { now = current; layer.style.transform = end; return visibleArea(canvas, 1600, 900); };
  const near = (actual, expected) => Object.keys(expected).forEach(k => assert.ok(Math.abs(actual[k] - expected[k]) < 1e-6, `${k} ${actual[k]}`));
  const full = { left: 0, top: 0, right: 1600, bottom: 900 }, half = { left: 400, top: 225, right: 1200, bottom: 675 };
  near(area([1, 0, 0], ''), full);
  near(area([2, 0, 0], 'scale(2)'), half);
  near(area([1, 0, 0], 'scale(2)'), half); // zooming in: already clear of the edge that is coming
  near(area([2, 0, 0], ''), half); // zooming out: still cropped
  near(area([2, 40, -20], 'translate(10%, 0%) scale(2)'), { left: 320, top: 265, right: 1120, bottom: 675 });
  near(visibleArea({ closest: () => null }, 1600, 900), full); // replay has no zoom layer

  const draw = x => {
    const boxes = [];
    AngleArcRenderer.drawLabels({ canvas, save(){}, restore(){}, measureText: () => ({width: 300}), beginPath(){},
      fill(){}, stroke(){}, fillText(){}, roundRect(...args){ boxes.push(args); } }, Array(33).fill({x, y: 450, visibility: 1}),
      {leftKnee: 92}, p => p, 1600, 900, {scale: 2});
    return boxes;
  };
  area([2, 0, 0], 'scale(2)');
  const [[x, , width]] = draw(500);
  assert.ok(x >= 400 && x + width <= 1200, `${x}`);
  assert.equal(draw(200).length, 0); // the joint is off screen, and so was its label
});

import { SettingsManager } from '../src/settings/settings-manager.mjs';

test('angle options migrate, reset and restore through the settings backup', () => {
  const data = new Map([['kinelab.angleDisplay', JSON.stringify({size:'xl',contrast:true})]]);
  const storage = {getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)};
  const settings = new SettingsManager({storage});
  const saved = settings.get();
  assert.equal(saved.overlays.angleSize,'xl');
  assert.equal(saved.overlays.angleContrast,true);
  settings.reset();
  const fresh = new SettingsManager({storage});
  assert.equal(fresh.get().overlays.angleSize,'auto');
  assert.equal(fresh.get().overlays.angleContrast,false);
  assert.ok(fresh.restoreFromBackup(saved));
  assert.equal(fresh.get().overlays.angleSize,'xl');
  assert.equal(fresh.get().overlays.angleContrast,true);
});
