import test from 'node:test';
import assert from 'node:assert/strict';
import { calibrate, project, stereoAngle, matchTime, alignClock, TiltPair, scorePairs, solvePoint } from '../src/paired/math.mjs';

const cameras=[[.6,0,.05,.5,0,.6,.05,.5,0,0,.1,1],[.05,0,-.6,.5,.05,.6,0,.5,.1,0,0,1]];
const cube=Array.from({length:8},(_,i)=>[i&1,i>>1&1,i>>2&1].map(n=>n-.5));
const sample=[[0,-.3,0],[0,0,0],[.25,0,.12]];
const views=cameras.map(p=>sample.map(x=>project(p,x)));
test('calibration recovers perspective from ordered corners and rejects planar points',()=>{
  const models=cameras.map(p=>calibrate(cube,cube.map(x=>project(p,x))));
  assert.ok(Math.abs(stereoAngle(models,views)-90)<1e-6);
  assert.throws(()=>calibrate(cube.map(([x,y])=>[x,y,0]),cube.map(x=>project(cameras[0],x))));
  assert.equal(solvePoint([models[0],models[0]],[views[0][0],views[0][0]]),null);
});
test('occlusion, bad reprojection and invalid values suppress stereo',()=>{
  for (const bad of [null,[.5,.7],[NaN,0],[0,2]]) {
    const v=structuredClone(views);v[1][1]=bad;
    assert.equal(stereoAngle(cameras,v),null);
  }
});
test('timing excludes old, unmatched and delayed samples',()=>{
  assert.deepEqual(alignClock(100,220,225,145),{offset:100,rtt:40});
  assert.equal(alignClock(100,200,210,400),null);
  assert.equal(matchTime([{time:310},{time:350}],340,380)?.time,350);
  assert.equal(matchTime([{time:350}],410,420),null);
  assert.equal(matchTime([{time:350}],360,900),null);
});
test('wearable pair needs fresh aligned samples and explicit zero; handles wrap and disconnect',()=>{
  const pair=new TiltPair();
  pair.put('thigh',179,0);pair.put('shin',-179,10);
  assert.equal(pair.read(12),null);assert.ok(pair.zero(15));
  pair.put('shin',-119,100);assert.equal(pair.read(105),null);
  pair.put('thigh',179,108);assert.equal(pair.read(109),60);
  assert.equal(pair.read(500),null);
  pair.reset();assert.equal(pair.read(110),null);
});
test('missing observations count against reference coverage, never as zero error',()=>{
  assert.deepEqual(scorePairs([[80,83],[70,66],[90,null]]),{total:3,n:2,mae:3.5,bias:-.5,p95:4});
  assert.equal(scorePairs([[10,null]]).mae,null);
});

import { parsePitch } from '../src/paired/sensors.mjs';
import { compareLabels } from '../../../tools/clearcam-validation/score.mjs';

test('wearable packet accepts one finite signed pitch only',()=>{
  const parse=s=>parsePitch(new TextEncoder().encode(s));
  assert.equal(parse('-21.50\n'),-21.5);
  for(const s of ['','NaN','20 40','181','1.1.1','-182','0'.repeat(21)])assert.equal(parse(s),null);
});

test('COCO left leg maps to landmarks 23,25,27 and excludes invisible labels',()=>{
  const coords=Array(51).fill(0),points=[];
  for(const [i,x,y] of [[11,.4,.2],[13,.4,.5],[15,.7,.5],[12,.6,.2]]){
    coords.splice(3*i,3,x,y,2);
    points[i+12]={x,y,visibility:1};
  }
  const score=()=>compareLabels([{id:'leg',width:400,height:600,labels:[[0,.5,.5,1,1,...coords]],points}]);
  assert.equal(score().byJoint.Knee.mae,0);
  assert.equal(score().details[0].expected,90);
  points[25].visibility=.1;
  assert.equal(score().overall.n,0);
  coords[47]=1;
  assert.equal(score().overall.total,0);
});

test('validation distinguishes detection failure, person mismatch and missing chain',()=>{
  const coords=Array(51).fill(0), points=[];
  for(const [i,x,y] of [[11,.4,.2],[13,.4,.5],[15,.7,.5],[12,.6,.2]]){
    coords.splice(i*3,3,x,y,2);
    points[i+12]={x,y,visibility:1};
  }
  const row={id:'leg',width:400,height:600,labels:[[0,.5,.5,1,1,...coords]]};
  const wrong=structuredClone(points);wrong[23].x=1.1;
  const hidden=structuredClone(points);hidden[27].visibility=.1;
  const report=compareLabels([row,{...row,points:wrong},{...row,points:hidden},{...row,points}]);
  assert.deepEqual(report.missing,{noPose:1,torsoMismatch:1,unreliableChain:1});
  assert.equal(report.overall.total,4);
  assert.equal(report.overall.n,1);
});
