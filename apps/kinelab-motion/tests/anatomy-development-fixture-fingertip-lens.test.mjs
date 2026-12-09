import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createObservation } from '../src/anatomy/observation.mjs';
import { createHandTracker } from '../src/anatomy/hand-tracker.mjs';
import { LANDMARKS } from '../src/biomechanics/landmark-indices.mjs';
import { ANGLE_DEFINITIONS } from '../src/biomechanics/angle-calculations.mjs';
import { SessionRecorder } from '../src/sessions/session-recorder.mjs';

const importAccesses = [];
const ambient = ['fetch'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]);
let createDevelopmentFixtureSurface;
let applyFixtureFingertipLens;
let createHandPoseLease;
let selectFingertipLens;
try {
  for (const [key] of ambient) Object.defineProperty(globalThis, key, { configurable: true, get() {
    importAccesses.push(key);
    return undefined;
  } });
  ({ createDevelopmentFixtureSurface } = await import('../src/anatomy/dev-fixture-scene.mjs'));
  ({ applyFixtureFingertipLens } = await import('../src/anatomy/dev-fixture-fingertip-lens.mjs'));
  ({ createHandPoseLease } = await import('../src/anatomy/dev-hand-pose-lease.mjs'));
  ({ selectFingertipLens } = await import('../src/anatomy/fingertip-lens.mjs'));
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

function rawLease(observation) {
  return { stamp: {
    sessionToken: observation.sessionToken, frameId: observation.frameId, timeMs: observation.timeMs,
    sourceWidth: observation.width, sourceHeight: observation.height,
  } };
}

async function captures(t, frames = [[candidate()]], associate) {
  const tracker = createHandTracker({ load: () => ({
    fileset: {}, module: { HandLandmarker: { createFromOptions: () => ({
      detectForVideo(_frame, timeMs) {
        const hands = frames[(timeMs - STAMP.timeMs) / 10];
        return {
          landmarks: hands.map(hand => hand.observation.landmarks.image),
          handedness: hands.map(hand => [{ categoryName: hand.handedness === 'left' ? 'Left' : 'Right', score: hand.score }]),
        };
      },
      close() {},
    }) } },
  }) }, { modelAssetBuffer: new Uint8Array([1]) });
  t.after(() => tracker.close());
  assert.equal(await tracker.init(), true);
  const broker = { detectForVideo(_video, timeMs, identity) {
    return {
      result: { landmarks: body().observation.landmarks.image },
      lease: { frame: {}, stamp: { ...rawLease(STAMP).stamp, ...identity, timeMs } },
    };
  } };
  const adapter = createHandPoseLease({ broker, tracker, associate });
  const video = {};
  return async (index = 0) => {
    const lease = await adapter.detectForVideo(video, STAMP.timeMs + 10 * index,
      { sessionToken: STAMP.sessionToken, frameId: STAMP.frameId + index });
    return { lease, hands: tracker.handsFor(lease.observation) };
  };
}

function apply(f, surface, { lease, hand, projection = projectionFor(hand),
  options = { visual: true }, revealMode = 'lens', getUserMedia } = {}) {
  return applyFixtureFingertipLens({
    lease,
    handObservation: hand?.observation,
    reveal: { surface, three: f.three, mode: revealMode, shaderSupported: true, getUserMedia },
    projection,
    options,
  });
}

test('module evaluation does not fetch', () => {
  assert.deepEqual(importAccesses, []);
});

test('a real T16 outcome applies a lens to the exact association winner, not the batch carrier', async t => {
  const capture = await captures(t, [[candidate({ side: 'right' }), candidate()]]);
  const { lease, hands } = await capture();
  const [, hand] = hands;
  assert.equal(lease.association.left.observation, hand.observation);
  assert.notEqual(lease.observation, hand.observation);
  const f = fixture();
  const surface = open(f);
  t.after(() => surface.dispose());
  const out = apply(f, surface, { lease, hand });
  assert.equal(out.source, 'fingertip');
  assert.deepEqual(out.lens, { ...LEFT_TIP, radius: RADIUS });
  assert.deepEqual(out.center, xy(0.25, 0.3125));
  assert.deepEqual(out.mapped, xy(0.25, 0.3125));
  assert.equal(out.reveal.mode, 'lens');
  assert.equal(out.reveal.mask.kind, 'lens');
  assert.equal(out.reveal.fallback, null);
  assert.equal(surface.draw(), true);
  assert.equal(f.calls.draws[0].material, out.reveal.material);
});

test('a matching raw Pose stamp cannot substitute for a T16 outcome', async t => {
  const { hands: [hand] } = await (await captures(t))();
  const f = fixture();
  const surface = open(f);
  t.after(() => surface.dispose());
  const out = apply(f, surface, { lease: rawLease(hand.observation), hand });
  assert.equal(out.source, 'manual');
  assert.equal(out.lens, null);
  assert.equal(out.reveal.mode, 'solid');
  assert.equal(out.reveal.mask, null);
});

test('T16 proof is bound to its outcome, exact observation, side, and source dimensions', async t => {
  const { lease, hands: [hand] } = await (await captures(t))();
  const f = fixture();
  const surface = open(f);
  t.after(() => surface.dispose());
  const obs = hand.observation;
  const brandedCopy = Object.freeze({ ...hand, observation: createObservation(obs) });
  assert.deepEqual(brandedCopy.observation, obs);
  assert.notEqual(brandedCopy.observation, obs);
  const wrongSide = Object.freeze({ ...hand, handedness: 'right' });
  const swapped = body();
  const swappedImage = [...swapped.observation.landmarks.image];
  const { LEFT_WRIST, RIGHT_WRIST } = LANDMARKS;
  [swappedImage[LEFT_WRIST], swappedImage[RIGHT_WRIST]] = [swappedImage[RIGHT_WRIST], swappedImage[LEFT_WRIST]];
  const retargeted = {
    ...projectionFor(wrongSide),
    hand: { side: 'right', candidates: [wrongSide], nowMs: STAMP.timeMs },
    body: { ...swapped, observation: observe('body', {}, swappedImage) },
  };
  // Caller-provided evidence can select the same observation under the wrong side.
  assert.equal(selectFingertipLens(obs, retargeted).source, 'fingertip');
  const wrongSize = candidate({ frame: { width: 1600 } });
  const wrongSizeView = { ...VIEW, sourceWidth: 1600 };
  const wrongDimensions = { ...projectionFor(wrongSize, wrongSizeView), body: body({ width: 1600 }) };
  assert.equal(selectFingertipLens(wrongSize.observation, wrongDimensions).source, 'fingertip');
  for (const [label, input] of [
    ['outcome clone', { lease: { ...lease }, hand }],
    ['observation clone', { lease, hand: Object.freeze({ ...hand, observation: structuredClone(obs) }) }],
    ['same-valued T05 observation', { lease, hand: brandedCopy }],
    ['wrong requested side', { lease, hand, projection: retargeted }],
    ['wrong view source dimensions', { lease, hand, projection: projectionFor(hand, wrongSizeView) }],
    ['substituted source dimensions', { lease, hand: wrongSize, projection: wrongDimensions }],
  ]) {
    const out = apply(f, surface, input);
    assert.equal(out.source, 'manual', label);
    assert.equal(out.lens, null, label);
    assert.equal(out.mapped, null, label);
    assert.equal(out.reveal.mask, null, label);
  }
});

test('ambiguous, lost and injected associations cannot authorize a fingertip', async t => {
  const rows = [candidate(), candidate({ wristX: 0.28 })];
  const capture = await captures(t, [rows, []]);
  const ambiguous = await capture(0);
  const lost = await capture(1);
  const injected = await (await captures(t, [rows], ({ side, candidates }) =>
    side === 'left' ? Object.freeze({ side, observation: candidates[0].observation }) : null))();
  assert.equal(ambiguous.lease.association.left, null);
  assert.equal(lost.lease.observation.quality, 'lost');
  assert.ok(injected.lease.association.left);
  const f = fixture();
  const surface = open(f);
  t.after(() => surface.dispose());
  for (const [label, lease, hand] of [
    ['ambiguous with filtered caller candidates', ambiguous.lease, ambiguous.hands[0]],
    ['loss', lost.lease, { observation: lost.lease.observation }],
    ['injected false positive', injected.lease, injected.hands[0]],
  ]) {
    const out = apply(f, surface, { lease, hand });
    assert.equal(out.source, 'manual', label);
    assert.equal(out.lens, null, label);
    assert.equal(out.reveal.mask, null, label);
  }
});

test('an enabled missing lease replaces the previously drawn tracked material with non-lens T19 reveal', async t => {
  const { lease, hands: [hand] } = await (await captures(t))();
  const f = fixture();
  const surface = open(f);
  t.after(() => surface.dispose());
  const tracked = apply(f, surface, { lease, hand });
  assert.equal(tracked.source, 'fingertip');
  assert.equal(surface.draw(), true);
  assert.equal(f.calls.draws.at(-1).material, tracked.reveal.material);
  const fallback = apply(f, surface, { lease: null, hand, revealMode: 'whole' });
  assert.equal(surface.draw(), true);
  assert.notEqual(f.calls.draws.at(-1).material, tracked.reveal.material);
  assert.equal(tracked.reveal.material.disposals, 1);
  assert.equal(fallback.source, 'manual');
  assert.equal(fallback.lens, null);
  assert.equal(fallback.mapped, null);
  assert.equal(fallback.reveal.mode, 'whole');
  assert.equal(fallback.reveal.mask, null);
  assert.equal(f.calls.draws.at(-1).material, fallback.reveal.material);
});

test('enabled missing, mismatched and expired leases preserve an explicit valid manual center', async t => {
  const { lease, hands: [hand] } = await (await captures(t))();
  const f = fixture();
  const surface = open(f);
  t.after(() => surface.dispose());
  const options = { visual: true, manualCenter: MANUAL };
  const projection = projectionFor(hand);
  for (const [label, input] of [
    ['missing', { lease: undefined }],
    ['mismatched', { lease: rawLease(candidate({ frame: { frameId: 19 } }).observation) }],
    ['expired', { lease, projection: { ...projection, hand: { ...projection.hand, nowMs: STAMP.timeMs + 251 } } }],
  ]) {
    const tracked = apply(f, surface, { lease, hand });
    assert.equal(tracked.source, 'fingertip', label);
    assert.equal(surface.draw(), true, label);
    const fallback = apply(f, surface, { hand, projection, options, ...input });
    assert.equal(fallback?.source, 'manual', label);
    assert.deepEqual(fallback.lens, { ...MANUAL, radius: RADIUS }, label);
    assert.deepEqual(fallback.center, xy(0.5625, 0.6875), label);
    assert.equal(fallback.mapped, null, label);
    assert.deepEqual(fallback.reveal.material.uniforms.uLensCenterCss.value, [337.5, 275], label);
    assert.equal(tracked.reveal.material.disposals, 1, label);
    assert.equal(surface.draw(), true, label);
    assert.equal(f.calls.draws.at(-1).material, fallback.reveal.material, label);
  }
});

test('a newer T16 loss makes the earlier issued winner stale even with its original observation', async t => {
  const capture = await captures(t, [[candidate()], []]);
  const { lease, hands: [hand] } = await capture();
  const f = fixture();
  const surface = open(f);
  t.after(() => surface.dispose());
  const tracked = apply(f, surface, { lease, hand });
  assert.equal(tracked.source, 'fingertip');
  assert.equal(surface.draw(), true);
  const lost = await capture(1);
  assert.equal(lost.lease.observation.quality, 'lost');
  const fallback = apply(f, surface, { lease, hand });
  assert.equal(fallback.source, 'manual');
  assert.equal(fallback.reveal.mask, null);
  assert.equal(tracked.reveal.material.disposals, 1);
  assert.equal(surface.draw(), true);
  assert.equal(f.calls.draws.at(-1).material, fallback.reveal.material);
});

test('the options view overrides projection and maps the same center the material draws', async t => {
  const { lease, hands: [hand] } = await (await captures(t))();
  const f = fixture();
  const surface = open(f);
  t.after(() => surface.dispose());
  const out = apply(f, surface, { lease, hand, options: { visual: true, view: MIRROR } });
  assert.equal(out.source, 'fingertip');
  assert.equal(out.view.mirrored, true);
  assert.deepEqual(out.center, xy(0.75, 0.3125));
  assert.deepEqual(out.mapped, xy(0.75, 0.3125));
  assert.deepEqual(out.reveal.material.uniforms.uLensCenterCss.value, [450, 125]);
  assert.equal(surface.draw(), true);
  assert.equal(f.calls.draws.at(-1).material, out.reveal.material);
});

test('selector getters are never evaluated, including previous, nested view and manual center', async t => {
  const { lease, hands: [hand] } = await (await captures(t))();
  const f = fixture();
  const surface = open(f);
  t.after(() => surface.dispose());
  for (const [label, corrupt] of [
    ['projection previous', (projection, _options, getter) => getter(projection, 'previous', undefined)],
    ['override previous', (_projection, options, getter) => getter(options, 'previous', undefined)],
    ['non-enumerable override previous', (_projection, options, getter) => getter(options, 'previous', undefined, false)],
    ['override view', (_projection, options, getter) => getter(options, 'view', MIRROR)],
    ['nested view', (projection, _options, getter) => getter(projection.view, 'mirrored', true)],
    ['inherited follow', projection => Object.setPrototypeOf(projection.view, { follow: null })],
    ['nested manual center', (projection, options, getter) => {
      projection.mode = 'manual';
      options.manualCenter = { ...MANUAL };
      getter(options.manualCenter, 'x', MANUAL.x);
    }],
  ]) {
    let accesses = 0;
    const getter = (target, field, value, enumerable = true) => Object.defineProperty(target, field, {
      enumerable, get() { accesses++; return value; },
    });
    const projection = projectionFor(hand, { ...VIEW });
    const options = { visual: true };
    corrupt(projection, options, getter);
    const out = apply(f, surface, { lease, hand, projection, options });
    assert.deepEqual([accesses, out.source, out.lens, out.mapped, out.reveal.mask], [0, 'manual', null, null, null], label);
  }
});

test('captures the selected request side once so changing descriptors cannot swap the authorized side', async t => {
  const { lease, hands: [hand] } = await (await captures(t))();
  const f = fixture();
  const surface = open(f);
  t.after(() => surface.dispose());
  const projection = projectionFor(hand);
  let reads = 0;
  projection.hand = new Proxy(projection.hand, { getOwnPropertyDescriptor(target, key) {
    const descriptor = Reflect.getOwnPropertyDescriptor(target, key);
    if (key === 'side' && ++reads > 1) return { ...descriptor, value: 'right' };
    return descriptor;
  } });
  const out = apply(f, surface, { lease, hand, projection });
  assert.deepEqual([reads, out.source], [1, 'fingertip']);
});

test('visual default-OFF does not apply or allocate any reveal', async t => {
  const { lease, hands: [hand] } = await (await captures(t))();
  const f = fixture();
  const surface = open(f);
  t.after(() => surface.dispose());
  assert.equal(apply(f, surface, { lease, hand, options: { visual: false } }), null);
  assert.equal(apply(f, surface, { lease, hand, options: { radius: RADIUS } }), null);
  assert.equal(apply(f, surface, { lease, hand, options: null }), null);
  assert.equal(f.calls.basic, 0);
  assert.equal(f.calls.shaders, 0);
  assert.equal(f.calls.meshes, 0);
});

test('applying the fixture fingertip lens does not start a camera or write measurements', async t => {
  const { lease, hands: [hand] } = await (await captures(t))();
  const f = fixture();
  const surface = open(f);
  t.after(() => surface.dispose());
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
  const out = apply(f, surface, { lease, hand, getUserMedia });
  assert.equal(out.source, 'fingertip');
  assert.equal(cameras, 0);
  assert.equal(writes, 0);
  assert.equal(recorder.frames.length, 0);
  assert.equal(recorder.isRecording, true);
  assert.strictEqual(obs.landmarks, beforeLandmarks);
  assert.deepEqual(obs, beforeClone);
  assert.deepEqual(ANGLE_DEFINITIONS, angleSnapshot);
});

test('dev-fixture-fingertip-lens only composes T16 proof, T19 reveal and the existing selector', () => {
  const source = readFileSync(new URL('../src/anatomy/dev-fixture-fingertip-lens.mjs', import.meta.url), 'utf8');
  assert.deepEqual([...source.matchAll(/\b(?:from|import)\s*['"]([^'"]+)['"]/g)].map(match => match[1]).sort(),
    ['./dev-fixture-reveal.mjs', './dev-hand-pose-lease.mjs', './fingertip-lens.mjs']);
  assert.match(source, /applyFixtureReveal/);
  assert.match(source, /selectFingertipLens/);
  assert.doesNotMatch(source, /\bimport\s*(?:\/\*[\s\S]*?\*\/\s*)?\(/);
  assert.doesNotMatch(source, /app\.mjs|getUserMedia|detectForVideo|GLB|manifest/i);
});
