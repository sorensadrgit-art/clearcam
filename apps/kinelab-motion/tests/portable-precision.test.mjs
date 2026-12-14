import test from 'node:test';
import assert from 'node:assert/strict';
import { JointLocks, movementReport, compareObservation } from '../src/precision/portable.mjs';

const points = () => Array.from({length:33}, (_,i) => ({
  x:i%2 ? .3 : .7, y:.1+i*.025, z:0, visibility:.94, presence:.95
}));
const sample = (timeMs,extra={}) => ({timeMs,landmarks:points(),world:points(),angles:{leftKnee:150,rightKnee:130},...extra});

test('short occlusions affect a single side, never fill measurements, and expire',()=>{
  const tracker=new JointLocks();
  const p=points();
  assert.equal(tracker.update(sample(0)).leftKnee.state,'locked');
  p[27].visibility=0;
  const row=tracker.update(sample(100,{landmarks:p}));
  assert.equal(row.leftKnee.state,'recovering');
  assert.equal(row.leftKnee.value,null);
  assert.equal(row.rightKnee.state,'locked');
  assert.equal(tracker.update(sample(251,{landmarks:p})).leftKnee.state,'hidden');
  assert.equal(tracker.update(sample(310)).leftKnee.value,150);
  assert.equal(tracker.update(sample(320,{swapped:true})).leftKnee.value,null);
  tracker.reset();
  assert.equal(tracker.update(sample(330,{landmarks:p})).leftKnee.state,'hidden');
});

test('calibration uses stable observations, resets across source changes and rejects gross chain changes',()=>{
  const tracker=new JointLocks();
  for(let i=0;i<=14;i++) tracker.update(sample(i*90));
  const world=points();world[27].y+=.3;
  const row=tracker.update(sample(1400,{world}));
  assert.equal(row.leftKnee.state,'check');
  assert.equal(row.leftKnee.value,null);
  assert.equal(row.rightKnee.baseline,130);
  assert.equal(tracker.update(sample(20)).rightKnee.baseline,null);
});

const compact = p => p.map(q=>[q.x,q.y,q.z,q.visibility]);
const frames = Array.from({length:24},(_,i)=>({timeMs:i*100,landmarks:compact(points()),angles:{leftKnee:160-i,rightKnee:130}}));
test('report excludes rejected and missing joints, preserves input and separates sides',()=>{
  const input=structuredClone(frames);
  input[0].rejected=1; input[1].rejectedAngles=['leftKnee']; input[2].landmarks[27][3]=0;
  const original=structuredClone(input);
  const report=movementReport({exerciseId:'squat',frames:input});
  assert.equal(report.leftKnee.count,21);
  assert.equal(report.rightKnee.count,23);
  assert.equal(report.rightKnee.span,0);
  assert.ok(report.leftKnee.span>0);
  assert.deepEqual(input,original);
});
test('second model only compares same-frame observed chains',()=>{
  const p=points();
  const diffs=compareObservation(frames[0],p,640,480);
  assert.equal(diffs.leftKnee,0);
  assert.equal(compareObservation({...frames[0],rejected:1},p,640,480).leftKnee,undefined);
  p[27].visibility=.2;
  assert.equal(compareObservation(frames[0],p,640,480).leftKnee,undefined);
});

import { closestFrame } from '../src/precision/review.mjs';
import { exerciseJoints } from '../src/ui/portable-panel.mjs';

test('replay aligns to nearest observation within 50 ms even after a long dropout',()=>{
  const samples=[{timeMs:40},{timeMs:900}];
  assert.equal(closestFrame(samples,859),samples[1]);
  assert.equal(closestFrame(samples,800),null);
  assert.equal(closestFrame(samples,90),samples[0]);
  assert.equal(closestFrame([],90),null);
});
test('all movements select their own report joints',()=>{
  for (const id of ['lunge','single_leg_balance','sit_to_stand','squat']) assert.deepEqual(exerciseJoints(id),['Knee','Hip']);
  for (const id of ['shoulder_abduction','shoulder_flexion']) assert.deepEqual(exerciseJoints(id),['Shoulder','Elbow']);
  assert.equal(exerciseJoints('free').length,4);
});
test('poor light, repeated timestamps and movement do not create personal references',()=>{
  const tracker=new JointLocks();
  for(let i=0;i<20;i++) tracker.update(sample(i*100,{lighting:'poor'}));
  assert.equal(tracker.update(sample(2000)).leftKnee.baseline,null);
  for(let i=0;i<20;i++) tracker.update(sample(2000));
  for(let i=1;i<=20;i++) tracker.update(sample(2000+i*100,{angles:{leftKnee:i%2?95:145}}));
  assert.equal(tracker.update(sample(4100)).leftKnee.baseline,null);
});
test('hidden raw samples cannot influence the refined range of nearby measurements',()=>{
  const a=structuredClone(frames);
  a[12].landmarks[27][3]=0;
  const b=structuredClone(a);
  b[12].angles.leftKnee=5;
  assert.deepEqual(movementReport({frames:a}),movementReport({frames:b}));
});

import { movementDetail } from '../src/precision/portable.mjs';
test('exercise summaries use paired samples, skip rejected frames and distinguish balance from angle ROM',()=>{
  const sample=structuredClone(frames);
  sample[0].rejected=1;
  sample[1].rejectedAngles=['leftKnee'];
  assert.match(movementDetail({frames:sample,exerciseId:'squat'}),/22 paired/);
  assert.match(movementDetail({frames:sample,exerciseId:'sit_to_stand'}),/22 paired/);
  assert.match(movementDetail({frames:sample,exerciseId:'lunge'}),/right 22/);
  assert.match(movementDetail({frames:sample,exerciseId:'single_leg_balance'}),/0.0%/);
  assert.match(movementDetail({frames:sample,exerciseId:'free'}),/sample · 2/);
  assert.match(movementDetail({frames:sample,exerciseId:'shoulder_flexion'}),/Too few/);
  for(const f of sample) f.angles={leftShoulder:40,rightShoulder:65};
  assert.match(movementDetail({frames:sample,exerciseId:'shoulder_abduction'}),/25.0°/);
});
test('sustained absence discards the prior person reference',()=>{
  const tracker=new JointLocks();
  for(let i=0;i<15;i++)tracker.update(sample(i*100));
  assert.equal(tracker.update(sample(1500)).leftKnee.baseline,150);
  for(let i=16;i<35;i++)tracker.update(sample(i*100,{landmarks:null}));
  assert.equal(tracker.update(sample(3500)).leftKnee.baseline,null);
});

test('a flagged chain cannot claim a lock or establish a baseline in adaptive mode',()=>{
  for (const validity of [{jumps:[25]}, {limbChanges:['leftShank']}, {landmarks:{27:{valid:false}}}]) {
    const locks=new JointLocks();
    let rows;
    for(let i=0;i<=12;i++) rows=locks.update(sample(i*100,{validity}));
    assert.equal(rows.leftKnee.value,null);
    assert.equal(rows.leftKnee.baseline,null);
    assert.equal(rows.rightKnee.baseline,130);
    assert.equal(locks.update(sample(1300)).leftKnee.value,150);
  }
});

test('high refresh cameras can calibrate after one stable second',()=>{
  const locks=new JointLocks();
  let row;
  for(let i=0;i<=125;i++) row=locks.update(sample(i*8)).leftKnee;
  assert.equal(row.baseline,150);
});

test('long unilateral occlusion expires only the hidden joint reference',()=>{
  const locks=new JointLocks();
  for(let i=0;i<=12;i++) locks.update(sample(i*100));
  const landmarks=points();
  landmarks[27].visibility=0;
  for(let i=13;i<=30;i++) locks.update(sample(i*100,{landmarks}));
  const rows=locks.update(sample(3100));
  assert.equal(rows.leftKnee.baseline,null);
  assert.equal(rows.rightKnee.baseline,130);
});

test('lost detection keeps recovery and hidden states even with invalid landmarks',()=>{
  const locks=new JointLocks();
  locks.update(sample(0));
  const lost={landmarks:null,validity:{subjectLost:true}};
  assert.equal(locks.update(sample(100,lost)).leftKnee.state,'recovering');
  assert.equal(locks.update(sample(400,lost)).leftKnee.state,'hidden');
});
import { PortablePanel } from '../src/ui/portable-panel.mjs';
test('setup reports missing joints even when the opposite side is ready',()=>{
  const panel=Object.create(PortablePanel.prototype);
  panel.note={};
  const locks=new JointLocks();
  let rows;
  for(let i=0;i<=12;i++) rows=locks.update(sample(i*100));
  panel.cells=Object.fromEntries(Object.keys(rows).map(key=>[key,{dataset:{}}]));
  try {
    panel.render(rows,'squat');
    assert.match(panel.note.textContent,/2 of 4/);
    assert.match(panel.note.textContent,/hips, knees and ankles/i);
  } finally { clearTimeout(panel.deadline); }
});
