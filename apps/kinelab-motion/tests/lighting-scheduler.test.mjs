import test from 'node:test';
import assert from 'node:assert/strict';
import { scheduleLighting } from '../src/precision/image-quality.mjs';

test('lighting work is deferred once, drops retired cameras and survives missing idle callbacks', () => {
  const pending = [], samples = [];
  const session = { active:true, sessionToken:1 };
  const enqueue = fn => pending.push(fn);
  const sample = () => samples.push(session.sessionToken);
  scheduleLighting(session, sample, enqueue);
  scheduleLighting(session, sample, enqueue);
  assert.equal(pending.length,1);
  assert.deepEqual(samples,[]);
  session.sessionToken++;
  scheduleLighting(session, sample, enqueue);
  pending.shift()();
  assert.deepEqual(samples,[]);
  pending.shift()();
  assert.deepEqual(samples,[2]);
  scheduleLighting(session, sample, enqueue);
  session.active=false;
  pending.shift()();
  assert.deepEqual(samples,[2]);
  session.active=true;
  scheduleLighting(session, sample, null);
  assert.deepEqual(samples,[2,2]);
});
