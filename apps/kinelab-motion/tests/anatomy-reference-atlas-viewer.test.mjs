import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createReferenceAtlasScene, readReferenceRegion, referenceAtlasMatrix } from '../src/anatomy/reference-atlas-scene.mjs';
import { mountReferenceAtlasPanel } from '../src/anatomy/reference-atlas-panel.mjs';
import { createReferenceThreeBinding } from '../src/anatomy/reference-three-binding.mjs';

const turn = () => new Promise(resolve => setImmediate(resolve));
const region = (side = 'left', jointId = 'elbow') => ({
  id: `${side}-${jointId}`, side, jointId, label: `${side} ${jointId}`,
  assetIds: [`${side}-${jointId}-bone`, `${side}-${jointId}-muscle`],
  bounds: { min: [.1, .9, -.08], max: [.3, 1.5, .12] },
  structures: ['bone', 'muscle'].map(kind => ({ id: `${side}-${jointId}-${kind}`, assetId: `${side}-${jointId}-${kind}`,
    label: `${side} ${kind}`, kind, description: `Source-derived ${kind} reference.` })),
});
const release = () => ({ manifest: { version: 1, assets: [] }, reviewedAssets: [],
  regions: [region(), region('right'), region('left', 'knee'), region('right', 'knee')],
  source: { title: 'Source dataset', url: 'https://example.test/source', licenseUrl: 'https://example.test/license',
    attribution: 'Original source credit', notice: 'Generic educational anatomy, not patient imaging.' } });

function event(target, type, fields = {}) {
  const e = new Event(type, { cancelable: true });
  for (const [key, value] of Object.entries(fields)) Object.defineProperty(e, key, { value });
  target.dispatchEvent(e); return e;
}

function surfaceFixture() {
  const canvas = new EventTarget();
  const calls = { draws: [], sizes: [], disposed: 0, clears: 0, acquisitions: [] };
  let status = 'ready';
  const surface = {
    get status() { return status; },
    resize(view) { calls.sizes.push(view); return status !== 'disposed'; },
    draw(placements) { calls.draws.push(structuredClone(placements)); return status === 'ready'; },
    clear() { calls.clears++; return status === 'ready'; },
    dispose() { if (status !== 'disposed') calls.disposed++; status = 'disposed'; },
  };
  return { canvas, calls, surface, setStatus: value => { status = value; },
    createScene: async options => { calls.acquisitions.push(options); return surface; } };
}

test('reference metadata rejects ambiguous structure ownership and snapshots release values', () => {
  const input = region();
  const value = readReferenceRegion(input);
  assert.ok(value);
  input.assetIds[0] = 'changed'; input.bounds.min[0] = 99;
  assert.equal(value.assetIds[0], 'left-elbow-bone');
  assert.equal(value.bounds.min[0], .1);
  const duplicate = region(); duplicate.structures[1].assetId = duplicate.assetIds[0];
  assert.equal(readReferenceRegion(duplicate), null);
  const missing = region(); delete missing.id;
  assert.equal(readReferenceRegion(missing), null);
  const backwards = region(); backwards.bounds.max[1] = .1;
  assert.equal(readReferenceRegion(backwards), null);
});

test('neutral and rotated fits center actual source bounds without swapping the anatomical side', () => {
  const bounds = region().bounds;
  const viewport = { width: 500, height: 400 };
  for (const view of [{ yaw: 0, pitch: 0, zoom: 1 }, { yaw: 70, pitch: -30, zoom: 1 }]) {
    const m = referenceAtlasMatrix(bounds, viewport, view);
    const center = bounds.min.map((value, i) => (value + bounds.max[i]) / 2);
    const apply = point => [0, 1, 2].map(row => point.reduce((sum, value, col) => sum + value * m[row * 4 + col], m[row * 4 + 3]));
    apply(center).forEach(value => assert.ok(Math.abs(value) < 1e-8));
    for (let bits = 0; bits < 8; bits++) {
      const corner = bounds.min.map((value, index) => bits & (1 << index) ? bounds.max[index] : value);
      const [x, y, z] = apply(corner);
      assert.ok(Math.abs(x) <= viewport.width * .4 + 1e-8);
      assert.ok(Math.abs(y) <= viewport.height * .4 + 1e-8);
      assert.ok(Math.abs(z) <= 400 + 1e-8);
    }
    assert.deepEqual(m.slice(12), [0, 0, 0, 1]);
  }
  assert.equal(referenceAtlasMatrix(bounds, { width: 0, height: 20 }), null);
});

test('scene uses exact asset ids, explicit layers and finite caller-driven placements', async () => {
  const fx = surfaceFixture();
  const manifest = {}, reviewedAssets = [];
  const viewer = await createReferenceAtlasScene({ canvas: fx.canvas, region: region(), manifest,
    reviewedAssets, createScene: fx.createScene, origin: 'http://127.0.0.1:8089', fetch: () => {} });
  assert.ok(viewer);
  assert.equal(fx.calls.draws.length, 0, 'no frame loop or implicit un-sized rendering');
  assert.equal(fx.calls.acquisitions[0].manifest, manifest);
  assert.equal(fx.calls.acquisitions[0].reviewedAssets, reviewedAssets);
  assert.deepEqual(fx.calls.acquisitions[0].assetIds, region().assetIds);
  viewer.resize({ width: 500, height: 400, dpr: 3 });
  assert.equal(fx.calls.sizes.at(-1).dpr, 1.5);
  assert.equal(fx.calls.sizes.at(-1).mirrored, false);
  assert.deepEqual(fx.calls.draws.at(-1).map(row => row.id), ['left-elbow-bone']);
  viewer.setLayers({ bones: false, muscles: true });
  assert.deepEqual(fx.calls.draws.at(-1).map(row => row.id), ['left-elbow-muscle']);
  viewer.selectStructure('left-elbow-bone'); viewer.isolateSelected(true);
  assert.deepEqual(fx.calls.draws.at(-1).map(row => row.id), ['left-elbow-bone']);
  assert.equal(viewer.selectStructure('unknown-structure'), false);
  viewer.navigate('right'); viewer.navigate('zoom-in');
  assert.equal(viewer.state.yaw, 15);
  assert.equal(viewer.state.zoom, 1.25);
  viewer.navigate('reset'); assert.equal(viewer.state.zoom, 1); assert.equal(viewer.state.yaw, 0);
  const count = fx.calls.draws.length;
  await turn(); await turn();
  assert.equal(fx.calls.draws.length, count, 'idle scene performs no work');
  viewer.dispose(); viewer.dispose();
  assert.equal(fx.calls.disposed, 1);
  assert.equal(viewer.navigate('left'), false);
});

test('cancellation and graphics restoration cannot resurrect a retired reference scene', async () => {
  const fx = surfaceFixture();
  const abort = new AbortController(), states = [];
  const viewer = await createReferenceAtlasScene({ canvas: fx.canvas, region: region(), signal: abort.signal,
    createScene: fx.createScene, onStatus: status => states.push(status) });
  viewer.resize({ width: 500, height: 400 });
  viewer.setLayers({ bones: false, muscles: false });
  fx.setStatus('context-lost');
  assert.equal(event(fx.canvas, 'webglcontextlost').defaultPrevented, true);
  assert.equal(states.at(-1), 'context-lost');
  fx.setStatus('ready'); event(fx.canvas, 'webglcontextrestored'); await turn();
  assert.equal(states.at(-1), 'ready', 'empty layers also recover');
  abort.abort();
  const count = fx.calls.draws.length;
  event(fx.canvas, 'webglcontextrestored'); await turn();
  assert.equal(fx.calls.draws.length, count);
  assert.equal(viewer.status, 'disposed');
  assert.equal(fx.calls.disposed, 1);
});

test('a scene acquired after cancellation is immediately disposed and never exposed', async () => {
  const fx = surfaceFixture(), abort = new AbortController();
  let resolve;
  const promise = createReferenceAtlasScene({ canvas: fx.canvas, region: region(), signal: abort.signal,
    createScene: () => new Promise(done => { resolve = done; }) });
  abort.abort(); resolve(fx.surface);
  assert.equal(await promise, null);
  assert.equal(fx.calls.disposed, 1);
  assert.equal(fx.calls.draws.length, 0);
});

class Element extends EventTarget {
  constructor(doc, tag) { super(); this.ownerDocument = doc; this.localName = tag; this.children = []; this.attributes = new Map(); this.value = ''; this.hidden = false; }
  setAttribute(key, value) { this.attributes.set(key, String(value)); }
  getAttribute(key) { return this.attributes.get(key) ?? null; }
  set textContent(value) { this.replaceChildren(); this.text = String(value); }
  get textContent() { return (this.text ?? '') + this.children.map(child => child.textContent).join(''); }
  set innerHTML(_) { assert.fail('Reference text must never become markup'); }
  append(...nodes) { for (const node of nodes) { node.remove(); this.children.push(node); node.parentNode = this; } }
  replaceChildren(...nodes) { for (const node of [...this.children]) node.remove(); this.text = ''; this.append(...nodes); }
  remove() { if (this.parentNode) this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1); this.parentNode = null; }
  focus() { this.ownerDocument.activeElement = this; }
  setPointerCapture(id) { this.pointerId = id; }
  releasePointerCapture() { this.pointerId = null; }
  getBoundingClientRect() { return { width: 600, height: 400 }; }
}
const all = root => [root, ...root.children.flatMap(all)];
const button = (root, label) => all(root).find(node => node.localName === 'button' && node.textContent === label);
function panelFixture() {
  const doc = { createElement(tag) { return new Element(this, tag); } };
  const host = doc.createElement('div');
  const instances = [];
  const createScene = async options => {
    const calls = { navigation: [], layers: [], selected: [], isolation: [], sizes: [], disposed: 0 };
    const controller = { calls,
      selectStructure(id) { calls.selected.push(id); return true; },
      setLayers(value) { calls.layers.push(value); return true; },
      isolateSelected(value) { calls.isolation.push(value); return true; },
      navigate(value) { calls.navigation.push(value); return true; },
      orbit(...value) { calls.navigation.push(value); return true; },
      resize(value) { calls.sizes.push(value); return true; },
      dispose() { calls.disposed++; },
    };
    instances.push({ options, controller });
    return controller;
  };
  return { host, doc, instances, createScene };
}

test('panel exposes source-attributed anatomy, keyboard controls, layers and isolation without media access', async () => {
  const fx = panelFixture();
  const panel = mountReferenceAtlasPanel({ host: fx.host, release: release(), createScene: fx.createScene });
  assert.equal(await panel.ready, true);
  assert.match(fx.host.textContent, /Generic educational anatomy/);
  assert.match(fx.host.textContent, /Original source credit/);
  assert.match(fx.host.textContent, /Source-derived bone/);
  const canvas = all(fx.host).find(node => node.localName === 'canvas');
  assert.equal(event(canvas, 'keydown', { key: 'ArrowRight' }).defaultPrevented, true);
  assert.deepEqual(fx.instances[0].controller.calls.navigation, ['right']);
  assert.equal(event(canvas, 'wheel', { deltaY: 10 }).defaultPrevented, false, 'do not hijack page scroll');
  canvas.focus();
  assert.equal(event(canvas, 'wheel', { deltaY: -10 }).defaultPrevented, true);
  event(button(fx.host, 'left muscle'), 'click');
  assert.match(fx.host.textContent, /Source-derived muscle/);
  event(button(fx.host, 'Show only selected'), 'click');
  assert.deepEqual(fx.instances[0].controller.calls.isolation, [true]);
  assert.ok(button(fx.host, 'Show selected layers'));
  const links = all(fx.host).filter(node => node.localName === 'a');
  assert.ok(links.every(node => node.href.startsWith('https://') && node.rel === 'noopener noreferrer'));
  panel.dispose();
  assert.equal(fx.host.children.length, 0);
  assert.equal(fx.instances[0].controller.calls.disposed, 1);
});

test('region changes dispose the old scene and stale selection handlers cannot affect the new one', async () => {
  const fx = panelFixture();
  const panel = mountReferenceAtlasPanel({ host: fx.host, release: release(), createScene: fx.createScene });
  await panel.ready;
  const stale = button(fx.host, 'left muscle');
  assert.equal(await panel.select({ region: 'knee', side: 'right' }), true);
  assert.equal(fx.instances[0].controller.calls.disposed, 1);
  assert.equal(fx.instances[1].options.region.id, 'right-knee');
  const count = fx.instances[1].controller.calls.selected.length;
  event(stale, 'click');
  assert.equal(fx.instances[1].controller.calls.selected.length, count);
  assert.equal(await panel.select({ region: 'missing', side: 'right' }), false);
  panel.dispose();
});

test('joint and side selectors have unique short label targets that remain stable when choices change', async () => {
  const fx = panelFixture();
  const panel = mountReferenceAtlasPanel({ host: fx.host, release: release(), createScene: fx.createScene });
  await panel.ready;
  const controls = new Map();
  const labels = new Set();
  for (const select of all(fx.host).filter(node => node.localName === 'select')) {
    const labelId = select.getAttribute('aria-labelledby');
    const targets = all(fx.host).filter(node => node.id === labelId);
    assert.equal(targets.length, 1, 'each select must name exactly one visible label');
    const label = targets[0];
    assert.equal(label.localName, 'span');
    assert.equal(label.children.length, 0, 'option text must not enter the accessible name');
    assert.equal(select.parentNode.getAttribute('for'), select.id);
    assert.ok(!labels.has(labelId), 'the joint and side labels must have distinct identities');
    labels.add(labelId); controls.set(label.textContent, select);
  }
  assert.deepEqual([...controls.keys()], ['Joint', 'Side']);
  controls.get('Joint').value = 'knee'; event(controls.get('Joint'), 'change'); await turn();
  controls.get('Side').value = 'right'; event(controls.get('Side'), 'change'); await turn();
  assert.equal(fx.instances.at(-1).options.region.id, 'right-knee');
  for (const [name, select] of controls) {
    assert.equal(all(fx.host).find(node => node.id === select.getAttribute('aria-labelledby')).textContent, name);
  }
  panel.dispose();
});

test('download/render failure keeps readable references and abort during acquisition disposes late resources', async () => {
  const fx = panelFixture();
  const failed = mountReferenceAtlasPanel({ host: fx.host, release: release(), createScene: async () => null });
  assert.equal(await failed.ready, false);
  assert.equal(failed.status, 'failed');
  assert.match(fx.host.textContent, /Structure descriptions and sources remain available/);
  assert.ok(button(fx.host, 'left bone'));
  failed.dispose();
  let resolve, disposals = 0;
  const abort = new AbortController();
  const pending = mountReferenceAtlasPanel({ host: fx.host, release: release(), signal: abort.signal,
    createScene: () => new Promise(done => { resolve = done; }) });
  abort.abort(); resolve({ dispose() { disposals++; } });
  assert.equal(await pending.ready, false);
  assert.equal(disposals, 1);
  assert.equal(fx.host.children.length, 0);
});

function triangleGlb() {
  const binary = new Uint8Array(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer);
  const json = JSON.stringify({ asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }], buffers: [{ byteLength: binary.byteLength }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: binary.byteLength }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] }] });
  const encoded = new TextEncoder().encode(json);
  const jsonSize = Math.ceil(encoded.length / 4) * 4;
  const bytes = new Uint8Array(28 + jsonSize + binary.byteLength);
  bytes.fill(0x20, 20, 20 + jsonSize);
  const v = new DataView(bytes.buffer);
  [0x46546c67, 2, bytes.length, jsonSize, 0x4e4f534a].forEach((x, i) => v.setUint32(i * 4, x, true));
  bytes.set(encoded, 20);
  v.setUint32(20 + jsonSize, binary.byteLength, true); v.setUint32(24 + jsonSize, 0x004e4942, true);
  bytes.set(binary, 28 + jsonSize);
  return bytes;
}

test('pinned local Three binding decodes a real embedded GLB and supplies stable scene lighting', async () => {
  const binding = await createReferenceThreeBinding();
  assert.equal(binding.three.REVISION, '160');
  const scene = new binding.three.Scene();
  assert.equal(scene.children.filter(node => node.isLight).length, 4);
  assert.ok(scene.children.some(node => node.isDirectionalLight && node.position.z < 0));
  const asset = await binding.decodeGlb(triangleGlb());
  assert.ok(asset.root instanceof binding.three.Object3D);
  const mesh = asset.root.children[0];
  assert.equal(mesh.geometry.attributes.position.count, 3);
  let disposed = 0;
  mesh.geometry.addEventListener('dispose', () => { disposed++; });
  asset.dispose(); asset.dispose();
  assert.equal(disposed, 1);
  binding.dispose();
  await assert.rejects(binding.decodeGlb(triangleGlb()), /closed/);
  assert.equal(await createReferenceThreeBinding({ aborted: true }), null);
});

test('the actual source-derived packs decode with their recorded geometry and metre bounds', async () => {
  const metadata = JSON.parse(await readFile(new URL('../../../tools/kinelab-anatomy-offline/reference-atlas/pack/assets/anatomy/bodyparts3d-4-0/asset-metadata.json', import.meta.url), 'utf8'));
  const binding = await createReferenceThreeBinding();
  try {
    assert.equal(metadata.assets.length, 32);
    for (const entry of metadata.assets) {
      const bytes = await readFile(new URL(`../../../tools/kinelab-anatomy-offline/reference-atlas/pack/${entry.path}`, import.meta.url));
      const asset = await binding.decodeGlb(new Uint8Array(bytes));
      const meshes = [];
      asset.root.traverse(node => { if (node.isMesh) meshes.push(node); });
      assert.equal(meshes.length, entry.primitiveCount, entry.id);
      const geometry = meshes[0].geometry;
      assert.equal(geometry.attributes.position.count, entry.vertices, entry.id);
      assert.equal(geometry.attributes.normal.count, entry.vertices, entry.id);
      assert.equal(geometry.index.count / 3, entry.triangles, entry.id);
      geometry.computeBoundingBox();
      assert.deepEqual(geometry.boundingBox.min.toArray(), entry.bounds.min, entry.id);
      assert.deepEqual(geometry.boundingBox.max.toArray(), entry.bounds.max, entry.id);
      asset.dispose();
    }
  } finally { binding.dispose(); }
});

test('vendored runtime matches pinned package evidence and has only local module imports', async () => {
  const base = new URL('../src/anatomy/vendor/three-r160/', import.meta.url);
  const provenance = JSON.parse(await readFile(new URL('PROVENANCE.json', base), 'utf8'));
  assert.equal(provenance.version, '0.160.0');
  assert.equal(provenance.license, 'MIT');
  for (const [path, pin] of Object.entries(provenance.files)) {
    const bytes = await readFile(new URL(path, base));
    assert.equal(bytes.length, pin.bytes);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), pin.sha256);
    for (const match of bytes.toString().matchAll(/^\s*}\s+from ['"]([^'"]+)['"];?/gm)) assert.ok(match[1].startsWith('./'));
  }
});
