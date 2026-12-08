import assert from 'node:assert/strict';
import test from 'node:test';
import { createReplayReferenceSurface, createReplayView } from '../src/anatomy/dev-replay-view.mjs';

const turn = () => new Promise(resolve => setImmediate(resolve));
const defer = () => {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
};
const frame = (timeMs, rotation = [0, 0, 0, 1]) => ({
  version: 1, timeMs, quality: 'good',
  rigTransforms: [{ id: 'left-upper-arm', translation: [0, 0, 0], rotation }],
});

function canvasFixture() {
  const calls = [];
  const context = Object.fromEntries(['beginPath', 'clearRect', 'moveTo', 'lineTo', 'save', 'restore', 'stroke']
    .map(name => [name, (...args) => calls.push([name, ...args])]));
  const canvas = { width: 320, height: 240, hidden: true, getContext: kind => kind === '2d' ? context : null };
  return { canvas, calls };
}

test('replay draws a detached, unmirrored limb reference without opening video or inferring poses', () => {
  const { canvas, calls } = canvasFixture();
  const surface = createReplayReferenceSurface(canvas);
  assert.equal(surface.draw(frame(30)), true);
  assert.equal(canvas.hidden, false);
  const origin = calls.find(([method]) => method === 'moveTo');
  const tip = calls.find(([method]) => method === 'lineTo');
  assert.deepEqual(origin, ['moveTo', 160, 120]);
  assert.ok(tip[1] > origin[1]);
  assert.equal(tip[2], origin[2]);
  calls.length = 0;
  assert.equal(surface.draw(frame(70, [0, 0, 1, 0])), true);
  assert.ok(calls.find(([method]) => method === 'lineTo')[1] < origin[1], 'stored rotation changes the displayed orientation');
  assert.equal(surface.draw({ ...frame(72), handLandmarks: [] }), false);
  assert.equal(canvas.hidden, true);
  assert.ok(calls.some(([method]) => method === 'clearRect'));
  assert.equal(surface.draw({ ...frame(73), quality: 'partial' }), false);
  surface.dispose();
  assert.equal(surface.draw(frame(75)), false);
  assert.equal(canvas.hidden, true);
});

test('view does not open unless explicitly allowed, and handles only the selected timeline sample', async () => {
  const calls = [];
  const runtime = {
    open: async options => { calls.push(['open', options]); return { status: 'loaded', lease: 'scope' }; },
    seek: async (lease, timeMs) => { calls.push(['seek', lease, timeMs]); return frame(timeMs); },
    revoke(){},
  };
  const surface = { clear() {}, draw: f => calls.push(['draw', f.timeMs]), dispose() {} };
  const baseRecord = { id: 'session_0' };
  const view = createReplayView({ runtime, surface });
  view.showSample({ timeMs: 18 });
  assert.deepEqual(calls, []);
  assert.equal(await view.open({ consent: 'true', manualRecording: true, baseRecord }), 'skipped');
  assert.equal(await view.open({ consent: true, manualRecording: true, baseRecord }), 'loaded');
  view.showSample({ timeMs: 100, index: 3, playbackTimeMs: 165 });
  view.showSample({ timeMs: 100, index: 3, playbackTimeMs: 180 });
  await turn();
  assert.deepEqual(calls, [
    ['open', { consent: true, manualRecording: true, baseRecord }], ['seek', 'scope', 100], ['draw', 100],
  ]);
  view.dispose();
});

test('latest selection wins on rewind and a retired view cannot publish late results', async () => {
  const first = defer(), second = defer(), third = defer();
  const requests = [first, second, third];
  const times = [];
  const painted = [];
  let revoked = 0;
  const runtime = {
    open: async () => ({ status: 'loaded', lease: 'current' }),
    seek: (_, time) => { times.push(time); return requests.shift().promise; },
    revoke() { revoked++; },
  };
  const surface = { clear() { painted.push(null); }, draw: f => painted.push(f.timeMs), dispose() {} };
  const view = createReplayView({ runtime, surface });
  await view.open({ consent: true, manualRecording: true, baseRecord: {} });
  view.showSample({ timeMs: 400 });
  view.showSample({ timeMs: 410 });
  view.showSample({ timeMs: 20 });
  assert.deepEqual(times, [400]);
  first.resolve(frame(400));
  await turn();
  assert.deepEqual(times, [400, 20]);
  assert.ok(!painted.includes(400));
  second.resolve(frame(20));
  await turn();
  assert.equal(painted.at(-1), 20);
  view.showSample({ timeMs: 22 });
  view.close();
  third.resolve(frame(22));
  await turn();
  assert.ok(!painted.includes(22));
  assert.equal(painted.at(-1), null);
  assert.equal(revoked, 1);
});

test('a cancelled pending open cannot accept a late lease or read a timeline sample', async () => {
  const pending = defer();
  const revocations = [];
  const runtime = {
    open: () => pending.promise, seek() { assert.fail('retired view sought'); },
    revoke(...args) { revocations.push(args); },
  };
  const view = createReplayView({ runtime, surface: { clear() {}, draw() { assert.fail('retired view drew'); }, dispose() {} } });
  const opening = view.open({ consent: true, manualRecording: true, baseRecord: {} });
  view.close();
  pending.resolve({ status: 'loaded', lease: 'late' });
  assert.equal(await opening, 'stale');
  view.showSample({ timeMs: 0 });
  assert.deepEqual(revocations, [[], ['late']]);
});
