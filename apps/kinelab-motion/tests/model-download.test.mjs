import test from 'node:test';
import assert from 'node:assert/strict';
import { MediaPipeRunner } from '../src/tracking/mediapipe-runner.mjs';

const vision = async () => ({
  FilesetResolver: {forVisionTasks: async () => ({})},
  PoseLandmarker: {createFromOptions: async (_, options) => {
    assert.ok(options.baseOptions.modelAssetBuffer instanceof Uint8Array);
    return {close() {}};
  }},
});

test('a stalled Heavy transfer aborts and Full starts without retrying Heavy on CPU', async () => {
  const calls=[];
  const runner=new MediaPipeRunner({loadVision:vision,downloadTimeoutMs:15,
    fetchModel:async (url,{signal})=>{
      calls.push(url);
      if (url.includes('heavy')) return new Promise((_,reject)=>{
        signal.addEventListener('abort',()=>reject(signal.reason));
      });
      return new Response(new Uint8Array([1]));
    }});
  assert.equal((await runner.initialize('heavy')).model,'full');
  assert.equal(calls.length,2);
  runner.close();
});

test('closing a pending download cancels fallback',async()=>{
  let ready;
  const started=new Promise(resolve=>{ready=resolve;});
  const runner=new MediaPipeRunner({loadVision:vision,fetchModel:async (_, {signal})=>{
    ready();
    return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason)));
  }});
  const init=runner.initialize();
  await started;
  runner.close();
  assert.equal((await init).stale,true);
  assert.equal(runner.isInitializing,false);
});

test('a tracking library that never loads fails instead of loading forever', async () => {
  const runner = new MediaPipeRunner({ loadVision: () => new Promise(() => {}), fetchModel: async () => new Response(), downloadTimeoutMs: 15 });
  let guard;
  const late = new Promise(resolve => { guard = setTimeout(resolve, 2000, 'still loading'); });
  assert.match(String(await Promise.race([runner.initialize('full').catch(error => error), late])), /took too long/);
  clearTimeout(guard);
  assert.equal(runner.isInitializing, false);
});
