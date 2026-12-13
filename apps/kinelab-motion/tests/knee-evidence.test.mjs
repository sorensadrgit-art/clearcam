import test from 'node:test';
import assert from 'node:assert/strict';
import { computeFrameAngles } from '../src/biomechanics/frame-angles.mjs';
import { ViewOrientationEstimator } from '../src/biomechanics/view-orientation.mjs';
import { SingleLegBalanceExercise } from '../src/exercises/balance-exercise.mjs';

const point = (x, y, z = 0, visibility = 1) => ({ x, y, z, visibility, presence: .99 });

test('a lunge with a rotated torso does not stretch the knee by the pelvis yaw alone', () => {
  const landmarks = [], worldLandmarks = [];
  landmarks[23] = point(.5, .5);
  landmarks[25] = point(.3, .55);
  landmarks[27] = point(.35, .8);
  worldLandmarks[23] = point(0, 0);
  worldLandmarks[24] = point(.1, 0, .2);
  worldLandmarks[11] = point(0, -.5);
  worldLandmarks[12] = point(.4, -.5);
  const args = { landmarks, worldLandmarks, width: 1280, height: 720, exerciseId: 'lunge' };
  const read = () => computeFrameAngles({ ...args, view: new ViewOrientationEstimator().update(worldLandmarks, 0, 'lunge') }).angles.leftKnee;
  const projected = computeFrameAngles({ ...args, mode: '2d' }).angles.leftKnee;
  assert.equal(read(), projected);
  worldLandmarks[12] = point(.15, -.5, .3);
  assert.notEqual(read(), projected);
});

function balanceFrame() {
  const landmarks = [], worldLandmarks = [];
  landmarks[24] = point(.5, .4);
  landmarks[26] = point(.5, .6, 0, .38);
  landmarks[28] = point(.5, .8, 0, .45);
  worldLandmarks[24] = point(0, 0);
  worldLandmarks[26] = point(0, .4, 0, .38);
  worldLandmarks[28] = point(0, .8, 0, .45);
  return { exerciseId: 'single_leg_balance', landmarks, worldLandmarks, width: 1280, height: 720,
    view: { yawDeg: 0, sagittal2DWeight: 1 } };
}

test('side-view balance exposes corroborated estimates separately from trusted knee angles', () => {
  const args = balanceFrame();
  const result = computeFrameAngles(args);
  assert.equal(result.angles.rightKnee, null);
  assert.equal(result.sources.rightKnee, null);
  assert.deepEqual(result.kneeEstimates?.rightKnee, { degrees: 180, confidence: 'low', source: '2d' });
  assert.equal(result.kneeEstimates.leftKnee, null);
  const ex = new SingleLegBalanceExercise();
  const state = ex.update(ex.createState(), { ...args, ...result, trackingQuality: 'partial', timestampMs: 100 });
  assert.equal(state.kneeEstimates?.rightKnee.degrees, 180);
  assert.equal(state.currentHoldSec, 0);
  assert.equal(ex.update(state, { ...args, ...result, trackingQuality: 'lost', timestampMs: 200 }).kneeEstimates, null);
});

test('no tentative knee on disagreement, weak evidence, forced mode or a different exercise', () => {
  for (const change of [
    a => { a.worldLandmarks[28].x = .4; },
    a => { a.landmarks[26].visibility = .1; },
    a => { delete a.worldLandmarks[26].presence; },
    a => { a.landmarks[26].presence = .2; },
    a => { a.worldLandmarks[28].z = NaN; },
    a => { a.landmarks[28].y = .6; },
    a => { a.mode = '3d'; },
    a => { a.view.sagittal2DWeight = 0; },
    a => { a.exerciseId = 'lunge'; },
    a => { a.threshold = .9; },
  ]) {
    const args = balanceFrame();
    change(args);
    assert.ok(!computeFrameAngles(args).kneeEstimates?.rightKnee);
  }
});

test('lunge extension uses observed depth smoothly and falls back when depth is missing', () => {
  const landmarks = [], worldLandmarks = [];
  landmarks[23] = point(.5, .2);
  landmarks[25] = point(.5, .5);
  landmarks[27] = point(.5, .8);
  worldLandmarks[23] = point(0, -.4);
  worldLandmarks[25] = point(0, 0);
  worldLandmarks[24] = point(0, -.4, .3);
  const read = (angle, exerciseId = 'lunge') => {
    const rad = (180-angle) * Math.PI/180;
    worldLandmarks[27] = point(0, .4*Math.cos(rad), .4*Math.sin(rad));
    return computeFrameAngles({ landmarks, worldLandmarks, exerciseId, width: 1280, height: 720,
      view: new ViewOrientationEstimator().update(worldLandmarks, 0, exerciseId) });
  };
  const upright = read(170);
  assert.equal(upright.sources.leftKnee, '3d');
  assert.equal(upright.angles.leftKnee, 170);
  assert.equal(read(160).sources.leftKnee, 'blend');
  assert.equal(read(100).angles.leftKnee, 180);
  assert.equal(read(170, 'squat').angles.leftKnee, 180);
  worldLandmarks[25].visibility = .7;
  assert.equal(read(170).angles.leftKnee, 180, 'partial visibility should not override the lateral image');
  assert.equal(read(NaN).angles.leftKnee, 180);
});
