import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as turn } from 'node:timers/promises';
import { createObservation } from '../src/anatomy/observation.mjs';

import { AnatomyController } from '../src/anatomy/controller.mjs';
const controller = options => new AnatomyController(options);
const on = Object.freeze({ enabled: true, mode: 'anatomy', opacity: 0.4 });
const request = sessionToken => ({ canvas: {}, video: {}, sessionToken });
function deferred() {
  let resolve;
  const promise = new Promise(yes => { resolve = yes; });
  return { promise, resolve };
}
function surface(overrides = {}) {
  const calls = { drawn: [], cleared: 0, disposed: 0 };
  return { calls, draw: frame => calls.drawn.push(frame), clear: () => { calls.cleared++; },
    dispose: () => { calls.disposed++; }, ...overrides };
}
function frame(source, frameId, timeMs, quality = 'good', sessionToken = 1) {
  return createObservation({ sessionToken, frameId, timeMs, source, width: 640, height: 480, quality,
    landmarks: { image: [{ x: 0.5, y: 0.5, z: 0 }] } });
}

test('off, Motion, Study and invalid attach inputs allocate no renderer', async () => {
  let allocated = 0;
  const c = controller({ createRenderer: () => { allocated++; return surface(); } });
  assert.equal(await c.attach(request(1)), false);
  for (const config of [{ enabled: 'true', mode: 'anatomy' }, { enabled: true, mode: 'motion' }, { enabled: true, mode: 'study' }]) {
    c.setConfig(config);
    assert.equal(await c.attach(request(1)), false);
  }
  c.setConfig(on);
  assert.equal(await c.attach({ ...request(1), sessionToken: '1' }), false);
  assert.equal(await c.attach({ ...request(1), video: null }), false);
  assert.equal(await c.attach(null), false);
  assert.equal(allocated, 0);
});

test('late_attach_disposed: reset cancels immediately and serializes the latest replacement', async () => {
  const slow = deferred();
  const calls = [];
  const firstSurface = surface();
  const secondSurface = surface();
  const c = controller({ createRenderer: input => {
    calls.push(input);
    return input.sessionToken === 1 ? slow.promise : secondSurface;
  } });
  c.setConfig(on);
  const first = c.attach(request(1));
  await turn();
  assert.equal(calls.length, 1);
  c.reset(2);
  assert.equal(await first, false);
  assert.equal(calls[0].cancellation.aborted, true);
  assert.equal(await c.attach(request(1)), false);
  const nextReq = request(2);
  const next = c.attach(nextReq);
  assert.equal(c.attach(nextReq), next);
  await turn();
  assert.equal(calls.length, 1);
  slow.resolve(firstSurface);
  assert.equal(await next, true);
  assert.equal(calls.length, 2);
  assert.equal(firstSurface.calls.disposed, 1);
  assert.equal(firstSurface.calls.drawn.length, 0);
  c.reset(1); // A late old reset must not touch the new scene.
  assert.equal(secondSurface.calls.disposed, 0);
  c.dispose();
  c.dispose();
  assert.equal(secondSurface.calls.disposed, 1);
});

test('disable before factory start prevents construction; re-enable is deliberate', async () => {
  let calls = 0;
  const renderer = surface();
  const c = controller({ createRenderer: () => { calls++; return renderer; } });
  const req = request(1);
  c.setConfig(on);
  const pendingAttach = c.attach(req);
  c.setConfig({ ...on, enabled: false });
  assert.equal(await pendingAttach, false);
  await turn();
  assert.equal(calls, 0);
  c.setConfig(on);
  await turn();
  assert.equal(calls, 0);
  assert.equal(await c.attach(req), true);
  assert.equal(await c.attach(req), true);
  assert.equal(calls, 1);
  c.setConfig({ enabled: true, mode: 'study' });
  assert.equal(renderer.calls.disposed, 1);
  assert.equal(await c.attach(req), false);
});

test('factory rejection and malformed resources are isolated and retryable', async () => {
  const diagnostics = [];
  const partialCleanups = [];
  let attempts = 0;
  let malformedDisposed = 0;
  const good = surface();
  const c = controller({ createRenderer: async ({ cancellation }) => {
    const attempt = ++attempts;
    cancellation.onAbort(() => partialCleanups.push(attempt));
    if (attempt === 1) throw Error('synthetic factory rejection');
    if (attempt === 2) return { dispose: () => { malformedDisposed++; } };
    return good;
  }, onError: e => { diagnostics.push(e); throw Error('diagnostic failure'); } });
  c.setConfig(on);
  const req = request(1);
  assert.equal(await c.attach(req), false);
  assert.equal(await c.attach(req), false);
  assert.equal(await c.attach(req), true);
  assert.equal(malformedDisposed, 1);
  assert.equal(diagnostics.length, 2);
  c.dispose();
  assert.equal(good.calls.disposed, 1);
  assert.deepEqual(partialCleanups, [1, 2], 'only a valid handoff retires partial-construction cleanup');
});

test('render consumes only fresh ordered current-generation data and honors loss', async () => {
  let now = 120;
  const renderer = surface();
  const cfg = { ...on, layers: { skull: true } };
  const c = controller({ createRenderer: () => renderer, clock: () => now });
  c.setConfig(cfg);
  cfg.layers.skull = false;
  assert.equal(await c.attach(request(1)), true);
  const body = frame('body', 1, 100);
  const face = frame('face', 1, 100);
  c.offerFrame(body);
  c.offerFrame(face);
  c.offerFrame(frame('body', 1, 101)); // duplicate id
  c.offerFrame(frame('body', 2, 99)); // time regression
  c.offerFrame(frame('body', 2, 102, 'good', 2)); // other generation
  c.offerFrame({ ...body });
  c.render(now);
  const [drawn] = renderer.calls.drawn;
  assert.deepEqual(drawn.observations, [body, face]);
  assert.equal(drawn.config.layers.skull, true);
  assert.ok(Object.isFrozen(drawn.observations) && Object.isFrozen(drawn.config.layers));
  c.offerFrame(frame('body', 2, 105, 'lost'));
  c.render(now);
  assert.deepEqual(renderer.calls.drawn.at(-1).observations, [face]);
  now = 361;
  c.render(now);
  assert.equal(renderer.calls.cleared, 1);
  c.dispose();
});

test('render exceptions or rejected draws detach the owned renderer without escaping into Motion', async () => {
  for (const draw of [() => { throw Error('draw failed'); }, () => Promise.reject(Error('async draw failed'))]) {
    const errors = [];
    const r = surface({ draw });
    const c = controller({ createRenderer: () => r, clock: () => 120, onError: error => errors.push(error) });
    c.setConfig(on);
    assert.equal(await c.attach(request(1)), true);
    c.offerFrame(frame('body', 1, 100));
    assert.doesNotThrow(() => c.render(120));
    await turn();
    assert.equal(r.calls.disposed, 1);
    assert.equal(errors.length, 1);
    c.dispose();
    assert.equal(r.calls.disposed, 1);
  }
});

test('guarded factory cancellation isolates synchronous throws and rejected cleanup', async () => {
  const slow = deferred();
  const calls = [];
  const errors = [];
  const surfaceAfterStop = surface();
  let cancellation;
  const c = controller({ createRenderer: input => {
    cancellation = input.cancellation;
    return slow.promise;
  }, onError: error => errors.push(error.message) });
  c.setConfig(on);
  const attaching = c.attach(request(1));
  await turn();
  assert.equal(typeof cancellation?.onAbort, 'function', 'factory cleanup must use the guarded subscription');
  const unsubscribe = cancellation.onAbort(() => calls.push('unsubscribed'));
  unsubscribe();
  cancellation.onAbort(() => { calls.push('sync'); throw Error('synthetic synchronous cleanup error'); });
  cancellation.onAbort(async () => { calls.push('async'); throw Error('synthetic asynchronous cleanup error'); });
  cancellation.onAbort(() => calls.push('still called'));
  c.setConfig({ enabled: true, mode: 'study' });
  assert.equal(await attaching, false);
  assert.equal(cancellation.aborted, true);
  await turn();
  assert.deepEqual(calls, ['sync', 'async', 'still called']);
  assert.deepEqual(errors.sort(), ['synthetic asynchronous cleanup error', 'synthetic synchronous cleanup error']);
  slow.resolve(surfaceAfterStop);
  await turn();
  c.dispose();
  assert.equal(surfaceAfterStop.calls.disposed, 1);
  assert.equal(calls.length, 3);
});

test('unsubscribing a cleanup affects only its own registration', async () => {
  const slow = deferred();
  let released = 0;
  const release = () => { released++; };
  const c = controller({ createRenderer: ({ cancellation }) => {
    const stale = cancellation.onAbort(release);
    stale();
    cancellation.onAbort(release);
    const other = cancellation.onAbort(release);
    stale();
    other();
    return slow.promise;
  } });
  c.setConfig(on);
  const attaching = c.attach(request(1));
  await turn();
  c.setConfig({ enabled: false });
  assert.equal(await attaching, false);
  assert.equal(released, 1, 'the remaining registration must release the resource once');
  slow.resolve(null);
  await turn();
  c.dispose();
});

test('a cleanup can unsubscribe a later cleanup during cancellation', async () => {
  const slow = deferred();
  const cleanups = [];
  const c = controller({ createRenderer: ({ cancellation }) => {
    cancellation.onAbort(() => { cleanups.push('first'); skip(); });
    const skip = cancellation.onAbort(() => cleanups.push('skipped'));
    cancellation.onAbort(() => cleanups.push('last'));
    return slow.promise;
  } });
  c.setConfig(on);
  const attaching = c.attach(request(1));
  await turn();
  c.reset(2);
  assert.equal(await attaching, false);
  assert.deepEqual(cleanups, ['first', 'last']);
  slow.resolve(null);
  await turn();
  c.dispose();
});

test('a factory disarms overlapping cleanup before returning a surface', async () => {
  for (const cancelBeforeReturn of [true, false]) {
    const gate = deferred();
    const r = surface();
    let fromFactory = 0;
    let returned = false;
    const c = controller({ createRenderer: ({ cancellation }) => {
      const disarm = cancellation.onAbort(() => { fromFactory++; r.dispose(); });
      return gate.promise.then(() => {
        if (cancellation.aborted) return null; // An already released surface cannot be handed off.
        disarm();
        // This runs after the factory returns below but before its Promise's await resumes.
        queueMicrotask(() => c.reset(2));
        returned = true;
        return r;
      });
    } });
    c.setConfig(on);
    const attaching = c.attach(request(1));
    await turn();
    if (cancelBeforeReturn) c.reset(2);
    gate.resolve();
    assert.equal(await attaching, false);
    await turn();
    assert.equal(returned, !cancelBeforeReturn);
    assert.equal(fromFactory, cancelBeforeReturn ? 1 : 0);
    assert.equal(r.calls.disposed, 1);
    assert.equal(r.calls.drawn.length, 0);
    c.dispose();
  }
});

test('ordering stamps survive a mode toggle but old observations do not', async () => {
  const made = [];
  const c = controller({ clock: () => 140, createRenderer: () => {
    const r = surface(); made.push(r); return r;
  } });
  c.setConfig(on);
  assert.equal(await c.attach(request(1)), true);
  c.offerFrame(frame('body', 11, 110));
  c.offerFrame(frame('body', 12, 120, 'lost'));
  c.render(140);
  assert.equal(made[0].calls.cleared, 1);
  c.offerFrame(frame('face', 10, 121));
  c.render(140);
  assert.equal(made[0].calls.drawn[0].observations[0].source, 'face');

  c.setConfig({ enabled: true, mode: 'motion' });
  c.setConfig(on);
  assert.equal(await c.attach(request(1)), true);
  c.offerFrame(frame('body', 11, 110));
  c.offerFrame(frame('body', 13, 119));
  c.render(140);
  assert.equal(made[1].calls.drawn.length, 0, 'a mode toggle must not resurrect an older frame');
  assert.equal(made[1].calls.cleared, 1);
  const next = frame('body', 13, 125);
  c.offerFrame(next);
  c.render(140);
  assert.deepEqual(made[1].calls.drawn[0].observations, [next]);

  c.reset(2);
  assert.equal(await c.attach(request(2)), true);
  const restarted = frame('body', 1, 130, 'good', 2);
  c.offerFrame(restarted);
  c.render(140);
  assert.deepEqual(made[2].calls.drawn[0].observations, [restarted]);
  c.dispose();
});

test('20 fake start/stop cycles release each scene once with no further allocation after dispose', async () => {
  const renderers = [];
  const c = controller({ createRenderer: () => {
    const renderer = surface(); renderers.push(renderer); return renderer;
  } });
  c.setConfig(on);
  for (let token = 1; token <= 20; token++) {
    c.reset(token);
    assert.equal(await c.attach(request(token)), true);
    c.reset(token + 1);
    assert.equal(renderers.at(-1).calls.disposed, 1);
  }
  c.dispose();
  c.setConfig(on);
  assert.equal(await c.attach(request(21)), false);
  assert.equal(renderers.length, 20);
  assert.ok(renderers.every(r => r.calls.disposed === 1));
});
