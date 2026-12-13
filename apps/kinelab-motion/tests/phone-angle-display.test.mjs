import test from 'node:test';
import assert from 'node:assert/strict';
import { angleDisplayScale } from '../src/overlays/overlay-renderer.mjs';
import { AngleArcRenderer } from '../src/overlays/angle-arc-renderer.mjs';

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

test('large phone arcs stay inside short projected limb segments', () => {
  const radii = [];
  const ctx = { save(){}, restore(){}, beginPath(){}, moveTo(){}, arc(x,y,r){radii.push(r);},
    closePath(){}, fill(){}, stroke(){} };
  const pose = Array.from({length:33}, (_,i) => ({x:i*10,y:20,visibility:1}));
  AngleArcRenderer.drawArcs(ctx, pose, {leftKnee:90}, p => p, {scale:4});
  assert.equal(radii.length, 2);
  assert.ok(radii.every(r => r > 0 && r <= 10));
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
