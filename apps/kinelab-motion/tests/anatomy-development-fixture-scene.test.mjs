import assert from 'node:assert/strict';
import test from 'node:test';

const importAccesses = [];
const ambient = ['fetch'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]);
let createDevelopmentFixtureSurface;
try {
  for (const [key] of ambient) Object.defineProperty(globalThis, key, { configurable: true, get() {
    importAccesses.push(key);
    return undefined;
  } });
  ({ createDevelopmentFixtureSurface } = await import('../src/anatomy/dev-fixture-scene.mjs'));
} finally {
  for (const [key, descriptor] of ambient) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else delete globalThis[key];
  }
}

const LOST = 'webglcontextlost';
const RESTORED = 'webglcontextrestored';
const IDENTITY = Object.freeze([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const VIEW = Object.freeze({ width: 200, height: 100 });

function fixture() {
  const calls = { contexts: 0, constructors: 0, draws: [], clears: 0, disposals: 0 };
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
        point: [group.position.x, group.position.y, group.position.z],
        matrix: roots[0]?.matrix.rowMajor,
        autoUpdate: roots[0]?.matrixAutoUpdate,
      });
    }
    clear() { calls.clears++; }
    dispose() { calls.disposals++; }
  }
  const three = {
    REVISION: '160',
    Object3D,
    Scene: class extends Object3D {},
    Group: class extends Object3D {},
    OrthographicCamera,
    WebGLRenderer,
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

function open(f, overrides = {}) {
  const surface = createDevelopmentFixtureSurface({
    localPreview: true, canvas: f.canvas, three: f.three, ...overrides,
  });
  assert.ok(surface, 'localPreview should return a caller-ticked fixture surface');
  return surface;
}

test('module evaluation does not fetch', () => {
  assert.deepEqual(importAccesses, []);
});

test('localPreview other than true never constructs Three or the renderer', () => {
  for (const localPreview of [false, undefined, null, 'true', 1]) {
    const f = fixture();
    assert.equal(createDevelopmentFixtureSurface({ localPreview, canvas: f.canvas, three: f.three }), null);
    assert.equal(f.calls.contexts, 0);
    assert.equal(f.calls.constructors, 0);
  }
});

test('places a procedural identity marker through the existing renderer lease', () => {
  const f = fixture();
  let packetReads = 0;
  const packet = new Proxy({}, { get() { packetReads++; throw new Error('pose packet was read'); } });
  const surface = open(f);
  assert.equal(surface.status, 'ready');
  assert.equal(surface.draw(packet), false, 'a marker without a viewport cannot draw');
  assert.equal(surface.resize(VIEW), true);
  assert.equal(surface.draw(packet), true);
  assert.equal(f.calls.constructors, 1);
  assert.equal(f.calls.draws.length, 1);
  assert.equal(f.calls.draws[0].roots.length, 1);
  assert.deepEqual(f.calls.draws[0].matrix, IDENTITY);
  assert.equal(f.calls.draws[0].autoUpdate, false);
  assert.deepEqual(f.calls.draws[0].point, [100, -50, 0]);
  assert.equal(packetReads, 0);
  surface.dispose();
});

test('never fetches, decodes GLB, or reads an anatomy manifest', () => {
  const f = fixture();
  let fetches = 0;
  const fetch = () => { fetches++; throw new Error('fixture must not fetch'); };
  const decodeGlb = () => { throw new Error('fixture must not decode GLB'); };
  const manifest = new Proxy({}, { get() { throw new Error('fixture must not read a manifest'); } });
  const reviewedAssets = new Proxy({}, { get() { throw new Error('fixture must not read reviewed assets'); } });
  const surface = open(f, { fetch, decodeGlb, manifest, reviewedAssets });
  assert.equal(surface.resize(VIEW), true);
  assert.equal(surface.draw(), true);
  assert.equal(fetches, 0);
  surface.dispose();
});

test('context loss preventDefaults, hides the marker, and restore does not replay', () => {
  const f = fixture();
  const surface = open(f);
  assert.equal(surface.resize(VIEW), true);
  assert.equal(surface.draw(), true);
  assert.equal(f.calls.draws.length, 1);
  f.setGLLost(true);
  assert.equal(surface.draw(), false);
  assert.ok(f.emit(LOST) >= 1, 'the surface opts into restoration');
  assert.equal(surface.status, 'context-lost');
  assert.equal(surface.draw(), false);
  assert.equal(surface.clear(), false);
  assert.equal(f.calls.draws.length, 1);
  f.emit(RESTORED);
  assert.equal(surface.status, 'ready');
  assert.equal(f.calls.draws.length, 1, 'restore must not replay lost pixels');
  assert.equal(surface.draw(), true);
  assert.equal(f.calls.draws.length, 2);
  assert.deepEqual(f.calls.draws[1].matrix, IDENTITY);
  assert.equal(f.calls.draws[1].roots.length, 1);
  surface.dispose();
});

test('dispose is idempotent and retires the renderer once', () => {
  const f = fixture();
  const surface = open(f);
  assert.equal(surface.resize(VIEW), true);
  surface.dispose();
  surface.dispose();
  assert.equal(f.calls.disposals, 1);
  assert.equal(surface.status, 'disposed');
  assert.equal(surface.draw(), false);
  assert.equal(surface.resize(VIEW), false);
  assert.equal(surface.clear(), false);
  assert.equal(f.emit(LOST), 0);
});

for (const mode of ['three accessor', 'canvas accessor', 'inherited three then']) {
  test(`a ${mode} binding is rejected without invoking then`, () => {
    let probes = 0;
    const f = fixture();
    const then = function () { probes++; };
    if (mode === 'three accessor') {
      Object.defineProperty(f.three, 'then', { get() { probes++; return then; } });
    } else if (mode === 'canvas accessor') {
      Object.defineProperty(f.canvas, 'then', { get() { probes++; return then; } });
    } else {
      Object.setPrototypeOf(f.three, { then });
    }
    assert.equal(createDevelopmentFixtureSurface({ localPreview: true, canvas: f.canvas, three: f.three }), null);
    assert.equal(probes, 0);
    assert.equal(f.calls.contexts, 0);
    assert.equal(f.calls.constructors, 0);
  });
}
