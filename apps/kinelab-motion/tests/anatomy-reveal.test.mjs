import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as reveal from '../src/anatomy/reveal-material.mjs';
import { createProjection } from '../src/anatomy/projection.mjs';
import { createAnatomyRenderer } from '../src/anatomy/renderer.mjs';
import { createObservation } from '../src/anatomy/observation.mjs';
import { solveHeadTransform } from '../src/anatomy/head-rig.mjs';

const { createRevealMaterial } = reveal;
const SOLID = 0xe6e6e6;
const REVEAL = 0x70d6ff;
const f32 = Math.fround;

// Standalone literal transcription of the independently pinned T19-authored cases.
const CONTAIN = Object.freeze({ sourceWidth: 1200, sourceHeight: 800, viewportWidth: 600, viewportHeight: 600 });
const COVER = Object.freeze({ ...CONTAIN, fit: 'cover' });
const MIRROR = Object.freeze({ sourceWidth: 400, sourceHeight: 800, viewportWidth: 800, viewportHeight: 400, mirrored: true });
const MIRROR_COVER = Object.freeze({ ...MIRROR, fit: 'cover' });
const RESIZED = Object.freeze({ ...MIRROR, viewportWidth: 1200, viewportHeight: 600 });
const LENS = Object.freeze({ x: 0.75, y: 0.25, radius: 0.25 });
const DEFAULT_MASKED = Object.freeze({ view: MIRROR, split: 0.125, lens: LENS, shaderSupported: true });

// Doubles at the Three boundary only: capture what the factory gives r160,
// including the Color input and the identity that a failed setValues leaves reachable.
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
  constructor(values) { super(); if (values !== undefined) this.setValues(values); }
  setValues({ color, ...values }) {
    if (color !== undefined) this.color.set(color);
    super.setValues(values);
  }
}
class ShaderMaterial extends Material {}
const THREE = Object.freeze({ REVISION: '160', FrontSide: 0, MeshBasicMaterial, ShaderMaterial, Color });
const make = (options = {}) => createRevealMaterial({ three: THREE, ...options });

function expectResult(result, mode, opacity, alpha, fallback = null) {
  assert.ok(result, `expected a reveal result for ${mode}${fallback ? ` (${fallback})` : ''}`);
  assert.deepEqual(Object.keys(result).sort(), ['alpha', 'fallback', 'mask', 'material', 'metadata', 'mode', 'opacity', 'ownedResources', 'projection']);
  assert.deepEqual([result.mode, result.opacity, result.alpha, result.fallback], [mode, opacity, alpha, fallback]);
  assert.deepEqual(result.metadata, { referenceOnly: true, label: 'Educational reference anatomy; not a real X-ray.' });
  assert.ok([result, result.metadata, result.ownedResources].every(Object.isFrozen));
  const { material, ownedResources } = result;
  assert.equal(ownedResources.length, 1);
  assert.equal(ownedResources[0], material);
  assert.equal(Object.isFrozen(material), false);
  assert.deepEqual([material.opacity, material.transparent, material.depthWrite, material.visible,
    material.depthTest, material.toneMapped, material.side, material.premultipliedAlpha],
  [alpha, alpha < 1, alpha === 1, alpha > 0, true, false, THREE.FrontSide, false]);
  return material;
}

function expectBasic(result, mode, opacity, alpha, hex, fallback = null) {
  const material = expectResult(result, mode, opacity, alpha, fallback);
  assert.ok(material instanceof MeshBasicMaterial);
  assert.equal(material.color.hex, hex);
  assert.equal(result.projection, null);
  assert.equal(result.mask, null);
}

function expectMasked(result, mode, opacity = 0.5) {
  const material = expectResult(result, mode, opacity, opacity);
  assert.ok(material instanceof ShaderMaterial);
  assert.ok(result.mask && result.projection && Object.isFrozen(result.mask) && Object.isFrozen(result.projection));
  assert.equal(material.uniforms.uTint.value.hex, REVEAL);
  assert.equal(material.uniforms.uAlpha.value, opacity);
  return material.uniforms;
}

function expectSplit(result, fraction, boundary, side, projection) {
  const uniforms = expectMasked(result, 'split');
  assert.deepEqual(result.mask, { kind: 'split', fraction, xCssPx: boundary, sourceSide: 'low-x', displaySide: side });
  assert.equal(uniforms.uSplitXCss.value, f32(boundary));
  assert.equal(uniforms.uMirrorSign.value, side === 'left' ? 1 : -1);
  if (projection) {
    const [widthCssPx, heightCssPx, scaleCssPxPerSourcePx, mirrorSign] = projection;
    assert.deepEqual(result.projection, { widthCssPx, heightCssPx, scaleCssPxPerSourcePx, mirrorSign });
  }
}

function expectLens(result, [xCssPx, yCssPx, radiusCssPx]) {
  const uniforms = expectMasked(result, 'lens');
  assert.deepEqual(result.mask, { kind: 'lens', xCssPx, yCssPx, radiusCssPx });
  assert.deepEqual(uniforms.uLensCenterCss.value, [f32(xCssPx), f32(yCssPx)]);
  assert.equal(uniforms.uLensRadiusCss.value, f32(radiusCssPx));
}

const bits = new DataView(new ArrayBuffer(4));
function float32Units(value) {
  bits.setFloat32(0, value);
  const raw = bits.getUint32(0);
  const exponent = (raw >>> 23) & 255;
  // Every finite binary32 value is an integer multiple of 2^-149. This
  // independent BigInt oracle does not use the shader's base-2^16 arithmetic.
  const magnitude = BigInt((raw & 0x7fffff) + (exponent === 0 ? 0 : 0x800000)) << BigInt(Math.max(0, exponent - 1));
  return raw >>> 31 ? -magnitude : magnitude;
}

// CPU interpretation of the material's selected branch against literal
// samples. The old rounded branch is the behavioral negative control. The
// offline browser witnesses, not this model, execute the fragment shader.
function keepsCss({ material: { uniforms, defines } }, [x, y]) {
  const value = name => uniforms[name].value;
  switch (value('uMask')) {
    case 0: return false;
    case 1: return true;
    case 2: return value('uMirrorSign') > 0 ? f32(x) <= value('uSplitXCss') : f32(x) >= value('uSplitXCss');
    case 3: {
      const [cx, cy] = value('uLensCenterCss');
      const r = value('uLensRadiusCss');
      if (defines?.T19_EXACT_LENS === 1) {
        const dx = float32Units(x) - float32Units(cx);
        const dy = float32Units(y) - float32Units(cy);
        const radius = float32Units(r);
        return dx * dx + dy * dy <= radius * radius;
      }
      const dx = Math.abs(f32(f32(x) - cx));
      const dy = Math.abs(f32(f32(y) - cy));
      if (dx > r || dy > r) return false;
      const nx = f32(dx / r), ny = f32(dy / r);
      return f32(f32(nx * nx) + f32(ny * ny)) <= 1;
    }
    default: assert.fail('unknown baked mask selector');
  }
}

function expectSamples(result, kept, discarded) {
  for (const point of kept) assert.equal(keepsCss(result, point), true, `keep CSS ${point}`);
  for (const point of discarded) assert.equal(keepsCss(result, point), false, `discard CSS ${point}`);
}

for (const [id, input, mode, opacity, alpha, hex] of [
  ['M01-default', {}, 'solid', 0.5, 0.5, SOLID],
  ['M02-solid-opaque', { mode: 'solid', opacity: 1 }, 'solid', 1, 1, SOLID],
  ['M03-xray-ghost', { mode: 'xray', opacity: 1 }, 'xray', 1, 0.5, REVEAL],
  ['M04-xray-from-t04', { mode: 'xray', opacity: 0.5 }, 'xray', 0.5, 0.25, REVEAL],
  ['M05-whole-unmasked', { mode: 'whole', opacity: 1, split: 0, lens: LENS }, 'whole', 1, 1, REVEAL],
]) test(`T19-${id}`, () => expectBasic(make(Object.freeze(input)), mode, opacity, alpha, hex));

test('T19-M06-zero', () => {
  for (const mode of ['solid', 'xray', 'whole', 'split', 'lens']) {
    const result = make({ ...DEFAULT_MASKED, view: CONTAIN, mode, opacity: 0 });
    if (mode === 'split' || mode === 'lens') expectMasked(result, mode, 0);
    else expectBasic(result, mode, 0, 0, mode === 'solid' ? SOLID : REVEAL);
  }
});

test('T19-M07-invalid-opacity', () => {
  for (const opacity of [-0.01, 1.01, '0.5', null, NaN, Infinity, -Infinity, undefined]) {
    expectBasic(make({ mode: 'xray', opacity }), 'xray', 0.5, 0.25, REVEAL);
  }
});

test('T19-M08-explicit-lens-only', () => {
  for (const lens of [LENS, { x: -1, y: 999, radius: 0 }]) {
    for (const [mode, mask] of [['solid', null], ['xray', null], ['whole', null], ['split', 'split']]) {
      const result = make({ ...DEFAULT_MASKED, view: CONTAIN, mode, lens });
      assert.ok(result, 'expected explicit mode to be available with inactive lens input');
      assert.equal(result.mode, mode);
      assert.equal(result.mask?.kind ?? null, mask);
      assert.equal(result.fallback, null);
    }
  }
  const unused = () => { assert.fail('inactive inputs must not be read'); };
  expectBasic(createRevealMaterial({ three: THREE, get view() { unused(); }, get split() { unused(); },
    get lens() { unused(); }, get shaderSupported() { unused(); } }), 'solid', 0.5, 0.5, SOLID);
  expectLens(createRevealMaterial({ three: THREE, mode: 'lens', view: CONTAIN, lens: LENS, shaderSupported: true,
    get split() { unused(); } }), [450, 200, 100]);
});

for (const [id, view, split, x, side, projection, kept, discarded] of [
  ['S01-contain', CONTAIN, 0.25, 150, 'left', [600, 400, 0.5, 1], [[149, 300], [150, 300]], [[151, 300]]],
  ['S02-cover', COVER, 0.25, 75, 'left', [900, 600, 0.75, 1], [[74, 300], [75, 300]], [[76, 300], [150, 300]]],
  ['S03-mirror', MIRROR, 0.125, 475, 'right', [200, 400, 0.5, -1], [[476, 200], [475, 200]], [[474, 200], [325, 200]]],
  ['S05-default-midpoint', MIRROR, undefined, 400, 'right', [200, 400, 0.5, -1], [[400, 200], [401, 200]], [[399, 200]]],
]) test(`T19-${id}`, () => {
  const result = make({ mode: 'split', view, shaderSupported: true, ...(split === undefined ? {} : { split }) });
  expectSplit(result, split ?? 0.5, x, side, projection);
  expectSamples(result, kept, discarded);
});

test('T19-S04-endpoints', () => {
  const points = [[100, 200], [300, 200], [400, 200], [500, 200], [700, 200]];
  const empty = make({ ...DEFAULT_MASKED, mode: 'split', split: 0 });
  expectSplit(empty, 0, 500, 'right');
  expectSamples(empty, [], points);
  const full = make({ ...DEFAULT_MASKED, mode: 'split', split: 1 });
  expectSplit(full, 1, 300, 'right');
  expectSamples(full, points, []);
});

test('T19-S06-near-endpoints-remain-partial', () => {
  const small = make({ ...DEFAULT_MASKED, mode: 'split', split: 1e-50 });
  expectMasked(small, 'split');
  expectSamples(small, [[500, 200]], [[499, 200]]);
  const large = make({ ...DEFAULT_MASKED, mode: 'split', split: 1 - 2 ** -30 });
  expectMasked(large, 'split');
  expectSamples(large, [[300, 200]], [[299, 200]]);
});

for (const [id, view, override, circle, kept, discarded] of [
  ['L01-css-circle', CONTAIN, {}, [450, 200, 100], [[450, 200], [550, 200], [510, 280]], [[551, 200], [510, 281], [450, 301]]],
  ['L02-mirror-circle', MIRROR, {}, [350, 100, 50], [[350, 100], [380, 140], [400, 100]], [[380, 141], [401, 100], [450, 100]]],
  ['L03-no-crop-clamp', MIRROR_COVER, { y: 0.34375 }, [200, -50, 200], [[200, 0], [200, 150]], [[200, 151], [200, 200]]],
  ['L04-radius-upper-endpoint', MIRROR, { radius: 0.5 }, [350, 100, 100], [[450, 100]], [[451, 100]]],
  ['L05-source-bounds-inclusive', MIRROR, { x: 0, y: 1 }, [500, 400, 50], [[500, 390]], [[500, 349]]],
  ['L06-wholly-offscreen', MIRROR_COVER, { y: 0 }, [200, -600, 200], [], [[200, 0], [200, 399]]],
]) test(`T19-${id}`, () => {
  const result = make({ mode: 'lens', view, shaderSupported: true, lens: { ...LENS, ...override } });
  expectLens(result, circle);
  expectSamples(result, kept, discarded);
});

function surfaceFixture() {
  const calls = { contexts: 0, adds: 0, removes: 0, renderer: 0, draw: [], clear: 0, resize: [], dispose: 0 };
  const context = { lost: false, isContextLost() { return this.lost; }, getContextAttributes: () => ({ alpha: true }) };
  const canvas = new class extends EventTarget {
    getContext(name) { calls.contexts++; return name === 'webgl2' ? context : null; }
    addEventListener(...args) { calls.adds++; super.addEventListener(...args); }
    removeEventListener(...args) { calls.removes++; super.removeEventListener(...args); }
  }();
  class Object3D {
    parent = null;
    children = [];
    position = { x: 0, y: 0, z: 0, set(x, y, z) { Object.assign(this, { x, y, z }); } };
    add(child) { this.children.push(child); child.parent = this; }
    remove(child) { this.children = this.children.filter(item => item !== child); child.parent = null; }
  }
  class OrthographicCamera extends Object3D { updateProjectionMatrix() {} }
  class WebGLRenderer {
    dpr = 1;
    constructor() { calls.renderer++; }
    setClearColor() {}
    setDrawingBufferSize(width, height, dpr) { this.dpr = dpr; calls.resize.push([width, height, dpr]); }
    setSize(width, height, style) { assert.equal(style, false); calls.resize.push([width, height, this.dpr]); }
    render(scene) {
      const { x, y, z } = scene.children[0].position;
      calls.draw.push([x, y, z]);
    }
    clear() { calls.clear++; }
    dispose() { calls.dispose++; }
  }
  const three = { ...THREE, Object3D, OrthographicCamera, WebGLRenderer, Group: Object3D, Scene: Object3D };
  const surface = createAnatomyRenderer({ three, canvas });
  assert.ok(surface, 'expected pinned T11 to accept the fake GL boundary');
  return {
    surface, calls, Root: Object3D,
    resize(view, dpr = 1) {
      return surface.resize({ ...view, width: view.viewportWidth, height: view.viewportHeight, dpr });
    },
    signalLoss(lost) {
      context.lost = lost;
      const event = new Event(lost ? 'webglcontextlost' : 'webglcontextrestored', { cancelable: true });
      canvas.dispatchEvent(event);
      return event.defaultPrevented;
    },
  };
}

test('T19-P01-dpr-and-resize', () => {
  for (const dpr of [1, 2]) {
    const { surface, resize, calls } = surfaceFixture();
    try {
      for (const [view, splitX, circle] of [[MIRROR, 475, [350, 100, 50]], [RESIZED, 712.5, [525, 150, 75]]]) {
        assert.equal(resize(view, dpr), true);
        assert.deepEqual(calls.resize.at(-1), [view.viewportWidth, view.viewportHeight, dpr]);
        // DPR belongs to T11, not to the CSS snapshot read by the factory.
        const cssView = { ...view, get dpr() { assert.fail('DPR is not a mask input'); } };
        expectSplit(make({ ...DEFAULT_MASKED, view: cssView, mode: 'split' }), 0.125, splitX, 'right');
        expectLens(make({ ...DEFAULT_MASKED, view: cssView, mode: 'lens' }), circle);
      }
    } finally { surface.dispose(); }
  }
});

test('T19-P02-t11-t13-composition', () => {
  const result = make({ ...DEFAULT_MASKED, mode: 'split' });
  expectSplit(result, 0.125, 475, 'right');
  const { surface, resize, Root, calls } = surfaceFixture();
  try {
    assert.equal(resize(MIRROR), true);
    assert.equal(surface.setScene({ root: new Root(), anchor: { x: 0.5, y: 0.5 }, ownedResources: result.ownedResources }), true);
    assert.equal(surface.draw(), true);
    const [placement] = calls.draw;
    assert.deepEqual(placement, [400, -200, 0]);
    const image = [[0.125, 0.25], [0.25, 0.5], [0.75, 0.5]].map(([x, y]) => ({ x, y, z: 0 }));
    const observation = createObservation({ source: 'face', quality: 'good', sessionToken: 1, frameId: 1, timeMs: 1,
      width: 400, height: 800, landmarks: { image } });
    const matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    const fit = { inputConvention: 'authored-row-major-x-right-y-up-z-toward-viewer', anchorIndex: 0, spanIndices: [1, 2],
      model: { unit: 'm', axes: 'x-right-y-up-z-toward-viewer', pivot: [0, 0, 0], spanM: 0.5 } };
    const solved = solveHeadTransform({ observation, sessionToken: 1, nowMs: 1, poseFor: () => ({ matrix }) }, fit, createProjection(MIRROR));
    assert.equal(solved.visible, true);
    assert.equal(solved.matrix[0], -200);
    assert.deepEqual([3, 7, 11].map(i => solved.matrix[i]), [75, 100, 0]);
    for (const [modelX, expectedWorld, kept] of [[-0.125, [500, -100, 0], true], [0.125, [450, -100, 0], false]]) {
      const world = placement.map((origin, i) => origin + solved.matrix[4 * i] * modelX + solved.matrix[4 * i + 3]);
      assert.deepEqual(world, expectedWorld);
      assert.equal(keepsCss(result, [world[0], -world[1]]), kept);
    }
  } finally { surface.dispose(); }
});

function expectFallback(result, why) { expectBasic(result, 'solid', 0.3, 0.3, SOLID, why); }
const fallback = (options = {}) => make({ ...DEFAULT_MASKED, opacity: 0.3, ...options });

test('T19-F01-invalid-mode', () => {
  for (const mode of [null, 'XRAY', 'wireframe', 'https://invalid.example/three.js']) {
    expectFallback(fallback({ mode }), 'invalid-mode');
  }
});

test('T19-F02-invalid-split', () => {
  for (const split of [-0.01, 1.01, null, '0.25', NaN]) {
    expectFallback(fallback({ mode: 'split', split, view: null, shaderSupported: false }), 'invalid-mask');
  }
});

test('T19-F03-invalid-lens', () => {
  for (const lens of [null, {}, { ...LENS, x: -0.01 }, { ...LENS, y: 1.01 },
    ...[0, 0.501, '0.25', Number.MIN_VALUE].map(radius => ({ ...LENS, radius }))]) {
    expectFallback(fallback({ mode: 'lens', lens }), 'invalid-mask');
  }
});

test('T19-F04-invalid-view', () => {
  for (const mode of ['split', 'lens']) {
    for (const view of [undefined, { ...MIRROR, sourceWidth: 0 }, { ...MIRROR, fit: 'stretch' },
      { ...MIRROR, mirrored: 'true' }, { ...MIRROR, sourceWidth: 1e-300 },
      { ...MIRROR, follow: { scale: 1.5, translateX: 31, translateY: -24 } }, { ...MIRROR, follow: undefined }]) {
      expectFallback(fallback({ mode, view }), 'invalid-projection');
    }
  }
});

test('T19-F05-shader-not-proven', () => {
  let attempted = 0;
  class CountShader extends ShaderMaterial { constructor() { super(); attempted++; } }
  const three = { ...THREE, ShaderMaterial: CountShader };
  for (const mode of ['split', 'lens']) {
    for (const shaderSupported of [undefined, false, 'true']) {
      expectFallback(fallback({ mode, shaderSupported, three }), 'shader-unsupported');
    }
    for (const missing of ['ShaderMaterial', 'Color']) {
      expectFallback(fallback({ mode, three: { ...three, [missing]: undefined } }), 'shader-unsupported');
    }
  }
  assert.equal(attempted, 0);
});

test('T19-F06-shader-construction-failure', () => {
  let attempts = 0, reachable;
  class ThrowsBeforeReturn extends ShaderMaterial {
    constructor() { super(); attempts++; throw new Error('constructor failed'); }
  }
  class ThrowsOnConfiguration extends ShaderMaterial {
    constructor(values) { super(); attempts++; reachable = this; if (values !== undefined) this.setValues(values); }
    setValues() { throw new Error('configuration failed'); }
  }
  for (const [constructor, disposals] of [[ThrowsBeforeReturn, undefined], [ThrowsOnConfiguration, 1]]) {
    const result = fallback({ mode: 'lens', three: { ...THREE, ShaderMaterial: constructor } });
    expectFallback(result, 'shader-construction-failed');
    assert.equal(reachable?.disposals, disposals);
    assert.equal(result.material.disposals, 0);
  }
  assert.equal(attempts, 2);
});

test('T19-F07-no-solid', () => {
  expectBasic(make(), 'solid', 0.5, 0.5, SOLID); // Inert-null is not a passing implementation.
  for (const bad of [undefined, null, [], true, 'solid', () => ({ three: THREE })]) assert.equal(createRevealMaterial(bad), null);
  for (const three of [undefined, { ...THREE, REVISION: '161' }, { ...THREE, MeshBasicMaterial: undefined },
    { ...THREE, MeshBasicMaterial: class { constructor() { throw new Error('basic failed'); } } }]) {
    assert.equal(make({ three }), null);
  }
  let failed;
  class FailedSolid extends MeshBasicMaterial {
    constructor() { super(); failed = this; }
    setValues() { throw new Error('solid configuration failed'); }
  }
  class FailedShader extends ShaderMaterial { constructor() { super(); throw new Error('shader failed'); } }
  assert.equal(fallback({ mode: 'split', three: { ...THREE, MeshBasicMaterial: FailedSolid, ShaderMaterial: FailedShader } }), null);
  assert.equal(failed.disposals, 1);
});

test('T19-F08-caller-invalidates-support', () => {
  const masked = fallback({ mode: 'split' });
  expectMasked(masked, 'split', 0.3);
  const { surface, Root, signalLoss, calls } = surfaceFixture();
  try {
    const root = new Root();
    assert.equal(surface.setScene({ root, ownedResources: masked.ownedResources }), true);
    assert.equal(signalLoss(true), true);
    assert.equal(surface.status, 'context-lost');
    assert.equal(surface.draw(), false);
    signalLoss(false);
    assert.equal(surface.status, 'ready');
    const downgraded = fallback({ mode: 'split', shaderSupported: false });
    expectFallback(downgraded, 'shader-unsupported');
    assert.equal(masked.material.disposals, 0, 'only T11 retires an accepted material');
    assert.equal(surface.setScene({ root: new Root(), ownedResources: downgraded.ownedResources }), true);
    assert.equal(masked.material.disposals, 1);
    assert.equal(root.parent, null);
    assert.deepEqual(calls.draw, []);
  } finally { surface.dispose(); }
});

test('T19-O01-per-call', () => {
  const view = { ...MIRROR }, lens = { ...LENS };
  const options = { three: THREE, view, lens, mode: 'lens', shaderSupported: true };
  const first = createRevealMaterial(options), second = createRevealMaterial(options);
  expectLens(first, [350, 100, 50]);
  expectLens(second, [350, 100, 50]);
  assert.deepEqual([view, lens], [MIRROR, LENS]);
  Object.assign(view, RESIZED);
  lens.x = 0;
  expectLens(first, [350, 100, 50]);
  expectLens(second, [350, 100, 50]);
  assert.notEqual(first.material, second.material);
  assert.notEqual(first.ownedResources, second.ownedResources);
  assert.notEqual(first.material.uniforms, second.material.uniforms);
  first.material.uniforms.uLensCenterCss.value[0] = 10;
  first.material.uniforms.uTint.value.set(SOLID);
  expectLens(second, [350, 100, 50]);
  assert.equal(first.mask.xCssPx, 350);
  assert.equal(first.material.disposals + second.material.disposals, 0);
});

test('T19-O02-admission-and-retirement', () => {
  const rejected = make();
  expectBasic(rejected, 'solid', 0.5, 0.5, SOLID);
  const { surface, Root, calls } = surfaceFixture();
  const borrowed = [new Material(), new Material(), new Material()];
  const root = new Root();
  [root.material, root.geometry, root.texture] = borrowed;
  const first = make({ mode: 'whole' }), second = make({ ...DEFAULT_MASKED, mode: 'lens' });
  try {
    assert.equal(surface.setScene({ root, anchor: { x: -1, y: 0.5 }, ownedResources: rejected.ownedResources }), false);
    assert.equal(rejected.material.disposals, 0);
    rejected.material.dispose();
    assert.equal(surface.setScene({ root, ownedResources: first.ownedResources }), true);
    assert.equal(first.material.disposals, 0);
    assert.equal(surface.setScene({ root: new Root(), ownedResources: second.ownedResources }), true);
    assert.equal(first.material.disposals, 1);
    assert.equal(second.material.disposals, 0);
    assert.equal(root.parent, null);
  } finally { surface.dispose(); surface.dispose(); }
  assert.deepEqual([rejected, first, second].map(value => value.material.disposals), [1, 1, 1]);
  assert.deepEqual(borrowed.map(resource => resource.disposals), [0, 0, 0]);
  assert.equal(calls.dispose, 1);
});

function guardAmbient(callback) {
  const names = ['Date', 'performance', 'window', 'document', 'navigator', 'localStorage', 'sessionStorage',
    'fetch', 'WebSocket', 'XMLHttpRequest', 'OffscreenCanvas', 'Image', 'addEventListener', 'dispatchEvent',
    'requestAnimationFrame', 'requestIdleCallback', 'setTimeout', 'setInterval', 'queueMicrotask'];
  const descriptors = names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
  const reads = [];
  let value;
  try {
    for (const name of names) Object.defineProperty(globalThis, name, { configurable: true, get() {
      reads.push(name);
      throw new Error(`unexpected ambient access: ${name}`);
    } });
    value = callback();
  } finally {
    for (const [name, descriptor] of descriptors) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  }
  assert.deepEqual(reads, []);
  return value;
}

test('T19-O03-no-ambient-work', () => {
  const { surface, Root, resize, signalLoss, calls } = surfaceFixture();
  try {
    assert.equal(resize(MIRROR), true);
    const before = structuredClone(calls);
    const [masked, solid, rejected] = guardAmbient(() => [make({ ...DEFAULT_MASKED, mode: 'split' }),
      fallback({ mode: 'split', shaderSupported: false }), createRevealMaterial(null)]);
    expectMasked(masked, 'split');
    expectFallback(solid, 'shader-unsupported');
    assert.equal(rejected, null);
    assert.deepEqual(calls, before);
    assert.equal(surface.setScene({ root: new Root(), ownedResources: masked.ownedResources }), true);
    assert.equal(surface.clear(), true);
    assert.deepEqual(calls.draw, []);
    assert.equal(surface.draw(), true);
    assert.equal(signalLoss(true), true);
    assert.equal(surface.draw(), false);
    signalLoss(false);
    assert.equal(resize(RESIZED, 2), true);
    assert.equal(surface.setScene({ root: new Root(), ownedResources: solid.ownedResources }), true);
    assert.deepEqual(calls.draw, [[400, -200, 0]]);
    assert.equal(surface.draw(), true);
    assert.deepEqual(calls.draw, [[400, -200, 0], [600, -300, 0]]);
    assert.deepEqual([calls.clear, calls.contexts, calls.renderer, calls.adds, calls.removes], [1, 1, 1, 2, 0]);
  } finally { surface.dispose(); }
  assert.deepEqual([calls.removes, calls.dispose], [2, 1]);
});

test('T19-O04-two-live-groups', () => {
  const one = make({ ...DEFAULT_MASKED, mode: 'lens' });
  expectLens(one, [350, 100, 50]);
  const two = make({ ...DEFAULT_MASKED, mode: 'lens', view: RESIZED });
  expectLens(two, [525, 150, 75]);
  const a = surfaceFixture(), b = surfaceFixture();
  try {
    a.resize(MIRROR); b.resize(RESIZED);
    assert.equal(a.surface.setScene({ root: new a.Root(), ownedResources: one.ownedResources }), true);
    assert.equal(b.surface.setScene({ root: new b.Root(), ownedResources: two.ownedResources }), true);
    a.surface.dispose();
    assert.equal(one.material.disposals, 1);
    assert.equal(two.material.disposals, 0);
    expectLens(two, [525, 150, 75]);
    assert.equal(b.surface.draw(), true);
    assert.deepEqual(b.calls.draw, [[600, -300, 0]]);
  } finally { a.surface.dispose(); b.surface.dispose(); }
  assert.equal(two.material.disposals, 1);
});

test('T19-R01-static-r160-shader-wiring', () => {
  const result = make({ ...DEFAULT_MASKED, mode: 'lens', opacity: 1 });
  expectMasked(result, 'lens', 1);
  assert.deepEqual(Object.keys(reveal), ['createRevealMaterial']);
  const source = readFileSync(new URL('../src/anatomy/reveal-material.mjs', import.meta.url), 'utf8');
  assert.deepEqual([...source.matchAll(/\b(?:from|import)\s*['"]([^'"]+)['"]/g)].map(match => match[1]), ['./projection.mjs']);
  assert.doesNotMatch(source, /\bimport\s*(?:\/\*[\s\S]*?\*\/\s*)?\(/);
  const { vertexShader, fragmentShader, precision } = result.material;
  assert.equal(precision, 'highp');
  assert.match(vertexShader, /world\s*=\s*modelMatrix\s*\*\s*vec4\(position,\s*1\.0\)/);
  assert.match(vertexShader, /vRevealCss\s*=\s*vec2\(world\.x,\s*-world\.y\)/);
  assert.match(vertexShader, /gl_Position\s*=\s*projectionMatrix\s*\*\s*viewMatrix\s*\*\s*world/);
  assert.match(fragmentShader, /if\s*\(uMask == 0\)\s*discard;/);
  assert.match(fragmentShader, /if\s*\(uMask == 2\)\s*\{\s*if\s*\(uMirrorSign > 0\.0 \? vRevealCss\.x > uSplitXCss : vRevealCss\.x < uSplitXCss\)\s*discard;/);
  assert.match(fragmentShader, /if\s*\(uMask == 3\)\s*\{/);
  if (result.material.defines?.T19_EXACT_LENS === 1) {
    assert.match(fragmentShader, /if\s*\(lensOutside\(vRevealCss, uLensCenterCss, uLensRadiusCss\)\)\s*discard;/);
    assert.match(fragmentShader, /floatBitsToUint\(/);
  }
  assert.match(fragmentShader, /gl_FragColor\s*=\s*vec4\(uTint,\s*uAlpha\);\s*#include\s*<colorspace_fragment>/);
  assert.doesNotMatch(vertexShader + fragmentShader, /gl_FragCoord|gl_FragDepth|premultiplied_alpha_fragment/);
  const split = make({ ...DEFAULT_MASKED, mode: 'split' });
  assert.equal(split.material.defines?.T19_EXACT_LENS, undefined, 'split does not opt in to lens-only shader capability');
  assert.equal(split.material.vertexShader, vertexShader);
  assert.equal(split.material.fragmentShader, fragmentShader);
});

test('T19-R02-large-finite-circle-does-not-square-css-radius', () => {
  const center = 2 ** 68, radius = 2 ** 67;
  const view = { sourceWidth: 1, sourceHeight: 1, viewportWidth: 2 * center, viewportHeight: 2 * center };
  const result = make({ mode: 'lens', view, shaderSupported: true, lens: { x: 0.5, y: 0.5, radius: 0.25 } });
  expectLens(result, [center, center, radius]);
  assert.equal(f32(radius * radius), Infinity, 'the unnormalized square is not a finite Float32');
  const diagonalInside = center + radius / 2, diagonalOutside = center + 0.75 * radius;
  expectSamples(result, [[center + radius, center], [diagonalInside, diagonalInside]],
    [[diagonalOutside, diagonalOutside], [center, center + 1.5 * radius]]);
});

test('T19-R03-float32-projection-collapse-and-overflow', () => {
  const collapsed = { sourceWidth: 1, sourceHeight: 1e9, viewportWidth: 1e6, viewportHeight: 1 };
  const overflowing = { sourceWidth: 1, sourceHeight: 2, viewportWidth: 2e38, viewportHeight: 1e38, fit: 'cover' };
  for (const view of [collapsed, overflowing]) {
    assert.ok(createProjection(view), 'T06 accepts the unrounded geometry');
    expectFallback(fallback({ mode: 'split', view }), 'invalid-projection');
  }
});

test('T19-R04-float32-lens-collapses-on-only-one-side', () => {
  const view = { sourceWidth: 1, sourceHeight: 1, viewportWidth: 256, viewportHeight: 256 };
  assert.ok(f32(128 - 2 ** -17) < 128 && f32(128 + 2 ** -17) === 128, 'only the positive side collapses');
  expectFallback(fallback({ mode: 'lens', view, lens: { x: 0.5, y: 0.5, radius: 2 ** -25 },
    shaderSupported: false }), 'invalid-mask');
});

function squareLens(size, at, radiusPx) {
  const view = { sourceWidth: 1, sourceHeight: 1, viewportWidth: size, viewportHeight: size };
  return make({ mode: 'lens', view, shaderSupported: true, lens: { x: at[0], y: at[1], radius: radiusPx / size } });
}

test('T19-R05-spec-circle-exact-edge-in-all-quadrants', () => {
  const c = 400.5, r = 265;
  assert.equal(247n ** 2n + 96n ** 2n, 265n ** 2n);
  const result = squareLens(1024, [c / 1024, c / 1024], r);
  expectLens(result, [c, c, r]);
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
    expectSamples(result, [[c + sx * 247, c + sy * 96], [c + sx * 247, c + sy * 95]], [[c + sx * 247, c + sy * 97]]);
  }
});

for (const exponent of [0, 116, -116]) test(`T19-R06-quality-circle-exact-edge-2^${exponent}`, () => {
  const scale = 2 ** exponent;
  const c = 1024.5 * scale, r = 533 * scale;
  assert.equal(435n ** 2n + 308n ** 2n, 533n ** 2n);
  const result = squareLens(2048 * scale, [2049 / 4096, 2049 / 4096], r);
  expectLens(result, [c, c, r]);
  expectSamples(result, [[1459.5 * scale, 1331.5 * scale], [1459.5 * scale, 1332.5 * scale]], [[1459.5 * scale, 1333.5 * scale]]);
});

test('T19-R07-one-float32-step-outside-stays-outside', () => {
  for (const [x, y, r, step] of [[247, 96, 265, 2 ** -17], [435, 308, 533, 2 ** -15]]) {
    // Center at zero so the immediate neighbor is a representable CSS sample,
    // not a delta erased by rounding of a translated sampling position.
    const result = squareLens(2048, [0, 0], r);
    expectLens(result, [0, 0, r]);
    assert.equal(f32(y + step), y + step);
    expectSamples(result, [[x, y - step], [x, y]], [[x, y + step], [-x, -y - step]]);
  }
});

test('T19-R08-rounding-a-delta-or-square-must-not-revive-outside', () => {
  const r = 2 ** 80;
  const result = squareLens(2 * r, [0.5, 0], r);
  expectLens(result, [r, 0, r]);
  assert.equal(f32(r + 1), r, 'the exact x delta of the left exterior point rounds down');
  expectSamples(result, [[0, 0], [1, 1]], [[-1, 0], [0, 1]]);
});

test('T19-R09-representable-subnormal-mask-is-not-downgraded', () => {
  const unit = 2 ** -149;
  const result = squareLens(1024 * unit, [0, 0], 265 * unit);
  expectLens(result, [0, 0, 265 * unit]);
  expectSamples(result, [[247 * unit, 95 * unit], [247 * unit, 96 * unit]], [[247 * unit, 97 * unit]]);
});
