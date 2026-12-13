import test from 'node:test';
import assert from 'node:assert/strict';
import * as framing from '../src/tracking/framing-assistant.mjs';
import { PerformanceMonitor } from '../src/tracking/performance-monitor.mjs';
import { PoseContinuity } from '../src/tracking/pose-continuity.mjs';
import { PoseFilter } from '../src/filters/pose-filter.mjs';

test('coach waits for stable framing, limits repetition and confirms reacquisition once', () => {
  const coach = new framing.FramingCoach();
  const bad = { status: 'inadequate', guidance: 'Show your ankle' };
  const good = { status: 'optimal' };
  const tick = (ms, f) => coach.update(f, ms);
  assert.equal(tick(0, bad), null);
  assert.equal(tick(200, good), null);
  assert.equal(tick(400, bad), null);
  for (let i=600;i<1400;i+=200) assert.equal(tick(i,bad),null);
  assert.equal(tick(1400,bad),bad.guidance);
  for (let i=1600;i<5000;i+=200) assert.equal(tick(i,bad),null);
  for (let i=5000;i<5800;i+=200) assert.equal(tick(i,good),null);
  assert.equal(tick(5800,good),'Camera framing restored.');
  assert.equal(tick(6000,good),null);
  assert.equal(tick(6100,bad),null);
  assert.equal(tick(10000,bad),null);
  coach.reset();
  assert.equal(tick(10100,good),null);
});

test('offscreen ankle cannot drag the returning observed landmark outside the frame', () => {
  const filter = new PoseFilter();
  const sample = (t,y) => filter.filter(Array.from({length:33},(_,i)=>({x:.5,y:i===27?y:.5,visibility:1})),t)[27];
  sample(0,.96);
  const cropped = sample(40,1.12);
  assert.equal(cropped.isReliable,false);
  const returned = sample(80,.74);
  assert.equal(returned.y,.74);
  assert.equal(returned.wasOutlier,false);
});

test('reacquired knee cannot project velocity through an occlusion or refresh on outliers', () => {
  const c=new PoseContinuity();
  const sample=(x,ms,extra={})=>c.observe(Array.from({length:33},(_,i)=>i===25?{x,y:.5,visibility:1,...extra}:null),ms);
  sample(.4,0);sample(.5,30,{visibility:0});sample(.46,60);sample(.49,90,{wasOutlier:true});
  const p=c.sample(100).landmarks[25];
  assert.equal(p.isStale,true);
  assert.equal(p.x,.46);
  assert.equal(p.staleAgeMs,40);
});

test('fast performance sampling preserves controller inputs and full percentile reports', () => {
  const perf=new PerformanceMonitor();
  for(const v of [9,1,4,7,2]) perf.recordPipelineLatency('overlay',v,'capture');
  const fast=perf.getMetrics(false);
  assert.equal(fast.captureToOverlayP50,undefined);
  const full=perf.getMetrics();
  assert.equal(full.captureToOverlayP50,4);
  assert.equal(full.captureToOverlayP95,9);
  for(const key of Object.keys(fast)) assert.equal(fast[key],full[key]);
});