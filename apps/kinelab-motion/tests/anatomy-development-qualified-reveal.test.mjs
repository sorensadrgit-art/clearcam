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
  const context = {
    isContextLost: () => lost, getContextAttributes: () => ({ alpha: true }),
    LINK_STATUS: 0x8b82,
    isProgram: program => program?.context === context,
    getProgramParameter(program, parameter) {
      assert.equal(parameter, context.LINK_STATUS);
      return program.context === context && program.linked;
    },
  };
  const target = { context,
    borrows: 0, width: 0, height: 0, front: null,
    getContext() {
      target.borrows++;
      return context;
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
  class Layers {
    mask = 1;
    test(other) { return (this.mask & other.mask) !== 0; }
  }
  class Object3D {
    layers = new Layers();
    parent = null;
    children = [];
    visible = true;
    matrix = { set() {} };
    position = { set(x, y, z) { this.xyz = [x, y, z]; } };
    scale = { setScalar() {} };
    add(node) { this.children.push(node); node.parent = this; }
    remove(node) { this.children.splice(this.children.indexOf(node), 1); node.parent = null; }
  }
  class Mesh extends Object3D {
    constructor(geometry, material = geometry) { super(); this.geometry = geometry; this.material = material; }
  }
  class Basic {
    constructor() { this.disposals = 0; trace.materials.push(this); hooks.construct?.(this); }
    setValues(options) { hooks.configure?.(this, options); Object.assign(this, options); }
    dispose() { this.disposals++; hooks.dispose?.(this); }
  }
  class Shader extends Basic {}
  class Camera extends Object3D { updateProjectionMatrix() {} }
  class Renderer {
    constructor({ context }) { this.context = context; this.capabilities = { isWebGL2: !canvas.webgl1 }; }
    properties = new Map();
    getContext() { return this.context; }
    compile(scene) {
      scene.traverse(mesh => {
        const { material } = mesh;
        const program = { context: this.context, linked: hooks.link?.(material, mesh) !== false };
        const programs = this.properties.get(material)?.programs ?? new Map();
        programs.set(mesh.geometry, { program });
        this.properties.set(material, { programs });
      });
    }
    setClearColor() {}
    setSize(w, h) { this.setDrawingBufferSize(w, h, 1); }
    setDrawingBufferSize(w, h, dpr) { canvas.width = w * dpr; canvas.height = h * dpr; }
    clear() { trace.clears++; canvas.front = null; }
    render(scene, camera) {
      const seen = [];
      function visit(node) {
        if (!node.visible) return;
        if (node instanceof Mesh && node.layers.test(camera.layers)) {
          node.onBeforeRender?.(node.material);
          seen.push(node.material);
        }
        for (const child of node.children) visit(child);
      }
      visit(scene);
      hooks.render?.();
      trace.draws.push(seen);
      canvas.front = seen;
    }
    dispose() { trace.closed.push('renderer'); }
  }
  const three = { REVISION: '160', WebGLRenderer: Renderer, Scene: Object3D, Group: Object3D, Object3D, Layers,
    OrthographicCamera: Camera, Mesh, MeshBasicMaterial: Basic, ShaderMaterial: Shader,
    BufferGeometry: class { dispose() {} }, FrontSide: 0, Color: class {} };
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

function prove(f, scene, mode) {
  const receipt = scene.reveal.proveShader(mode, f.canvas.context);
  assert.ok(receipt);
  return receipt;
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
  const splitProof = prove(f, scene, 'split');
  scene.reveal.update({ mode: 'split', split: 0.25, shaderProof: splitProof, view: { mirrored: false } });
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
    scene.reveal.update({ mode: 'split', split: fraction, shaderProof: splitProof });
    assert.equal(rendered(f, scene).uniforms.uMask.value, selector);
  }
  scene.reveal.update({ mode: 'lens', lens: { x: 0.25, y: 0.75, radius: 0.2 }, opacity: 0.75, shaderProof: prove(f, scene, 'lens') });
  const lens = rendered(f, scene);
  assert.equal(lens.uniforms.uMask.value, 3);
  assert.deepEqual(lens.uniforms.uLensCenterCss.value, [0, 75]);
  assert.equal(lens.uniforms.uLensRadiusCss.value, 20);
  assert.equal(lens.uniforms.uAlpha.value, 0.75);
  scene.dispose();
});

test('neither a copied Boolean nor a foreign or wrong-variant proof grants masked rendering', async () => {
  const f = fixture(), other = fixture();
  const scene = await open(f), different = await open(other);
  try {
    const lens = { mode: 'lens', lens: { x: 0.5, y: 0.5, radius: 0.2 } };
    scene.reveal.update({ ...lens, shaderSupported: true });
    assert.equal(rendered(f, scene).color, 0xe6e6e6, 'copied Boolean did not prove a native program');
    assert.equal(scene.reveal.proveShader('lens', other.canvas.context), null);
    const split = scene.reveal.proveShader('split', f.canvas.context);
    const proof = scene.reveal.proveShader('lens', f.canvas.context);
    assert.ok(split && proof);
    for (const [fixture, surface, shaderProof] of [[f, scene, split], [other, different, proof], [f, scene, { ...proof }]]) {
      surface.reveal.update({ ...lens, shaderProof });
      assert.equal(rendered(fixture, surface).color, 0xe6e6e6);
      assert.equal(surface.reveal.presentation.fallback, 'shader-unsupported');
    }
    scene.reveal.update({ ...lens, shaderProof: proof });
    assert.equal(rendered(f, scene).uniforms.uMask.value, 3);
    f.canvas.lose(); f.canvas.lostEvent(); f.canvas.restore();
    scene.reveal.update({ ...lens, shaderProof: proof });
    assert.equal(rendered(f, scene).color, 0xe6e6e6, 'stale proof cannot be reasserted after restore');
    const fresh = scene.reveal.proveShader('lens', f.canvas.context);
    assert.ok(fresh && fresh !== proof);
    scene.reveal.update({ ...lens, shaderProof: fresh });
    assert.equal(rendered(f, scene).uniforms.uMask.value, 3);
    scene.dispose();
    const successor = fixture(f.canvas), next = await open(successor);
    try {
      next.reveal.update({ ...lens, shaderProof: fresh });
      assert.equal(rendered(successor, next).color, 0xe6e6e6, 'same native context, different attachment');
    } finally { next.dispose(); }
    assert.ok(f.trace.materials.every(material => material.disposals === 1));
  } finally { different.dispose(); scene.dispose(); }
});

test('an actually unlinked material falls back before submitting a shader or its presentation', async () => {
  const f = fixture();
  const scene = await open(f);
  try {
    const shaderProof = prove(f, scene, 'lens');
    f.hooks.link = () => false;
    scene.reveal.update({ mode: 'lens', lens: { x: 0.5, y: 0.5, radius: 0.2 }, shaderProof });
    assert.equal(rendered(f, scene).color, 0xe6e6e6);
    assert.equal(f.trace.draws.length, 1);
    assert.equal(scene.reveal.presentation.mode, 'solid');
    assert.equal(scene.reveal.proveShader('split', f.canvas.context), null, 'failed link cannot mint proof');
    f.canvas.webgl1 = true;
  } finally { scene.dispose(); }
  const next = await open(fixture(f.canvas));
  try { assert.equal(next.reveal.proveShader('lens', f.canvas.context), null); }
  finally { next.dispose(); }
});

test('invalid masks or unavailable shader capability replace the previous effect with solid', async () => {
  const f = fixture();
  const scene = await open(f);
  const shaderProof = prove(f, scene, 'split');
  for (const [options, want] of [
    [{ mode: 'split', split: -1, shaderProof }, 'invalid-mask'],
    [{ mode: 'lens', lens: { x: 0.5, y: 0.5, radius: 0.51 } }, 'invalid-mask'],
    [{ mode: 'lens', lens: { x: 0.5, y: 0.5, radius: 0.2 } }, 'shader-unsupported'],
    [{ mode: 'split', split: 0.25, shaderProof }, 'shader-construction-failed'],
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

test('a later material write superseding an earlier slot rejects the entire journal', async () => {
  const f = fixture();
  const scene = await open(f);
  const sentinel = f.unrelated.material;
  f.a.parent.children.reverse(); // LIFO installs a before b.
  f.hooks.assign = value => { if (value !== f.originalB) f.a.material = sentinel; };
  try {
    scene.reveal.update({ mode: 'whole' });
    assert.equal(scene.draw(placement), false);
    assert.equal(f.trace.draws.length, 0);
    assert.equal(f.canvas.front, null);
    assert.equal(scene.reveal.presentation, null);
    assert.equal(f.a.material, sentinel);
    assert.equal(f.b.material, f.originalB);
    assert.deepEqual(f.trace.borrowed, []);
    assert.deepEqual(f.trace.materials.map(m => m.disposals), [1]);
  } finally { f.a.material = f.originalA; scene.dispose(); }
});

test('admitted render hooks cannot select an unproved mask after preflight', async () => {
  const f = fixture(), scene = await open(f);
  try {
    const shaderProof = prove(f, scene, 'split');
    let shaderDispatched = false;
    const hook = material => { shaderDispatched ||= material instanceof f.three.ShaderMaterial; };
    f.a.onBeforeRender = hook;
    scene.reveal.update({ mode: 'split', split: 0.25, shaderProof });
    assert.equal(rendered(f, scene).color, 0xe6e6e6);
    assert.equal(scene.reveal.presentation.mode, 'solid');
    assert.equal(shaderDispatched, false);
    assert.equal(f.a.onBeforeRender, hook);
  } finally { scene.dispose(); }
});

test('an admitted data object with executable layer testing only receives solid', async () => {
  const f = fixture(), scene = await open(f);
  try {
    const shaderProof = prove(f, scene, 'lens');
    let sawMask = false;
    const hook = other => {
      sawMask ||= f.a.material instanceof f.three.ShaderMaterial;
      return f.three.Layers.prototype.test.call(f.a.layers, other);
    };
    f.a.layers.test = hook;
    scene.reveal.update({ mode: 'lens', lens: { x: 0.5, y: 0.5, radius: 0.2 }, shaderProof });
    assert.equal(rendered(f, scene).color, 0xe6e6e6);
    assert.equal(scene.reveal.presentation.mode, 'solid');
    assert.equal(sawMask, false);
    assert.equal(f.a.layers.test, hook);
    assert.equal(f.trace.draws.length, 1);
  } finally { scene.dispose(); }
});

test('an installation callback that adds a render hook changes the masked draw to solid', async () => {
  const f = fixture(), scene = await open(f);
  try {
    const shaderProof = prove(f, scene, 'split');
    let shaderDispatched = false;
    f.hooks.assign = next => {
      if (next?.[0] instanceof f.three.ShaderMaterial) {
        f.a.onBeforeRender = material => { shaderDispatched ||= material instanceof f.three.ShaderMaterial; };
      }
    };
    scene.reveal.update({ mode: 'split', split: 0.25, shaderProof });
    assert.equal(rendered(f, scene).color, 0xe6e6e6);
    assert.equal(shaderDispatched, false);
    assert.equal(f.trace.draws.length, 1);
  } finally { scene.dispose(); }
});

test('a mesh added during preflight cannot bring an unjournaled material into a masked submission', async () => {
  const f = fixture(), scene = await open(f);
  const original = f.unrelated.material;
  try {
    const shaderProof = prove(f, scene, 'split');
    f.hooks.link = () => {
      if (!f.unrelated.parent) f.a.parent.add(f.unrelated);
      return true;
    };
    scene.reveal.update({ mode: 'split', split: 0.25, shaderProof });
    const shade = rendered(f, scene);
    assert.equal(shade.color, 0xe6e6e6);
    assert.equal(f.canvas.front[2], shade);
    assert.equal(f.unrelated.material, original);
    assert.equal(f.trace.draws.length, 1);
  } finally { scene.dispose(); }
});

test('rollback rechecks and repairs an earlier slot reinstated by a later restoration callback', async () => {
  const f = fixture(), scene = await open(f);
  let installed, reinserted = false;
  try {
    f.hooks.render = () => { installed = f.a.material; };
    f.hooks.assign = value => {
      if (value === f.originalB && installed && !reinserted) {
        reinserted = true;
        assert.equal(f.a.material, f.originalA);
        f.a.material = installed;
      }
    };
    scene.reveal.update({ mode: 'whole' });
    assert.equal(scene.draw(placement), true);
    assert.equal(reinserted, true);
    assert.equal(f.a.material, f.originalA);
    assert.equal(f.b.material, f.originalB);
    assert.equal(scene.reveal.reset(), true);
    assert.equal(installed.disposals, 1);
    delete f.hooks.render;
    assert.equal(scene.draw(placement), true);
    assert.deepEqual(f.canvas.front, [f.originalA, f.originalB]);
  } finally { scene.dispose(); }
});

test('a foreign array harboring an owned material quarantines without overwriting that writer', async () => {
  const f = fixture(), scene = await open(f);
  let inserted, installed;
  try {
    f.hooks.render = () => { installed = f.a.material; };
    f.hooks.assign = value => {
      if (value === f.originalB && installed && !inserted) {
        inserted = [f.unrelated.material, installed];
        f.a.material = inserted;
      }
    };
    scene.reveal.update({ mode: 'whole' });
    assert.equal(scene.draw(placement), false);
    assert.equal(scene.reveal.presentation, null);
    assert.equal(f.canvas.front, null);
    assert.equal(f.a.material, inserted);
    assert.equal(f.b.material, f.originalB);
    assert.equal(installed.disposals, 0, 'the quarantined array still holds the loan');
    assert.equal(scene.reveal.reset(), false);
    assert.equal(scene.reveal.update({ mode: 'solid' }), false);
    assert.equal(scene.draw(placement), false);
    assert.equal(f.trace.draws.length, 1);
    assert.deepEqual(f.trace.borrowed, []);
  } finally { f.a.material = f.originalA; scene.dispose(); }
  assert.equal(installed.disposals, 1);
  const successor = fixture(f.canvas), next = await open(successor);
  try {
    assert.equal(next.draw(placement), true);
    assert.equal(scene.clear(), false);
    scene.dispose();
    assert.deepEqual(f.canvas.front, [successor.originalA, successor.originalB]);
  } finally { next.dispose(); }
});

test('material disposal during reset can neither submit nor smuggle a retired identity into borrowed mode', async () => {
  const f = fixture(), scene = await open(f);
  try {
    scene.reveal.update({ mode: 'whole' });
    const prior = rendered(f, scene);
    let nested;
    f.hooks.dispose = material => {
      f.a.material = material;
      nested = scene.draw(placement);
    };
    assert.equal(scene.reveal.reset(), false);
    assert.equal(nested, false);
    assert.equal(scene.draw(placement), false);
    assert.equal(f.canvas.front, null);
    assert.equal(f.trace.draws.length, 1);
    assert.equal(prior.disposals, 1);
  } finally { f.a.material = f.originalA; scene.dispose(); }
});

test('detach repairs a known exact loan reinstalled by disposal before handing back the pack', async () => {
  const f = fixture(), scene = await open(f);
  scene.reveal.update({ mode: 'whole' });
  const prior = rendered(f, scene);
  let nested;
  f.hooks.dispose = material => {
    f.a.material = material;
    nested = scene.draw(placement);
  };
  scene.dispose(); scene.dispose();
  assert.equal(nested, false);
  assert.deepEqual(f.trace.closed.slice(0, 2), [['pack', true, true], 'renderer']);
  assert.equal(f.a.material, f.originalA);
  assert.equal(prior.disposals, 1);
  assert.equal(f.canvas.front, null);
});

test('reset keeps nested detach behind the outer retirement callback and its repair', async () => {
  const f = fixture(), scene = await open(f);
  try {
    scene.reveal.update({ mode: 'whole' });
    const loan = rendered(f, scene);
    let closedInside, nestedDraw;
    f.hooks.dispose = material => {
      f.a.material = material;
      scene.dispose();
      closedInside = [...f.trace.closed];
      nestedDraw = scene.draw(placement);
    };
    assert.equal(scene.reveal.reset(), false);
    assert.deepEqual(closedInside, []);
    assert.equal(nestedDraw, false);
    assert.equal(scene.status, 'disposed');
    assert.equal(f.a.material, f.originalA);
    assert.equal(f.b.material, f.originalB);
    assert.deepEqual(f.trace.closed.slice(0, 2), [['pack', true, true], 'renderer']);
    assert.equal(loan.disposals, 1);
    assert.equal(f.canvas.front, null);
  } finally { delete f.hooks.dispose; f.a.material = f.originalA; scene.dispose(); }
});

test('an off-graph reinstalled array blocks retirement until the exact loan is gone', async () => {
  const f = fixture(), scene = await open(f);
  const admitted = f.b.parent, outside = new f.three.Group();
  let group, retries = 0;
  try {
    f.hooks.render = () => {
      group = f.b.material;
      admitted.remove(f.b);
      outside.add(f.b);
    };
    f.hooks.assign = value => {
      if (group && value === f.originalB) { retries++; f.b.material = group; }
    };
    scene.reveal.update({ mode: 'whole' });
    assert.equal(scene.draw(placement), false);
    delete f.hooks.render;
    assert.equal(scene.reveal.presentation, null);
    assert.equal(f.canvas.front, null);
    assert.equal(retries, 2, 'at most one rollback repair pass');
    assert.equal(scene.reveal.reset(), false);
    assert.equal(scene.draw(placement), false);
    assert.equal(f.trace.draws.length, 1);
    assert.equal(f.b.parent, outside);
    assert.equal(f.b.material, group);
    assert.equal(group[0].disposals, 0, 'never dispose a still-held journal-owned material');
    scene.dispose();
    assert.equal(scene.status, 'disposed');
    assert.equal(group[0].disposals, 0);
    assert.ok(!f.trace.closed.some(entry => Array.isArray(entry) && entry[0] === 'pack'));
    const successor = fixture(f.canvas), next = await open(successor);
    try {
      assert.equal(next.draw(placement), true);
      delete f.hooks.assign;
      f.b.material = f.originalB;
      scene.dispose();
      assert.deepEqual(f.canvas.front, [successor.originalA, successor.originalB]);
      assert.equal(group[0].disposals, 1);
      assert.ok(f.trace.closed.some(entry => Array.isArray(entry) && entry[0] === 'pack' && entry[1] && entry[2]));
    } finally { next.dispose(); }
  } finally { delete f.hooks.assign; f.b.material = f.originalB; scene.dispose(); }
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
  scene.reveal.update({ mode: 'split', split: 0.25, shaderProof: prove(f, scene, 'split') });
  const split = rendered(f, scene);
  f.canvas.lose();
  assert.equal(scene.reveal.presentation, null, 'native loss hides metadata without an API tick');
  assert.equal(scene.status, 'ready', 'renderer status remains event-owned');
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
