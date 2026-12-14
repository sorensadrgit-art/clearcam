import test from 'node:test';
import assert from 'node:assert/strict';
import {zoomRequest,zoomRange} from '../src/tracking/camera-zoom.mjs';

test('requires a reported, adjustable lens range and actual setting',()=>{
  const t={getCapabilities:()=>({zoom:{min:.5,max:4,step:.1}}),getSettings:()=>({zoom:1}),applyConstraints(){}};
  assert.deepEqual(zoomRange(t),{min:.5,max:4,step:.1,initial:1});
  assert.equal(zoomRange({...t,getSettings:()=>({})}),null);
  assert.equal(zoomRange({...t,getCapabilities:()=>({zoom:{min:1,max:1}})}),null);
  assert.equal(zoomRange({}),null);
});

test('zoom updates retain capture, focus and exposure constraints',()=>{
  const t={getConstraints:()=>({width:1280,zoom:2,advanced:[{zoom:2},{focusMode:'continuous',zoom:1},{exposureCompensation:.5}]})};
  assert.deepEqual(zoomRequest(t,.5),{width:1280,advanced:[{focusMode:'continuous'},{exposureCompensation:.5},{zoom:.5}]});
});

import { bodyVisibility, zoomTarget } from '../src/tracking/camera-zoom.mjs';

test('full-body framing requires fresh points on both sides inside the camera',()=>{
  const p=Array.from({length:33},()=>({x:.5,y:.5,visibility:.9}));
  assert.equal(bodyVisibility(p),'Full body in view');
  for (const [index,change] of [[0,{y:-.1}],[15,{held:true}],[24,{x:1.2}],[25,{visibility:.6}],[28,{presence:.1}],[32,{isPredicted:true}]]) {
    const q=structuredClone(p);
    Object.assign(q[index],change);
    assert.notEqual(bodyVisibility(q),'Full body in view');
  }
  assert.equal(bodyVisibility(null),'Waiting for a person');
});

test('zoom targets respect the device step grid and never invent ultrawide',()=>{
  const lens={min:.5,max:3,step:.2,initial:1.1};
  assert.equal(zoomTarget(lens,1.1,'wide'),.5);
  assert.equal(zoomTarget(lens,.5,'in'),.7);
  assert.equal(zoomTarget(lens,3,'out'),2.7);
  assert.equal(zoomTarget(null,2,'wide'),1);
  assert.equal(zoomTarget({min:1,max:8,step:.1},1.300071,'in'),1.6);
  assert.equal(zoomTarget({...lens,min:1},2,'wide'),1);
});

import {armReadout} from '../src/tracking/camera-zoom.mjs';
test('free mode distinguishes shoulder elevation and screen-relative tilt when hips leave view',()=>{
  const points=[];
  points[11]={x:.25,y:.5,visibility:1};
  points[13]={x:.5,y:.5,visibility:1};
  const angles={leftShoulder:84};
  assert.match(armReadout(points,angles,640,480),/^Left arm tilt 90°/);
  points[23]={x:.25,y:.8,visibility:.98};
  assert.equal(armReadout(points,angles,640,480),'Left shoulder 84°');
  assert.equal(armReadout(points,angles,640,480,['leftShoulder']),'');
  points[13].held=true;
  assert.equal(armReadout(points,angles,640,480),'');
});

import { AngleArcRenderer } from '../src/overlays/angle-arc-renderer.mjs';
test('Free Tracking puts distinct tilt labels at cropped shoulders only with observed upper arms',()=>{
  const points=[];
  for(const i of [11,12,13,14]) points[i]={x:i%2?.25:.75,y:i<13?.3:.6,visibility:1};
  points[13].x=.4;
  const draw=(freeTracking,angles={})=>{
    const labels=[];
    const ctx={save(){},restore(){},beginPath(){},roundRect(){},fill(){},stroke(){},
      measureText:()=>({width:72}),fillText:text=>labels.push(text)};
    AngleArcRenderer.drawLabels(ctx,points,angles,p=>({x:p.x*800,y:p.y*400}),800,400,{freeTracking});
    return labels;
  };
  assert.deepEqual(draw(false),[]);
  assert.deepEqual(draw(true),['Tilt 45°','Tilt 0°']);
  points[13].held=true;
  points[24]={x:.75,y:.8,visibility:1};
  assert.deepEqual(draw(true),[]);
  assert.deepEqual(draw(true,{rightShoulder:84}),['84°']);
});
