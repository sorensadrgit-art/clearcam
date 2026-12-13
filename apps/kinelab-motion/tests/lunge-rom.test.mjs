import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeReps } from '../src/exercises/rep-analysis.mjs';
import { computeFrameAngles } from '../src/biomechanics/frame-angles.mjs';

function summarize(rest, depth, side) {
  const series = [...rest, 120, ...depth, 130, 160, 162];
  return analyzeReps(series.map((a, i) => ({
    timestampMs: i * 40, angles: { leftKnee: 170, rightKnee: 170, [side + 'Knee']: a },
    landmarks: Array.from({length:33}, () => ({visibility:1, presence:1})),
    reps: Number(i === series.length - 1), repSide: i === series.length - 1 ? side : null,
    status: i < rest.length ? 'standing-ready' : i === rest.length ? 'lowering'
      : i === series.length - 1 ? 'completed' : i >= series.length - 3 ? 'rising' : 'depth-reached',
  })), 'lunge')[0];
}

test('curtsy crossover: isolated knee dip does not set depth', () => {
  const rep = summarize([170,170,170], [65,65,53,65,65], 'left');
  assert.equal(rep.extremeAngle, 65);
  assert.equal(rep.romDeg, 105);
});

test('Bulgarian split stance: isolated rest spike does not enlarge excursion', () => {
  const rep = summarize([158,158,176,158,158], [80,80,80], 'right');
  assert.equal(rep.startAngle, 158);
  assert.equal(rep.romDeg, 78);
});

test('lateral lunge preserves a sustained deep bend', () => {
  assert.equal(summarize([155,155,155], [65,52,52,52,65], 'left').romDeg, 103);
});

// Rectified cameras, focal length 1000 px, baseline 0.4 m. Hip and ankle
// project on top of one another in the left image at a 90-degree bend.
function stereoAngle(z, change = {}, options = {}, y = -.3, settings = {}) {
  const points = [[0,-.3,4.3],[0,0,4],[0,y,z]];
  const camera = offset => {
    const landmarks = [];
    points.forEach(([x,y,d], i) => {
      landmarks[23+i*2] = { x: .5+(x-offset)/d, y: .5+y/d, visibility:1, presence:1 };
    });
    return landmarks;
  };
  const landmarks = camera(0);
  const right = camera(.4);
  Object.assign(right[27], change);
  return computeFrameAngles({ landmarks, width:1000, height:1000, exerciseId:'lunge',
    stereo: { right, focalPx:1000, baselineM:.4, cx:500, cy:500, leftMs:80, rightMs:80, ...options }, ...settings });
}
test('rectified frontal stereo resolves foreshortening without world landmarks', () => {
  const result = stereoAngle(3.7);
  assert.equal(result.sources.leftKnee, 'stereo');
  assert.ok(Math.abs(result.angles.leftKnee - 90) < .01);
});
test('unmatched stereo observations cannot certify a knee angle', () => {
  for (const result of [stereoAngle(3.7,{y:.2}), stereoAngle(3.7,{x:.5}),
    stereoAngle(3.7,{visibility:.1}), stereoAngle(3.7,{}, {rightMs:120}),
    stereoAngle(3.7,{}, {focalPx:0})]) {
    assert.equal(result.sources.leftKnee, null);
    assert.equal(result.angles.leftKnee, null);
  }
});

test('stereo reconstructs a full extension to flexion span without source metadata', () => {
  const extension = stereoAngle(3.7, {}, {}, .3, {includeSources:false});
  assert.equal(extension.sources, null);
  assert.ok(Math.abs(extension.angles.leftKnee - stereoAngle(3.7).angles.leftKnee - 90) < .01);
});

test('explicit 2D and other exercises retain their single-camera source', () => {
  for (const settings of [{mode:'2d'}, {exerciseId:'squat'}]) {
    assert.equal(stereoAngle(3.7, {}, {}, -.3, settings).sources.leftKnee, '2d');
  }
});

test('rapid approach to depth does not erase the observed turn', () => {
  assert.equal(summarize([170,170,170], [100,80,60,80,100], 'left').extremeAngle, 60);
});

test('short holds skip the five-frame estimator', () => {
  assert.equal(summarize([170,170,170], [66,58,63,68], 'left').extremeAngle, 58);
});
