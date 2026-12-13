import test from 'node:test';
import assert from 'node:assert/strict';
import * as rom from '../src/biomechanics/frame-angles.mjs';

function sample(degrees, timeMs, length = 100) {
  const landmarks = [];
  const theta = degrees * Math.PI / 180;
  for (const [i,x,y] of [[23, 300+length*Math.cos(theta),200+length*Math.sin(theta)],
    [25,300,200],[27,400,200]]) landmarks[i] = {x:x/600,y:y/400,visibility:.95};
  return {landmarks, timeMs, width:600, height:400, camera:'A'};
}
const windowAt = (deg,t) => [-2,-1,0,1,2].map(i => sample(deg,t+i*30));

test('lateral projection stays separate from spatial ROM and flags a shortened thigh', () => {
  const a = windowAt(170,100);
  const b = windowAt(15,800).map(r => sample(15,r.timeMs,35));
  for (const r of [...a,...b]) r.angles = {leftKnee:98};
  const value = rom.projectedLungeSpan(a,b,'left');
  assert.equal(value.projectedSpanDeg,155);
  assert.equal(value.quality,'low-confidence');
  assert.equal(value.foreshortened,true);
  assert.equal(value.romDeg,undefined);
});

test('Bulgarian split squat rejects isolated detector spikes without shifting the marked endpoints', () => {
  const start=windowAt(155,100), depth=windowAt(80,700);
  start[2]=sample(176,100);
  depth[2]=sample(55,700);
  const result=rom.projectedLungeSpan(start,depth,'left');
  assert.equal(result.projectedSpanDeg,75);
  assert.equal(result.quality,'projected');
});

test('curtsy crossover keeps weak rest provisional and never borrows a limb or camera', () => {
  const a=windowAt(160,100), b=windowAt(65,800);
  a[2].landmarks[25].visibility=.6;
  assert.equal(rom.projectedLungeSpan(a,b,'left').quality,'low-confidence');
  assert.equal(rom.projectedLungeSpan(a,b,'right'),null);
  b[2].camera='B';
  assert.equal(rom.projectedLungeSpan(a,b,'left'),null);
  b[2].camera='A';
  a[2].landmarks[25].isStale=true;
  assert.equal(rom.projectedLungeSpan(a,b,'left'),null);
});

test('invalid timing, occlusion and rejected frames cannot supply a projected span', () => {
  for(const change of [{timeMs:1000},{rejected:true},{width:800},{subjectId:'other'}]){
    const a=windowAt(160,100), b=windowAt(60,800);
    Object.assign(a[2],change);
    assert.equal(rom.projectedLungeSpan(a,b,'left'),null);
  }
});

test('frontal collapse pauses guided depth on the affected side only', () => {
  const frame=sample(20,100,30);
  const risks=rom.lungeProjectionRisks(frame.landmarks,600,400,{leftKnee:68,rightKnee:110});
  assert.deepEqual(risks,['leftKnee']);
  assert.deepEqual(rom.lungeProjectionRisks(frame.landmarks,600,400,{leftKnee:21}),[]);
});

import { deriveGuidedRom } from '../src/ui/guided-rom.mjs';

test('guided lunge target does not jump to the straight support leg', () => {
  const landmarks = Array.from({length:33}, () => ({x:.4,y:.6,visibility:1}));
  const input = {live:true,usable:true,exerciseId:'lunge',landmarks,
    angles:{leftKnee:52,rightKnee:161},targetDeg:90,view:{projectionRisks:['leftKnee']}};
  const paused = deriveGuidedRom(input);
  assert.equal(paused.value,null);
  assert.equal(paused.reached,false);
  assert.match(paused.cue,/Foreshortened/);
  assert.equal(deriveGuidedRom({...input,side:'right'}).key,'rightKnee');
  assert.equal(deriveGuidedRom({...input,view:{}}).key,'leftKnee');
});

test('Bulgarian endpoint uses a matching still pass to reduce persistent tracking lag', () => {
  const a = windowAt(155,100), b = windowAt(75,700);
  for (const row of b) row.still = sample(85,row.timeMs);
  assert.equal(rom.projectedLungeSpan(a,b,'left').projectedSpanDeg,75);
});

test('curtsy retains weak tracked endpoint and ignores unreliable still landmarks', () => {
  const a = windowAt(160,100), b = windowAt(65,800);
  for (const row of a) {
    row.landmarks[25].visibility = .6;
    row.still = sample(150,row.timeMs);
    row.still.landmarks[25].visibility = .53;
  }
  for (const row of b) row.still = sample(71,row.timeMs);
  const result = rom.projectedLungeSpan(a,b,'left');
  assert.equal(result.projectedSpanDeg,92);
  assert.equal(result.quality,'low-confidence');
});

test('lateral still refinement preserves foreshortening and cannot supply a missing leg', () => {
  const a = windowAt(170,100), b = windowAt(25,800).map(r => sample(25,r.timeMs,35));
  for (const row of b) row.still = sample(15,row.timeMs,35);
  const result = rom.projectedLungeSpan(a,b,'left');
  assert.equal(result.projectedSpanDeg,150);
  assert.equal(result.foreshortened,true);
  assert.equal(result.quality,'low-confidence');
  b[2].landmarks[25] = null;
  assert.equal(rom.projectedLungeSpan(a,b,'left'),null);
});

test('reject mismatched still view, time, subject, dimensions and gross joint displacement', () => {
  for (const patch of [{timeMs:0},{subjectId:'other'},{width:300},{camera:'B'},{rejected:true},
    {landmarks:sample(20,100).landmarks}]) {
    const a = windowAt(160,100), b = windowAt(65,800);
    for (const row of a) row.still = {...sample(150,row.timeMs),...patch};
    assert.equal(rom.projectedLungeSpan(a,b,'left').projectedSpanDeg,95);
  }
});

test('weak crossover uses aligned reverse tracking without increasing confidence', () => {
  const a = windowAt(160,100), b = windowAt(65,800);
  for (const row of a) {
    row.landmarks[25].visibility = .6;
    row.backward = sample(154,row.timeMs);
    row.backward.landmarks[25].visibility = .62;
  }
  const result = rom.projectedLungeSpan(a,b,'left');
  assert.equal(result.projectedSpanDeg,92);
  assert.equal(result.quality,'low-confidence');
  for (const row of a) row.backward.landmarks[25].isStale = true;
  assert.equal(rom.projectedLungeSpan(a,b,'left').projectedSpanDeg,95);
});
