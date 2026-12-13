import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { DeviceLevel } from '../src/tracking/device-level.mjs';
import { WorkerBridge } from '../src/tracking/worker-bridge.mjs';
import { MediaPipeRunner, CDN_BASE } from '../src/tracking/mediapipe-runner.mjs';
import { SessionStorage } from '../src/sessions/session-storage.mjs';
import { TimelinePlayer } from '../src/sessions/timeline-player.mjs';
import { PrecisionEngine } from '../src/precision/precision-engine.mjs';
import { generateSquatSequence } from '../bench/synthetic-pose.mjs';

test('default sensor clock timestamps gravity and SSR declines worker inference', () => {
  const level = new DeviceLevel();
  level.update({x: 0, y: 9.81, z: 0});
  assert.ok(Number.isFinite(level.lastAt));
  assert.equal(new WorkerBridge().worker, null);
  assert.equal(WorkerBridge.probeFeasibility().supported, false);
});

test('default SDK import resolves the configured ESM path without network', async () => {
  const hook = registerHooks({resolve(specifier, context, next) {
    if (specifier === CDN_BASE + '/+esm') return {url:'data:text/javascript,export const fixture=true',shortCircuit:true};
    return next(specifier,context);
  }});
  try { assert.equal((await new MediaPipeRunner().loadVision()).fixture,true); }
  finally { hook.deregister(); }
});

test('precision panel ranks repeated rejection causes after reacquisition', () => {
  const e = new PrecisionEngine('lowLight');
  const pose = generateSquatSequence({reps: 1, seed: 3}).frames[0].landmarks;
  for (let i=0;i<4;i++) {
    e.noteImageQuality({level:i<2 ? 'poor':'good'});
    e.validate(pose,i*33,.55,16/9);
    e.judge({timeMs:i*33,measurementAvailable:i!==2});
  }
  assert.equal(e.status().level,'unreliable');
  assert.ok(e.status().reason);
});

test('clearing a session index removes only indexed motion data', () => {
  const values = new Map([['kinelab_sessions_index_v1','[{"id":"s"}]'],['kinelab_session_data_s','abcd'],['other','ok']]);
  const store = new SessionStorage({storage:{getItem:k=>values.get(k),removeItem:k=>values.delete(k)}});
  assert.deepEqual(store.getStorageEstimate(),{count:1,bytes:8});
  store.clearAll();
  assert.deepEqual([...values],[['other','ok']]);
});

test('video frame callbacks follow playback and ending selects the last frame', () => {
  const player = new TimelinePlayer();
  const video = new EventTarget();
  let tick;
  Object.assign(video,{currentTime:0,play(){video.dispatchEvent(new Event('play'));},pause(){video.dispatchEvent(new Event('pause'));},
    requestVideoFrameCallback(fn){tick=fn;return 1;},cancelVideoFrameCallback(){}});
  player.loadSession({frames:[{timeMs:0},{timeMs:40},{timeMs:80}]});
  player.attachVideoElement(video);
  player.toggle();
  video.currentTime=.055;
  tick();
  assert.equal(player.currentFrameIdx,1);
  video.dispatchEvent(new Event('ended'));
  assert.equal(player.currentFrameIdx,2);
  assert.equal(player.isPlaying,false);
  player.detachVideoElement();
});
