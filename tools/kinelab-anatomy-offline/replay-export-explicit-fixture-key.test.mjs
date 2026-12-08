import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import { createReplayCoordinator } from './L07-replay/replay-coordinator.mjs';
import { createAnatomySessionStore } from './L07-replay/input/anatomy-session-store.mjs';
import { selectVisualFrame } from './L07-replay/input/select-visual-frame.mjs';
import { createLegacyExporter } from './L08-export/legacy-export-boundary.mjs';
import { exportToCSV, exportToJSON } from './L08-export/input/export-helpers.mjs';

const source = () => JSON.parse(readFileSync(new URL('./L08-export/fixtures/base-session.json', import.meta.url), 'utf8'));

test('default exports are byte-identical before, during, and after explicitly deleting an opted-in visual sidecar', async () => {
  const pristine = source();
  const id = pristine.session.id;
  const want = {json:exportToJSON(pristine.session),csv:exportToCSV(pristine.session)};
  const map = new Map(), events = [];
  const started = Promise.withResolvers(), releasePut = Promise.withResolvers();
  const db = {
    async put(key, frames) { events.push('put started'); started.resolve(); await releasePut.promise; map.set(key,frames); events.push('put committed'); },
    async get(key) { events.push('get'); return map.get(key); },
    async delete(key) { events.push('delete'); map.delete(key); },
  };
  const store = createAnatomySessionStore({db});
  const coordinator = createReplayCoordinator({store});
  const fromTrustedBase = createLegacyExporter({readBaseSession:key => key === id ? source() : undefined});
  const verifyExports = () => {
    const before = events.slice();
    for (const kind of ['json','csv']) assert.equal(fromTrustedBase(id,kind),want[kind]);
    assert.deepEqual(events,before,'default export must not even query the visual store');
  };
  verifyExports();
  const optIn = {consent:true,manualRecording:true};
  const stockFormatExample = 'session_946684800000';
  assert.deepEqual(coordinator.begin(id,optIn),{status:'invalid'});
  assert.deepEqual(coordinator.begin(stockFormatExample,optIn),{status:'invalid'});
  assert.deepEqual(await store.load(stockFormatExample),{status:'invalid',frames:null});
  assert.deepEqual(events,[]);
  // Temporary fixture-only mapping, not a change to the original ID or a production policy.
  const assignedKeys = new Map([[id,'fixture-sidecar-01']]);
  const sidecarKey = assignedKeys.get(id);
  const entry=coordinator.begin(sidecarKey,optIn);
  assert.equal(entry.status,'ready');
  const good = {version:1,timeMs:100,quality:'good',rigTransforms:[{id:'left-thigh',translation:[0,1,-1],rotation:[0,0,0,1]}]};
  const lost = {version:1,timeMs:200,quality:'lost',rigTransforms:[]};
  const writing=entry.recording.save(()=>[good,lost]);
  await started.promise;
  let droppedReads=0;
  const queued=entry.recording.save(()=>{droppedReads++;return [good];});
  verifyExports();
  const deleting=entry.recording.remove();
  assert.equal(await queued,'skipped');
  assert.equal(droppedReads,0);
  assert.deepEqual(events,['put started']);
  releasePut.resolve();
  assert.equal(await writing,'saved');
  assert.equal(await deleting,'removed');
  assert.deepEqual(events,['put started','put committed','delete']);
  verifyExports();
  assert.equal(map.size,0);
  assert.equal(selectVisualFrame((await store.load(sidecarKey)).frames,150),null);
  assert.deepEqual(source(),pristine);
});
