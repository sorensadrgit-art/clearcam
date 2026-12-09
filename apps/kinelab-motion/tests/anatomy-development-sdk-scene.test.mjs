import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';

async function sceneFactory() {
  const { createQualifiedLiveScene } = await import('../src/anatomy/qualified-live-scene.mjs');
  return createQualifiedLiveScene;
}

const origin = 'http://127.0.0.1:8089';
const ids = ['fixture-cranium', 'fixture-digit'];
const viewport = { width: 200, height: 100, sourceWidth: 200, sourceHeight: 100 };
const head = { id: ids[0], matrix: [2, 0, 0, 12, 0, 2, 0, -5, 0, 0, 2, 0, 0, 0, 0, 1] };
const digit = { id: ids[1], matrix: [1, 0, 0, 19, 0, 1, 0, -20, 0, 0, 1, 0, 0, 0, 0, 1] };

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function cancellation() {
  let aborted = false;
  const callbacks = new Set();
  return {
    token: Object.freeze({ get aborted() { return aborted; }, onAbort(callback) {
      callbacks.add(callback);
      return () => callbacks.delete(callback);
    } }),
    abort() { aborted = true; for (const callback of callbacks) callback(); callbacks.clear(); },
    get registrations() { return callbacks.size; },
  };
}

function glb(json = { asset: { version: '2.0' }, scenes: [{ nodes: [] }], scene: 0 }) {
  const text = JSON.stringify(json);
  const size = Math.ceil(text.length / 4) * 4;
  const bytes = new Uint8Array(20 + size);
  const view = new DataView(bytes.buffer);
  [0x46546c67, 2, bytes.length, size, 0x4e4f534a].forEach((word, index) => view.setUint32(index * 4, word, true));
  bytes.fill(0x20, 20);
  bytes.set(new TextEncoder().encode(text), 20);
  return bytes;
}

const namedGlb = name => glb({ asset: { version: '2.0' }, scenes: [{ nodes: [], name }], scene: 0 });

function rows(data, packIds) {
  return packIds.map((id, i) => ({
    id, path: `assets/anatomy/fixture/${id}.glb`, bytes: data[i].length,
    sha256: createHash('sha256').update(data[i]).digest('hex'), metersPerUnit: i ? 0.001 : 1,
    side: i ? 'left' : 'midline', parent: null, lod: 0,
    source: { url: 'https://provenance.example.test/invented-fixture', version: 'test-1', assetId: id, path: `${id}.glb` },
    license: { id: 'CC0-1.0', attribution: 'Invented test fixture; no third-party bytes', changes: 'None' },
  }));
}

function fixture({ data = [namedGlb('cranium'), namedGlb('digit')], packIds = ids, onFetch, onDecode, onRender,
  onThree, revision = '160' } = {}) {
  const calls = { fetch: [], three: 0, decode: [], contexts: 0, draws: [], clears: 0, closed: [], events: [] };
  const ctx = { isContextLost: () => false, getContextAttributes: () => ({ alpha: true }) };
  const listeners = new Set();
  const canvas = {
    getContext() { calls.contexts++; return ctx; },
    addEventListener(_type, callback) { listeners.add(callback); },
    removeEventListener(_type, callback) { listeners.delete(callback); },
  };
  class Object3D {
    parent = null;
    children = [];
    visible = true;
    matrixAutoUpdate = true;
    matrix = { set(...rows) { this.rowMajor = rows; } };
    position = { set(x, y, z) { this.xyz = [x, y, z]; } };
    scale = { setScalar(value) { this.uniform = value; } };
    add(child) { this.children.push(child); child.parent = this; }
    remove(child) { this.children.splice(this.children.indexOf(child), 1); child.parent = null; }
  }
  class Camera extends Object3D { updateProjectionMatrix() {} }
  class Renderer {
    setClearColor(color, alpha) { assert.equal(alpha, 0); assert.equal(color, 0); }
    setSize(_width, _height, updateStyle) { assert.equal(updateStyle, false); }
    render(scene) {
      const parent = scene.children[0];
      calls.draws.push({ center: parent.position.xyz, slots: parent.children[0].children.filter(slot => slot.visible).map(slot => {
        assert.equal(slot.matrixAutoUpdate, false);
        const [scaled] = slot.children;
        return { id: scaled.children[0].fixtureId, matrix: slot.matrix.rowMajor, units: scaled.scale.uniform };
      }) });
      calls.events.push('submit:start');
      onRender?.();
      calls.events.push('submit:end');
    }
    clear() { calls.clears++; }
    dispose() { calls.events.push('renderer:dispose'); }
  }
  const three = { REVISION: revision, Object3D, Scene: Object3D, Group: Object3D, OrthographicCamera: Camera, WebGLRenderer: Renderer };
  const manifest = { version: 1, assets: rows(data, packIds) };
  const config = {
    enabled: true, canvas, assetIds: [...packIds], origin, manifest, reviewedAssets: rows(data, packIds),
    fetch(url, init) {
      const index = manifest.assets.findIndex(entry => `${origin}/${entry.path}` === url);
      calls.fetch.push({ url, init });
      assert.notEqual(index, -1, `unexpected fetch: ${url}`);
      const good = () => {
        const result = new Response(data[index]);
        Object.defineProperty(result, 'url', { value: url });
        return result;
      };
      return onFetch ? onFetch(index, good) : good();
    },
    createThree(cancel) {
      calls.three++;
      const qualified = { three, decodeGlb(bytes, entry) {
        assert.deepEqual(bytes, data[packIds.indexOf(entry.id)]);
        calls.decode.push(entry.id);
        const asset = () => {
          const root = Object.assign(new Object3D(), { fixtureId: entry.id });
          return { root, dispose() {
            calls.closed.push(entry.id);
            calls.events.push(`dispose ${entry.id}`);
          } };
        };
        return onDecode ? onDecode(entry, asset) : asset();
      } };
      return onThree ? onThree(qualified, cancel) : qualified;
    },
  };
  return { config, calls, listeners };
}

function streamResponse(good, body, init) {
  const response = new Response(body, init);
  Object.defineProperty(response, 'url', { value: good().url });
  return response;
}

test('disabled, empty PR0, missing, or unreviewed packs never fetch or start Three', async () => {
  const create = await sceneFactory();
  const { config, calls } = fixture();
  const empty = JSON.parse(await readFile(new URL('../../../tools/kinelab-anatomy-pr0/assets/anatomy/manifest.json', import.meta.url), 'utf8'));
  const vetoed = structuredClone(config.reviewedAssets);
  vetoed[1].license.changes = 'Different reviewed source-to-output mapping';
  const sharedRow = [config.manifest.assets[0], config.reviewedAssets[1]];
  const sharedSource = [{ ...config.reviewedAssets[0], source: config.manifest.assets[0].source }, config.reviewedAssets[1]];
  const retires = cancellation();
  retires.abort();
  for (const options of [undefined, { get fetch() { assert.fail('Read an inactive dependency'); } },
    { ...config, enabled: false }, { ...config, manifest: empty }, { ...config, reviewedAssets: [] },
    { ...config, assetIds: [...ids, 'absent-fixture'] }, { ...config, assetIds: [ids[0], ids[0]] },
    { ...config, reviewedAssets: vetoed }, { ...config, reviewedAssets: config.manifest.assets },
    { ...config, reviewedAssets: sharedRow }, { ...config, reviewedAssets: sharedSource },
    { ...config, cancellation: retires.token }, { ...config, createThree: './untrusted-three.mjs' }]) {
    assert.equal(await create(options), null);
  }
  assert.equal(calls.fetch.length + calls.three + calls.decode.length + calls.contexts, 0);
});

test('malformed reviewed units are rejected without coercing catalog objects', async () => {
  const create = await sceneFactory();
  const { config, calls } = fixture();
  let coercions = 0;
  const invalid = () => ({ valueOf() { coercions++; return 1; } });
  config.manifest.assets[0].metersPerUnit = invalid();
  config.reviewedAssets[0].metersPerUnit = invalid();
  assert.equal(await create(config), null);
  assert.equal(coercions, 0);
  assert.equal(calls.fetch.length, 0);
});

test('composes only explicit licensed IDs with reviewed units in the actual transparent renderer', async () => {
  const create = await sceneFactory();
  const { config, calls, listeners } = fixture();
  const retires = cancellation();
  const scene = await create({ ...config, cancellation: retires.token });
  assert.ok(scene);
  assert.equal(scene.status, 'ready');
  assert.equal(retires.registrations, 0, 'controller takes cleanup after factory handoff');
  assert.deepEqual(calls.fetch.map(row => row.url), [
    `${origin}/assets/anatomy/fixture/fixture-cranium.glb`, `${origin}/assets/anatomy/fixture/fixture-digit.glb`,
  ]);
  assert.ok(calls.fetch.every(({ init }) => init.method === 'GET' && init.redirect === 'error' && init.credentials === 'omit'));
  assert.equal(calls.three, 1);
  assert.deepEqual([...calls.decode].sort(), ids);
  assert.equal(scene.resize(viewport), true);
  assert.equal(scene.draw([head, digit]), true);
  assert.deepEqual(calls.draws[0], { center: [100, -50, 0], slots: [
    { id: ids[0], units: 1, matrix: head.matrix }, { id: ids[1], units: 0.001, matrix: digit.matrix },
  ] });
  assert.equal(scene.draw([digit]), true);
  assert.deepEqual(calls.draws[1].slots.map(row => row.id), [ids[1]], 'missing placements must not reuse a prior pose');
  assert.equal(scene.draw([head, { ...digit, id: 'unknown-slot' }]), false);
  assert.equal(scene.draw([{ ...head, matrix: head.matrix.map((n, i) => i === 5 ? Infinity : n) }]), false);
  assert.equal(scene.draw([head, head]), false);
  assert.equal(scene.draw([]), false);
  assert.equal(calls.draws.length, 2);
  assert.equal(calls.clears, 4);
  scene.dispose();
  scene.dispose();
  assert.equal(scene.status, 'disposed');
  assert.deepEqual([...calls.closed].sort(), ids);
  assert.equal(listeners.size, 0);
  assert.equal(scene.draw([digit]), false);
});

test('a digest mismatch or external GLB dependency blocks the entire decoder/renderer lane', async () => {
  const create = await sceneFactory();
  const corruptSecond = fixture({ onFetch(index, good) {
    if (index === 0) return good();
    const original = good();
    const changed = new Response(namedGlb('glyph')); // Same size and valid format; only the digest is wrong.
    Object.defineProperty(changed, 'url', { value: original.url });
    return changed;
  } });
  const external = fixture({ data: [glb(), glb({ asset: { version: '2.0' }, buffers: [{ uri: 'https://bad.example/unknown' }] })] });
  for (const { config, calls } of [corruptSecond, external]) {
    assert.equal(await create(config), null);
    assert.equal(calls.fetch.length, 2);
    assert.equal(calls.three + calls.decode.length + calls.contexts, 0);
  }
});

test('the admitted length stops an overlong stream at the first excess chunk, regardless of Content-Length', async () => {
  const create = await sceneFactory();
  const data = [namedGlb('cranium'), namedGlb('digit')];
  const chunks = [data[0], Uint8Array.of(1), new Uint8Array(4096)];
  let pulls = 0, cancels = 0;
  const body = new ReadableStream({
    pull(controller) {
      const chunk = chunks[pulls++];
      if (chunk) controller.enqueue(chunk);
      else controller.close();
    },
    cancel() { cancels++; },
  }, { highWaterMark: 0 });
  const { config, calls } = fixture({ data, onFetch(index, good) {
    if (index !== 0) return good();
    // Catalogs may be changed by the original caller after admission.
    config.manifest.assets[0].bytes = config.reviewedAssets[0].bytes = 8192;
    return streamResponse(good, body, { headers: { 'Content-Length': String(data[0].length) } });
  } });
  assert.equal(await create(config), null);
  assert.deepEqual({ pulls, cancels, locked: body.locked }, { pulls: 2, cancels: 1, locked: false });
  assert.equal(calls.three + calls.decode.length + calls.contexts, 0);
});

test('a shadowed chunk byteLength cannot hide bytes from the stream limit', async () => {
  const create = await sceneFactory();
  const data = [namedGlb('cranium'), namedGlb('digit')];
  const chunk = new Uint8Array(data[0].length - 1);
  Object.defineProperty(chunk, 'byteLength', { value: 1 });
  let pulls = 0, cancels = 0;
  const body = new ReadableStream({
    pull(controller) { if (++pulls <= 3) controller.enqueue(chunk); else controller.close(); },
    cancel() { cancels++; },
  }, { highWaterMark: 0 });
  const { config } = fixture({ data, onFetch: (index, good) => index === 0 ? streamResponse(good, body) : good() });
  assert.equal(await create(config), null);
  assert.deepEqual({ pulls, cancels, locked: body.locked }, { pulls: 2, cancels: 1, locked: false });
});

test('reviewed pins over the scene byte budget are refused before any transport work', async () => {
  const create = await sceneFactory();
  const packIds = ['first', 'second', 'third'];
  const { config, calls } = fixture({ packIds, data: packIds.map(namedGlb) });
  // No large buffers: exercise the sum of independently reviewed lengths, not actual allocation.
  for (const row of [...config.manifest.assets, ...config.reviewedAssets]) row.bytes = 32 * 1024 * 1024;
  assert.equal(await create(config), null);
  assert.equal(calls.fetch.length, 0);
  assert.equal(calls.three + calls.decode.length + calls.contexts, 0);
});

test('fetch and decode have bounded concurrency without starting Three before the final bytes verify', { timeout: 3000 }, async () => {
  const create = await sceneFactory();
  const packIds = ['first', 'second', 'third', 'fourth', 'fifth'];
  const firstFetches = deferred(), fetchGate = deferred();
  const finalFetch = deferred(), finalGate = deferred();
  const firstDecodes = deferred(), decodeGate = deferred();
  const { config, calls } = fixture({ packIds, data: packIds.map(namedGlb),
    onFetch(index, good) {
      if (calls.fetch.length === 2) firstFetches.resolve();
      if (index === packIds.length - 1) { finalFetch.resolve(); return finalGate.promise.then(good); }
      return fetchGate.promise.then(good);
    },
    onDecode(_entry, asset) {
      if (calls.decode.length === 2) firstDecodes.resolve();
      return decodeGate.promise.then(asset);
    },
  });
  const pending = create(config);
  await firstFetches.promise;
  await nextTurn();
  const queuedFetches = calls.fetch.length;
  fetchGate.resolve();
  await finalFetch.promise;
  await nextTurn();
  const prematureWork = calls.three + calls.decode.length + calls.contexts;
  finalGate.resolve();
  await firstDecodes.promise;
  await nextTurn();
  const queuedDecodes = calls.decode.length;
  decodeGate.resolve();
  const scene = await pending;
  assert.ok(scene);
  scene.dispose();
  assert.deepEqual({ queuedFetches, queuedDecodes, prematureWork }, { queuedFetches: 2, queuedDecodes: 2, prematureWork: 0 });
  assert.equal(calls.fetch.length, packIds.length, 'a verified snapshot is not fetched twice');
  assert.deepEqual([...calls.closed].sort(), [...packIds].sort());
});

for (const mode of ['accessor', 'inherited callable']) {
  test(`a decoder's ${mode} then is not invoked and the original asset is released`, async () => {
    const create = await sceneFactory();
    let probes = 0;
    const released = [];
    const { config, calls } = fixture({ onDecode(_entry, asset) {
      const invalid = asset();
      invalid.dispose = function () { released.push(this === invalid ? 'original' : 'wrong receiver'); };
      const substitute = resolve => { probes++; resolve(asset()); };
      if (mode === 'accessor') Object.defineProperty(invalid, 'then', { get() { probes++; return substitute; } });
      else Object.setPrototypeOf(invalid, { then: substitute });
      return invalid;
    } });
    const scene = await create({ ...config, assetIds: [ids[0]] });
    scene?.dispose();
    assert.deepEqual({ accepted: scene !== null, probes, released, contexts: calls.contexts },
      { accepted: false, probes: 0, released: ['original'], contexts: 0 });
  });
}

test('the loader accepts a native decoder promise without consulting its public then', async () => {
  const create = await sceneFactory();
  let probes = 0;
  const { config, calls } = fixture({ onDecode(_entry, asset) {
    const pending = Promise.resolve(asset());
    Object.defineProperty(pending, 'then', { get() { probes++; throw new Error('must not read public then'); } });
    return pending;
  } });
  const scene = await create({ ...config, assetIds: [ids[0]] });
  scene?.dispose();
  assert.deepEqual({ accepted: scene !== null, probes, closed: calls.closed }, { accepted: true, probes: 0, closed: [ids[0]] });
});

test('the Three binding must use the renderer’s reviewed revision', async () => {
  const create = await sceneFactory();
  const released = [];
  const { config, calls } = fixture({ revision: '161', onThree(binding) {
    binding.dispose = function () { released.push(this === binding); };
    return binding;
  } });
  assert.equal(await create(config), null);
  await nextTurn();
  assert.equal(calls.three, 1);
  assert.equal(calls.decode.length + calls.contexts, 0);
  assert.deepEqual(released, [true], 'even an invalid binding returns its lease exactly once');
});

for (const mode of ['fulfills', 'fulfills after withdrawal', 'rejects after withdrawal']) {
  test(`a native Three Promise with undefined constructor ${mode}`, { timeout: 3000 }, async () => {
    const create = await sceneFactory();
    const started = deferred(), completion = deferred(), retires = cancellation();
    const live = mode === 'fulfills', rejects = mode === 'rejects after withdrawal';
    const released = [];
    const { config, calls } = fixture({ onThree(binding) {
      binding.dispose = function () { released.push(this === binding); };
      started.resolve(binding);
      return Object.defineProperty(completion.promise, 'constructor', { value: undefined });
    } });
    const pending = create({ ...config, cancellation: retires.token });
    const binding = await started.promise;
    if (!live) {
      retires.abort();
      assert.equal(await pending, null, 'withdrawal must not wait for the provider');
    }
    if (rejects) completion.reject(new Error('delayed Three provider rejection'));
    else completion.resolve(binding);
    const scene = await pending;
    scene?.dispose();
    scene?.dispose();
    await nextTurn();
    assert.equal(scene !== null, live, 'a live native fulfillment must be adopted');
    assert.deepEqual([...calls.decode].sort(), live ? ids : []);
    assert.deepEqual(released, rejects ? [] : [true], 'the original fulfilled lease must dispose once');
  });
}

for (const mode of ['throwing accessor', 'inherited callable', 'counterfeit default-species accessor']) {
  test(`a direct Three lease with ${mode} then is disposed without assimilation`, async () => {
    const create = await sceneFactory();
    let probes = 0;
    const released = [];
    const { config, calls } = fixture({ onThree(binding) {
      const substitute = { ...binding };
      binding.dispose = function () { released.push(this === binding); };
      if (mode !== 'inherited callable') {
        const counterfeit = mode === 'counterfeit default-species accessor';
        if (counterfeit) Object.setPrototypeOf(binding, Promise.prototype); // No Promise slots.
        Object.defineProperty(binding, 'constructor', { value: counterfeit ? undefined : Promise });
        Object.defineProperty(binding, 'then', { get() { probes++; throw new Error('raw Three then'); } });
      } else Object.setPrototypeOf(binding, { then(resolve) { probes++; resolve(substitute); } });
      return binding;
    } });
    const scene = await create(config);
    scene?.dispose();
    await nextTurn();
    assert.deepEqual({ accepted: scene !== null, probes, released, decodes: calls.decode.length, contexts: calls.contexts },
      { accepted: false, probes: 0, released: [true], decodes: 0, contexts: 0 });
  });
}

test('a stateful decoder and its disposer receive the same original Three lease', async () => {
  const create = await sceneFactory();
  const state = new WeakMap();
  const released = [];
  const { config, calls } = fixture({ onThree(binding) {
    const decode = binding.decodeGlb;
    state.set(binding, []);
    binding.decodeGlb = function (bytes, entry) {
      state.get(this).push(entry.id);
      return decode.call(this, bytes, entry);
    };
    binding.dispose = function () { released.push({ original: this === binding, decoded: state.get(this)?.slice().sort() }); };
    return binding;
  } });
  const scene = await create(config);
  assert.ok(scene, 'the stateful decoder can build a scene');
  scene.dispose();
  scene.dispose();
  await nextTurn();
  assert.equal(scene.status, 'disposed');
  assert.deepEqual([...calls.closed].sort(), ids);
  assert.deepEqual(released, [{ original: true, decoded: ids }]);
});

test('withdrawal during fetch settles without waiting or reaching Three', { timeout: 3000 }, async () => {
  const create = await sceneFactory();
  const request = deferred();
  const began = deferred();
  const retires = cancellation();
  const { config, calls } = fixture({ onFetch(index, good) {
    if (index === 0) { began.resolve(good); return request.promise; }
    return good();
  } });
  const pending = create({ ...config, cancellation: retires.token });
  const finish = await began.promise;
  retires.abort();
  assert.equal(await pending, null);
  assert.ok(calls.fetch.every(({ init }) => init.signal.aborted));
  request.resolve(finish());
  await nextTurn();
  assert.equal(calls.three + calls.decode.length + calls.contexts, 0);
});

test('withdrawal cancels and unlocks an independent stalled reader without awaiting source cleanup', { timeout: 3000 }, async () => {
  const create = await sceneFactory();
  const began = deferred(), sourceCleanup = deferred();
  const retires = cancellation();
  let cancels = 0;
  const body = new ReadableStream({
    pull() { began.resolve(); },
    cancel() { cancels++; return sourceCleanup.promise; },
  }, { highWaterMark: 0 });
  const { config, calls } = fixture({ onFetch: (index, good) => index === 0 ? streamResponse(good, body) : good() });
  const pending = create({ ...config, cancellation: retires.token });
  await began.promise;
  assert.equal(body.locked, true);
  retires.abort();
  assert.equal(await pending, null);
  await nextTurn();
  const afterWithdrawal = { cancels, locked: body.locked };
  sourceCleanup.resolve();
  assert.deepEqual(afterWithdrawal, { cancels: 1, locked: false });
  assert.equal(calls.three + calls.decode.length + calls.contexts, 0);
});

test('withdrawal during GLB decode disposes late assets and never touches the canvas', { timeout: 3000 }, async () => {
  const create = await sceneFactory();
  const craniumEntered = deferred(), digitEntered = deferred(), pendingDecode = deferred();
  const craniumClosed = deferred(), bindingRetired = deferred();
  const retires = cancellation();
  const { config, calls } = fixture({
    onThree(binding) {
      binding.dispose = () => bindingRetired.resolve();
      return binding;
    },
    onDecode(entry, asset) {
      if (entry.id === ids[1]) { digitEntered.resolve(asset); return pendingDecode.promise; }
      const early = asset();
      const close = early.dispose;
      early.dispose = function () { close.call(this); craniumClosed.resolve(); };
      craniumEntered.resolve();
      return early;
    },
  });
  const pending = create({ ...config, cancellation: retires.token });
  // Independent fixture digests can enter the decoders in either order.
  const [late] = await Promise.all([digitEntered.promise, craniumEntered.promise]);
  retires.abort();
  assert.equal(await pending, null);
  await craniumClosed.promise;
  assert.deepEqual(calls.closed, [ids[0]], 'the early asset closes while the late decode is still pending');
  pendingDecode.resolve(late());
  await bindingRetired.promise;
  assert.equal(calls.contexts, 0);
  assert.deepEqual([...calls.closed].sort(), ids);
});

test('withdrawing while the Three binding is pending prevents any later decode', { timeout: 3000 }, async () => {
  const create = await sceneFactory();
  const binding = deferred();
  const began = deferred();
  const retires = cancellation();
  const { config, calls } = fixture({ onThree(three, stop) {
    three.dispose = function () { calls.events.push(this === three ? 'binding:dispose' : 'wrong receiver'); };
    began.resolve({ three, stop });
    return binding.promise;
  } });
  const pending = create({ ...config, cancellation: retires.token });
  const { three, stop } = await began.promise;
  assert.equal(stop.aborted, false);
  assert.equal(stop.addEventListener, undefined, 'Three binding does not get a native abort event');
  retires.abort();
  assert.equal(await pending, null);
  assert.equal(stop.aborted, true);
  binding.resolve(three);
  await nextTurn();
  assert.equal(calls.decode.length + calls.contexts, 0);
  assert.deepEqual(calls.events, ['binding:dispose']);
});

test('binding retirement waits for pending decodes and their late asynchronous disposers', { timeout: 3000 }, async () => {
  const create = await sceneFactory();
  const first = deferred(), began = deferred(), lateDecode = deferred(), closing = deferred();
  const retires = cancellation();
  const { config, calls } = fixture({
    onThree(binding) {
      binding.dispose = () => calls.events.push('binding:dispose');
      return binding;
    },
    onDecode(entry, asset) {
      if (entry.id === ids[0]) { first.resolve(); return asset(); }
      const late = asset();
      const close = late.dispose;
      late.dispose = function () { close.call(this); return closing.promise; };
      began.resolve(late);
      return lateDecode.promise;
    },
  });
  const pending = create({ ...config, cancellation: retires.token });
  const [late] = await Promise.all([began.promise, first.promise]);
  await nextTurn();
  retires.abort();
  assert.equal(await pending, null);
  await nextTurn();
  assert.ok(!calls.events.includes('binding:dispose'), 'decoder still borrows the binding');
  assert.ok(calls.closed.includes(ids[0]), 'a stalled decoder does not hold previously acquired packs');
  lateDecode.resolve(late);
  await nextTurn();
  assert.deepEqual([...calls.closed].sort(), ids);
  assert.ok(!calls.events.includes('binding:dispose'), 'the late pack disposer has not yet finished');
  closing.resolve();
  await nextTurn();
  assert.equal(calls.events.at(-1), 'binding:dispose');
  assert.equal(calls.events.filter(event => event === 'binding:dispose').length, 1);
  assert.equal(calls.contexts, 0);
});

test('an invalid resize clears the old viewport and prevents drawing against it', async () => {
  const create = await sceneFactory();
  const { config, calls } = fixture();
  const scene = await create(config);
  assert.equal(scene.resize(viewport), true);
  assert.equal(scene.draw([head]), true);
  assert.equal(scene.resize({ ...viewport, width: 0 }), false);
  assert.equal(scene.draw([head]), false);
  assert.equal(calls.draws.length, 1);
  assert.equal(calls.clears, 1);
  assert.equal(scene.resize(viewport), true);
  assert.equal(scene.draw([head]), true);
  scene.dispose();
});

test('disposing inside draw waits for the renderer lease before freeing decoded assets', async () => {
  const create = await sceneFactory();
  let scene;
  const { config, calls } = fixture({
    onThree(binding) {
      binding.dispose = () => calls.events.push('binding:dispose');
      return binding;
    },
    onRender() {
      scene.dispose();
      assert.deepEqual(calls.closed, [], 'the renderer still borrows these assets');
      assert.ok(!calls.events.includes('binding:dispose'));
    },
  });
  scene = await create(config);
  assert.equal(scene.resize(viewport), true);
  assert.equal(scene.draw([head]), false);
  assert.equal(scene.status, 'disposed');
  scene.dispose();
  await nextTurn();
  assert.deepEqual(calls.events, ['submit:start', 'submit:end', `dispose ${ids[0]}`, `dispose ${ids[1]}`, 'renderer:dispose', 'binding:dispose']);
});
