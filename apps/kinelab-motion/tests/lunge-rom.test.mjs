import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeReps, pairedLungeSpan } from '../src/exercises/rep-analysis.mjs';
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

test('walking lunge keeps a supported extension and the observed depth timestamp', () => {
  const rep = summarize(
    [165.17,167.65,167.21,168.17,170.24,167.7,165.76,156.96],
    [60.64,60.52,60.46,60.42,60.52,60.75,61.26], 'left');
  assert.equal(rep.startAngle, 170.2);
  assert.equal(rep.extremeAngle, 60.4);
  assert.equal(rep.extremeMs, 480);
  assert.equal(rep.romDeg, 109.8);
});

test('small supported turns survive lower-rate sampling on either side', () => {
  for (const side of ['left','right']) {
    const rep = summarize([162,163.66,164.19,161,160], [64,61.6,61.3,61.6,62], side);
    assert.equal(rep.romDeg, 102.9);
  }
});

function endpoint(frame, angle, source = '2d') {
  return { frame, angles: {rightKnee:angle}, sources:{rightKnee:source},
    view:{sagittal2DWeight: source === '2d' ? 1 : 0} };
}
const front = [endpoint(1,164.57,'3d'), endpoint(8,107.32,'3d')];
const sideView = [endpoint(1,173.26), endpoint(8,84.4)];

test('paired lunge endpoints prefer a complete sagittal projection', () => {
  assert.deepEqual(pairedLungeSpan(front, sideView, 'right'), { romDeg:88.9, source:'side-2d', quality:'projected' });
});

test('occluded rest uses a complete frontal 3D pair without mixing cameras', () => {
  for (const start of [endpoint(1,null), {...sideView[0],rejected:true},
    {...sideView[0],view:{sagittal2DWeight:.3}}]) {
    assert.deepEqual(pairedLungeSpan(front, [start,sideView[1]], 'right'),
      { romDeg:57.3, source:'front-3d', quality:'low-confidence' });
  }
});

test('paired endpoints reject mismatched frames, limbs and reversed motion', () => {
  assert.equal(pairedLungeSpan(front, [sideView[0],endpoint(9,84)], 'right'), null);
  assert.equal(pairedLungeSpan(front, sideView, 'left'), null);
  assert.equal(pairedLungeSpan(front, [endpoint(1,80), endpoint(8,170)], 'right'), null);
  assert.equal(pairedLungeSpan(front, [...sideView].reverse(), 'right'), null);
});

function occludedPair(side = 'left') {
  const key = side + 'Knee';
  const sample = (frame, value, source) => ({
    frame, angles:{[key]:value}, sources:{[key]:source}, view:{sagittal2DWeight:1},
  });
  const points = visibility => {
    const landmarks = [];
    for (const [i, y] of [0.4, 0.55, 0.7].entries()) {
      landmarks[23 + 2*i + Number(side === 'right')] = {
        x:0.4, y, visibility:i === 1 ? visibility : 1, presence:1,
      };
    }
    return landmarks;
  };
  const rest = {
    ...sample(11,null,null), landmarks:points(.19), camera:'side', width:720, height:1280,
    alternate:{frame:11, camera:'side', landmarks:points(.82)},
  };
  const depth = {...sample(14,82,'2d'), camera:'side'};
  const frontal = [sample(11,159,'3d'),sample(14,103,'3d')];
  return {rest, depth, measure:()=>pairedLungeSpan(frontal,[rest,depth],side)};
}

test('a corroborated same-frame rest recovers the occluded knee on either side', () => {
  for (const side of ['left','right']) {
    assert.deepEqual(occludedPair(side).measure(),
      {romDeg:98, source:'side-2d-recovered', quality:'low-confidence'});
  }
});

test('alternate rest cannot bypass rejection, frame alignment, camera identity or visibility', () => {
  for (const change of [
    r => { r.rejected = true; },
    r => { r.alternate.frame--; },
    r => { r.alternate.camera = 'front'; },
    r => { r.alternate.rejected = true; },
    r => { r.alternate.landmarks[25].visibility = .69; },
    r => { r.alternate.landmarks[27].presence = .4; },
    r => { r.alternate.landmarks[25].x = .7; },
    r => { r.alternate.landmarks[25].x = .44; },
    r => { r.view.sagittal2DWeight = .5; },
    r => { r.landmarks[25] = null; },
  ]) {
    const {rest,measure} = occludedPair();
    change(rest);
    assert.equal(measure().source, 'front-3d');
  }
});

test('alternate landmarks never override an available side measurement', () => {
  const {rest,measure} = occludedPair();
  rest.angles.leftKnee = 165;
  rest.sources.leftKnee = '2d';
  assert.equal(measure().romDeg, 83);
});

test('occluded depth cannot be filled from the rest estimate', () => {
  const {depth,measure} = occludedPair();
  depth.angles.leftKnee = null;
  assert.equal(measure().source, 'front-3d');
});

test('occluded rest still requires a visible hip and evidence the knee is in frame', () => {
  for (const change of [
    r => { r.landmarks[23].visibility = .2; },
    r => { r.landmarks[25].presence = .1; },
    r => { r.landmarks[27].presence = 0; },
    r => { r.alternate.landmarks[27].visibility = NaN; },
    r => { r.alternate.camera = ''; r.camera = ''; },
  ]) {
    const {rest,measure} = occludedPair();
    change(rest);
    assert.equal(measure().source, 'front-3d');
  }
});

test('portrait camera uses pixel dimensions for the alternate angle', () => {
  const {rest,measure} = occludedPair();
  rest.landmarks[27].x = .46;
  rest.alternate.landmarks[27].x = .46;
  const span = 180 - Math.atan2(.06 * 720, .15 * 1280) * 180 / Math.PI - 82;
  assert.equal(measure().romDeg, Math.round(span * 10) / 10);
});

function checkedPair(side = 'left') {
  const pair = occludedPair(side);
  const ids = [23,25,27].map(i => i + Number(side === 'right'));
  const coords = [[.4,.4],[.4,.55],[.4,.7]];
  for (const sample of [pair.rest, pair.depth]) {
    if (sample === pair.depth) {
      coords[2] = [.6,.53];
      sample.width = 720;
      sample.height = 1280;
      sample.landmarks = [];
      ids.forEach((id,i) => {
        sample.landmarks[id] = {x:coords[i][0], y:coords[i][1], visibility:.9, presence:.95};
      });
    }
    const landmarks = [];
    ids.forEach((id,i) => { landmarks[id] = {x:coords[i][0], y:coords[i][1], score:.8}; });
    sample.check = {frame:sample.frame, camera:sample.camera, landmarks, family:'rtmpose'};
    sample.family = 'mediapipe';
  }
  pair.rest.alternate.family = 'mediapipe';
  return pair;
}

test('both endpoints must agree with a distinct estimator before corroboration', () => {
  for (const side of ['left','right']) {
    const result = checkedPair(side).measure();
    assert.equal(result.quality, 'low-confidence');
    assert.equal(result.romDeg, 98);
    assert.equal(result.crossCheck?.family, 'rtmpose');
    assert.equal(result.crossCheck?.spanDeg, 100.1);
  }
});

test('conflicting independent depth or rest evidence vetoes recovery', () => {
  for (const change of [
    p => { p.depth.check.landmarks[27].y += .1; },
    p => { p.rest.check.landmarks[23].x += .2; },
    p => { p.rest.check.landmarks[25].x += .03; },
  ]) {
    const pair = checkedPair();
    change(pair);
    assert.equal(pair.measure().source, 'front-3d');
  }
});

test('an invalid check cannot corroborate a recovery or override it', () => {
  for (const change of [
    p => { p.depth.check.frame++; },
    p => { p.rest.check.camera = 'other'; },
    p => { p.depth.check.rejected = true; },
    p => { p.rest.check.family = p.depth.check.family = 'mediapipe'; },
    p => { p.rest.check.family = 'another'; },
    p => { p.depth.check.landmarks[25].score = .1; },
    p => { p.depth.check.landmarks[25].x = NaN; },
    p => { delete p.depth.check; },
  ]) {
    const pair = checkedPair();
    change(pair);
    assert.deepEqual(pair.measure(), {romDeg:98, source:'side-2d-recovered', quality:'low-confidence'});
  }
});

function nearbyLeg(sample, side, offset) {
  const step = side === 'left' ? 1 : -1;
  for (const i of [23,25,27]) {
    const id = side === 'left' ? i : i + 1;
    const point = sample.landmarks[id];
    sample.landmarks[id + step] = {...point, x:point.x + offset, visibility:1};
  }
}

test('one camera cannot recover a hidden knee by copying the adjacent leg', () => {
  for (const side of ['left','right']) {
    const {rest,measure} = occludedPair(side);
    nearbyLeg(rest, side, .025);
    for (const p of rest.alternate.landmarks) if (p) p.x += .025;
    assert.equal(measure().source, 'front-3d');
  }
});

test('a model agreeing on angle while following the other knee vetoes the span', () => {
  for (const name of ['rest','depth']) {
    const pair = checkedPair();
    const sample = pair[name];
    nearbyLeg(sample, 'left', .03);
    for (const p of sample.check.landmarks) if (p) p.x += .03;
    assert.equal(pair.measure().source, 'front-3d');
  }
});

test('overlapping legs do not establish identity', () => {
  const pair = checkedPair();
  nearbyLeg(pair.rest, 'left', 0);
  assert.equal(pair.measure().source, 'front-3d');
});

test('a distinguishable neighboring leg preserves the corroborated span', () => {
  const pair = checkedPair();
  nearbyLeg(pair.rest, 'left', .04);
  nearbyLeg(pair.depth, 'left', -.04);
  assert.equal(pair.measure().crossCheck.family, 'rtmpose');
});

test('recovery uses the same yaw correction as a visible lunge endpoint', () => {
  for (const weight of [0,.5,1]) {
    const {rest,measure} = occludedPair();
    rest.view = {sagittal2DWeight:1,yawDeg:35,kneeProjectionWeight:weight};
    rest.landmarks[27].x = .46;
    rest.alternate.landmarks[27].x = .46;
    const width = 720 * (1 + weight * (1 / Math.cos(35 * Math.PI / 180) - 1));
    const expected = 180 - Math.atan2(.06 * width, .15 * 1280) * 180 / Math.PI - 82;
    assert.equal(measure().romDeg, Math.round(expected * 10) / 10);
  }
});

test('a recovered endpoint cannot be borrowed across tracked subjects', () => {
  const {rest, depth, measure} = occludedPair();
  rest.subjectId = depth.subjectId = 'A';
  rest.alternate.subjectId = 'B';
  assert.equal(measure().source, 'front-3d');
});

test('stereo never triangulates a held, predicted or rejected ankle', () => {
  for (const flags of [{isStale:true}, {held:true}, {displayOnly:true}, {predicted:true},
    {wasOutlier:true}, {isInterpolated:true}, {isReliable:false}, {observed:false}]) {
    const result = stereoAngle(3.7, flags);
    assert.equal(result.angles.leftKnee, null);
    assert.equal(result.sources.leftKnee, null);
  }
});
