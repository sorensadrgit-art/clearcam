import assert from 'node:assert/strict';
import test from 'node:test';
import { promiseHooks } from 'node:v8';
import { createVisionRuntime as create } from '../src/anatomy/vision-runtime.mjs';

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const asTask = () => ({ async createFromOptions() {} });
const sdk = () => ({ FaceLandmarker: asTask(), HandLandmarker: asTask() });

test('the runtime is inert until used and shares one module/fileset load across simultaneous consumers', async () => {
  const gate = deferred();
  const module = sdk();
  const files = { wasmLoaderPath: '/loader.js', wasmBinaryPath: '/vision.wasm' };
  const calls = [];
  const runtime = create({ loadModule: () => { calls.push('import'); return gate.promise; },
    resolveFileset: input => { assert.equal(input, module); calls.push('fileset'); return files; } });
  assert.deepEqual(calls, []);
  const face = runtime.load();
  const hand = runtime.load();
  assert.equal(face, hand);
  gate.resolve(module);
  const result = await face;
  assert.equal(result.module, module);
  assert.equal(result.fileset, files);
  assert.ok(Object.isFrozen(result));
  assert.equal(runtime.load(), hand);
  assert.deepEqual(calls, ['import', 'fileset']);
});

test('concurrent waiters see a fileset failure and the next load retries', async () => {
  let resolves = 0;
  const runtime = create({ loadModule: sdk, resolveFileset: async () => {
    if (++resolves === 1) throw new Error('WASM unavailable');
    return { wasmBinaryPath: '/vision.wasm' };
  } });
  const pending = runtime.load();
  assert.equal(pending, runtime.load());
  await assert.rejects(pending, /WASM unavailable/);
  assert.equal((await runtime.load()).fileset.wasmBinaryPath, '/vision.wasm');
  assert.equal(resolves, 2);
});

test('invalid SDK exports fail before fileset resolution, and an import error does not poison retries', async () => {
  let loads = 0;
  let resolves = 0;
  const runtime = create({ loadModule: () => {
    if (++loads === 1) throw new Error('SDK unavailable');
    return loads === 2 ? { FaceLandmarker: asTask() } : sdk();
  }, resolveFileset: () => { resolves++; return {}; } });
  await assert.rejects(runtime.load(), /SDK unavailable/);
  await assert.rejects(runtime.load(), /HandLandmarker/);
  assert.equal(resolves, 0);
  await runtime.load();
  assert.equal(resolves, 1);
});

test('reset before a pending SDK import resolves never starts stale WASM resolution', async () => {
  const started = deferred();
  const gate = deferred();
  let loads = 0;
  const resolved = [];
  const freshModule = sdk();
  const runtime = create({ loadModule: () => {
    if (++loads === 1) { started.resolve(); return gate.promise; }
    return freshModule;
  }, resolveFileset: module => { resolved.push(module); return {}; } });
  const old = runtime.load();
  const cancelled = assert.rejects(old, { name: 'AbortError' });
  await started.promise;
  runtime.reset();
  const fresh = runtime.load();
  await fresh;
  gate.resolve(sdk());
  await cancelled;
  assert.deepEqual(resolved, [freshModule]);
  assert.equal(runtime.load(), fresh);
});

test('reset during fileset resolution cannot install or evict a newer result', async () => {
  const start = deferred();
  const fileset = deferred();
  let n = 0;
  const runtime = create({ loadModule: sdk, resolveFileset: () => {
    if (++n === 1) { start.resolve(); return fileset.promise; }
    return { name: 'fresh' };
  } });
  const old = runtime.load();
  const cancelled = assert.rejects(old, { name: 'AbortError' });
  await start.promise;
  runtime.reset();
  const next = runtime.load();
  assert.equal((await next).fileset.name, 'fresh');
  fileset.resolve({ name: 'old' });
  await cancelled;
  assert.equal(runtime.load(), next);
});

test('reset in the same turn prevents an import from starting at all', async () => {
  let loads = 0;
  const runtime = create({ loadModule: () => { loads++; return sdk(); }, resolveFileset: () => ({}) });
  const call = runtime.load();
  runtime.reset();
  await assert.rejects(call, { name: 'AbortError' });
  assert.equal(loads, 0);
});

test('a next-microtask reset cannot let a still-pending public promise fulfill', async () => {
  const started = deferred();
  const fileset = deferred();
  const runtime = create({ loadModule: sdk, resolveFileset: () => {
    started.resolve();
    return fileset.promise;
  } });
  const pending = runtime.load();
  const observed = pending.then(value => ({ value }), error => ({ error }));
  let settled = false;
  // A .then callback can run after reset even if its promise settled beforehand.
  const stop = promiseHooks.onSettled(promise => { if (promise === pending) settled = true; });
  try {
    await started.promise;
    const files = { name: 'first' };
    fileset.resolve(files);
    await Promise.resolve(); // Reset one microtask after releasing the dependency.
    const settledAtReset = settled;
    runtime.reset();
    const { value, error } = await observed;
    if (settledAtReset) assert.equal(value?.fileset, files); // Already fulfilled; immutable.
    else assert.equal(error?.name, 'AbortError', 'pending at reset must not fulfill');
  } finally {
    stop();
  }
});

test('reset rejects next turn even when the in-flight dependency never settles', async () => {
  const started = deferred();
  const runtime = create({ loadModule: () => {
    started.resolve();
    return new Promise(() => {});
  }, resolveFileset: () => ({}) });
  let rejected;
  runtime.load().catch(error => { rejected = error; });
  await started.promise;
  runtime.reset();
  await Promise.resolve();
  assert.equal(rejected?.name, 'AbortError');
});

test('a stale fileset rejection cannot evict a fulfilled replacement', async () => {
  const started = deferred();
  const fileset = deferred();
  let resolves = 0;
  const runtime = create({ loadModule: sdk, resolveFileset: () => {
    if (++resolves === 1) { started.resolve(); return fileset.promise; }
    return { name: 'replacement' };
  } });
  const cancelled = assert.rejects(runtime.load(), { name: 'AbortError' });
  await started.promise;
  runtime.reset();
  const replacement = runtime.load();
  const value = await replacement;
  fileset.reject(new Error('old resolver failure'));
  await cancelled;
  assert.equal(runtime.load(), replacement);
  runtime.reset();
  assert.notEqual(runtime.load(), replacement);
  assert.equal(await replacement, value);
  await runtime.load();
});
