import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { createQualifiedLiveScene } from '../src/anatomy/qualified-live-scene.mjs';

const origin = 'http://127.0.0.1:8089';
const id = 'fixture-reveal';
const placement = [{ id, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] }];
const view = { width: 100, height: 100, sourceWidth: 200, sourceHeight: 100, dpr: 2, mirrored: true };
const json = new TextEncoder().encode('{"asset":{"version":"2.0"}}');
const glb = new Uint8Array(20 + Math.ceil(json.length / 4) * 4);
[0x46546c67, 2, glb.length, glb.length - 20, 0x4e4f534a].forEach((word, i) => new DataView(glb.buffer).setUint32(i * 4, word, true));
glb.fill(0x20, 20);
glb.set(json, 20);
function inventory() {
  return [{ id, path: `assets/anatomy/fixture/${id}.glb`, bytes: glb.length,
    sha256: createHash('sha256').update(glb).digest('hex'), metersPerUnit: 1, side: 'midline', parent: null, lod: 0,
    source: { url: 'https://provenance.example.test/invented', version: 'test-1', assetId: id, path: `${id}.glb` },
    license: { id: 'CC0-1.0', attribution: 'Invented fixture', changes: 'None' } }];
}

function targetCanvas() {
  let lost = false;
  const listeners = new Map();
  const target = {
    borrows: 0, width: 0, height: 0, front: null,
    getContext() {
      target.borrows++;
      return { isContextLost: () => lost, getContextAttributes: () => ({ alpha: true }) };
    },
    addEventListener(type, fn) { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type).add(fn); },
    removeEventListener(type, fn) { listeners.get(type).delete(fn); },
    get listeners() { return [...listeners.values()].reduce((n, group) => n + group.size, 0); },
    lose() { lost = true; target.front = null; },
    lostEvent() {
      let prevented = false;
      for (const fn of listeners.get('webglcontextlost')) fn({ preventDefault() { prevented = true; } });
      assert.equal(prevented, true);
    },
    restore() {
      lost = false;
      for (const fn of listeners.get('webglcontextrestored')) fn();
    },
  };
  return target;
}

function fixture(canvas = targetCanvas()) {
  const trace = { materials: [], draws: [], clears: 0, fetches: 0, decodes: 0, closed: [], borrowed: [] };
  const hooks = {};
  class Object3D {
    parent = null;
    children = [];
    visible = true;
    matrix = { set() {} };
    position = { set(x, y, z) { this.xyz = [x, y, z]; } };
    scale = { setScalar() {} };
    add(node) { this.children.push(node); node.parent = this; }
    remove(node) { this.children.splice(this.children.indexOf(node), 1); node.parent = null; }
  }
  class Mesh extends Object3D { constructor(material) { super(); this.material = material; } }
  class Basic {
    constructor() { this.disposals = 0; trace.materials.push(this); hooks.construct?.(this); }
    setValues(options) { hooks.configure?.(this, options); Object.assign(this, options); }
    dispose() { this.disposals++; hooks.dispose?.(this); }
  }
  class Shader extends Basic {}
  class Camera extends Object3D { updateProjectionMatrix() {} }
  class Renderer {
    setClearColor() {}
    setSize(w, h) { this.setDrawingBufferSize(w, h, 1); }
    setDrawingBufferSize(w, h, dpr) { canvas.width = w * dpr; canvas.height = h * dpr; }
    clear() { trace.clears++; canvas.front = null; }
    render(scene) {
      const seen = [];
      function visit(node) {
        if (!node.visible) return;
        if (node instanceof Mesh) seen.push(node.material);
        for (const child of node.children) visit(child);
      }
      visit(scene);
      hooks.render?.();
      trace.draws.push(seen);
      canvas.front = seen;
    }
    dispose() { trace.closed.push('renderer'); }
  }
  const three = { REVISION: '160', WebGLRenderer: Renderer, Scene: Object3D, Group: Object3D, Object3D,
    OrthographicCamera: Camera, Mesh, MeshBasicMaterial: Basic, ShaderMaterial: Shader, FrontSide: 0, Color: class {} };
  const stock = label => ({ label, dispose() { trace.borrowed.push(label); } });
  const originalA = stock('one');
  const originalB = [stock('two'), stock('three')];
  const a = new Mesh(originalA);
  const b = new Proxy(new Mesh(originalB), { set(target, prop, value, receiver) {
    const result = Reflect.set(target, prop, value, receiver);
    if (prop === 'material') hooks.assign?.(value);
    return result;
  } });
  const unrelated = new Mesh(stock('unrelated'));
  const options = {
    enabled: true, canvas, assetIds: [id], origin, manifest: { version: 1, assets: inventory() }, reviewedAssets: inventory(),
    fetch(url) {
      trace.fetches++;
      assert.equal(url, `${origin}/${options.manifest.assets[0].path}`);
      const response = new Response(glb);
      Object.defineProperty(response, 'url', { value: url });
      return response;
    },
    createThree() {
      return { three, decodeGlb() {
        trace.decodes++;
        const root = new Object3D();
        root.add(a); root.add(b);
        return { get root() { return hooks.root?.(root) ?? root; }, dispose() {
          trace.closed.push(['pack', a.material === originalA, b.material === originalB]);
        } };
      }, dispose() { trace.closed.push('binding'); } };
    },
  };
  return { canvas, options, trace, hooks, three, a, b, originalA, originalB, unrelated };
}

async function open(f, extra = { fixtureReveal: true }) {
  const scene = await createQualifiedLiveScene({ ...f.options, ...extra });
  assert.ok(scene);
  assert.equal(scene.resize(view), true);
  return scene;
}

function rendered(f, scene) {
  assert.equal(scene.draw(placement), true);
  const [first, group] = f.canvas.front;
  assert.equal(group.length, 2);
  assert.equal(group[0], first);
  assert.equal(group[1], first);
  assert.equal(f.a.material, f.originalA);
  assert.equal(f.b.material, f.originalB);
  return first;
}

test('the explicit reveal opt-in never affects ordinary qualified draws or an off attachment', async () => {
  const f = fixture();
  const denied = await createQualifiedLiveScene({ ...f.options, enabled: false, fixtureReveal: true });
  assert.equal(denied, null);
  assert.equal(f.trace.fetches + f.trace.decodes + f.canvas.borrows, 0);
  const ordinary = await createQualifiedLiveScene(Object.assign(Object.create({ fixtureReveal: true }), f.options));
  assert.equal(ordinary.reveal, undefined);
  assert.equal(ordinary.resize(view), true);
  assert.equal(ordinary.draw(placement), true);
  assert.deepEqual(f.canvas.front, [f.originalA, f.originalB]);
  assert.equal(f.trace.materials.length, 0);
  ordinary.dispose();
});

test('qualified basic modes borrow decoded meshes on the caller draw using only the admitted binding', async () => {
  const f = fixture();
  const scene = await open(f);
  const external = { get MeshBasicMaterial() { assert.fail('foreign binding read'); } };
  for (const [mode, opacity, color, alpha] of [
    ['solid', 0.8, 0xe6e6e6, 0.8], ['xray', 0.8, 0x70d6ff, 0.4], ['whole', 1, 0x70d6ff, 1],
    ['https://untrusted.invalid/reveal.mjs', 2, 0xe6e6e6, 0.5],
  ]) {
    const draws = f.trace.draws.length;
    scene.reveal?.update({ mode, opacity, three: external, url: 'https://untrusted.invalid/provider.mjs' });
    assert.equal(f.trace.draws.length, draws);
    const material = rendered(f, scene);
    assert.equal(material.color, color);
    assert.equal(material.opacity, alpha);
    assert.equal(material.depthWrite, alpha === 1);
    assert.equal(rendered(f, scene), material, 'identical caller ticks do not allocate again');
  }
  assert.equal(f.trace.fetches, 1);
  assert.equal(f.trace.decodes, 1);
  assert.deepEqual(f.trace.materials.map(m => m.disposals), [1, 1, 1, 0]);
  assert.match(scene.reveal.presentation.metadata.label, /not a real X-ray/);
  scene.dispose();
  assert.deepEqual(f.trace.materials.map(m => m.disposals), [1, 1, 1, 1]);
});

test('reveal borrows only the decoded root admitted at attachment, not a later provider object', async () => {
  const f = fixture();
  const scene = await open(f);
  let reads = 0;
  f.hooks.root = () => { reads++; return f.unrelated; };
  scene.reveal?.update({ mode: 'xray', opacity: 1 });
  assert.equal(rendered(f, scene).opacity, 0.5);
  assert.equal(reads, 0);
  assert.equal(f.unrelated.material.label, 'unrelated');
  scene.dispose();
});

test('split and manual lens use the one qualified projection, mirror and CSS rather than backing pixels', async () => {
  const f = fixture();
  const scene = await open(f);
  scene.reveal?.update({ mode: 'split', split: 0.25, shaderSupported: true, view: { mirrored: false } });
  const split = rendered(f, scene);
  assert.equal(split.uniforms.uMask.value, 2);
  assert.equal(split.uniforms.uSplitXCss.value, 75);
  assert.equal(split.uniforms.uMirrorSign.value, -1);
  assert.equal(f.canvas.width, 200);
  assert.equal(scene.reveal.presentation.mask.displaySide, 'right');
  assert.equal(scene.resize({ ...view }), true);
  assert.equal(rendered(f, scene), split);
  assert.equal(scene.resize({ ...view, fit: 'cover', mirrored: false }), true);
  assert.equal(rendered(f, scene).uniforms.uSplitXCss.value, 0);
  for (const [fraction, selector] of [[0, 0], [1, 1]]) {
    scene.reveal.update({ mode: 'split', split: fraction, shaderSupported: true });
    assert.equal(rendered(f, scene).uniforms.uMask.value, selector);
  }
  scene.reveal.update({ mode: 'lens', lens: { x: 0.25, y: 0.75, radius: 0.2 }, opacity: 0.75, shaderSupported: true });
  const lens = rendered(f, scene);
  assert.equal(lens.uniforms.uMask.value, 3);
  assert.deepEqual(lens.uniforms.uLensCenterCss.value, [0, 75]);
  assert.equal(lens.uniforms.uLensRadiusCss.value, 20);
  assert.equal(lens.uniforms.uAlpha.value, 0.75);
  scene.dispose();
});

test('invalid masks or unavailable shader capability replace the previous effect with solid', async () => {
  const f = fixture();
  const scene = await open(f);
  for (const [options, want] of [
    [{ mode: 'split', split: -1, shaderSupported: true }, 'invalid-mask'],
    [{ mode: 'lens', lens: { x: 0.5, y: 0.5, radius: 0.51 }, shaderSupported: true }, 'invalid-mask'],
    [{ mode: 'lens', lens: { x: 0.5, y: 0.5, radius: 0.2 } }, 'shader-unsupported'],
    [{ mode: 'split', split: 0.25, shaderSupported: true }, 'shader-construction-failed'],
  ]) {
    scene.reveal?.update({ mode: 'whole' });
    const previous = rendered(f, scene);
    hooksForFailure(f, want);
    scene.reveal.update(options);
    const material = rendered(f, scene);
    assert.equal(material.color, 0xe6e6e6);
    assert.equal(scene.reveal.presentation.fallback, want);
    assert.equal(previous.disposals, 1);
  }
  scene.dispose();
  assert.ok(f.trace.materials.every(material => material.disposals === 1));
});

function hooksForFailure(f, kind) {
  f.hooks.configure = (_material, options) => {
    if (kind === 'shader-construction-failed' && options.uniforms) throw Error('fixture shader setup failed');
  };
}

test('a failed partial assignment rolls back the exact borrowed identities and clears instead of submitting', async () => {
  const f = fixture();
  const scene = await open(f);
  assert.equal(scene.draw(placement), true);
  const originalUnrelated = f.unrelated.material;
  f.hooks.assign = next => {
    if (next !== f.originalB) throw Error('fixture assignment threw after writing');
  };
  scene.reveal?.update({ mode: 'xray' });
  assert.equal(scene.draw(placement), false);
  assert.equal(f.trace.draws.length, 1);
  assert.equal(f.canvas.front, null);
  assert.equal(f.a.material, f.originalA);
  assert.equal(f.b.material, f.originalB);
  assert.equal(f.unrelated.material, originalUnrelated);
  assert.deepEqual(f.trace.borrowed, []);
  assert.deepEqual(f.trace.materials.map(m => m.disposals), [1]);
  assert.equal(scene.draw(placement), false, 'no stale or secretly retried reveal');
  delete f.hooks.assign;
  scene.reveal.reset();
  assert.equal(scene.draw(placement), true);
  assert.deepEqual(f.canvas.front, [f.originalA, f.originalB]);
  scene.dispose();
});

test('failed construction and malformed updates clear rather than revive the old effect', async () => {
  const f = fixture();
  const scene = await open(f);
  scene.reveal?.update({ mode: 'whole' });
  const old = rendered(f, scene);
  f.hooks.configure = () => { throw Error('no usable material'); };
  scene.reveal.update({ mode: 'solid' });
  assert.equal(scene.draw(placement), false);
  assert.equal(f.canvas.front, null);
  assert.deepEqual(f.trace.materials.map(m => m.disposals), [1, 1]);
  delete f.hooks.configure;
  assert.equal(scene.draw(placement), false);
  scene.reveal.update({ mode: 'xray' });
  rendered(f, scene);
  let reads = 0;
  assert.equal(scene.reveal.update({ get mode() { reads++; return 'whole'; } }), false);
  assert.equal(reads, 0);
  assert.equal(scene.draw(placement), false);
  assert.equal(f.canvas.front, null);
  assert.equal(old.disposals, 1);
  scene.dispose();
});

test('latest reentrant update wins across option capture, constructor and render, without scheduling a draw', async () => {
  const f = fixture();
  const scene = await open(f);
  const raw = new Proxy({ mode: 'solid' }, { getOwnPropertyDescriptor(target, key) {
    if (key === 'mode') scene.reveal.update({ mode: 'whole' });
    return Reflect.getOwnPropertyDescriptor(target, key);
  } });
  scene.reveal?.update(raw);
  assert.equal(rendered(f, scene).color, 0x70d6ff);
  scene.reveal.update({ mode: 'solid' });
  f.hooks.construct = () => {
    delete f.hooks.construct;
    scene.reveal.update({ mode: 'xray' });
  };
  assert.equal(scene.draw(placement), false);
  assert.equal(f.canvas.front, null);
  assert.equal(rendered(f, scene).opacity, 0.25);
  f.hooks.render = () => scene.reveal.update({ mode: 'whole', opacity: 1 });
  assert.equal(scene.draw(placement), false);
  assert.equal(f.canvas.front, null);
  delete f.hooks.render;
  const draws = f.trace.draws.length;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.trace.draws.length, draws);
  assert.equal(rendered(f, scene).opacity, 1);
  scene.dispose();
  assert.ok(f.trace.materials.every(material => material.disposals === 1));
});

test('context loss revokes reveal before restore and disposal retires after the render borrow', async () => {
  const f = fixture();
  const scene = await open(f);
  scene.reveal?.update({ mode: 'split', split: 0.25, shaderSupported: true });
  const split = rendered(f, scene);
  f.canvas.lose();
  assert.equal(scene.reveal.update({ mode: 'whole' }), false, 'native readiness precedes the DOM event');
  assert.equal(scene.draw(placement), false);
  f.canvas.lostEvent();
  assert.equal(split.disposals, 1);
  assert.equal(scene.status, 'context-lost');
  f.canvas.restore();
  assert.equal(f.canvas.front, null, 'restoration does not paint');
  assert.equal(scene.draw(placement), true);
  assert.deepEqual(f.canvas.front, [f.originalA, f.originalB], 'old shader proof is not replayed');
  scene.reveal.update({ mode: 'whole' });
  f.hooks.render = () => {
    scene.dispose(); scene.dispose();
    assert.equal(scene.status, 'disposed');
    assert.equal(f.a.material.disposals, 0);
    assert.deepEqual(f.trace.closed, []);
  };
  assert.equal(scene.draw(placement), false);
  assert.deepEqual(f.trace.closed.slice(0, 2), [['pack', true, true], 'renderer']);
  assert.equal(f.canvas.listeners, 0);
  const successor = fixture(f.canvas);
  const next = await open(successor);
  next.reveal.update({ mode: 'xray' });
  const current = rendered(successor, next);
  assert.equal(scene.reveal.reset(), false);
  assert.equal(scene.reveal.update({ mode: 'solid' }), false);
  assert.equal(scene.clear(), false);
  scene.dispose();
  assert.equal(f.canvas.front[0], current);
  assert.equal(current.disposals, 0);
  next.dispose();
  assert.equal(current.disposals, 1);
  assert.ok(f.trace.materials.every(material => material.disposals === 1));
});
