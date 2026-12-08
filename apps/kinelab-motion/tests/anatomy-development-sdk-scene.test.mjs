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
  let resolve;
  const promise = new Promise(yes => { resolve = yes; });
  return { promise, resolve };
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

function rows(data) {
  return ids.map((id, i) => ({
    id, path: `assets/anatomy/fixture/${id}.glb`, bytes: data[i].length,
    sha256: createHash('sha256').update(data[i]).digest('hex'), metersPerUnit: i ? 0.001 : 1,
    side: i ? 'left' : 'midline', parent: null, lod: 0,
    source: { url: 'https://provenance.example.test/invented-fixture', version: 'test-1', assetId: id, path: `${id}.glb` },
    license: { id: 'CC0-1.0', attribution: 'Invented test fixture; no third-party bytes', changes: 'None' },
  }));
}

function fixture({ data = [namedGlb('cranium'), namedGlb('digit')], onFetch, onDecode, onRender,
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
  const manifest = { version: 1, assets: rows(data) };
  const config = {
    enabled: true, canvas, assetIds: [...ids], origin, manifest, reviewedAssets: rows(data),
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
        assert.deepEqual(bytes, data[ids.indexOf(entry.id)]);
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

test('disabled, empty PR0, missing, or unreviewed packs never fetch or start Three', async () => {
  const create = await sceneFactory();
  const { config, calls } = fixture();
  const empty = JSON.parse(await readFile(new URL('../../../tools/kinelab-anatomy-pr0/assets/anatomy/manifest.json', import.meta.url), 'utf8'));
  const vetoed = structuredClone(config.reviewedAssets);
  vetoed[1].license.changes = 'Different reviewed source-to-output mapping';
  const retires = cancellation();
  retires.abort();
  for (const options of [undefined, { get fetch() { assert.fail('Read an inactive dependency'); } },
    { ...config, enabled: false }, { ...config, manifest: empty }, { ...config, reviewedAssets: [] },
    { ...config, assetIds: [ids[0], 'absent-fixture'] }, { ...config, assetIds: [ids[0], ids[0]] },
    { ...config, reviewedAssets: vetoed }, { ...config, reviewedAssets: config.manifest.assets },
    { ...config, cancellation: retires.token }, { ...config, createThree: './untrusted-three.mjs' }]) {
    assert.equal(await create(options), null);
  }
  assert.equal(calls.fetch.length + calls.three + calls.decode.length + calls.contexts, 0);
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

test('the Three binding must use the renderer’s reviewed revision', async () => {
  const create = await sceneFactory();
  const { config, calls } = fixture({ revision: '161' });
  assert.equal(await create(config), null);
  assert.equal(calls.three, 1);
  assert.equal(calls.decode.length + calls.contexts, 0);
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

test('withdrawal during GLB decode disposes late assets and never touches the canvas', { timeout: 3000 }, async () => {
  const create = await sceneFactory();
  const pendingDecode = deferred();
  const began = deferred();
  const retires = cancellation();
  const { config, calls } = fixture({ onDecode(entry, asset) {
    if (entry.id === ids[1]) { began.resolve(asset); return pendingDecode.promise; }
    return asset();
  } });
  const pending = create({ ...config, cancellation: retires.token });
  const late = await began.promise;
  retires.abort();
  assert.equal(await pending, null);
  pendingDecode.resolve(late());
  await nextTurn();
  assert.equal(calls.contexts, 0);
  assert.deepEqual([...calls.closed].sort(), ids);
});

test('withdrawing while the Three binding is pending prevents any later decode', { timeout: 3000 }, async () => {
  const create = await sceneFactory();
  const binding = deferred();
  const began = deferred();
  const retires = cancellation();
  const { config, calls } = fixture({ onThree(three, stop) {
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
  const { config, calls } = fixture({ onRender() {
    scene.dispose();
    assert.deepEqual(calls.closed, [], 'the renderer still borrows these assets');
  } });
  scene = await create(config);
  assert.equal(scene.resize(viewport), true);
  assert.equal(scene.draw([head]), false);
  assert.equal(scene.status, 'disposed');
  assert.deepEqual(calls.events, ['submit:start', 'submit:end', `dispose ${ids[0]}`, `dispose ${ids[1]}`, 'renderer:dispose']);
});
