import test from 'node:test';
import assert from 'node:assert/strict';
import { sampleIndex } from '../src/sessions/annotated-export.mjs';

test('export follows video time without borrowing future or stale angles', () => {
  const frames = [{timeMs:100,angles:{leftKnee:90}}, {timeMs:500,angles:{rightHip:60}}];
  assert.equal(sampleIndex(frames, 99), -1);
  assert.equal(sampleIndex(frames, 100), 0);
  assert.equal(sampleIndex(frames, 351), -1);
  assert.equal(sampleIndex(frames, 500), 1);
  assert.equal(sampleIndex([], 0), -1);
});

test('export uses last sample at repeated timestamps', () => {
  const frames = [{timeMs:10},{timeMs:10,rejected:1}];
  assert.equal(sampleIndex(frames, 10), 1);
});
