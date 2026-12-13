import test from 'node:test';
import assert from 'node:assert/strict';
import { PoseContinuity } from '../src/tracking/pose-continuity.mjs';
import { SkeletonRenderer } from '../src/overlays/skeleton-renderer.mjs';
import { AngleArcRenderer } from '../src/overlays/angle-arc-renderer.mjs';

const pose = Array.from({length: 33}, (_, i) => ({
  x: i % 2 ? .28 : .72, y: .12 + Math.floor(i / 2) * .045, visibility: 1, presence: 1,
}));
const project = p => ({x: p.x * 800, y: p.y * 800});
function draw(landmarks) {
  const labels = [], arcs = [], markers = [];
  const ctx = { save(){}, restore(){}, beginPath(){}, moveTo(){}, closePath(){}, fill(){}, stroke(){},
    roundRect(){}, measureText: () => ({width: 40}), fillText: text => labels.push(text),
    arc: (x,y) => arcs.push([x,y]) };
  const angles = {leftKnee: 93, rightKnee: 102, leftHip: 121, rightHip: 130};
  AngleArcRenderer.drawLabels(ctx, landmarks, angles, project, 800, 800);
  AngleArcRenderer.drawArcs(ctx, landmarks, angles, project);
  SkeletonRenderer.drawJointMarkers({...ctx, arc: (x,y) => markers.push([x,y])}, landmarks, project);
  return {labels, arcs, markers};
}

test('both lower limbs retain fresh angles when a wrist drops and recover after ankle loss', () => {
  const cache = new PoseContinuity();
  cache.observe(pose, 0);
  const initial = draw(cache.sample(0).landmarks);
  assert.equal(initial.labels.length, 4);
  for (const point of pose.slice(23)) {
    const {x,y} = project(point);
    assert.ok(initial.markers.some(([a,b]) => a === x && b === y));
  }
  for (const [i, missing] of [15, 27, 28, 25, 26, 23, 24].entries()) {
    const t = 30 + i * 60;
    cache.observe(pose.map((p,j) => j === missing ? null : p), t);
    const sample = cache.sample(t);
    assert.ok(sample.hasStale);
    const result = draw(sample.landmarks);
    const expected = missing === 15 ? 4 : missing >= 27 ? 3 : 2;
    assert.equal(result.labels.length, expected, 'missing index ' + missing);
    assert.equal(result.arcs.length, expected * 2);
    cache.observe(pose, t + 30);
    assert.deepEqual(draw(cache.sample(t + 30).landmarks).labels, initial.labels);
  }
  assert.equal(draw(cache.sample(540).landmarks).labels.length, 0);
  assert.equal(cache.sample(800).landmarks, null);
});
