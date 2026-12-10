import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { createObservation } from '../src/anatomy/observation.mjs';
import { createQualifiedLiveScene } from '../src/anatomy/qualified-live-scene.mjs';
import { createAnatomyRenderer } from '../src/anatomy/renderer.mjs';

const id = 'fixture-tip';
const origin = 'http://127.0.0.1:8089';
const placements = [{ id, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] }];
const view = { width: 100, height: 100, sourceWidth: 200, sourceHeight: 100, dpr: 2, mirrored: true };
const glb = new Uint8Array(48);
[0x46546c67, 2, 48, 28, 0x4e4f534a].forEach((x, i) => new DataView(glb.buffer).setUint32(i * 4, x, true));
glb.fill(32, 20);
glb.set(new TextEncoder().encode('{"asset":{"version":"2.0"}}'), 20);
const sha256 = createHash('sha256').update(glb).digest('hex');
function inventory() {
  return [{ id, path: `assets/anatomy/fixture/${id}.glb`, bytes: glb.length, sha256, metersPerUnit: 1,
    side: 'midline', parent: null, lod: 0,
    source: { url: 'https://provenance.example.test/invented', version: 'test-1', assetId: id, path: `${id}.glb` },
    license: { id: 'CC0-1.0', attribution: 'Invented fixture', changes: 'None' } }];
}

function fixture() {
  const trace = { draws: [], borrows: 0, decodes: 0, restores: [], retired: [] };
  const hooks = {};
  let lost = false;
  const gl = { isContextLost: () => lost, getContextAttributes: () => ({ alpha: true }),
    isProgram: () => true, getProgramParameter: () => true, LINK_STATUS: 0x8b82 };
  const callbacks = new Map();
  const canvas = { front: null, getContext() { trace.borrows++; return gl; },
    addEventListener: (key, fn) => callbacks.set(key, fn), removeEventListener: key => callbacks.delete(key),
    lose() { lost = true; canvas.front = null; callbacks.get('webglcontextlost')({ preventDefault() {} }); },
    restore() { lost = false; callbacks.get('webglcontextrestored')(); } };
  class Object3D {
    children = []; parent = null; visible = true;
    matrix = { set() {} }; position = { set() { hooks.place?.(); } }; scale = { setScalar() {} };
    add(node) { node.parent = this; this.children.push(node); }
    remove(node) { node.parent = null; this.children.splice(this.children.indexOf(node), 1); }
  }
  class Mesh extends Object3D {
    constructor(geometry, material) { super(); this.geometry = geometry; this.material = material; }
  }
  class Basic {
    setValues(values) { Object.assign(this, values); }
    dispose() { hooks.retire?.(this); trace.retired.push(this); }
  }
  class Shader extends Basic {}
  class Renderer {
    capabilities = { isWebGL2: true }; properties = new Map();
    getContext() { return gl; }
    compile({ traverse }) {
      traverse(({ material, geometry }) => {
        this.properties.set(material, { programs: new Map([[geometry, { program: {} }]]) });
        hooks.compile?.(material);
      });
    }
    render() {
      const { material } = mesh;
      const sample = material.uniforms ? [...material.uniforms.uLensCenterCss.value] : material.color ?? 'borrowed';
      trace.draws.push(sample);
      canvas.front = sample;
      hooks.render?.();
    }
    setClearColor() {}
    setSize(w, h) { this.setDrawingBufferSize(w, h, 1); }
    setDrawingBufferSize(w, h, dpr) { canvas.width = w * dpr; canvas.height = h * dpr; }
    clear() { canvas.front = null; }
    dispose() {}
  }
  const three = { REVISION: '160', Object3D, Scene: Object3D, Group: Object3D, Mesh, MeshBasicMaterial: Basic,
    ShaderMaterial: Shader, OrthographicCamera: class extends Object3D { updateProjectionMatrix() {} },
    BufferGeometry: class { dispose() {} }, WebGLRenderer: Renderer, Color: class {}, FrontSide: 0 };
  const borrowed = {};
  const mesh = new Mesh({}, borrowed);
  const options = { enabled: true, fixtureReveal: true, canvas, assetIds: [id], origin,
    manifest: { version: 1, assets: inventory() }, reviewedAssets: inventory(),
    fetch(url) { return Object.defineProperty(new Response(glb), 'url', { value: url }); },
    createThree() { return { three, decodeGlb() { trace.decodes++; return {
      root: mesh, dispose() { trace.restores.push(mesh.material === borrowed); },
    }; } }; } };
  return { options, canvas, gl, mesh, borrowed, trace, hooks };
}

function capture() {
  const captureOwner = {};
  const sessionToken = 7, poseGeneration = 4;
  const video = {};
  const settings = { tipX: 0.25, tipY: 0.25, visibility: 0.9, handedness: 'left', lost: false, ambiguous: false };
  const config = { captureOwner, sessionToken, poseGeneration, video,
    broker: { detectForVideo(source, timeMs, identity) {
      assert.equal(source, video);
      const landmarks = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 1 }));
      landmarks[15].x = 0.25;
      landmarks[16].x = 0.75;
      return { result: { landmarks }, lease: { frame: {}, stamp: { ...identity, timeMs,
        poseGeneration: settings.generation ?? poseGeneration, sourceWidth: 200, sourceHeight: 100 } } };
    } },
    tracker: { detect({ body }) {
      const make = () => createObservation({ ...body, source: 'hand', quality: settings.lost ? 'lost' : 'good',
        landmarks: { image: Array.from({ length: 21 }, (_, i) => ({ x: i === 8 ? settings.tipX : 0.25,
          y: i === 8 ? settings.tipY : 0.5, z: 0, visibility: i === 8 ? settings.visibility : 1 })) } });
      this.batch = [Object.freeze({ observation: make(), handedness: settings.handedness, score: 0.9 })];
      if (settings.ambiguous) this.batch.push(Object.freeze({ observation: make(), handedness: 'right', score: 0.9 }));
      return this.batch[0].observation;
    }, handsFor() { return this.batch; } },
  };
  function frame(frameId = 1, timeMs = 100) { return { captureOwner, sessionToken, poseGeneration, frameId, timeMs }; }
  return { config, frame, settings };
}

async function attach(f, c, extra = {}) {
  const scene = await createQualifiedLiveScene({ ...f.options, fixtureFingertipLens: c?.config, ...extra });
  assert.ok(scene);
  assert.equal(scene.resize(view), true);
  return scene;
}

const manual = Object.freeze({ x: 0.2, y: 0.6 }); // normalized viewport coordinates, not mirrored image coordinates
function controls(frame, shaderProof, extra = {}) {
  return { mode: 'fingertip', frame, nowMs: frame.timeMs + 1, side: 'left', manualCenter: manual, radius: 0.125,
    shaderProof, ...extra };
}

function seedBase(scene, proof) {
  // On the pinned baseline, stage a real prior T19 mask so RED observes the
  // submitted old center, not a missing import or a missing method exception.
  if (!scene.fingertipLens) scene.reveal.update({ mode: 'lens', lens: { x: 0.5, y: 0.5, radius: 0.125 }, shaderProof: proof });
}

function point(actual, x, y) {
  assert.ok(Array.isArray(actual), `expected submitted lens center, got ${actual}`);
  assert.ok(Math.abs(actual[0] - x) < 1e-9 && Math.abs(actual[1] - y) < 1e-9, `submitted ${actual}; expected [${x},${y}] CSS`);
}

test('lens_lost_falls_back: the caller tick mirrors fingertip once, preserves viewport manual input and clears a retained pointer', async t => {
  const f = fixture(), c = capture();
  const scene = await attach(f, c);
  t.after(scene.dispose);
  const proof = scene.reveal.proveShader('lens', f.gl);
  assert.ok(proof);
  const current = c.frame();
  seedBase(scene, proof);
  await scene.fingertipLens?.observe(current);
  assert.equal(f.trace.draws.length, 0);
  assert.equal(scene.draw(placements, controls(current, proof)), true);
  point(f.canvas.front, 75, 37.5);
  assert.equal(f.canvas.width, 200);
  assert.equal(f.mesh.material, f.borrowed);
  assert.equal(scene.resize({ ...view, mirrored: false, dpr: 1 }), true);
  assert.equal(scene.draw(placements, controls(current, proof)), true);
  point(f.canvas.front, 25, 37.5);
  assert.equal(f.canvas.width, 100);
  c.settings.lost = true;
  const next = c.frame(2, 110);
  await scene.fingertipLens?.observe(next);
  assert.equal(scene.draw(placements, controls(next, proof)), true);
  point(f.canvas.front, 20, 60);
  assert.equal(scene.draw(placements, controls(next, proof, { manualCenter: null })), false);
  assert.equal(f.canvas.front, null);
  assert.equal(scene.reveal.presentation, null);
  assert.equal(f.trace.borrows, 1);
  assert.equal(f.trace.decodes, 1);
});

test('frame, pose generation, owner, side, age, occlusion and ambiguity cannot promote a fingertip', async t => {
  const f = fixture(), c = capture();
  const scene = await attach(f, c);
  t.after(scene.dispose);
  const proof = scene.reveal.proveShader('lens', f.gl);
  seedBase(scene, proof);
  for (const [i, tweak, settings] of [
    [1, frame => ({ frame: { ...frame, frameId: 2 } })],
    [2, frame => ({ frame: { ...frame, captureOwner: {} } })],
    [3, frame => ({ frame: { ...frame, sessionToken: 8 } })],
    [4, frame => ({ frame: { ...frame, poseGeneration: 5 } })],
    [5, () => ({ side: 'right' })],
    [6, frame => ({ nowMs: frame.timeMs + 251 })],
    [7, () => ({}), { visibility: 0.499 }],
    [8, () => ({}), { visibility: 1, ambiguous: true }],
    [9, () => ({}), { ambiguous: false, generation: 5 }],
  ]) {
    Object.assign(c.settings, settings);
    // Keep these later negative controls inside the validated capture clock.
    const frame = c.frame(i, (i > 6 ? 400 : 100) + i);
    await scene.fingertipLens?.observe(frame);
    assert.equal(scene.draw(placements, controls(frame, proof, tweak(frame))), true);
    point(f.canvas.front, 20, 60);
  }
});

test('no explicit mode means no tracking; direct reveal updates cannot bypass a selected manual fallback', async t => {
  const f = fixture(), c = capture();
  const scene = await attach(f, c);
  t.after(scene.dispose);
  const proof = scene.reveal.proveShader('lens', f.gl);
  const frame = c.frame();
  seedBase(scene, proof);
  await scene.fingertipLens?.observe(frame);
  scene.reveal.update?.({ mode: 'lens', lens: { x: 0.25, y: 0.25, radius: 0.125 }, shaderProof: proof });
  assert.equal(scene.draw(placements, controls(frame, proof, { mode: undefined })), false);
  assert.equal(f.canvas.front, null);
  assert.equal(scene.draw(placements, controls(frame, proof, { mode: 'manual' })), true);
  point(f.canvas.front, 20, 60);
  assert.equal(scene.draw(placements, controls(frame, proof)), true);
  point(f.canvas.front, 20, 60); // An old receipt cannot re-arm a disabled mode.
});

test('same-capture replacement before submission uses manual and rejects nested direct draw/update', async t => {
  const f = fixture(), c = capture();
  const scene = await attach(f, c);
  t.after(scene.dispose);
  const proof = scene.reveal.proveShader('lens', f.gl);
  const current = c.frame();
  seedBase(scene, proof);
  await scene.fingertipLens?.observe(current);
  let replacement;
  f.hooks.compile = () => {
    f.hooks.compile = null;
    c.settings.lost = true;
    replacement = scene.fingertipLens?.observe(current);
    assert.equal(scene.draw(placements, controls(current, proof)), false);
    scene.reveal.update?.({ mode: 'whole' });
    scene.reveal.reset?.();
  };
  assert.equal(scene.draw(placements, controls(current, proof)), true);
  await replacement;
  assert.equal(f.trace.draws.length, 1);
  point(f.canvas.front, 20, 60);
  assert.equal(f.mesh.material, f.borrowed);
});

test('native-status loss invalidates prior evidence and proof; restored draws wait for an explicit tick', async t => {
  const f = fixture(), c = capture();
  const scene = await attach(f, c);
  t.after(scene.dispose);
  const proof = scene.reveal.proveShader('lens', f.gl);
  const current = c.frame();
  seedBase(scene, proof);
  await scene.fingertipLens?.observe(current);
  assert.equal(scene.draw(placements, controls(current, proof)), true);
  f.canvas.lose();
  f.canvas.restore();
  assert.equal(f.trace.draws.length, 1);
  const fresh = scene.reveal.proveShader('lens', f.gl);
  assert.equal(scene.draw(placements, controls(current, proof)), true);
  assert.equal(f.canvas.front, 0xe6e6e6);
  assert.equal(scene.draw(placements, controls(current, fresh)), true);
  point(f.canvas.front, 20, 60);
  assert.equal(f.mesh.material, f.borrowed);
});

test('a stale lease cannot be replayed by rewinding the caller clock', async t => {
  const f = fixture(), c = capture();
  const scene = await attach(f, c);
  t.after(scene.dispose);
  const proof = scene.reveal.proveShader('lens', f.gl);
  const frame = c.frame();
  seedBase(scene, proof);
  await scene.fingertipLens?.observe(frame);
  assert.equal(scene.draw(placements, controls(frame, proof, { nowMs: 351 })), true);
  point(f.canvas.front, 20, 60);
  assert.equal(scene.draw(placements, controls(frame, proof)), true);
  point(f.canvas.front, 20, 60);
  assert.equal(await scene.fingertipLens?.observe(frame), false);
});

test('abort during T19 borrowing does not submit or return a dirty pack', async t => {
  const f = fixture(), c = capture();
  let abort;
  const cancellation = { aborted: false, onAbort(fn) { abort = fn; return () => { abort = null; }; } };
  const scene = await attach(f, c, { cancellation });
  t.after(scene.dispose);
  const proof = scene.reveal.proveShader('lens', f.gl);
  const frame = c.frame();
  seedBase(scene, proof);
  await scene.fingertipLens?.observe(frame);
  f.hooks.compile = () => { cancellation.aborted = true; abort?.(); };
  assert.equal(scene.draw(placements, controls(frame, proof)), false);
  assert.deepEqual(f.trace.draws, []);
  assert.deepEqual(f.trace.restores, [true]);
  assert.equal(f.canvas.front, null);
  assert.equal(scene.status, 'disposed');
  assert.equal(await scene.fingertipLens?.observe(frame), false);
});

test('an invalid viewport clears the lens and a later resize cannot resurrect it', async t => {
  const f = fixture(), c = capture();
  const scene = await attach(f, c);
  t.after(scene.dispose);
  const proof = scene.reveal.proveShader('lens', f.gl);
  const current = c.frame();
  seedBase(scene, proof);
  await scene.fingertipLens?.observe(current);
  assert.equal(scene.draw(placements, controls(current, proof)), true);
  assert.equal(scene.resize({ ...view, width: 0 }), false);
  assert.equal(f.canvas.front, null);
  assert.equal(scene.resize(view), true);
  assert.equal(scene.draw(placements, controls(current, proof)), true);
  point(f.canvas.front, 20, 60);
});

test('replacement in final T11 placement never submits the old tip and leaves the successor available', async t => {
  const f = fixture(), c = capture();
  const scene = await attach(f, c);
  t.after(scene.dispose);
  const proof = scene.reveal.proveShader('lens', f.gl);
  const frame = c.frame();
  assert.equal(await scene.fingertipLens.observe(frame), true);
  let pending;
  f.hooks.place = () => {
    f.hooks.place = null;
    c.settings.tipX = 0.33;
    pending = scene.fingertipLens.observe(frame);
  };
  const painted = scene.draw(placements, controls(frame, proof));
  assert.equal(await pending, true);
  assert.equal(f.trace.draws.length, 1);
  point(f.trace.draws[0], 20, 60);
  assert.equal(painted, true);
  assert.equal(f.mesh.material, f.borrowed);
  assert.equal(scene.draw(placements, controls(frame, proof)), true);
  point(f.canvas.front, 67, 37.5);
});

test('time in final renderer preparation counts; an expired tip cannot submit or replay', async t => {
  const f = fixture(), c = capture();
  const scene = await attach(f, c);
  t.after(scene.dispose);
  const proof = scene.reveal.proveShader('lens', f.gl);
  const clock = () => 1000 + performance.now();
  const frame = c.frame(1, clock() - 190);
  assert.equal(await scene.fingertipLens.observe(frame), true);
  let elapsedAge;
  const wait = new Int32Array(new SharedArrayBuffer(4));
  f.hooks.place = () => {
    f.hooks.place = null;
    Atomics.wait(wait, 0, 0, 90);
    elapsedAge = clock() - frame.timeMs;
  };
  const nowMs = clock();
  assert.ok(nowMs - frame.timeMs < 250);
  assert.equal(scene.draw(placements, controls(frame, proof, { nowMs })), true);
  assert.ok(elapsedAge > 250);
  assert.equal(f.trace.draws.length, 1);
  point(f.trace.draws[0], 20, 60);
  assert.equal(scene.draw(placements, controls(frame, proof, { nowMs, manualCenter: null })), false);
  assert.equal(f.canvas.front, null);
});

test('out-of-order, wrong-capture and mixed-order requests do not displace the current capture winner', async t => {
  const f = fixture(), c = capture();
  const original = c.config.broker.detectForVideo;
  const receipts = [];
  c.config.broker.detectForVideo = (...args) => { receipts.push(args[2].frameId); return original(...args); };
  const a = await attach(f, c), b = await attach(fixture(), c);
  t.after(() => { a.dispose(); b.dispose(); });
  const proof = a.reveal.proveShader('lens', f.gl);
  const current = c.frame(2, 110);
  assert.equal(await a.fingertipLens.observe(current), true);
  assert.equal(await a.fingertipLens.observe(c.frame(1, 100)), false);
  assert.equal(a.draw(placements, controls(current, proof)), true);
  point(f.canvas.front, 75, 37.5);
  assert.equal(await b.fingertipLens.observe(c.frame(1, 100)), false);
  assert.equal(await b.fingertipLens.observe(c.frame(3, 109)), false);
  assert.equal(await a.fingertipLens.observe({ ...current, captureOwner: {} }), false);
  assert.deepEqual(receipts, [2]);
  assert.equal(a.draw(placements, controls(current, proof)), true);
  point(f.canvas.front, 75, 37.5);
  c.settings.lost = true;
  assert.equal(await b.fingertipLens.observe(current), false);
  assert.deepEqual(receipts, [2, 2]);
  assert.equal(a.draw(placements, controls(current, proof)), true);
  point(f.canvas.front, 20, 60);
});

test('a newer sibling admitted during descriptor validation wins without a stale broker call', async t => {
  const f = fixture(), c = capture();
  const original = c.config.broker.detectForVideo;
  const receipts = [];
  c.config.broker.detectForVideo = (...args) => { receipts.push(args[2].frameId); return original(...args); };
  const a = await attach(f, c), siblingFixture = fixture(), b = await attach(siblingFixture, c);
  t.after(() => { a.dispose(); b.dispose(); });
  const newer = c.frame(2, 110);
  let pending;
  const older = new Proxy(c.frame(1, 100), { getOwnPropertyDescriptor(target, key) {
    if (key === 'frameId') pending = b.fingertipLens.observe(newer);
    return Reflect.getOwnPropertyDescriptor(target, key);
  } });
  assert.equal(await a.fingertipLens.observe(older), false);
  assert.equal(await pending, true);
  assert.deepEqual(receipts, [2]);
  const proof = b.reveal.proveShader('lens', siblingFixture.gl);
  assert.equal(b.draw(placements, controls(newer, proof)), true);
  point(siblingFixture.canvas.front, 75, 37.5);
});

for (const shared of [false, true]) test(`same-stamp replacement retains the capture deadline (${shared ? 'sibling' : 'local'})`, async t => {
  const a = fixture(), b = shared ? fixture() : a, c = capture();
  const original = await attach(a, c), replacement = shared ? await attach(b, c) : original;
  t.after(() => { original.dispose(); if (shared) replacement.dispose(); });
  const proof = original.reveal.proveShader('lens', a.gl);
  const replacementProof = shared ? replacement.reveal.proveShader('lens', b.gl) : proof;
  const frame = c.frame();
  assert.equal(await original.fingertipLens.observe(frame), true);
  assert.equal(original.draw(placements, controls(frame, proof)), true);
  point(a.canvas.front, 75, 37.5);
  c.settings.tipX = 0.33;
  assert.equal(await replacement.fingertipLens.observe(frame), true);
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 265);
  const before = b.trace.draws.length;
  assert.equal(replacement.draw(placements, controls(frame, replacementProof)), true);
  assert.equal(b.trace.draws.length, before + 1);
  point(b.canvas.front, 20, 60);
  assert.equal(await replacement.fingertipLens.observe(frame), false);
  const newer = c.frame(2, 400);
  assert.equal(await replacement.fingertipLens.observe(newer), true);
  assert.equal(replacement.draw(placements, controls(newer, replacementProof)), true);
  point(b.canvas.front, 67, 37.5);
});

test('validated caller expiry survives clear and denies replay before the sibling broker', async t => {
  const a = fixture(), b = fixture(), c = capture();
  const original = await attach(a, c), sibling = await attach(b, c);
  t.after(() => { original.dispose(); sibling.dispose(); });
  const first = original.reveal.proveShader('lens', a.gl), second = sibling.reveal.proveShader('lens', b.gl);
  const receipts = [];
  const detect = c.config.broker.detectForVideo;
  c.config.broker.detectForVideo = (...args) => { receipts.push(args[2].frameId); return detect(...args); };
  const frame = c.frame();
  assert.equal(await original.fingertipLens.observe(frame), true);
  assert.equal(original.draw(placements, controls(frame, first, { nowMs: 351 })), true);
  point(a.canvas.front, 20, 60);
  assert.equal(original.clear(), true);
  const replay = await sibling.fingertipLens.observe(frame);
  assert.equal(sibling.draw(placements, controls(frame, second)), true);
  point(b.canvas.front, 20, 60);
  assert.equal(replay, false);
  assert.deepEqual(receipts, [1]);
  const newer = c.frame(2, 401);
  assert.equal(await sibling.fingertipLens.observe(newer), true);
  assert.equal(original.draw(placements, controls(frame, first, { nowMs: 10000 })), true);
  assert.equal(sibling.draw(placements, controls(newer, second)), true);
  point(b.canvas.front, 75, 37.5);
});

test('expiry on a sibling also retires an in-flight claim before it can publish', async t => {
  const a = fixture(), b = fixture(), c = capture();
  const original = await attach(a, c), sibling = await attach(b, c);
  t.after(() => { original.dispose(); sibling.dispose(); });
  const proof = sibling.reveal.proveShader('lens', b.gl);
  const detect = c.config.tracker.detect, handsFor = c.config.tracker.handsFor;
  let release, candidateReads = 0;
  c.config.tracker.detect = function (...args) {
    const result = Reflect.apply(detect, this, args);
    return new Promise(resolve => { release = () => resolve(result); });
  };
  c.config.tracker.handsFor = function (...args) { candidateReads++; return Reflect.apply(handsFor, this, args); };
  const frame = c.frame();
  const pending = original.fingertipLens.observe(frame);
  assert.ok(release);
  assert.equal(sibling.draw(placements, controls(frame, proof, { nowMs: 351 })), true);
  point(b.canvas.front, 20, 60);
  release();
  assert.equal(await pending, false);
  assert.equal(candidateReads, 0);
  assert.equal(await original.fingertipLens.observe(frame), false);
});

for (const shared of [false, true]) test(`authenticated descriptor expiry fences same-stamp settlement (${shared ? 'sibling' : 'local'})`, async t => {
  const a = fixture(), b = shared ? fixture() : a, c = capture();
  const original = await attach(a, c), replacement = shared ? await attach(b, c) : original;
  t.after(() => { original.dispose(); if (shared) replacement.dispose(); });
  const proof = original.reveal.proveShader('lens', a.gl);
  const replacementProof = shared ? replacement.reveal.proveShader('lens', b.gl) : proof;
  const frame = c.frame(), detect = c.config.tracker.detect, handsFor = c.config.tracker.handsFor;
  assert.equal(await original.fingertipLens.observe(frame), true);
  assert.equal(original.draw(placements, controls(frame, proof)), true);
  point(a.canvas.front, 75, 37.5);
  let release, pending, candidateReads = 0;
  c.config.tracker.detect = function (...args) {
    const result = Reflect.apply(detect, this, args);
    return new Promise(resolve => { release = () => resolve(result); });
  };
  c.config.tracker.handsFor = function (...args) { candidateReads++; return Reflect.apply(handsFor, this, args); };
  const expired = new Proxy(controls(frame, proof, { nowMs: 351 }), { getOwnPropertyDescriptor(target, key) {
    if (key === 'side') {
      c.settings.tipX = 0.33;
      pending = replacement.fingertipLens.observe(frame);
    }
    return Reflect.getOwnPropertyDescriptor(target, key);
  } });
  assert.equal(original.draw(placements, expired), true);
  assert.deepEqual(a.trace.draws, [[75, 37.5], [20, 60]]);
  assert.equal(a.mesh.material, a.borrowed);
  assert.ok(release);
  release();
  assert.equal(await pending, false, 'the same capture lifetime expired even though the winner changed');
  assert.equal(candidateReads, 0);
  assert.equal(await replacement.fingertipLens.observe(frame), false);
  assert.equal(replacement.draw(placements, controls(frame, replacementProof, { manualCenter: null })), false);
  assert.equal(b.canvas.front, null);
});

test('validated caller floor survives attachment and stamp changes; stale admissions never touch B1', async t => {
  const a = fixture(), b = fixture(), c = capture();
  const original = await attach(a, c), sibling = await attach(b, c);
  t.after(() => { original.dispose(); sibling.dispose(); });
  const proof = original.reveal.proveShader('lens', a.gl), siblingProof = sibling.reveal.proveShader('lens', b.gl);
  const receipts = [], detect = c.config.broker.detectForVideo;
  c.config.broker.detectForVideo = (...args) => { receipts.push(args[2].frameId); return detect(...args); };
  const first = c.frame(), stale = c.frame(2, 249), fresh = c.frame(3, 350);
  assert.equal(await original.fingertipLens.observe(first), true);
  assert.equal(original.draw(placements, controls(first, proof, { nowMs: 500 })), true);
  point(a.canvas.front, 20, 60);
  original.dispose();
  assert.equal(await sibling.fingertipLens.observe(stale), false);
  assert.deepEqual(receipts, [1]);
  assert.equal(sibling.draw(placements, controls(stale, siblingProof)), true);
  point(b.canvas.front, 20, 60);
  assert.equal(await sibling.fingertipLens.observe(fresh), true);
  assert.equal(sibling.draw(placements, controls(fresh, siblingProof)), true);
  point(b.canvas.front, 20, 60); // Even an admitted frame cannot rewind nowMs to 351.
  assert.equal(await sibling.fingertipLens.observe(fresh), true);
  assert.equal(sibling.draw(placements, controls(fresh, siblingProof, { nowMs: 500 })), true);
  point(b.canvas.front, 75, 37.5);
  assert.deepEqual(receipts, [1, 3, 3]);
});

test('callback-obsolete, retired, foreign and malformed ticks cannot advance the capture floor', async t => {
  const a = fixture(), b = fixture(), c = capture();
  const original = await attach(a, c), sibling = await attach(b, c);
  t.after(() => { original.dispose(); sibling.dispose(); });
  const proof = original.reveal.proveShader('lens', a.gl), siblingProof = sibling.reveal.proveShader('lens', b.gl);
  const first = c.frame(), fresh = c.frame(2, 400), future = c.frame(3, 401);
  assert.equal(await original.fingertipLens.observe(first), true);
  let pending;
  const obsolete = new Proxy(controls(first, proof, { nowMs: 10000 }), { getOwnPropertyDescriptor(target, key) {
    if (key === 'side') pending = sibling.fingertipLens.observe(fresh);
    return Reflect.getOwnPropertyDescriptor(target, key);
  } });
  assert.equal(original.draw(placements, obsolete), true);
  assert.ok(pending);
  assert.equal(await pending, true);
  for (const input of [controls(first, proof, { nowMs: 10000 }), controls(fresh, proof, { nowMs: NaN }),
    controls({ ...fresh, captureOwner: {} }, proof, { nowMs: 10000 }),
    controls(future, proof, { nowMs: 10000 })]) {
    assert.equal(original.draw(placements, input), true);
    assert.equal(sibling.draw(placements, controls(fresh, siblingProof)), true);
    point(b.canvas.front, 75, 37.5);
  }
  assert.equal(await sibling.fingertipLens.observe(future), true);
  const retired = new Proxy(controls(future, proof, { nowMs: 10000 }), { getOwnPropertyDescriptor(target, key) {
    if (key === 'side') original.dispose();
    return Reflect.getOwnPropertyDescriptor(target, key);
  } });
  assert.equal(original.draw(placements, retired), false);
  assert.equal(sibling.draw(placements, controls(future, siblingProof)), true);
  point(b.canvas.front, 75, 37.5);
});

test('a caller expiry during B1 method lookup rejects a stale admission before dispatch', async t => {
  const a = fixture(), b = fixture(), c = capture();
  const original = await attach(a, c), sibling = await attach(b, c);
  t.after(() => { original.dispose(); sibling.dispose(); });
  const proof = original.reveal.proveShader('lens', a.gl);
  const first = c.frame(), next = c.frame(2, 110);
  assert.equal(await original.fingertipLens.observe(first), true);
  const detect = c.config.broker.detectForVideo, calls = [];
  let painted;
  Object.defineProperty(c.config.broker, 'detectForVideo', { get() {
    painted = original.draw(placements, controls(first, proof, { nowMs: 500 }));
    return function (...args) { calls.push(args[2].frameId); return Reflect.apply(detect, this, args); };
  } });
  const admitted = await sibling.fingertipLens.observe(next);
  assert.equal(painted, true);
  point(a.canvas.front, 20, 60);
  assert.deepEqual(calls, [], 'clock validation during lookup must precede the actual B1 call');
  assert.equal(admitted, false);
});

// The real lens captures its monotonic source at import. Restore the global
// before any test runs; existing fixture cases still use real elapsed time.
let clockCase;
test.before(async t => {
  const realNow = performance.now.bind(performance);
  const now = t.mock.method(performance, 'now', () => {
    if (!clockCase) return realNow();
    const { beforeRead } = clockCase;
    clockCase.beforeRead = undefined;
    beforeRead?.();
    return clockCase.ms;
  });
  try { await import('../src/anatomy/dev-qualified-fingertip-lens.mjs'); }
  finally { now.mock.restore(); }
});

async function clockPair(t) {
  const c = capture(), a = fixture(), b = fixture();
  const outer = await attach(a, c), sibling = await attach(b, c);
  const firstProof = outer.reveal.proveShader('lens', a.gl), secondProof = sibling.reveal.proveShader('lens', b.gl);
  const calls = [], detect = c.config.broker.detectForVideo;
  c.config.broker.detectForVideo = function (...args) {
    calls.push(args[2].frameId);
    return Reflect.apply(detect, this, args);
  };
  const clock = clockCase = { ms: 1000 };
  t.after(() => { clockCase = undefined; outer.dispose(); sibling.dispose(); });
  return { c, a, b, outer, sibling, firstProof, secondProof, calls, clock };
}

function onDescriptor(packet, property, reenter) {
  return new Proxy(packet, { getOwnPropertyDescriptor(target, key) {
    if (key === property) reenter();
    return Reflect.getOwnPropertyDescriptor(target, key);
  } });
}

for (const { label, entryFloor, caller, elapsed, live, field } of [
  { label: 'overtaken witness reaches 250', entryFloor: 101, caller: 349, elapsed: 1, live: true, field: 'frame' },
  { label: 'overtaken witness reaches 251', entryFloor: 101, caller: 349, elapsed: 2, live: false, field: 'side' },
  { label: 'caller already regressed at entry', entryFloor: 102, caller: 101, elapsed: 2, live: true, field: 'nowMs' },
]) test(`same-stamp clock merge: ${label}`, async t => {
  const { c, a, b, outer, sibling, firstProof, secondProof, clock } = await clockPair(t);
  const old = c.frame(), next = c.frame(2, 101);
  assert.equal(await sibling.fingertipLens.observe(old), true);
  assert.equal(sibling.draw(placements, controls(old, secondProof, { nowMs: entryFloor })), true);
  point(b.canvas.front, 75, 37.5);
  clock.ms += 200;
  const packet = onDescriptor(controls(old, firstProof, { nowMs: caller }), field, () => {
    clock.ms += elapsed;
    assert.equal(sibling.draw(placements, controls(old, secondProof, { nowMs: 350 })), true);
    point(b.canvas.front, 75, 37.5); // The later caller's own witness is exactly 250.
  });
  assert.equal(outer.draw(placements, packet), true);
  assert.deepEqual(a.trace.draws, [[20, 60]]);
  assert.equal(sibling.draw(placements, controls(old, secondProof, { nowMs: 350 })), true);
  assert.deepEqual(b.trace.draws.slice(2), live ? [[75, 37.5]] : [[20, 60]]);
  assert.equal(await sibling.fingertipLens.observe(old), live);
  assert.equal(await sibling.fingertipLens.observe(next), true);
  assert.equal(sibling.draw(placements, controls(next, secondProof, { nowMs: 349 })), true);
  point(b.canvas.front, 20, 60); // A stronger age bound must not rewind caller time.
  assert.equal(await sibling.fingertipLens.observe(next), true);
  assert.equal(sibling.draw(placements, controls(next, secondProof, { nowMs: 350 })), true);
  point(b.canvas.front, 75, 37.5);
});

for (const { label, when, nowMs, nextCalls, nextDraw, rearmMs } of [
  { label: 'live at entry, expires in a descriptor', when: 'manualCenter', nowMs: 500,
    nextCalls: [1], nextDraw: [20, 60], rearmMs: 500 },
  { label: 'live at entry, expires in the first clock read', when: 'clock', nowMs: 200,
    nextCalls: [1, 2], nextDraw: [20, 60], rearmMs: 251 },
  { label: 'already terminal at entry', when: 'before', nowMs: 10000,
    nextCalls: [1, 2], nextDraw: [75, 37.5], rearmMs: 251 },
  { label: 'attachment retires during validation', when: 'side', nowMs: 10000,
    nextCalls: [1, 2], nextDraw: [75, 37.5], rearmMs: 251 },
]) test(`capture floor admission: ${label}`, async t => {
  const { c, a, b, outer, sibling, firstProof, secondProof, calls, clock } = await clockPair(t);
  const old = c.frame(), stale = c.frame(2, 110), edge = c.frame(3, 250);
  assert.equal(await outer.fingertipLens.observe(old), true);
  assert.equal(outer.draw(placements, controls(old, firstProof)), true);
  const underlying = controls(old, firstProof, { nowMs });
  let pending;
  const expire = () => { clock.ms = 1250; pending = sibling.fingertipLens.observe(old); };
  if (when === 'before') { expire(); assert.equal(await pending, false); }
  if (when === 'clock') clock.beforeRead = expire;
  const packet = when === 'manualCenter' ? onDescriptor(underlying, when, expire) : when === 'side'
    ? onDescriptor(underlying, when, () => outer.dispose()) : underlying;
  assert.equal(outer.draw(placements, packet), when !== 'side');
  assert.deepEqual(a.trace.draws, when === 'side' ? [[75, 37.5]] : [[75, 37.5], [20, 60]]);
  if (when !== 'side') {
    assert.ok(pending);
    assert.equal(await pending, false);
    assert.equal(await sibling.fingertipLens.observe(old), false);
    assert.equal(sibling.draw(placements, controls(old, secondProof, { nowMs: 10000, manualCenter: null })), false);
    assert.deepEqual(b.trace.draws, []);
  }
  assert.equal(await sibling.fingertipLens.observe(stale), nextCalls.includes(2));
  assert.deepEqual(calls, nextCalls);
  assert.equal(sibling.draw(placements, controls(stale, secondProof)), true);
  point(b.canvas.front, ...nextDraw);
  assert.equal(await sibling.fingertipLens.observe(edge), true);
  assert.equal(sibling.draw(placements, controls(edge, secondProof, { nowMs: rearmMs })), true);
  point(b.canvas.front, 75, 37.5);
});

test('renderer does not read inherited/accessor hooks; only an own data function can veto', t => {
  let reads = 0, verdict = false, gateCalls = 0;
  const getter = { get beforeQualifiedSubmit() { reads++; throw Error('optional hook must not be read'); } };
  const hook = () => { gateCalls++; return verdict; };
  for (const [label, options] of [
    ['absent', {}],
    ['inherited getter', Object.create(getter)],
    ['own getter', getter],
    ['inherited data', Object.create({ beforeQualifiedSubmit: hook })],
    ['own nonfunction', { beforeQualifiedSubmit: true }],
    ['own function', { beforeQualifiedSubmit: hook }],
  ]) {
    const f = fixture(), { three } = f.options.createThree();
    const render = three.WebGLRenderer.prototype.render;
    three.WebGLRenderer.prototype.render = function (...args) {
      assert.ok(this instanceof three.WebGLRenderer);
      return Reflect.apply(render, this, args);
    };
    const renderer = createAnatomyRenderer(Object.assign(options, { canvas: f.canvas, three }));
    assert.ok(renderer, label);
    t.after(renderer.dispose);
    assert.equal(renderer.setScene({ root: f.mesh }), true);
    assert.equal(renderer.resize(view), true);
    const ignored = new Proxy({}, { get() { throw Error('draw packet read'); } });
    const guarded = label === 'own function';
    assert.equal(renderer.draw(ignored), !guarded, label);
    assert.deepEqual(f.trace.draws, guarded ? [] : ['borrowed'], label);
    if (guarded) {
      verdict = true;
      assert.equal(renderer.draw(ignored), true);
      assert.deepEqual(f.trace.draws, ['borrowed']);
    }
  }
  assert.equal(reads, 0);
  assert.equal(gateCalls, 2);
});

test('absent qualification option preserves ordinary T19 stage and draw', async t => {
  const f = fixture();
  const scene = await attach(f);
  t.after(scene.dispose);
  assert.equal(scene.fingertipLens, undefined);
  assert.equal(scene.reveal.update({ mode: 'whole' }), true);
  assert.equal(scene.draw(placements), true);
  assert.equal(f.canvas.front, 0x70d6ff);
});
