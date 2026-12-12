import assert from 'node:assert/strict';
import test from 'node:test';
import { createDevelopmentLiveBridge } from '../src/anatomy/dev-live-bridge.mjs';

const active = (sessionToken = 2) => ({ active: true, sessionToken, config: { enabled: true, mode: 'anatomy' } });
const off = (sessionToken = 2) => ({ active: false, sessionToken, config: {} });
const sample = (quality = 'good') => ({
  sessionToken: 2, timeMs: quality === 'lost' ? 111 : 100, width: 1280, height: 720,
  quality, image: [{ x: .3, y: .4, z: 0 }], world: null,
});
const deferred = () => {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
};

test('Motion OFF never loads a development surface or borrows a drawing context', async () => {
  const canvas = { hidden: false, getContext: () => assert.fail('canvas acquired') };
  const bridge = createDevelopmentLiveBridge({ canvas, video: {}, loadSurface: () => assert.fail('surface loaded') });
  assert.equal(await bridge.sync(off()), false);
  bridge.offerBody(sample());
  bridge.render(110);
  assert.equal(canvas.hidden, true);
  bridge.dispose();
});

test('a fresh pose is not sufficient: the optional surface must own visible pixels; loss and Stop hide', async () => {
  const canvas = { hidden: true };
  let now = 110, eligible = false, clears = 0, releases = 0;
  const options = { body: true };
  const readOptions = () => options;
  const onVisualFrame = () => {};
  const clock = () => now;
  const bridge = createDevelopmentLiveBridge({
    canvas, video: {}, clock, readOptions, onVisualFrame,
    loadSurface: async () => input => {
      assert.equal(input.canvas, canvas);
      assert.equal(input.readOptions, readOptions);
      assert.equal(input.onVisualFrame, onVisualFrame);
      assert.equal(input.clock, clock);
      return { draw: () => eligible, clear() { clears++; }, dispose() { releases++; } };
    },
  });
  assert.equal(await bridge.sync(active()), true);
  bridge.offerBody(sample());
  bridge.render(110);
  assert.equal(canvas.hidden, true);
  eligible = true;
  bridge.render(110);
  assert.equal(canvas.hidden, false);
  now = 120;
  bridge.offerBody(sample('lost'));
  bridge.render(120);
  assert.equal(canvas.hidden, true);
  assert.equal(clears, 1);
  await bridge.sync(off(3));
  assert.equal(releases, 1);
  assert.equal(canvas.hidden, true);
  assert.equal(bridge.ready, false);
});

test('a no-draw frame never unhides the real canvas, even transiently', async () => {
  let hidden = true, eligible = false;
  const changes = [];
  const canvas = { get hidden() { return hidden; }, set hidden(next) { changes.push(next); hidden = next; } };
  const bridge = createDevelopmentLiveBridge({
    canvas, video: {}, clock: () => 110,
    loadSurface: async () => input => {
      assert.equal(input.canvas, canvas);
      return { draw: () => eligible, clear() {}, dispose() {} };
    },
  });
  assert.equal(await bridge.sync(active()), true);
  bridge.offerBody(sample());
  bridge.render(110);
  bridge.render(111);
  assert.deepEqual(changes, []);

  eligible = true;
  bridge.render(112);
  bridge.render(113);
  assert.deepEqual(changes, [false]);
  eligible = false;
  bridge.render(114);
  bridge.render(115);
  assert.deepEqual(changes, [false, true]);
  bridge.dispose();
});

test('Stop while loading prevents old construction; a newer generation can attach', async () => {
  const first = deferred(), started = deferred();
  let imports = 0, creates = 0;
  const bridge = createDevelopmentLiveBridge({
    canvas: { hidden: true }, video: {},
    loadSurface() {
      if (++imports === 1) {
        started.resolve();
        return first.promise;
      }
      return () => { creates++; return { draw() {}, clear() {}, dispose() {} }; };
    },
  });
  const old = bridge.sync(active());
  await started.promise;
  await bridge.sync(off(3));
  const current = bridge.sync(active(4));
  first.resolve(() => assert.fail('revoked surface constructed'));
  assert.equal(await old, false);
  assert.equal(await current, true);
  assert.equal(imports, 2);
  assert.equal(creates, 1);
  bridge.dispose();
});
