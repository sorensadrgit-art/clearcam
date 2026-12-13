import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeReps, pairedLungeSpan } from '../src/exercises/rep-analysis.mjs';
import { computeFrameAngles } from '../src/biomechanics/frame-angles.mjs';

function series(hiddenIndex, hiddenFrame = 3, recorded = false) {
  return [170, 125, 90, 45, 84, 135, 169, 170].map((leftKnee, i) => {
    const landmarks = Array.from({ length: 33 }, (_, j) => {
      const v = i === hiddenFrame && j === hiddenIndex ? .6 : 1;
      return recorded ? [.5, .5, 0, v] : { x:.5, y:.5, visibility:v, presence:1 };
    });
    return { timestampMs:i*50, angles:{leftKnee,rightKnee:160}, landmarks,
      reps:Number(i === 7), repSide:i === 7 ? 'left' : null,
      status:['standing-ready','lowering','depth-reached','depth-reached',
        'depth-reached','rising','rising','completed'][i] };
  });
}

test('a single obscured joint cannot inflate lunge excursion in live or saved frames', () => {
  for (const joint of [23,25,27]) for (const saved of [false,true]) {
    const [rep] = analyzeReps(series(joint,3,saved), 'lunge');
    assert.equal(rep.extremeAngle,84);
    assert.equal(rep.romDeg,86);
    assert.equal(rep.quality,'low-confidence');
  }
});

test('a visible working leg retains its extreme when only the other knee is hidden', () => {
  const [rep] = analyzeReps(series(26), 'lunge');
  assert.equal(rep.romDeg,125);
  assert.equal(rep.quality,'ok');
});

test('a weak knee at the only rest endpoint cannot produce a trusted ROM', () => {
  assert.equal(analyzeReps(series(25,0),'lunge')[0].quality,'low-confidence');
});

function sample(frame, angle, camera, source='2d') {
  return {frame,camera,angles:{leftKnee:angle},sources:{leftKnee:source},view:{sagittal2DWeight:1}};
}
const front = [sample(1,160,'front','3d'),sample(2,105,'front','3d')];

test('mismatched side camera identifiers cannot certify a projected span', () => {
  const pair=[sample(1,170,'A'),sample(2,80,'B')];
  assert.equal(pairedLungeSpan(front,pair,'left').source,'front-3d');
});

test('an explicitly mismatched frontal pair cannot supply the fallback', () => {
  assert.equal(pairedLungeSpan([front[0],{...front[1],camera:'B'}],
    [sample(1,null,'A'),sample(2,80,'A')],'left'),null);
});

test('an off-frame ankle cannot be used to triangulate lateral lunge depth', () => {
  const landmarks=[],right=[];
  for (const [j,x,y] of [[23,.4,.3],[25,.45,.5],[27,.06,.7]]) {
    landmarks[j]={x,y,visibility:1,presence:1};
    right[j]={...landmarks[j],x:x-.1};
  }
  const result=computeFrameAngles({landmarks,width:1000,height:1000,exerciseId:'lunge',
    stereo:{right,focalPx:1000,baselineM:.4,cx:500,cy:500,leftMs:40,rightMs:40}});
  assert.equal(result.angles.leftKnee,null);
  assert.equal(result.sources.leftKnee,null);
});

test('a rejected depth on the counted leg makes the span provisional even for a brief gap', () => {
  for (const saved of [false,true]) {
    const frames = series(null,3,saved);
    frames[3].rejectedAngles = ['leftKnee'];
    frames[3].angles.leftKnee = null;
    const [rep] = analyzeReps(frames,'lunge');
    assert.equal(rep.quality,'low-confidence');
    assert.equal(rep.extremeAngle,84);
    frames[3].rejectedAngles = ['rightKnee'];
    frames[3].angles.leftKnee = 45;
    assert.equal(analyzeReps(frames,'lunge')[0].quality,'ok');
  }
});

test('an unassigned lunge cannot borrow the support knee during a rejection', () => {
  const frames = series(null);
  frames[7].repSide = null;
  frames[3].rejectedAngles = ['leftKnee'];
  frames[3].angles.rightKnee = 25;
  const [rep] = analyzeReps(frames,'lunge');
  assert.equal(rep.quality,'low-confidence');
  assert.equal(rep.extremeAngle,84);
});
