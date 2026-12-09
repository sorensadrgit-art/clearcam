import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createObservation } from '../src/anatomy/observation.mjs';
import { LANDMARKS } from '../src/biomechanics/landmark-indices.mjs';
import { ANGLE_DEFINITIONS } from '../src/biomechanics/angle-calculations.mjs';
import { SessionRecorder } from '../src/sessions/session-recorder.mjs';

const importAccesses = [];
const ambient = ['fetch'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]);
let createDevelopmentFixtureSurface;
let applyFixtureFingertipLens;
let selectFingertipLens;
let mapFingertipLens;
try {
  for (const [key] of ambient) Object.defineProperty(globalThis, key, { configurable: true, get() {
    importAccesses.push(key);
    return undefined;
  } });
  ({ createDevelopmentFixtureSurface } = await import('../src/anatomy/dev-fixture-scene.mjs'));
  ({ applyFixtureFingertipLens } = await import('../src/anatomy/dev-fixture-fingertip-lens.mjs'));
  ({ selectFingertipLens, mapFingertipLens } = await import('../src/anatomy/fingertip-lens.mjs'));
} finally {
  for (const [key, descriptor] of ambient) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else delete globalThis[key];
  }
}

const STAMP = Object.freeze({ sessionToken: 11, frameId: 20, timeMs: 1000, width: 800, height: 400, quality: 'good' });
const VIEW = Object.freeze({ sourceWidth: 800, sourceHeight: 400, viewportWidth: 600, viewportHeight: 400 });
const MIRROR = Object.freeze({ ...VIEW, mirrored: true });
const LEFT_TIP = Object.freeze({ x: 0.25, y: 0.25 });
const MANUAL = Object.freeze({ x: 0.5625, y: 0.75 });
const RADIUS = 0.125;
const SURFACE_VIEW = Object.freeze({ width: 200, height: 100 });
const point = (x, y, confidence) => ({ x, y, z: -9, ...confidence });
const xy = (x, y) => ({ x, y });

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
      calls.draws.push({ roots, material: shadeOf(roots[0]) });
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
  return { canvas, three, calls };
}

function shadeOf(marker) {
  if (!marker) return null;
  if (marker.material) return marker.material;
  return marker.children.find(child => child.material)?.material ?? null;
}

function open(f) {
  const surface = createDevelopmentFixtureSurface({
    localPreview: true, canvas: f.canvas, three: f.three,
  });
  assert.ok(surface);
  assert.equal(surface.resize(SURFACE_VIEW), true);
  return surface;
}

function observe(source, frame, image, world = null) {
  const observation = createObservation({ ...STAMP, ...frame, source, landmarks: { image, world } });
  assert.ok(observation, 'fixture must be minted by T05');
  return observation;
}

function body(frame = {}) {
  const image = Array(33).fill(null);
  image[LANDMARKS.LEFT_WRIST] = point(0.25, 0.5, { visibility: 0.9 });
  image[LANDMARKS.RIGHT_WRIST] = point(0.75, 0.5, { visibility: 0.9 });
  return { observation: observe('body', frame, image), subjectCount: 1 };
}

function candidate({ side = 'left', wristX = side === 'left' ? 0.25 : 0.75, tip = point(0.25, 0.25),
  frame = {}, source = 'hand', score = 0.9 } = {}) {
  const image = Array(21).fill(point(0.875, 0.125));
  image[0] = point(wristX, 0.5);
  image[8] = tip;
  const world = Array(21).fill(point(0.125, 0.875));
  return Object.freeze({ observation: observe(source, frame, image, world), handedness: side, score });
}

function projectionFor(hand, view = VIEW) {
  return {
    mode: 'fingertip',
    hand: { side: 'left', candidates: [hand], nowMs: STAMP.timeMs },
    body: body(),
    view,
    radius: RADIUS,
  };
}

function admittedLease(observation) {
  return Object.freeze({
    stamp: Object.freeze({
      sessionToken: observation.sessionToken,
      frameId: observation.frameId,
      timeMs: observation.timeMs,
      sourceWidth: observation.width,
      sourceHeight: observation.height,
    }),
  });
}

function apply(f, surface, { lease, hand, view = VIEW, visual = true, revealMode = 'lens', getUserMedia } = {}) {
  const projection = projectionFor(hand, view);
  return applyFixtureFingertipLens({
    lease,
    handObservation: hand.observation,
    reveal: { surface, three: f.three, mode: revealMode, shaderSupported: true, getUserMedia },
    projection,
    options: { visual, radius: RADIUS, manualCenter: MANUAL },
  });
}

test('module evaluation does not fetch', () => {
  assert.deepEqual(importAccesses, []);
});

test('an admitted same-capture Hand lease applies the T19 fingertip lens', () => {
  const f = fixture();
  const surface = open(f);
  const hand = candidate();
  const out = apply(f, surface, { lease: admittedLease(hand.observation), hand });
  const selected = selectFingertipLens(hand.observation, projectionFor(hand));
  const mapped = mapFingertipLens(hand.observation, projectionFor(hand));
  assert.equal(selected.source, 'fingertip');
  assert.deepEqual(selected.center, xy(0.25, 0.3125));
  assert.deepEqual(selected.lens, { ...LEFT_TIP, radius: RADIUS });
  assert.equal(out.source, 'fingertip');
  assert.deepEqual(out.lens, selected.lens);
  assert.deepEqual(out.center, selected.center);
  assert.deepEqual(out.mapped, mapped);
  assert.equal(out.reveal.mode, 'lens');
  assert.equal(out.reveal.mask.kind, 'lens');
  assert.equal(out.reveal.fallback, null);
  assert.equal(surface.draw(), true);
  assert.equal(f.calls.draws[0].material, out.reveal.material);
  assert.equal(f.calls.shaders >= 1, true);
  surface.dispose();
});

test('a mismatched Hand lease falls back to manual reveal without a lens and does not throw', () => {
  const f = fixture();
  const surface = open(f);
  const hand = candidate();
  const foreign = Object.freeze({
    stamp: Object.freeze({ sessionToken: 99, frameId: 1, timeMs: 0, sourceWidth: 800, sourceHeight: 400 }),
  });
  let thrown = false;
  let out;
  try {
    out = apply(f, surface, { lease: foreign, hand });
  } catch {
    thrown = true;
  }
  assert.equal(thrown, false);
  assert.equal(out.source, 'manual');
  assert.equal(out.lens, null);
  assert.equal(out.mapped, null);
  assert.ok(out.reveal);
  assert.notEqual(out.reveal.mode, 'lens');
  assert.notEqual(out.reveal.mask?.kind, 'lens');
  assert.equal(surface.draw(), true);
  assert.equal(f.calls.draws[0].material, out.reveal.material);
  assert.equal(f.calls.shaders, 0);
  surface.dispose();
});

test('visual default-OFF and a missing lease never apply a lens', () => {
  const f = fixture();
  const surface = open(f);
  const hand = candidate();
  const lease = admittedLease(hand.observation);
  const projection = projectionFor(hand);
  const reveal = { surface, three: f.three, mode: 'lens', shaderSupported: true };
  assert.equal(apply(f, surface, { lease, hand, visual: false }), null);
  assert.equal(applyFixtureFingertipLens({
    lease, handObservation: hand.observation, reveal, projection, options: { radius: RADIUS },
  }), null);
  assert.equal(applyFixtureFingertipLens({
    lease, handObservation: hand.observation, reveal, projection,
  }), null);
  assert.equal(apply(f, surface, { lease: null, hand }), null);
  assert.equal(apply(f, surface, { lease: undefined, hand }), null);
  assert.equal(f.calls.basic, 0);
  assert.equal(f.calls.shaders, 0);
  assert.equal(f.calls.meshes, 0);
  surface.dispose();
});

test('applying the fixture fingertip lens does not start a camera or write measurements', () => {
  const f = fixture();
  const surface = open(f);
  const hand = candidate();
  const obs = hand.observation;
  const beforeLandmarks = obs.landmarks;
  const beforeClone = structuredClone(obs);
  const angleSnapshot = structuredClone(ANGLE_DEFINITIONS);
  const recorder = new SessionRecorder();
  recorder.start({ exerciseId: 'squat' });
  const originalRecord = recorder.recordFrame.bind(recorder);
  let writes = 0;
  recorder.recordFrame = (...args) => {
    writes += 1;
    return originalRecord(...args);
  };
  let cameras = 0;
  const getUserMedia = () => {
    cameras += 1;
    throw new Error('fixture fingertip lens must not start a camera');
  };
  const out = apply(f, surface, { lease: admittedLease(obs), hand, getUserMedia });
  assert.equal(out.source, 'fingertip');
  assert.equal(cameras, 0);
  assert.equal(writes, 0);
  assert.equal(recorder.frames.length, 0);
  assert.equal(recorder.isRecording, true);
  assert.strictEqual(obs.landmarks, beforeLandmarks);
  assert.deepEqual(obs, beforeClone);
  assert.deepEqual(ANGLE_DEFINITIONS, angleSnapshot);
  surface.dispose();
});

test('dev-fixture-fingertip-lens only composes T19 reveal and the existing fingertip helpers', () => {
  const source = readFileSync(new URL('../src/anatomy/dev-fixture-fingertip-lens.mjs', import.meta.url), 'utf8');
  assert.deepEqual([...source.matchAll(/\b(?:from|import)\s*['"]([^'"]+)['"]/g)].map(match => match[1]).sort(),
    ['./dev-fixture-reveal.mjs', './fingertip-lens.mjs']);
  assert.match(source, /applyFixtureReveal/);
  assert.match(source, /selectFingertipLens/);
  assert.match(source, /mapFingertipLens/);
  assert.doesNotMatch(source, /\bimport\s*(?:\/\*[\s\S]*?\*\/\s*)?\(/);
  assert.doesNotMatch(source, /app\.mjs|getUserMedia|detectForVideo|GLB|manifest/i);
});
