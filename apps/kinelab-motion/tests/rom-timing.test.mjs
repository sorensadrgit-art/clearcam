import test from 'node:test';
import assert from 'node:assert/strict';
import { computeFrameAngles } from '../src/biomechanics/frame-angles.mjs';
import { ViewOrientationEstimator } from '../src/biomechanics/view-orientation.mjs';
import { SingleLegBalanceExercise } from '../src/exercises/balance-exercise.mjs';

const point = (x, y, z = 0) => ({ x, y, z, visibility: 1, presence: 1 });
const side = { sagittal2DWeight: 1, frontal2DWeight: 0 };
const front = { sagittal2DWeight: 0, frontal2DWeight: 1 };

function measure(exerciseId, view, mode = 'auto', visible = true) {
  const landmarks = [], worldLandmarks = [];
  landmarks[11] = point(.5, .3);
  landmarks[13] = { ...point(.7, .3), visibility: Number(visible) };
  landmarks[23] = point(.5, .6);
  worldLandmarks[11] = point(0, 0);
  worldLandmarks[13] = point(0, -1);
  worldLandmarks[23] = point(0, 1);
  return computeFrameAngles({ exerciseId, view, landmarks, worldLandmarks, mode, width: 1280, height: 720 });
}

for (const [id, aligned, other] of [['shoulder-flexion', side, front], ['shoulder_abduction', front, side]]) {
  test(id + ' selects the projected angle only in the movement plane', () => {
    const result = measure(id, aligned);
    assert.equal(result.angles.leftShoulder, 90);
    assert.equal(result.sources.leftShoulder, '2d');
    assert.equal(measure(id, other).angles.leftShoulder, 180);
    assert.equal(measure(id, aligned, '3d').angles.leftShoulder, 180);
    assert.equal(measure(id, other, '2d').angles.leftShoulder, 90);
    assert.equal(measure(id, aligned, 'auto', false).sources.leftShoulder, '3d');
    const mid = measure(id, { sagittal2DWeight: .5, frontal2DWeight: .5 });
    assert.equal(mid.angles.leftShoulder, 135);
    assert.equal(mid.sources.leftShoulder, 'blend');
  });
}

test('lunge leg orientation follows visible pelvis through torso rotation', () => {
  const pose = [];
  pose[11] = point(0, 0);
  pose[12] = point(.4, 0);
  pose[23] = point(0, .5);
  pose[24] = point(0, .5, .3);
  const yaw = id => new ViewOrientationEstimator().update(pose, 0, id).yawDeg;
  assert.equal(yaw('squat'), 90);
  assert.equal(yaw('lunge'), 0);
  pose[24].visibility = .1;
  assert.equal(yaw('lunge'), 90);
});

function balance(frames) {
  const ex = new SingleLegBalanceExercise();
  return frames.reduce((state, [timestampMs, diff, trackingQuality = 'good']) => {
    const landmarks = [];
    landmarks[23] = point(.4, .4);
    landmarks[24] = point(.6, .4);
    landmarks[27] = point(.4, .8);
    landmarks[28] = point(.6, .8 - diff);
    return ex.update(state, { timestampMs, trackingQuality, landmarks });
  }, ex.createState());
}

test('confirmed lift includes observed onset and stays active until near neutral', () => {
  const frames = [[0,.02],[80,.034],[160,.037],[240,.05],[320,.07],[400,.1],[480,.032]];
  const s = balance(frames);
  assert.equal(s.holdStartedAt, 80);
  assert.equal(s.phase, 'holding');
  assert.equal(s.currentHoldSec, .4);
  const end = balance([...frames,[560,.022]]);
  assert.equal(end.phase, 'touchdown');
  assert.equal(end.bestHoldSec, .4);
  assert.equal(end.totalHoldSec, .4);
});

test('unconfirmed changes never earn time or bridge a gap, reversal or loss', () => {
  const start = [[0,0],[100,.025],[200,.03]];
  assert.equal(balance(start).bestHoldSec, 0);
  assert.equal(balance([...start,[300,0],[400,.08]]).holdStartedAt, 400);
  assert.equal(balance([...start,[300,-.08]]).holdStartedAt, 300);
  assert.equal(balance([...start,[700,.08]]).holdStartedAt, null);
  assert.equal(balance([...start,[300,0,'lost'],[400,.08]]).holdStartedAt, null);
  assert.equal(balance([...start,[400,.03],[600,.03],[800,.08]]).holdStartedAt, 800);
});

test('visible heels time the lead-in while ankle confidence recovers, but cannot confirm a hold', () => {
  const ex = new SingleLegBalanceExercise();
  function step(state, timestampMs, lift, ankle) {
    const landmarks = [];
    landmarks[23] = point(.4, .4);
    landmarks[24] = point(.6, .4);
    landmarks[27] = point(.4, .8);
    if (ankle !== null) landmarks[28] = point(.6, .8 - ankle);
    landmarks[29] = point(.4, .85);
    landmarks[30] = point(.6, .85 - lift);
    return ex.update(state, { landmarks, timestampMs, trackingQuality: 'good' });
  }
  const neutral = step(ex.createState(), 0, .02, null);
  const gradual = step(neutral, 40, .027, null);
  const onset = step(gradual, 80, .034, null);
  assert.equal(step(onset, 160, .08, null).phase, 'two_feet');
  assert.equal(step(onset, 160, .08, .08).status, 'feet-down-first');
  const armed = step(onset, 160, .04, .032);
  const confirmed = step(armed, 320, .10, .07);
  assert.equal(confirmed.holdStartedAt, 80);
  assert.equal(confirmed.currentHoldSec, .2);
  assert.equal(step(confirmed, 400, .12, null).status, 'partial-tracking');
});
