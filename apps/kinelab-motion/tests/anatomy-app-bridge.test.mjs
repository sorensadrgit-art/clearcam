import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as turn } from 'node:timers/promises';
import { DEFAULT_SETTINGS } from '../src/settings/settings-schema.mjs';
import { createAnatomyAppBridge } from '../src/anatomy/app-bridge.mjs';

const on = Object.freeze({ ...DEFAULT_SETTINGS.anatomy, enabled: true, mode: 'anatomy' });
const active = (sessionToken = 4, config = on) => ({ active: true, sessionToken, config });
const stop = sessionToken => ({ ...active(sessionToken), active: false });

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function surface(overrides = {}) {
  const calls = { drawn: [], cleared: 0, disposed: 0 };
  return {
    calls,
    draw(frame) { calls.drawn.push(frame); },
    clear() { calls.cleared++; },
    dispose() { calls.disposed++; },
    ...overrides,
  };
}

function fixture(options = {}) {
  const canvas = { hidden: false };
  const video = {};
  const inputs = [];
  const renderer = surface();
  const errors = [];
  let now = 1020;
  const bridge = createAnatomyAppBridge({
    canvas, video, clock: () => now,
    createRenderer(input) { inputs.push(input); return renderer; },
    onError(error) { errors.push(error); },
    ...options,
  });
  return { bridge, canvas, video, inputs, renderer, errors, setNow: value => { now = value; } };
}

function body(overrides = {}) {
  return {
    sessionToken: 4, timeMs: 1000, width: 1280, height: 720, quality: 'partial',
    image: [{ x: 0.31, y: 0.62, z: -0.12, visibility: 0.8, scoredAngle: 90 }, null],
    world: [{ x: -0.21, y: 0.42, z: 0.13, presence: 0.92 }, null],
    ...overrides,
  };
}

function drawn(renderer) {
  return renderer.calls.drawn.at(-1)?.observations[0];
}

test('default, OFF, Motion, Study and nonliteral or invalid activation never call the factory', async () => {
  const { bridge, canvas, inputs } = fixture();
  assert.equal(bridge.ready, false);
  assert.equal(canvas.hidden, true);
  const requests = [
    active(4, DEFAULT_SETTINGS.anatomy), active(4, { ...on, enabled: false }),
    active(4, { ...on, mode: 'motion' }), active(4, { ...on, mode: 'study' }),
    active(4, { ...on, enabled: 'true' }), { ...active(), active: 1 },
    stop(4), active('4'), active(-1), active(NaN), active(4.2),
  ];
  for (const request of requests) {
    assert.equal(await bridge.sync(request), false);
    bridge.offerBody(body());
    bridge.render(1020);
  }
  assert.equal(inputs.length, 0);
  assert.equal(canvas.hidden, true);
});

test('no configured renderer or either missing shared handle leaves the bridge inert', async () => {
  const canvas = { hidden: false, getContext() { assert.fail('unconfigured canvas acquired a context'); } };
  const unconfigured = createAnatomyAppBridge({ canvas, video: {} });
  assert.equal(await unconfigured.sync(active()), false);
  unconfigured.offerBody(body());
  unconfigured.render(1020);
  unconfigured.dispose();
  assert.equal(canvas.hidden, true);
  assert.equal(unconfigured.ready, false);
  for (const handles of [{ canvas: null }, { video: null }]) {
    const { bridge, inputs } = fixture(handles);
    assert.equal(await bridge.sync(active()), false);
    assert.equal(inputs.length, 0);
  }
});

test('opt-in coalesces pending and ready syncs and borrows the exact canvas and video', async () => {
  const gate = deferred();
  const renderer = surface();
  const inputs = [];
  const { bridge, canvas, video } = fixture({ createRenderer(input) { inputs.push(input); return gate.promise; } });
  const first = bridge.sync(active());
  const again = bridge.sync(active(4, { ...on, style: 'solid', opacity: 0.75, replayConsent: true }));
  await turn();
  assert.equal(inputs.length, 1);
  assert.equal(inputs[0].canvas, canvas);
  assert.equal(inputs[0].video, video);
  assert.equal(inputs[0].sessionToken, 4);
  assert.equal(canvas.hidden, true);
  bridge.offerBody(body({ timeMs: 990 })); // Never retained while the factory is pending.
  gate.resolve(renderer);
  assert.equal(await first, true);
  assert.equal(await again, true);
  assert.equal(bridge.ready, true);
  bridge.render(1020);
  assert.equal(renderer.calls.drawn.length, 0);
  assert.equal(canvas.hidden, true);
  bridge.offerBody(body());
  bridge.render(1020);
  assert.equal(canvas.hidden, false);
  assert.equal(renderer.calls.drawn[0].config.style, 'solid');
  assert.equal(renderer.calls.drawn[0].config.opacity, 0.75);
  assert.equal(Object.hasOwn(renderer.calls.drawn[0].config, 'replayConsent'), false);
  assert.equal(await bridge.sync(active(4, { ...on, layers: { skull: false } })), true);
  bridge.render(1021);
  assert.equal(renderer.calls.drawn.length, 2);
  assert.equal(renderer.calls.drawn[1].config.layers.skull, false);
  assert.equal(inputs.length, 1);
  assert.equal(await bridge.sync(stop(5)), false);
  assert.equal(canvas.hidden, true);
  bridge.dispose();
  assert.equal(renderer.calls.disposed, 1);
});

test('disable before the pending factory starts prevents construction', async () => {
  const { bridge, canvas, inputs } = fixture();
  const pending = bridge.sync(active());
  bridge.sync(active(4, { ...on, enabled: false }));
  assert.equal(await pending, false);
  await turn();
  assert.equal(inputs.length, 0);
  assert.equal(canvas.hidden, true);
});

test('disable and rapid same-generation toggles keep one lane and release a retired result once', async () => {
  const gate = deferred();
  const inputs = [];
  const stale = surface();
  const current = surface();
  const { bridge, canvas } = fixture({ createRenderer(input) {
    inputs.push(input);
    return inputs.length === 1 ? gate.promise : current;
  } });
  const first = bridge.sync(active());
  await turn();
  assert.equal(inputs.length, 1);
  for (let i = 0; i < 3; i++) {
    bridge.sync(active(4, { ...on, mode: 'motion' }));
    bridge.sync(active());
  }
  assert.equal(await first, false);
  assert.equal(inputs[0].cancellation.aborted, true);
  await turn();
  assert.equal(inputs.length, 1);
  assert.equal(canvas.hidden, true);
  gate.resolve(stale);
  assert.equal(await bridge.sync(active()), true);
  assert.equal(inputs.length, 2);
  assert.equal(stale.calls.disposed, 1);
  assert.equal(stale.calls.drawn.length, 0);
  assert.equal(canvas.hidden, true);
  bridge.dispose();
  assert.equal(current.calls.disposed, 1);
  assert.equal(stale.calls.disposed, 1);
});

test('stop and flip invalidate old work before the replacement borrows the same video', async () => {
  const gate = deferred();
  const inputs = [];
  const stale = surface();
  const current = surface();
  const { bridge, canvas, video } = fixture({ createRenderer(input) {
    inputs.push(input);
    return input.sessionToken === 4 ? gate.promise : current;
  } });
  const first = bridge.sync(active());
  await turn();
  assert.equal(inputs.length, 1);
  assert.equal(await bridge.sync(stop(5)), false);
  assert.equal(await first, false);
  assert.equal(inputs[0].cancellation.aborted, true);
  assert.equal(await bridge.sync(active(4)), false);
  const latest = bridge.sync(active(6));
  await turn();
  assert.deepEqual(inputs.map(input => input.sessionToken), [4]);
  gate.resolve(stale);
  assert.equal(await latest, true);
  assert.deepEqual(inputs.map(input => input.sessionToken), [4, 6]);
  assert.equal(inputs[1].video, video);
  assert.equal(inputs[1].canvas, canvas);
  assert.equal(await bridge.sync(stop(4)), false); // An old stop cannot detach generation 6.
  bridge.offerBody(body({ sessionToken: 6 }));
  bridge.render(1020);
  assert.equal(drawn(current)?.sessionToken, 6);
  assert.equal(canvas.hidden, false);
  assert.equal(stale.calls.disposed, 1);
  assert.equal(stale.calls.drawn.length, 0);
  await bridge.sync(stop(7));
  assert.equal(canvas.hidden, true);
  bridge.render(1021);
  assert.equal(current.calls.drawn.length, 1);
  assert.equal(current.calls.disposed, 1);
});

test('draw gets an immutable body snapshot without altering the live arrays or exposing other frame data', async () => {
  const { bridge, renderer } = fixture();
  assert.equal(await bridge.sync(active()), true);
  const input = body({ angles: { knee: 96 }, reps: 3, rawResult: {}, session: {} });
  const before = structuredClone(input);
  bridge.offerBody(input);
  assert.deepEqual(input, before);
  assert.equal(Object.isFrozen(input.image[0]), false);
  input.image[0].x = 1;
  input.world[0].z = 5;
  bridge.render(1020);
  const { frameId, ...observation } = drawn(renderer);
  assert.ok(Number.isSafeInteger(frameId) && frameId >= 0);
  assert.deepEqual(observation, {
    source: 'body', sessionToken: 4, timeMs: 1000, width: 1280, height: 720, quality: 'partial',
    landmarks: {
      image: [{ x: 0.31, y: 0.62, z: -0.12, visibility: 0.8 }, null],
      world: [{ x: -0.21, y: 0.42, z: 0.13, presence: 0.92 }, null],
    },
  });
  const packet = renderer.calls.drawn[0];
  assert.equal(packet.nowMs, 1020);
  for (const value of [packet, packet.observations, packet.observations[0], observation.landmarks,
    observation.landmarks.image, observation.landmarks.image[0], observation.landmarks.world, observation.landmarks.world[0]]) {
    assert.ok(Object.isFrozen(value));
  }
  assert.throws(() => { observation.landmarks.image[0].x = -2; }, TypeError);
  assert.equal(input.image[0].x, 1);
  bridge.dispose();
});

test('invalid, out-of-generation and noncurrent samples cannot replace a good body or poison ordering', async () => {
  const { bridge, renderer, canvas, setNow } = fixture();
  assert.equal(await bridge.sync(active()), true);
  bridge.offerBody(body({ sessionToken: 3 }));
  bridge.offerBody(body({ timeMs: 769 }));
  bridge.offerBody(body({ timeMs: 1021 }));
  bridge.offerBody(body({ width: 0, timeMs: 1009 }));
  bridge.offerBody(body({ image: [], timeMs: 1010 }));
  bridge.offerBody(body({ quality: 'unknown', timeMs: 1011 }));
  bridge.render(1020);
  assert.equal(renderer.calls.drawn.length, 0);
  assert.equal(canvas.hidden, true);
  bridge.offerBody(body({ quality: 'good', world: null }));
  bridge.offerBody(body({ quality: 'lost', timeMs: 999 }));
  bridge.offerBody(body({ quality: 'lost', sessionToken: 3, timeMs: 1015 }));
  bridge.offerBody(body({ quality: 'lost', timeMs: 1000 }));
  bridge.render(1020);
  assert.equal(drawn(renderer)?.timeMs, 1000);
  assert.equal(drawn(renderer)?.landmarks.world, null);
  bridge.render(1250);
  assert.equal(canvas.hidden, false);
  bridge.render(1250.01);
  assert.equal(canvas.hidden, true);
  assert.equal(renderer.calls.drawn.length, 2);
  assert.equal(renderer.calls.cleared, 2);
  setNow(1251);
  bridge.offerBody(body({ timeMs: 1251 }));
  bridge.render(1251);
  assert.equal(drawn(renderer)?.timeMs, 1251);
  bridge.dispose();
});

test('real tracking loss hides the canvas and the next tick clears instead of drawing the previous pose', async () => {
  const { bridge, renderer, canvas } = fixture();
  assert.equal(await bridge.sync(active()), true);
  bridge.offerBody(body());
  bridge.render(1020);
  const previous = drawn(renderer);
  assert.equal(canvas.hidden, false);
  bridge.offerBody({ ...body({ quality: 'lost', timeMs: 1005 }),
    get image() { assert.fail('loss marker read old points'); },
    get world() { assert.fail('loss marker read old points'); } });
  assert.equal(canvas.hidden, true);
  bridge.render(1020);
  assert.equal(renderer.calls.cleared, 1);
  assert.equal(renderer.calls.drawn.length, 1);
  bridge.offerBody(body({ timeMs: 1004 })); // Newer than the drawn frame, but older than the loss marker.
  bridge.render(1021);
  assert.equal(renderer.calls.drawn.length, 1);
  bridge.offerBody(body({ timeMs: 1010 }));
  bridge.render(1022);
  assert.equal(canvas.hidden, false);
  assert.ok(drawn(renderer).frameId > previous.frameId);
  bridge.dispose();
});

test('mode changes drop the old pose but preserve time and frame ID ordering within the live generation', async () => {
  const first = surface();
  const second = surface();
  const scenes = [first, second];
  const { bridge, canvas } = fixture({ createRenderer: () => scenes.shift() });
  assert.equal(await bridge.sync(active()), true);
  bridge.offerBody(body());
  bridge.render(1020);
  const firstFrame = drawn(first);
  await bridge.sync(active(4, { ...on, mode: 'study' }));
  assert.equal(canvas.hidden, true);
  assert.equal(first.calls.disposed, 1);
  assert.equal(await bridge.sync(active()), true);
  bridge.offerBody(body({ timeMs: 999 }));
  bridge.render(1020);
  assert.equal(second.calls.drawn.length, 0);
  assert.equal(second.calls.cleared, 1);
  bridge.offerBody(body({ timeMs: 1010 }));
  bridge.render(1021);
  assert.equal(drawn(second)?.timeMs, 1010);
  assert.ok(drawn(second).frameId > firstFrame.frameId);
  bridge.dispose();
});

test('a failed attach stays hidden and retries only on a new activation', async () => {
  const renderer = surface();
  let calls = 0;
  const error = new Error('synthetic factory failure');
  const { bridge, canvas, errors } = fixture({ createRenderer() {
    if (++calls === 1) return Promise.reject(error);
    return renderer;
  } });
  assert.equal(await bridge.sync(active()), false);
  for (let i = 0; i < 3; i++) {
    assert.equal(await bridge.sync(active()), false);
    bridge.offerBody(body());
    bridge.render(1020);
  }
  assert.equal(bridge.ready, false);
  assert.equal(canvas.hidden, true);
  assert.equal(calls, 1);
  assert.deepEqual(errors, [error]);
  await bridge.sync(active(4, { ...on, enabled: false }));
  assert.equal(await bridge.sync(active()), true);
  assert.equal(calls, 2);
  bridge.dispose();
});

test('throwing draws, rejected draws and failed clears hide and release without escaping Motion', async () => {
  for (const [method, run] of [
    ['draw', () => { throw Error('draw failed'); }],
    ['draw', () => Promise.reject(Error('async draw failed'))],
    ['clear', () => { throw Error('clear failed'); }],
  ]) {
    const errors = [];
    const renderer = surface({ [method]: run });
    const { bridge, canvas } = fixture({
      createRenderer: () => renderer,
      onError(error) { errors.push(error); return Promise.reject(Error('diagnostics failed')); },
    });
    assert.equal(await bridge.sync(active()), true);
    if (method === 'draw') bridge.offerBody(body());
    assert.doesNotThrow(() => bridge.render(1020));
    assert.equal(canvas.hidden, true);
    assert.equal(bridge.ready, false);
    assert.equal(await bridge.sync(active()), false);
    await turn();
    assert.equal(errors.length, 1);
    bridge.dispose();
    assert.equal(renderer.calls.disposed, 1);
  }
});

test('late cleanup diagnostics do not hide a healthy replacement', async () => {
  const cleanup = deferred();
  const retired = surface({ dispose: () => cleanup.promise });
  const current = surface();
  const { bridge, canvas, errors } = fixture({ createRenderer: input => input.sessionToken === 4 ? retired : current });
  assert.equal(await bridge.sync(active()), true);
  assert.equal(await bridge.sync(active(6)), true);
  bridge.offerBody(body({ sessionToken: 6 }));
  bridge.render(1020);
  cleanup.reject(Error('late dispose failed'));
  await turn();
  assert.equal(errors.length, 1);
  assert.equal(canvas.hidden, false);
  assert.equal(bridge.ready, true);
  bridge.dispose();
});

test('permanent dispose cancels a pending factory and cannot resurrect after late success', async () => {
  const gate = deferred();
  const inputs = [];
  const renderer = surface();
  const { bridge, canvas } = fixture({ createRenderer(input) { inputs.push(input); return gate.promise; } });
  const pending = bridge.sync(active());
  await turn();
  assert.equal(inputs.length, 1);
  bridge.dispose();
  bridge.dispose();
  assert.equal(inputs[0].cancellation.aborted, true);
  assert.equal(await pending, false);
  gate.resolve(renderer);
  await turn();
  assert.equal(await bridge.sync(active(6)), false);
  bridge.offerBody(body({ sessionToken: 6 }));
  bridge.render(1020);
  assert.equal(bridge.ready, false);
  assert.equal(canvas.hidden, true);
  assert.equal(inputs.length, 1);
  assert.equal(renderer.calls.disposed, 1);
  assert.equal(renderer.calls.drawn.length, 0);
});
