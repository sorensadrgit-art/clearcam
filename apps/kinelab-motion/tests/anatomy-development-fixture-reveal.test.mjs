import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const importAccesses = [];
const ambient = ['fetch'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]);
let createDevelopmentFixtureSurface;
let applyFixtureReveal;
try {
  for (const [key] of ambient) Object.defineProperty(globalThis, key, { configurable: true, get() {
    importAccesses.push(key);
    return undefined;
  } });
  ({ createDevelopmentFixtureSurface } = await import('../src/anatomy/dev-fixture-scene.mjs'));
  ({ applyFixtureReveal } = await import('../src/anatomy/dev-fixture-reveal.mjs'));
} finally {
  for (const [key, descriptor] of ambient) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else delete globalThis[key];
  }
}

const LOST = 'webglcontextlost';
const RESTORED = 'webglcontextrestored';
const SOLID = 0xe6e6e6;
const REVEAL = 0x70d6ff;
const VIEW = Object.freeze({ width: 200, height: 100 });
const CONTAIN = Object.freeze({ sourceWidth: 1200, sourceHeight: 800, viewportWidth: 600, viewportHeight: 600 });
const LENS = Object.freeze({ x: 0.75, y: 0.25, radius: 0.25 });

function fixture() {
  const calls = { contexts: 0, constructors: 0, draws: [], clears: 0, disposals: 0, basic: 0, shaders: 0, meshes: 0 };
  const listeners = new Map();
  let lost = false;
  const context = {
    isContextLost: () => lost,
    getContextAttributes: () => ({ alpha: true }),
  };
  const canvas = {
    getContext(_name, options) {
      calls.contexts++;
      assert.equal(options.alpha, true);
      return context;
    },
    addEventListener(type, callback) {
      const byType = listeners.get(type) ?? new Set();
      byType.add(callback);
      listeners.set(type, byType);
    },
    removeEventListener(type, callback) {
      listeners.get(type)?.delete(callback);
    },
  };
  class Object3D {
    parent = null;
    children = [];
    visible = true;
    matrixAutoUpdate = true;
    matrix = { set(...rows) { this.rowMajor = rows; } };
    position = { x: 0, y: 0, z: 0, set(x, y, z) { Object.assign(this, { x, y, z }); } };
    add(object) {
      object.parent?.remove(object);
      object.parent = this;
      this.children.push(object);
    }
    remove(object) {
      const index = this.children.indexOf(object);
      if (index === -1) return;
      this.children.splice(index, 1);
      object.parent = null;
    }
  }
  class OrthographicCamera extends Object3D {
    constructor(left, right, top, bottom) {
      super();
      Object.assign(this, { left, right, top, bottom });
    }
    updateProjectionMatrix() {}
  }
  class WebGLRenderer {
    constructor() { calls.constructors++; }
    setClearColor() {}
    setSize() {}
    setDrawingBufferSize() {}
    render(scene) {
      const group = scene.children[0];
      const roots = group.visible ? group.children.filter(child => child.visible) : [];
      calls.draws.push({
        roots,
        material: shadeOf(roots[0]),
      });
    }
    clear() { calls.clears++; }
    dispose() { calls.disposals++; }
  }
  class Color {
    constructor(hex) { this.set(hex); }
    set(hex) { this.hex = hex; return this; }
  }
  class Material {
    disposals = 0;
    constructor(values) { if (values !== undefined) this.setValues(values); }
    setValues(values) { Object.assign(this, values); }
    dispose() { this.disposals++; }
  }
  class MeshBasicMaterial extends Material {
    color = new Color(0xffffff);
    constructor(values) {
      super();
      calls.basic++;
      if (values !== undefined) this.setValues(values);
    }
    setValues({ color, ...values } = {}) {
      if (color !== undefined) this.color.set(color);
      super.setValues(values);
    }
  }
  class ShaderMaterial extends Material {
    constructor(values) {
      super();
      calls.shaders++;
      if (values !== undefined) this.setValues(values);
    }
  }
  class Mesh extends Object3D {
    constructor(geometry, material) {
      super();
      calls.meshes++;
      this.geometry = geometry;
      this.material = material;
    }
  }
  const three = {
    REVISION: '160',
    FrontSide: 0,
    Object3D,
    Scene: class extends Object3D {},
    Group: class extends Object3D {},
    Mesh,
    OrthographicCamera,
    WebGLRenderer,
    MeshBasicMaterial,
    ShaderMaterial,
    Color,
    PlaneGeometry: class {
      disposals = 0;
      dispose() { this.disposals++; }
    },
  };
  return {
    canvas, three, calls,
    setGLLost(value) { lost = value; },
    emit(type, glLost = type === LOST) {
      lost = glLost;
      let prevented = 0;
      const event = { preventDefault() { prevented++; } };
      for (const callback of listeners.get(type) ?? []) callback(event);
      return prevented;
    },
  };
}

function shadeOf(marker) {
  if (!marker) return null;
  if (marker.material) return marker.material;
  return marker.children.find(child => child.material)?.material ?? null;
}

function open(f, overrides = {}) {
  const surface = createDevelopmentFixtureSurface({
    localPreview: true, canvas: f.canvas, three: f.three, ...overrides,
  });
  assert.ok(surface, 'localPreview should return a caller-ticked fixture surface');
  return surface;
}

function revealOptions(f, overrides = {}) {
  return { three: f.three, ...overrides };
}

test('module evaluation does not fetch', () => {
  assert.deepEqual(importAccesses, []);
});

test('missing, foreign, disposed, or lost surfaces return null without mutating Three', () => {
  const f = fixture();
  const three = f.three;
  for (const surface of [undefined, null, { status: 'ready' }]) {
    assert.equal(applyFixtureReveal(surface, revealOptions(f, { mode: 'solid' })), null);
  }
  assert.equal(f.calls.basic, 0);
  assert.equal(f.calls.shaders, 0);
  assert.equal(f.calls.meshes, 0);
  assert.equal(f.calls.constructors, 0);

  const surface = open(f);
  surface.dispose();
  assert.equal(applyFixtureReveal(surface, revealOptions({ three }, { mode: 'solid' })), null);
  assert.equal(f.calls.basic, 0);
  assert.equal(f.calls.meshes, 0);
  assert.equal(f.calls.disposals, 1);

  const live = fixture();
  const lost = open(live);
  assert.equal(lost.resize(VIEW), true);
  assert.ok(live.emit(LOST) >= 1);
  assert.equal(lost.status, 'context-lost');
  assert.equal(applyFixtureReveal(lost, revealOptions(live, { mode: 'xray' })), null);
  assert.equal(live.calls.basic, 0);
  assert.equal(live.calls.meshes, 0);
  lost.dispose();
});

test('a thenable three option is rejected without invoking then or constructing materials', () => {
  const f = fixture();
  const surface = open(f);
  let probes = 0;
  const then = function () { probes++; };
  Object.defineProperty(f.three, 'then', { get() { probes++; return then; } });
  assert.equal(applyFixtureReveal(surface, { three: f.three, mode: 'solid' }), null);
  assert.equal(probes, 0);
  assert.equal(f.calls.basic, 0);
  assert.equal(f.calls.meshes, 0);
  surface.dispose();
});

for (const [mode, hex, opacity, alpha] of [
  ['solid', SOLID, 0.5, 0.5],
  ['xray', REVEAL, 1, 0.5],
  ['whole', REVEAL, 1, 1],
]) test(`applies ${mode} reveal material onto the T11 fixture marker`, () => {
  const f = fixture();
  const surface = open(f);
  assert.equal(surface.resize(VIEW), true);
  const applied = applyFixtureReveal(surface, revealOptions(f, { mode, opacity }));
  assert.ok(applied);
  assert.equal(applied.mode, mode);
  assert.equal(applied.fallback, null);
  assert.equal(applied.material.color.hex, hex);
  assert.equal(applied.alpha, alpha);
  assert.equal(applied.metadata.referenceOnly, true);
  assert.equal(surface.draw(), true);
  assert.equal(shadeOf(f.calls.draws[0].roots[0]), applied.material);
  assert.equal(f.calls.draws[0].material, applied.material);
  surface.dispose();
});

test('split and lens use createRevealMaterial shaders on the fixture marker', () => {
  const f = fixture();
  const surface = open(f);
  assert.equal(surface.resize(VIEW), true);
  const split = applyFixtureReveal(surface, revealOptions(f, {
    mode: 'split', view: CONTAIN, split: 0.25, shaderSupported: true,
  }));
  assert.equal(split.mode, 'split');
  assert.equal(split.fallback, null);
  assert.equal(split.mask.kind, 'split');
  assert.equal(surface.draw(), true);
  assert.equal(f.calls.draws[0].material, split.material);
  assert.equal(split.material.uniforms.uMask.value, 2);

  const lens = applyFixtureReveal(surface, revealOptions(f, {
    mode: 'lens', view: CONTAIN, lens: LENS, shaderSupported: true,
  }));
  assert.equal(lens.mode, 'lens');
  assert.equal(lens.mask.kind, 'lens');
  assert.equal(split.material.disposals, 1, 'replacing the shade retires the previous material');
  assert.equal(surface.draw(), true);
  assert.equal(f.calls.draws[1].material, lens.material);
  surface.dispose();
});

test('invalid mode and mask fall back the same way as createRevealMaterial', () => {
  const f = fixture();
  const surface = open(f);
  const invalidMode = applyFixtureReveal(surface, revealOptions(f, { mode: 'wireframe', opacity: 0.3 }));
  assert.equal(invalidMode.mode, 'solid');
  assert.equal(invalidMode.fallback, 'invalid-mode');
  assert.equal(invalidMode.material.color.hex, SOLID);

  const invalidMask = applyFixtureReveal(surface, revealOptions(f, { mode: 'split', split: 1.01, opacity: 0.3 }));
  assert.equal(invalidMask.mode, 'solid');
  assert.equal(invalidMask.fallback, 'invalid-mask');
  assert.equal(invalidMode.material.disposals, 1);
  surface.dispose();
});

test('context loss retires the shade; restore does not replay; next apply is a fresh tick', () => {
  const f = fixture();
  const surface = open(f);
  assert.equal(surface.resize(VIEW), true);
  const first = applyFixtureReveal(surface, revealOptions(f, { mode: 'solid' }));
  assert.equal(surface.draw(), true);
  assert.equal(f.calls.draws.length, 1);
  assert.equal(f.calls.draws[0].material, first.material);

  f.setGLLost(true);
  assert.equal(surface.draw(), false);
  assert.ok(f.emit(LOST) >= 1);
  assert.equal(surface.status, 'context-lost');
  assert.equal(first.material.disposals, 1);
  assert.equal(shadeOf(f.calls.draws[0].roots[0]), null);
  assert.equal(applyFixtureReveal(surface, revealOptions(f, { mode: 'xray' })), null);
  assert.equal(f.calls.basic, 1, 'lost surfaces must not construct a replacement shade');

  f.emit(RESTORED);
  assert.equal(surface.status, 'ready');
  assert.equal(surface.draw(), true);
  assert.equal(f.calls.draws.length, 2);
  assert.equal(f.calls.draws[1].material, null, 'restore must not replay a lost shade');

  const second = applyFixtureReveal(surface, revealOptions(f, { mode: 'xray', opacity: 1 }));
  assert.ok(second);
  assert.notEqual(second.material, first.material);
  assert.equal(second.mode, 'xray');
  assert.equal(surface.draw(), true);
  assert.equal(f.calls.draws[2].material, second.material);
  surface.dispose();
});

test('reveal dispose is once and does not dispose the T11 renderer twice', () => {
  const f = fixture();
  const surface = open(f);
  const applied = applyFixtureReveal(surface, revealOptions(f, { mode: 'whole', opacity: 1 }));
  applied.dispose();
  applied.dispose();
  assert.equal(applied.material.disposals, 1);
  assert.equal(f.calls.disposals, 0, 'retiring the shade must not dispose the renderer');
  surface.dispose();
  surface.dispose();
  assert.equal(f.calls.disposals, 1);
  assert.equal(applied.material.disposals, 1);
});

test('surface dispose retires the shade once without a second renderer dispose from reveal', () => {
  const f = fixture();
  const surface = open(f);
  const applied = applyFixtureReveal(surface, revealOptions(f, { mode: 'solid' }));
  surface.dispose();
  surface.dispose();
  applied.dispose();
  assert.equal(f.calls.disposals, 1);
  assert.equal(applied.material.disposals, 1);
});

test('never fetches, decodes GLB, reads a manifest, or a pose packet', () => {
  const f = fixture();
  let fetches = 0;
  const fetch = () => { fetches++; throw new Error('reveal must not fetch'); };
  const decodeGlb = () => { throw new Error('reveal must not decode GLB'); };
  const manifest = new Proxy({}, { get() { throw new Error('reveal must not read a manifest'); } });
  const pose = new Proxy({}, { get() { throw new Error('reveal must not read pose'); } });
  const surface = open(f, { fetch, decodeGlb, manifest });
  const applied = applyFixtureReveal(surface, revealOptions(f, { mode: 'solid', fetch, decodeGlb, manifest, pose }));
  assert.ok(applied);
  assert.equal(surface.resize(VIEW), true);
  assert.equal(surface.draw(pose), true);
  assert.equal(fetches, 0);
  surface.dispose();
});

test('dev-fixture-reveal only composes the T11 lease and createRevealMaterial', () => {
  const source = readFileSync(new URL('../src/anatomy/dev-fixture-reveal.mjs', import.meta.url), 'utf8');
  assert.deepEqual([...source.matchAll(/\b(?:from|import)\s*['"]([^'"]+)['"]/g)].map(match => match[1]).sort(),
    ['./dev-fixture-scene.mjs', './qualified-binding.mjs', './reveal-material.mjs']);
  assert.doesNotMatch(source, /\bimport\s*(?:\/\*[\s\S]*?\*\/\s*)?\(/);
  assert.doesNotMatch(source, /app\.mjs|GLB|detectForVideo|solveHeadTransform/);
});
