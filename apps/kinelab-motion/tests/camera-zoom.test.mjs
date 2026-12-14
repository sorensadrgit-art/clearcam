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
