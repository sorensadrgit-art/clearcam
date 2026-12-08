import test from 'node:test';
import assert from 'node:assert/strict';

import { createProjection } from '../src/anatomy/projection.mjs';
import { createAnatomyRenderer } from '../src/anatomy/renderer.mjs';

const LOST = 'webglcontextlost';
const RESTORED = 'webglcontextrestored';
const CREATION_ERROR = 'webglcontextcreationerror';

// Model r160's canvas writes and listener ordering without starting a GPU or browser.
function fixture({ gl = 'webgl2', alpha = true, initiallyLost = false, fail, renderTrace } = {}) {
  const calls = {
    contexts: [], constructors: [], attached: [], removed: [], events: [],
    sizes: [], buffers: [], colors: [], draws: [], clears: [], unexpected: [], disposals: 0,
  };
  const listeners = new Map();
  let lost = initiallyLost;
  let clearColor = [0, 1];
  const context = {
    isContextLost: () => lost,
    getContextAttributes: () => ({ alpha }),
  };
  const rejectWork = name => () => {
    calls.unexpected.push(name);
    throw new Error(`Unexpected ${name}`);
  };
  const style = Object.freeze({ width: '100%', height: '100%', visibility: 'hidden', display: 'block' });
  const canvas = {
    width: 300, height: 150, style,
    getContext(name, options) {
      calls.contexts.push([name, options]);
      if (gl === 'throw') throw new Error('WebGL denied');
      return gl === name ? context : null;
    },
    getBoundingClientRect: rejectWork('canvas layout read'),
    requestVideoFrameCallback: rejectWork('video callback'),
    addEventListener(type, callback) {
      const byType = listeners.get(type) ?? new Set();
      byType.add(callback);
      listeners.set(type, byType);
      calls.attached.push([type, callback]);
      if (type === RESTORED && byType.size === 2) {
        if (fail === 'listener') throw new Error('local listener setup failed after registering');
        if (fail === 'late-loss') lost = true;
      }
    },
    removeEventListener(type, callback) {
      if (listeners.get(type)?.delete(callback)) calls.removed.push([type, callback]);
    },
  };

  class Object3D {
    parent = null;
    children = [];
    visible = true;
    position = { x: 0, y: 0, z: 0, set(x, y, z) { Object.assign(this, { x, y, z }); } };
    rotation = { x: 0, y: 0, z: 0 };
    scale = { x: 1, y: 1, z: 1 };
    add(object) {
      object.parent?.remove(object);
      object.parent = this;
      this.children.push(object);
      object.onAdded?.();
    }
    remove(object) {
      const index = this.children.indexOf(object);
      if (index === -1) return;
      this.children.splice(index, 1);
      object.parent = null;
      object.onRemoved?.();
    }
  }
  class OrthographicCamera extends Object3D {
    constructor(left = -1, right = 1, top = 1, bottom = -1) {
      super();
      if (fail === 'camera') throw new Error('camera setup failed');
      Object.assign(this, { left, right, top, bottom });
      this.updateProjectionMatrix();
    }
    updateProjectionMatrix() {
      this.bounds = [this.left, this.right, this.top, this.bottom];
    }
  }
  class WebGLRenderer {
    constructor(options) {
      calls.constructors.push(options);
      if (fail === 'construction') throw new Error('constructor failed before allocating');
      this.dpr = 1;
      this.width = canvas.width;
      this.height = canvas.height;
      this.libraryListeners = [
        [LOST, event => { calls.events.push('three:lost'); event.preventDefault(); }],
        [RESTORED, () => { calls.events.push('three:restored'); clearColor = [0, 1]; }],
        [CREATION_ERROR, () => {}],
      ];
      for (const args of this.libraryListeners) options.canvas.addEventListener(...args);
    }
    setPixelRatio(value) {
      this.dpr = value;
      this.setSize(this.width, this.height, false);
    }
    setSize(width, height, updateStyle = true) {
      calls.sizes.push([width, height, updateStyle]);
      if (updateStyle) canvas.style.width = `${width}px`;
      this.writeBuffer(width, height, this.dpr);
    }
    setDrawingBufferSize(width, height, dpr) {
      this.writeBuffer(width, height, dpr);
    }
    writeBuffer(width, height, dpr) {
      this.width = width;
      this.height = height;
      this.dpr = dpr;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      calls.buffers.push([canvas.width, canvas.height, dpr]);
    }
    setClearColor(color, opacity) {
      if (fail === 'clear-color') throw new Error('clear color setup failed');
      clearColor = [color, opacity];
      calls.colors.push(clearColor);
    }
    render(scene, camera) {
      const group = scene.children[0];
      const frame = { roots: group.visible ? [...group.children] : [],
        point: [group.position.x, group.position.y, group.position.z], bounds: [...camera.bounds],
        buffer: [canvas.width, canvas.height] };
      renderTrace?.push('render:enter');
      try {
        // r160 submits the already-selected object after invoking its onBeforeRender hook.
        for (const root of frame.roots) root.onBeforeRender?.();
        renderTrace?.push('render:submit');
        calls.draws.push(frame);
      } finally {
        renderTrace?.push('render:exit');
      }
    }
    clear() { calls.clears.push(clearColor); }
    dispose() {
      renderTrace?.push('renderer:dispose');
      calls.disposals++;
      for (const args of this.libraryListeners) canvas.removeEventListener(...args);
    }
    setAnimationLoop = rejectWork('Three animation loop');
    forceContextLoss = rejectWork('forced context loss');
    xr = { setSession: rejectWork('XR session') };
  }
  const three = { REVISION: '160', Object3D, Scene: class extends Object3D {},
    Group: class extends Object3D {}, OrthographicCamera, WebGLRenderer };
  return {
    canvas, three, context, calls, style,
    root: () => new Object3D(),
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

function open(f, options) {
  const surface = createAnatomyRenderer({ canvas: f.canvas, three: f.three, ...options });
  assert.ok(surface, 'a usable dedicated canvas should return a renderer surface');
  return surface;
}

function recordResource(cleanup) {
  return { releases: 0, dispose() { this.releases++; return cleanup?.(); } };
}

function withoutAmbientWork(run) {
  const unexpected = [];
  const forbid = name => () => { unexpected.push(name); throw new Error(`Unexpected ${name}`); };
  const replacements = {
    requestAnimationFrame: forbid('RAF'), setTimeout: forbid('timeout'), setInterval: forbid('interval'),
    requestIdleCallback: forbid('idle callback'), document: { createElement: forbid('createElement') },
  };
  const entries = Object.entries(replacements);
  const originals = entries.map(([name]) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
  try {
    for (const [name, value] of entries) {
      Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
    }
    run();
  } finally {
    for (const [name, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  }
  assert.deepEqual(unexpected, []);
}

function assertAllListenersRemoved(calls) {
  assert.equal(calls.removed.length, calls.attached.length);
  for (const [type, callback] of calls.attached) {
    assert.equal(calls.removed.filter(removed => removed[0] === type && removed[1] === callback).length, 1);
  }
}

test('constructs on the borrowed alpha context; only explicit draw or clear paints', () => {
  const f = fixture({ gl: 'webgl' });
  const statuses = [];
  let packetReads = 0;
  const packet = new Proxy({}, { get() { packetReads++; throw new Error('packet was read'); } });
  withoutAmbientWork(() => {
    const surface = open(f, { onStatus: status => statuses.push(status) });
    assert.equal(surface.status, 'ready');
    assert.deepEqual(statuses, ['ready']);
    assert.deepEqual(f.calls.contexts.map(([name]) => name), ['webgl2', 'webgl']);
    assert.ok(f.calls.contexts.every(([, options]) => options.alpha === true));
    assert.equal(f.calls.constructors.length, 1);
    assert.equal(f.calls.constructors[0].canvas, f.canvas);
    assert.equal(f.calls.constructors[0].context, f.context);
    assert.equal(f.calls.constructors[0].alpha, true);
    assert.deepEqual(f.calls.colors, [[0, 0]]);
    assert.deepEqual(f.calls.buffers, []);
    assert.equal(surface.draw(packet), false);
    assert.equal(surface.setScene({ root: f.root() }), true);
    assert.equal(surface.draw(packet), false, 'an attached root without a viewport cannot draw');
    assert.equal(surface.resize({ width: 320, height: 180 }), true);
    assert.deepEqual(f.calls.sizes, [[320, 180, false]]);
    assert.deepEqual(f.calls.draws, []);
    assert.deepEqual(f.calls.clears, []);
    assert.equal(surface.draw(packet), true);
    assert.deepEqual(f.calls.draws[0].point, [160, -90, 0]);
    assert.equal(surface.clear(), true);
    assert.deepEqual(f.calls.clears, [[0, 0]]);
    assert.equal(f.calls.draws.length, 1, 'clear does not render a scene');
    assert.equal(surface.draw(), true, 'clear does not retire the attached root');
    assert.equal(surface.setScene(null), true);
    assert.equal(surface.draw(), false, 'a viewport without a root cannot draw');
    surface.dispose();
  });
  assert.equal(packetReads, 0);
  assert.equal(f.canvas.style, f.style);
  assert.equal(f.canvas.style.visibility, 'hidden');
  assert.deepEqual(f.calls.unexpected, []);
});

test('invalid dependencies do not probe GL, register listeners, or construct Three', () => {
  const f = fixture();
  withoutAmbientWork(() => {
    for (const overrides of [{ three: undefined }, { three: { ...f.three, REVISION: '159' } },
      { three: { ...f.three, Group: undefined } }, { canvas: null }, { projection: null }]) {
      assert.equal(createAnatomyRenderer({ canvas: f.canvas, three: f.three, ...overrides }), null);
    }
  });
  assert.deepEqual(f.calls.contexts, []);
  assert.deepEqual(f.calls.constructors, []);
  assert.deepEqual(f.calls.attached, []);
});

test('unavailable GL is rejected before Three can register canvas listeners', () => {
  for (const options of [{ gl: null }, { gl: 'throw' }, { initiallyLost: true }, { alpha: false }]) {
    const f = fixture(options);
    const statuses = [];
    withoutAmbientWork(() => {
      assert.equal(createAnatomyRenderer({ canvas: f.canvas, three: f.three,
        onStatus: status => statuses.push(status) }), null);
    });
    assert.ok(f.calls.contexts.length > 0);
    assert.deepEqual(f.calls.constructors, []);
    assert.deepEqual(f.calls.attached, []);
    assert.deepEqual(f.calls.buffers, []);
    assert.deepEqual(statuses, []);
    assert.deepEqual(f.calls.unexpected, []);
  }
});

test('construction failure returns unavailable without publishing readiness', () => {
  const f = fixture({ fail: 'construction' });
  const statuses = [];
  assert.equal(createAnatomyRenderer({ canvas: f.canvas, three: f.three,
    onStatus: status => statuses.push(status) }), null);
  assert.equal(f.calls.constructors.length, 1);
  assert.deepEqual(f.calls.attached, []);
  assert.equal(f.calls.disposals, 0);
  assert.deepEqual(statuses, []);
});

test('post-construction failures release the renderer and all installed listeners', () => {
  for (const fail of ['camera', 'clear-color', 'listener', 'late-loss']) {
    const f = fixture({ fail });
    const statuses = [];
    assert.equal(createAnatomyRenderer({ canvas: f.canvas, three: f.three,
      onStatus: status => statuses.push(status) }), null, fail);
    assert.equal(f.calls.constructors.length, 1, fail);
    assert.equal(f.calls.disposals, 1, fail);
    assertAllListenersRemoved(f.calls);
    assert.equal(f.emit(LOST), 0);
    assert.deepEqual(statuses, []);
    assert.deepEqual(f.calls.unexpected, []);
  }
});

test('caps effective DPR and rejects invalid buffers without replacing the valid viewport', () => {
  const f = fixture();
  const surface = open(f);
  const valid = { width: 2048, height: 160, dpr: 8 };
  assert.equal(surface.resize(valid), true);
  assert.equal(surface.resize({ ...valid, dpr: 3 }), true);
  for (const input of [null, undefined, [], {}, { ...valid, width: 0 }, { ...valid, width: '2048' },
    { ...valid, width: 0.25 }, { ...valid, height: Infinity }, { ...valid, width: 2049 },
    { ...valid, height: 2049 }, { ...valid, dpr: 0 }, { ...valid, dpr: NaN }, { ...valid, dpr: Infinity },
    { ...valid, sourceWidth: 0 }, { ...valid, sourceWidth: Number.MAX_VALUE, sourceHeight: Number.MIN_VALUE },
    { ...valid, fit: 'fill' }, { ...valid, mirrored: 1 }]) {
    assert.equal(surface.resize(input), false);
  }
  assert.deepEqual(f.calls.buffers, [[4096, 320, 2]]);
  const root = f.root();
  assert.equal(surface.setScene({ root }), true);
  assert.equal(surface.draw(), true);
  assert.deepEqual(f.calls.draws[0], { roots: [root], point: [1024, -80, 0],
    bounds: [0, 2048, 0, -160], buffer: [4096, 320] });
  surface.dispose();
});

test('DPR changes never allocate intermediate zero or oversized buffers', () => {
  const f = fixture();
  const surface = open(f);
  for (const [width, height, dpr] of [[4096, 2048, 1], [0.5, 2048, 2],
    [4096, 4096, 1], [2048, 2048, 2], [2800, 2800, 0.5]]) {
    assert.equal(surface.resize({ width, height, dpr }), true);
  }
  assert.deepEqual(f.calls.buffers, [[4096, 2048, 1], [1, 4096, 2], [4096, 4096, 1],
    [4096, 4096, 2], [1400, 1400, 0.5]]);
  assert.ok(f.calls.sizes.every(([, , style]) => style === false));
  surface.dispose();
});

test('projects contain, cover and mirrored anchors in untransformed CSS pixels', () => {
  const f = fixture();
  const inputs = [];
  const surface = open(f, { projection(options) { inputs.push(options); return createProjection(options); } });
  const root = f.root();
  root.position.set(9, -8, 7);
  root.rotation.z = 0.25;
  root.scale.x = 3;
  const anchor = { x: 0.25, y: 0.4375 };
  assert.equal(surface.setScene({ root, anchor }), true);
  Object.assign(anchor, { x: 0.75, y: 0.1 });
  for (const [fit, mirrored, point] of [
    ['contain', false, [350, -175, 0]], ['contain', true, [450, -175, 0]],
    ['cover', false, [200, -100, 0]], ['cover', true, [600, -100, 0]],
  ]) {
    assert.equal(surface.resize({ width: 800, height: 400, sourceWidth: 400, sourceHeight: 800,
      fit, mirrored, dpr: 2, follow: { scale: 3, translateX: 19, translateY: 9 } }), true);
    assert.equal(surface.draw(), true);
    assert.deepEqual(f.calls.draws.at(-1), { roots: [root], point, bounds: [0, 800, 0, -400], buffer: [1600, 800] });
  }
  assert.equal(surface.setScene({ root, anchor: { x: 0.25, y: 0.25 } }), true);
  assert.equal(surface.draw(), true);
  assert.deepEqual(f.calls.draws.at(-1).point, [600, 200, 0], 'coverage can crop without clamping the anchor');
  assert.ok(inputs.every(options => options.follow == null));
  assert.deepEqual([root.position.x, root.position.y, root.position.z, root.rotation.z, root.scale.x], [9, -8, 7, 0.25, 3]);
  assert.deepEqual(f.calls.buffers, [[1600, 800, 2]], 'projection-only changes do not reset the buffer');
  surface.dispose();
  assert.deepEqual(f.calls.unexpected, []);
});

test('draw stays unavailable without a usable projection or projected anchor', () => {
  const f = fixture();
  let behavior = 'null';
  const surface = open(f, { projection(options) {
    if (behavior === 'throw') throw new Error('projection failed');
    if (behavior === 'null') return null;
    if (behavior === 'no mapping') return {};
    if (behavior === 'bad point') return { imageToDisplay: () => ({ x: NaN, y: 0 }) };
    return createProjection(options);
  } });
  surface.setScene({ root: f.root() });
  const size = { width: 200, height: 100 };
  for (behavior of ['null', 'throw', 'no mapping']) {
    assert.equal(surface.resize(size), false);
    assert.equal(surface.draw(), false);
  }
  assert.deepEqual(f.calls.buffers, []);
  behavior = 'bad point';
  assert.equal(surface.resize(size), true);
  assert.equal(surface.draw(), false);
  assert.deepEqual(f.calls.draws, []);
  behavior = 'valid';
  assert.equal(surface.resize(size), true);
  behavior = 'null';
  assert.equal(surface.resize({ width: 500, height: 500 }), false);
  assert.equal(surface.draw(), true);
  assert.deepEqual(f.calls.draws[0].point, [100, -50, 0]);
  assert.deepEqual(f.calls.buffers, [[200, 100, 1]]);
  surface.dispose();
});

test('loss and restoration defer the latest size to the next viable caller draw', () => {
  const f = fixture();
  const firstResource = recordResource();
  const middleResource = recordResource();
  const root = f.root();
  let packetReads = 0;
  const stalePacket = new Proxy({}, { get() { packetReads++; throw new Error('stale packet read'); } });
  withoutAmbientWork(() => {
    const surface = open(f, { onStatus: status => f.calls.events.push(`surface:${status}`) });
    surface.resize({ width: 200, height: 100 });
    surface.setScene({ root: f.root(), ownedResources: [firstResource] });
    assert.equal(surface.draw(), true);
    f.setGLLost(true); // The GL flag can precede delivery of the canvas event.
    assert.equal(surface.draw(stalePacket), false);
    assert.equal(surface.clear(), false);
    assert.equal(surface.resize({ width: 250, height: 125 }), true);
    assert.deepEqual(f.calls.buffers, [[200, 100, 1]]);
    assert.ok(f.emit(LOST) >= 2, 'the surface as well as Three opts into restoration');
    assert.equal(surface.status, 'context-lost');
    assert.ok(f.emit(LOST) >= 2);
    assert.equal(surface.resize({ width: 300, height: 150 }), true);
    surface.setScene({ root: f.root(), ownedResources: [middleResource] });
    surface.setScene({ root, anchor: { x: 0.75, y: 0.25 } });
    assert.equal(firstResource.releases, 1);
    assert.equal(middleResource.releases, 1);
    assert.equal(surface.resize({ width: 400, height: 200, dpr: 2 }), true);
    assert.equal(surface.resize({ width: 0, height: 200 }), false);
    assert.equal(surface.draw(stalePacket), false);
    assert.equal(surface.clear(), false);
    assert.deepEqual(f.calls.buffers, [[200, 100, 1]]);
    assert.deepEqual(f.calls.clears, []);
    f.emit(RESTORED, true);
    assert.equal(surface.status, 'context-lost', 'a restore event alone does not make actually lost GL usable');
    f.emit(RESTORED);
    assert.equal(surface.status, 'ready');
    assert.deepEqual(f.calls.events, ['surface:ready', 'three:lost', 'surface:context-lost', 'three:lost',
      'three:restored', 'three:restored', 'surface:ready']);
    assert.equal(surface.resize({ width: 500, height: 250, dpr: 2 }), true);
    assert.deepEqual(f.calls.colors, [[0, 0]], 'restoration itself does no surface-side GL work');
    assert.equal(surface.clear(), true);
    assert.deepEqual(f.calls.clears, [[0, 0]], 'the first explicit clear after restore is still transparent');
    assert.equal(f.calls.draws.length, 1);
    assert.deepEqual(f.calls.buffers, [[200, 100, 1]]);
    assert.equal(surface.draw(), true);
    assert.deepEqual(f.calls.draws[1], { roots: [root], point: [375, -62.5, 0],
      bounds: [0, 500, 0, -250], buffer: [1000, 500] });
    assert.deepEqual(f.calls.buffers, [[200, 100, 1], [1000, 500, 2]]);
    assert.equal(f.calls.constructors.length, 1);
    surface.dispose();
  });
  assert.equal(packetReads, 0);
  assert.deepEqual(f.calls.unexpected, []);
});

test('replacement deduplicates explicit ownership, keeps shared leases, and never traverses borrowed resources', () => {
  const f = fixture();
  const surface = open(f);
  const reused = recordResource();
  const retired = recordResource();
  const latest = recordResource();
  const borrowedMaterial = recordResource();
  const borrowedRoot = f.root();
  borrowedRoot.dispose = recordResource().dispose;
  borrowedRoot.releases = 0;
  borrowedRoot.material = borrowedMaterial;
  const secondRoot = f.root();
  secondRoot.geometry = reused;
  const listed = [reused, retired, retired];
  assert.equal(surface.setScene({ root: borrowedRoot, ownedResources: listed }), true);
  listed.push(borrowedMaterial);
  assert.equal(surface.setScene({ root: secondRoot, ownedResources: [reused, latest] }), true);
  assert.equal(borrowedRoot.parent, null);
  assert.equal(secondRoot.parent.children.length, 1);
  assert.deepEqual([reused.releases, retired.releases, latest.releases], [0, 1, 0]);
  const placement = secondRoot.parent;
  assert.equal(surface.setScene({ root: secondRoot, ownedResources: [latest, reused, reused] }), true);
  assert.equal(secondRoot.parent, placement);
  assert.deepEqual([reused.releases, retired.releases, latest.releases], [0, 1, 0]);
  assert.equal(surface.setScene(null), true);
  assert.equal(secondRoot.parent, null);
  assert.deepEqual([reused.releases, retired.releases, latest.releases], [1, 1, 1]);
  assert.equal(surface.setScene({ root: borrowedRoot, ownedResources: [reused] }), false);
  assert.equal(borrowedRoot.parent, null);
  surface.dispose();
  assert.deepEqual([borrowedRoot.releases, borrowedMaterial.releases], [0, 0]);
});

test('invalid scenes do not displace a valid lease or steal externally parented roots', () => {
  const f = fixture();
  const surface = open(f);
  const current = f.root();
  const resource = recordResource();
  const externalParent = f.root();
  const externalRoot = f.root();
  externalParent.add(externalRoot);
  surface.resize({ width: 200, height: 100 });
  surface.setScene({ root: current, ownedResources: [resource] });
  for (const scene of [undefined, [], {}, { root: externalRoot }, { root: { isObject3D: true } },
    { root: current.parent.parent }, { root: f.root(), anchor: { x: -0.01, y: 0.5 } },
    { root: f.root(), anchor: { x: 1, y: NaN } }, { root: f.root(), anchor: null },
    { root: f.root(), ownedResources: {} }, { root: f.root(), ownedResources: [resource, {}] }]) {
    assert.equal(surface.setScene(scene), false);
    assert.equal(resource.releases, 0);
    assert.equal(externalRoot.parent, externalParent);
  }
  assert.equal(surface.draw(), true);
  assert.deepEqual(f.calls.draws[0].roots, [current]);
  surface.dispose();
  assert.equal(resource.releases, 1);
});

test('retired identities are invalidated before cleanup callbacks, even when one throws and reenters', () => {
  const f = fixture();
  const surface = open(f);
  const oldRoot = f.root();
  const newRoot = f.root();
  const nextResource = recordResource();
  const later = recordResource();
  const seen = {};
  const throws = recordResource(() => {
    seen.oldParent = oldRoot.parent;
    seen.newAttached = newRoot.parent !== null;
    seen.reacquire = surface.setScene({ root: f.root(), ownedResources: [later] });
    surface.dispose();
    throw new Error('cleanup failed');
  });
  oldRoot.onRemoved = () => { seen.duringDetach = surface.setScene({ root: f.root(), ownedResources: [later] }); };
  assert.equal(surface.setScene({ root: oldRoot, ownedResources: [throws, later] }), true);
  assert.equal(surface.setScene({ root: newRoot, ownedResources: [nextResource] }), true);
  assert.deepEqual(seen, { duringDetach: false, oldParent: null, newAttached: true, reacquire: false });
  assert.equal(surface.status, 'disposed');
  assert.equal(newRoot.parent, null);
  assert.equal(f.calls.disposals, 1);
  assert.deepEqual([throws.releases, later.releases, nextResource.releases], [1, 1, 1]);
});

test('terminal disposal while lost removes only owned listeners and cannot revive', () => {
  const f = fixture();
  const statuses = [];
  let externalCalls = 0;
  const externalListener = () => { externalCalls++; };
  f.canvas.addEventListener(RESTORED, externalListener);
  const surface = open(f, { onStatus(status) {
    statuses.push(status);
    if (status !== 'disposed') throw new Error('diagnostics failed');
    return Promise.reject(new Error('unexpected asynchronous diagnostics'));
  } });
  const root = f.root();
  const resource = recordResource(() => Promise.reject(new Error('unexpected asynchronous cleanup')));
  assert.equal(surface.setScene({ root, ownedResources: [resource, resource] }), true);
  assert.equal(surface.resize({ width: 80, height: 40 }), true);
  f.emit(LOST);
  surface.dispose();
  surface.dispose();
  assert.equal(root.parent, null);
  assert.equal(f.calls.disposals, 1);
  assert.equal(resource.releases, 1);
  assert.equal(surface.clear(), false);
  assert.equal(surface.draw(), false);
  assert.equal(surface.resize({ width: 100, height: 100 }), false);
  assert.equal(surface.setScene({ root: f.root() }), false);
  assert.equal(f.emit(LOST), 0, 'neither local nor Three loss listeners remain');
  f.emit(RESTORED);
  assert.equal(externalCalls, 1);
  assert.equal(surface.status, 'disposed');
  assert.deepEqual(statuses, ['ready', 'context-lost', 'disposed']);
  assert.deepEqual(f.calls.buffers, [[80, 40, 1]]);
  assert.deepEqual(f.calls.draws, []);
  assert.deepEqual(f.calls.clears, []);
  assert.deepEqual(f.calls.unexpected, []);
  f.canvas.removeEventListener(RESTORED, externalListener);
  assertAllListenersRemoved(f.calls);
});

test('T11-I1 rejected diagnostics and cleanup do not read a shadowed public catch', async () => {
  const f = fixture();
  let catchReads = 0;
  function rejected(label) {
    return Object.defineProperty(Promise.reject(new Error(label)), 'catch', {
      get() { catchReads++; return undefined; },
    });
  }
  const surface = open(f, { onStatus(status) {
    if (status === 'disposed') return rejected('T11-I1 shadowed diagnostics rejection');
  } });
  const cleanup = recordResource(() => rejected('T11-I1 shadowed cleanup rejection'));
  const later = recordResource();
  assert.equal(surface.setScene({ root: f.root(), ownedResources: [cleanup, later] }), true);
  surface.dispose();
  assert.deepEqual([cleanup.releases, later.releases, f.calls.disposals], [1, 1, 1]);
  assert.equal(catchReads, 0);
  await new Promise(setImmediate); // Let strict unhandled-rejection detection run.
});

test('T11-I1 a foreign thenable is assimilated without a separate then probe', async () => {
  const f = fixture();
  const surface = open(f);
  let thenReads = 0;
  let thenCalls = 0;
  const thenable = {
    get then() {
      thenReads++;
      return (_resolve, reject) => { thenCalls++; reject(new Error('T11-I1 thenable rejection')); };
    },
  };
  const cleanup = recordResource(() => thenable);
  assert.equal(surface.setScene({ root: f.root(), ownedResources: [cleanup] }), true);
  assert.equal(surface.setScene(null), true);
  await new Promise(setImmediate);
  assert.deepEqual({ thenReads, thenCalls, releases: cleanup.releases }, { thenReads: 1, thenCalls: 1, releases: 1 });
  surface.dispose();
});

test('T11-I2 a reentrant null-to-lease-to-null transition invalidates stale outer validation', () => {
  const f = fixture();
  const surface = open(f);
  const outer = f.root();
  const inner = f.root();
  const reused = recordResource();
  const outerOnly = recordResource();
  const nested = [];
  const listed = [reused, outerOnly];
  listed[Symbol.iterator] = function* () {
    yield reused;
    nested.push(surface.setScene({ root: inner, ownedResources: [reused] }), surface.setScene(null));
    yield outerOnly;
  };
  const accepted = surface.setScene({ root: outer, ownedResources: listed });
  const detached = outer.parent === null && inner.parent === null;
  surface.dispose();
  assert.deepEqual({ accepted, detached, nested, releases: [reused.releases, outerOnly.releases] },
    { accepted: false, detached: true, nested: [true, true], releases: [1, 0] });
});

test('T11-I3 in-frame replacement does not transfer ownership or queue a scene', async () => {
  const f = fixture();
  const surface = open(f);
  const current = f.root();
  const replacement = f.root();
  const oldResource = recordResource();
  const newResource = recordResource();
  let accepted;
  let reads = 0;
  const next = { get root() { reads++; return replacement; }, ownedResources: [newResource] };
  current.onBeforeRender = () => { accepted = surface.setScene(next); };
  assert.equal(surface.resize({ width: 160, height: 90 }), true);
  assert.equal(surface.setScene({ root: current, ownedResources: [oldResource] }), true);
  assert.equal(surface.draw(), true);
  await new Promise(setImmediate);
  assert.equal(accepted, false);
  assert.equal(reads, 0);
  assert.equal(replacement.parent, null);
  assert.notEqual(current.parent, null);
  assert.deepEqual(f.calls.draws.map(frame => frame.roots), [[current]]);
  assert.deepEqual([oldResource.releases, newResource.releases], [0, 0]);
  assert.equal(surface.setScene(next), true, 'the caller can explicitly retry after render');
  assert.equal(surface.draw(), true);
  assert.deepEqual(f.calls.draws.map(frame => frame.roots), [[current], [replacement]]);
  assert.deepEqual([oldResource.releases, newResource.releases], [1, 0]);
  surface.dispose();
  assert.deepEqual([oldResource.releases, newResource.releases], [1, 1]);
});

test('T11-I3 nested draw, clear, and resize do no work; the next explicit tick may paint', async () => {
  const f = fixture();
  const surface = open(f);
  const root = f.root();
  let nested;
  let widthReads = 0;
  const next = { get width() { widthReads++; return 320; }, height: 180 };
  root.onBeforeRender = () => {
    if (nested) return; // Let a broken recursive draw return so its effects can be asserted.
    nested = {};
    nested.draw = surface.draw();
    nested.clear = surface.clear();
    nested.resize = surface.resize(next);
  };
  assert.equal(surface.resize({ width: 160, height: 90 }), true);
  assert.equal(surface.setScene({ root }), true);
  assert.equal(surface.draw(), true);
  await new Promise(setImmediate);
  assert.deepEqual(nested, { draw: false, clear: false, resize: false });
  assert.equal(widthReads, 0);
  assert.equal(f.calls.draws.length, 1);
  assert.deepEqual(f.calls.clears, []);
  assert.deepEqual(f.calls.buffers, [[160, 90, 1]]);
  assert.equal(surface.resize(next), true);
  assert.equal(surface.clear(), true);
  assert.equal(surface.draw(), true);
  assert.deepEqual(f.calls.draws.map(frame => frame.buffer), [[160, 90], [320, 180]]);
  assert.deepEqual(f.calls.clears, [[0, 0]]);
  surface.dispose();
});

for (const throws of [false, true]) {
  test(`T11-I3 disposal is terminal immediately but teardown follows ${throws ? 'a thrown render' : 'submission'}`, () => {
    const trace = [];
    const f = fixture({ renderTrace: trace });
    const root = f.root();
    let atNotification;
    const surface = open(f, { onStatus(status) {
      if (status !== 'disposed') return;
      trace.push('status:disposed');
      atNotification = [root.parent, f.calls.disposals, f.calls.removed.length];
    } });
    const first = recordResource(() => {
      trace.push('resource:first');
      surface.dispose();
      if (throws) throw new Error('cleanup must not mask render failure');
    });
    const later = recordResource(() => trace.push('resource:later'));
    const renderError = new Error('render failure');
    let inFrame;
    root.onBeforeRender = () => {
      surface.dispose();
      surface.dispose();
      inFrame = {
        status: surface.status, attached: root.parent !== null,
        retirement: [first.releases, later.releases, f.calls.disposals, f.calls.removed.length],
        notified: atNotification !== undefined,
        nested: [surface.draw(), surface.clear(), surface.resize({ width: 60, height: 60 }), surface.setScene(null)],
      };
      trace.push('hook:leaving');
      if (throws) throw renderError;
    };
    assert.equal(surface.resize({ width: 80, height: 40 }), true);
    assert.equal(surface.setScene({ root, ownedResources: [first, later] }), true);
    let result;
    if (throws) assert.throws(() => surface.draw(), error => error === renderError);
    else result = surface.draw();
    surface.dispose();
    assert.deepEqual(trace, ['render:enter', 'hook:leaving', ...(throws ? [] : ['render:submit']), 'render:exit',
      'resource:first', 'resource:later', 'renderer:dispose', 'status:disposed']);
    assert.deepEqual(inFrame, { status: 'disposed', attached: true, retirement: [0, 0, 0, 0], notified: false,
      nested: [false, false, false, false] });
    if (!throws) assert.equal(result, false);
    assert.equal(surface.status, 'disposed');
    assert.equal(surface.draw(), false);
    assert.deepEqual(atNotification, [null, 1, f.calls.attached.length]);
    assert.deepEqual([first.releases, later.releases], [1, 1]);
    assertAllListenersRemoved(f.calls);
  });
}

test('T11-I3 a throwing render without disposal still allows the next explicit draw', () => {
  const f = fixture();
  const surface = open(f);
  const root = f.root();
  const resource = recordResource();
  const error = new Error('one failed draw');
  root.onBeforeRender = () => { throw error; };
  assert.equal(surface.resize({ width: 80, height: 40 }), true);
  assert.equal(surface.setScene({ root, ownedResources: [resource] }), true);
  assert.throws(() => surface.draw(), failure => failure === error);
  assert.equal(surface.status, 'ready');
  assert.equal(resource.releases, 0);
  root.onBeforeRender = undefined;
  assert.equal(surface.draw(), true);
  assert.equal(f.calls.draws.length, 1);
  surface.dispose();
  assert.equal(resource.releases, 1);
  assert.equal(f.calls.disposals, 1);
});
