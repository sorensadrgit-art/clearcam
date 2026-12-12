import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { createFitCalibration } from '../src/anatomy/calibration.mjs';
import { AnatomyController } from '../src/anatomy/controller.mjs';
import { createFaceTracker } from '../src/anatomy/face-tracker.mjs';
import { createHandTracker } from '../src/anatomy/hand-tracker.mjs';
import { createObservation } from '../src/anatomy/observation.mjs';
import { computeFrameAngles } from '../src/biomechanics/frame-angles.mjs';
import { exportToCSV, exportToJSON } from '../src/sessions/export-helpers.mjs';
import { cameraTiltFromGravity, correctImageRoll } from '../src/tracking/device-level.mjs';

const importAccesses = [];
const ambient = ['fetch', 'navigator', 'document'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]);
let createQualifiedPlacementSurface;
try {
  for (const [key] of ambient) Object.defineProperty(globalThis, key, { configurable: true, get() {
    importAccesses.push(key);
    return undefined;
  } });
  ({ createQualifiedPlacementSurface } = await import('../src/anatomy/qualified-placement.mjs'));
} finally {
  for (const [key, descriptor] of ambient) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else delete globalThis[key];
  }
}

const TOKEN = 7;
const CONFIG = { enabled: true, mode: 'anatomy', style: 'solid', opacity: 1,
  layers: { skull: true, jaw: true, hands: true } };
const VIEW = { width: 256, height: 192, sourceWidth: 128, sourceHeight: 128, dpr: 1, fit: 'contain', mirrored: false };
const AXES = 'x-right-y-up-z-toward-viewer';
const AUTHORED = `authored-row-major-${AXES}`;
const POSE = [0, -1, 0, 7, 1, 0, 0, -11, 0, 0, 1, 13, 0, 0, 0, 1];
const SKULL = 'fixture-a', JAW = 'fixture-b', LEFT = 'fixture-c', RIGHT = 'fixture-d', UNMAPPED = 'fixture-e';
const MAPPINGS = [
  { layer: 'skull', assetId: SKULL }, { layer: 'jaw', assetId: JAW },
  { layer: 'hands', side: 'left', segmentId: 'ray', assetId: LEFT },
  { layer: 'hands', side: 'right', segmentId: 'ray', assetId: RIGHT },
];
const FIT = { inputConvention: AUTHORED,
  model: { unit: 'm', axes: AXES, pivot: [0.125, 0, 0], spanM: 0.25 },
  anchorIndex: 0, spanIndices: [1, 2] };
const HINGE = { unit: 'm', axes: AXES, pivot: [0.125, 0.0625, 0.03125], maxOpenRadians: Math.PI / 2 };
const rig = side => ({ side, unit: 'm', axes: 'x-along-segment-y-neutral-z-toward-viewer',
  segments: [{ id: 'ray', from: 0, to: 5, pivot: [0.125, 0.0625, 0], spanM: 0.25, supportParent: null }] });
const point = (x, y = 0.5, z = 0) => ({ x, y, z, visibility: 1 });
const FACE = [point(0.375, 0.625), point(0.375), point(0.625)];
const digit = (x, tip) => Array.from({ length: 21 }, (_, i) => point(i === 5 ? tip : x, 0.5, i));
const LEFT_IMAGE = digit(0.25, 0.375);
const RIGHT_IMAGE = digit(0.75, 0.625);

// Header + JSON for a glTF scene with no geometry, nodes, or buffers.
function emptyGlb() {
  const json = new TextEncoder().encode('{"asset":{"version":"2.0"},"scenes":[{}],"scene":0}');
  const length = Math.ceil(json.length / 4) * 4;
  const bytes = new Uint8Array(20 + length).fill(0x20);
  const header = new DataView(bytes.buffer);
  [0x46546c67, 2, bytes.length, length, 0x4e4f534a].forEach((word, i) => header.setUint32(i * 4, word, true));
  bytes.set(json, 20);
  return bytes;
}

function fixture({ onFetch, onRender, onThree } = {}) {
  const calls = { reads: [], decodes: [], draws: [], clears: [], disposed: [], contexts: 0, createThree: 0, front: [],
    buffers: [], colors: [], rendererDisposals: 0 };
  let contextLost = false;
  const listeners = new Map();
  const canvas = {
    getContext() { calls.contexts++; return { isContextLost: () => contextLost, getContextAttributes: () => ({ alpha: true }) }; },
    addEventListener(name, callback) { listeners.set(name, callback); },
    removeEventListener(name) { listeners.delete(name); },
  };
  class Node {
    parent = null;
    children = [];
    visible = true;
    matrix = { set(...values) { this.rows = values; } };
    scale = { setScalar(value) { this.units = value; } };
    position = { set(...values) { this.xyz = values; } };
    add(child) { this.children.push(child); child.parent = this; }
    remove(child) { this.children.splice(this.children.indexOf(child), 1); child.parent = null; }
  }
  class Camera extends Node { updateProjectionMatrix() {} }
  class Render {
    setClearColor(color, alpha) { calls.colors.push([color, alpha]); }
    setSize(width, height) { calls.buffers.push([width, height, 1]); }
    setDrawingBufferSize(width, height, dpr) { calls.buffers.push([width, height, dpr]); }
    render(scene) {
      this.last = scene;
      const placement = scene.children[0];
      calls.draws.push({ center: placement.position.xyz, rows: shown(scene).map(slot => ({
        id: slot.children[0].children[0].id, matrix: slot.matrix.rows, units: slot.children[0].scale.units,
      })) });
      const submitted = ids(calls.draws.at(-1));
      onRender?.();
      calls.front = submitted; // A draw may finish submission after its render hook returns.
    }
    clear() {
      calls.front = [];
      calls.clears.push(shown(this.last).map(slot => slot.children[0].children[0].id));
    }
    dispose() { calls.rendererDisposals++; }
  }
  const shown = scene => scene?.children[0]?.children[0]?.children.filter(slot => slot.visible) ?? [];
  const bytes = emptyGlb();
  const origin = 'http://127.0.0.1:8089'; // URL is only a string key for the in-memory provider.
  const assets = [[SKULL, 'midline'], [JAW, 'midline'], [LEFT, 'left'], [RIGHT, 'right'], [UNMAPPED, 'none']]
    .map(([id, side]) => ({
      id, side, path: `assets/anatomy/fixture/${id}.glb`, bytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'), metersPerUnit: id === LEFT ? 0.001 : 1,
      parent: null, lod: 0,
      source: { url: 'https://fixture.example.test/no-asset', version: 'fixture', assetId: id, path: `${id}.glb` },
      license: { id: 'CC0-1.0', attribution: 'Invented empty fixture', changes: 'None' },
    }));
  const scene = {
    origin, manifest: { version: 1, assets }, reviewedAssets: structuredClone(assets),
    fetch(url, { signal }) {
      const entry = assets.find(row => `${origin}/${row.path}` === url);
      assert.ok(entry, `no external or guessed fixture request: ${url}`);
      calls.reads.push({ id: entry.id, signal });
      const response = () => {
        const result = new Response(bytes);
        Object.defineProperty(result, 'url', { value: url });
        return result;
      };
      return onFetch ? onFetch(response) : response();
    },
    createThree(cancel) {
      calls.createThree++;
      const binding = { three: { REVISION: '160', Object3D: Node, Scene: Node, Group: Node, OrthographicCamera: Camera,
        WebGLRenderer: Render },
      decodeGlb(input, entry) {
        assert.deepEqual(input, bytes);
        calls.decodes.push(entry.id);
        return { root: Object.assign(new Node(), { id: entry.id }), dispose() { calls.disposed.push(entry.id); } };
      } };
      return onThree ? onThree(binding, cancel) : binding;
    },
  };
  return { canvas, scene, calls, listeners,
    loseContext() {
      contextLost = true;
      calls.front = []; // WebGL loses its drawing buffer along with the context.
      let prevented = false;
      listeners.get('webglcontextlost')({ preventDefault() { prevented = true; } });
      return prevented;
    },
    restoreContext() {
      contextLost = false;
      listeners.get('webglcontextrestored')();
    },
  };
}

function observation(source, frameId, image, { quality = 'good', sessionToken = TOKEN, world = null } = {}) {
  const row = createObservation({ source, sessionToken, frameId, timeMs: frameId * 100,
    width: VIEW.sourceWidth, height: VIEW.sourceHeight, quality, landmarks: { image, world } });
  assert.ok(row);
  return row;
}
function bodyAt(frameId, { left = 0.25, right = 0.75, ...opts } = {}) {
  const body = Array(33).fill(null);
  body[15] = point(left);
  body[16] = point(right);
  return observation('body', frameId, body, opts);
}

async function tracker(factory, taskName, result) {
  const provider = { [taskName]: { createFromOptions: () => ({ close() {}, detectForVideo: result }) } };
  const owner = factory({ load: () => ({ module: provider, fileset: {} }) }, { modelAssetBuffer: new Uint8Array([1]) });
  assert.equal(await owner.init(), true);
  return owner;
}

function setup(t, fixtureOptions) {
  const fx = fixture(fixtureOptions);
  let nowMs = 100, surface;
  const poses = new WeakMap(), subjects = new WeakMap();
  const options = {
    config: structuredClone(CONFIG), mappings: MAPPINGS, scene: fx.scene,
    readViewport: () => VIEW, subjectCountFor: body => subjects.get(body),
    head: { fit: FIT, jaw: HINGE, authoredPoseFor: face => poses.get(face) },
    hand: { rigs: { left: rig('left'), right: rig('right') }, handsFor: () => null },
  };
  const controller = new AnatomyController({ clock: () => nowMs, async createRenderer(input) {
    surface = await createQualifiedPlacementSurface(input, options);
    return surface;
  } });
  controller.setConfig(CONFIG);
  t.after(() => controller.dispose());
  return { ...fx, options, controller,
    get surface() { return surface; },
    attach: (sessionToken = TOKEN) => controller.attach({ sessionToken, canvas: fx.canvas, video: {} }),
    face(frameId, pose = { inputConvention: AUTHORED, matrix: POSE, jawOpen: 1 }, image = FACE, sessionToken = TOKEN) {
      const pixelRow = observation('face', frameId, image, { sessionToken });
      poses.set(pixelRow, pose);
      return pixelRow;
    },
    offer(body, rows = [], { subjectCount = 1 } = {}) {
      subjects.set(body, subjectCount);
      nowMs = body.timeMs;
      controller.offerFrame(body);
      for (const row of rows) controller.offerFrame(row);
      controller.render(nowMs);
    },
  };
}

function markers(draw, id, assetPoint, expected) {
  const { center, rows } = draw;
  const row = rows.find(row => row.id === id);
  assert.ok(row, `${id} must be visible`);
  const [x, y, z] = assetPoint.map(value => value * row.units);
  const m = row.matrix;
  assert.deepEqual(m.slice(12), [0, 0, 0, 1]);
  const css = [center[0] + m[0] * x + m[1] * y + m[2] * z + m[3],
    -(center[1] + m[4] * x + m[5] * y + m[6] * z + m[7]), m[8] * x + m[9] * y + m[10] * z + m[11]];
  css.forEach((value, i) => assert.ok(Math.abs(value - expected[i]) < 1e-6, `${id}: ${css} != ${expected}`));
  return row;
}
const ids = draw => draw.rows.map(row => row.id);

async function attachHands(t, h, hands = [[LEFT_IMAGE, 'Left'], [RIGHT_IMAGE, 'Right']]) {
  const owner = await tracker(createHandTracker, 'HandLandmarker', () => ({
    landmarks: hands.map(([image]) => image),
    handedness: hands.map(([, label]) => [{ categoryName: label, score: 1 }]),
  }));
  h.options.hand.handsFor = owner.handsFor;
  t.after(() => owner.close());
  return body => owner.detect({ body, frame: {} }, body.timeMs);
}

test('module evaluation does not touch ambient transport, camera, or DOM', () => {
  assert.deepEqual(importAccesses, []);
});

test('submits only mapped assets, in lease space with authored roll/hinge and separate mirrored L/R links', async t => {
  const h = setup(t);
  let mirrored = false;
  h.options.readViewport = () => ({ ...VIEW, mirrored });
  const detectHands = await attachHands(t, h);
  assert.equal(await h.attach(), true);
  assert.deepEqual(h.calls.reads.map(row => row.id), [SKULL, JAW, LEFT, RIGHT]);
  assert.deepEqual([...h.calls.decodes].sort(), [SKULL, JAW, LEFT, RIGHT]);
  assert.equal(h.calls.draws.length, 0);
  const body = bodyAt(1);
  h.offer(body, [h.face(1), await detectHands(body)]);
  const first = h.calls.draws.at(-1);
  assert.deepEqual(first.center, [128, -96, 0]);
  assert.deepEqual(ids(first), [SKULL, JAW, LEFT, RIGHT]);
  assert.deepEqual(markers(first, SKULL, FIT.model.pivot, [104, 120, 0]).matrix,
    [0, -192, 0, -24, 192, 0, 0, -48, 0, 0, 192, 0, 0, 0, 0, 1]);
  markers(first, JAW, HINGE.pivot, [92, 120, 6]);
  markers(first, JAW, [0.125, 0.1875, 0.03125], [92, 120, 30]);
  assert.equal(markers(first, LEFT, [125, 62.5, 0], [80, 96, 0]).units, 0.001);
  markers(first, LEFT, [375, 62.5, 0], [104, 96, 0]);
  markers(first, RIGHT, [0.125, 0.0625, 0], [176, 96, 0]);
  markers(first, RIGHT, [0.375, 0.0625, 0], [152, 96, 0]);
  mirrored = true;
  const next = bodyAt(2);
  h.offer(next, [h.face(2), await detectHands(next)]);
  const second = h.calls.draws.at(-1);
  assert.deepEqual(ids(second), ids(first), 'display mirror must not swap anatomical asset IDs');
  markers(second, SKULL, FIT.model.pivot, [152, 120, 0]);
  markers(second, SKULL, [0.125, 0.125, 0.125], [176, 120, 24]);
  markers(second, LEFT, [125, 62.5, 0], [176, 96, 0]);
  markers(second, LEFT, [375, 62.5, 0], [152, 96, 0]);
  markers(second, LEFT, [125, 187.5, 125], [176, 84, 12]);
  markers(second, RIGHT, [0.125, 0.0625, 0], [80, 96, 0]);
  assert.equal(h.calls.reads.length, 4, 'evaluation does not request resources');
});

test('disabled, unmapped, unadmitted, mis-sided and duplicate-only activations do no work', async t => {
  const manifest = new URL('../../../tools/kinelab-anatomy-pr0/assets/anatomy/manifest.json', import.meta.url);
  const emptyManifest = JSON.parse(await readFile(manifest, 'utf8'));
  const off = setup(t);
  off.controller.setConfig({ ...CONFIG, enabled: false });
  assert.equal(await off.attach(), false);
  assert.equal(off.surface, undefined, 'the disabled controller never calls the placement factory');
  assert.deepEqual([off.calls.reads.length, off.calls.createThree, off.calls.contexts], [0, 0, 0]);
  let sceneProbes = 0;
  for (const change of [
    o => { o.config.enabled = false; Object.defineProperty(o, 'scene', { get() { sceneProbes++; } }); },
    o => { o.config.layers = {}; },
    o => { o.config.layers = Object.create({ skull: true }); },
    o => { delete o.config.style; },
    o => { o.config.style = 'xray'; },
    o => { o.config.style = 'split'; },
    o => { o.config.style = 'manual-lens'; },
    o => { o.config.opacity = 0.5; },
    o => { o.mappings = []; },
    o => { o.scene.manifest = emptyManifest; o.scene.reviewedAssets = []; },
    o => { o.scene.reviewedAssets.find(row => row.id === SKULL).sha256 = '0'.repeat(64); },
    o => { o.scene.reviewedAssets = o.scene.manifest.assets; },
    o => { o.scene.reviewedAssets[0] = o.scene.manifest.assets[0]; },
    o => { o.scene.reviewedAssets[0].source = o.scene.manifest.assets[0].source; },
    o => { o.scene.reviewedAssets[0].license = o.scene.manifest.assets[0].license; },
    o => { o.mappings = [{ ...MAPPINGS[2], assetId: RIGHT }]; },
    o => { o.mappings = [{ ...MAPPINGS[2], segmentId: 'absent-link' }]; },
    o => { o.mappings = [MAPPINGS[0], { ...MAPPINGS[0], assetId: UNMAPPED }]; },
    o => { o.mappings = [{ layer: 'brain', assetId: 'absent-pack' }]; o.config.layers.brain = true; },
  ]) {
    const h = setup(t);
    change(h.options);
    assert.equal(await h.attach(), false);
    assert.deepEqual([h.calls.reads.length, h.calls.createThree, h.calls.contexts], [0, 0, 0]);
  }
  assert.equal(sceneProbes, 0);
});

test('bytes outside the exact review hash are denied before acquiring Three', async t => {
  const h = setup(t, { async onFetch(good) {
    const response = good();
    const bytes = new Uint8Array(await response.arrayBuffer());
    bytes[bytes.length - 1] ^= 1;
    return Object.defineProperty(new Response(bytes), 'url', { value: response.url });
  } });
  h.options.config.layers = { skull: true };
  assert.equal(await h.attach(), false);
  assert.deepEqual(h.calls.reads.map(row => row.id), [SKULL]);
  assert.deepEqual([h.calls.createThree, h.calls.decodes.length, h.calls.contexts], [0, 0, 0]);
});

test('current authored calibration changes fit without acquiring unselected layers or substituting a reveal style', async t => {
  const h = setup(t);
  const calibration = createFitCalibration();
  assert.equal(calibration.setSource('synthetic-fit-key', TOKEN), true);
  assert.equal(calibration.apply('head', { scale: 1.5, offsetXCssPx: 12, offsetYCssPx: -8 }, calibration.ticket()), true);
  const { scale, offsetXCssPx: offsetX, offsetYCssPx: offsetY } = calibration.snapshot().head;
  h.options.head.fit = { ...FIT, scale, offsetX, offsetY };
  h.options.config.layers = { skull: true };
  assert.equal(await h.attach(), true);
  h.offer(bodyAt(1), [h.face(1)]);
  assert.deepEqual(h.calls.reads.map(row => row.id), [SKULL]);
  const draw = h.calls.draws.at(-1);
  assert.deepEqual(ids(draw), [SKULL]);
  markers(draw, SKULL, FIT.model.pivot, [116, 112, 0]);
  markers(draw, SKULL, [0.25, 0, 0], [116, 76, 0]);
  for (const change of [{ style: 'xray' }, { opacity: 0.5 }]) {
    const before = h.calls.clears.length;
    h.controller.setConfig({ ...CONFIG, ...change });
    h.controller.render(100);
    assert.equal(h.calls.clears.length, before + 1);
    assert.deepEqual(h.calls.clears.at(-1), []);
  }
  assert.equal(h.calls.draws.length, 1);
  assert.equal(h.calls.reads.length, 1);
});

test('opted-in fit updates and resets submitted Head and articulated Hand transforms on the same capture', async t => {
  const h = setup(t);
  h.options.fitCameraKey = 'fixture-camera-a';
  h.options.hand.rigs.left.segments.push({ id: 'next', from: 5, to: 6, pivot: [0.125, 0.0625, 0],
    spanM: 0.25, supportParent: 'ray' });
  h.options.mappings = [...MAPPINGS, { layer: 'hands', side: 'left', segmentId: 'next', assetId: UNMAPPED }];
  for (const rows of [h.scene.manifest.assets, h.scene.reviewedAssets]) rows.at(-1).side = 'left';
  const left = [...LEFT_IMAGE];
  left[6] = point(0.4375);
  const detect = await attachHands(t, h, [[left, 'Left'], [RIGHT_IMAGE, 'Right']]);
  let view = VIEW;
  h.options.readViewport = () => view;
  assert.equal(await h.attach(), true);
  const body = bodyAt(1);
  const face = h.face(1);
  const hand = await detect(body);
  const before = structuredClone([body, face, hand, h.options.config, FIT, h.options.hand.rigs, POSE, HINGE]);
  h.offer(body, [face, hand]);
  const neutral = h.calls.draws.at(-1);
  const fit = h.surface.fit;
  const ticket = fit?.ticket();
  const headUpdate = fit?.apply('head', { scale: 1.5, offsetXCssPx: 12, offsetYCssPx: -8 }, ticket);
  const rawHand = { scale: 0.25, offsetXCssPx: 70, offsetYCssPx: 70 };
  const handUpdate = fit?.apply('hand', rawHand, ticket);
  rawHand.scale = 2;
  h.controller.render(100);
  const fitted = h.calls.draws.at(-1);
  assert.deepEqual(ids(fitted), [SKULL, JAW, LEFT, RIGHT, UNMAPPED]);
  markers(fitted, LEFT, [125, 62.5, 0], [112, 128, 0]);
  markers(fitted, LEFT, [375, 62.5, 0], [124, 128, 0]);
  markers(fitted, UNMAPPED, [0.125, 0.0625, 0], [124, 128, 0]);
  markers(fitted, UNMAPPED, [0.375, 0.0625, 0], [130, 128, 0]);
  markers(fitted, RIGHT, [0.375, 0.0625, 0], [196, 128, 0]);
  markers(fitted, SKULL, FIT.model.pivot, [116, 112, 0]);
  markers(fitted, SKULL, [0.25, 0, 0], [116, 76, 0]);
  markers(fitted, JAW, HINGE.pivot, [98, 112, 9]);
  markers(fitted, JAW, [0.125, 0.1875, 0.03125], [98, 112, 45]);
  assert.deepEqual([headUpdate, handUpdate], [true, true]);
  assert.equal(fit.apply('body', rawHand, ticket), false);

  view = { ...VIEW, fit: 'cover', mirrored: true, dpr: 2 };
  h.controller.render(100);
  const mirrored = h.calls.draws.at(-1);
  assert.deepEqual(ids(mirrored), ids(fitted));
  markers(mirrored, SKULL, FIT.model.pivot, [172, 120, 0]);
  markers(mirrored, LEFT, [125, 62.5, 0], [224, 128, 0]);
  markers(mirrored, LEFT, [375, 62.5, 0], [208, 128, 0]);
  markers(mirrored, UNMAPPED, [0.125, 0.0625, 0], [208, 128, 0]);
  markers(mirrored, RIGHT, [0.375, 0.0625, 0], [112, 128, 0]);

  assert.equal(fit.reset(ticket), true);
  assert.notEqual(fit.ticket(), ticket);
  assert.equal(fit.apply('head', { scale: 2 }, ticket), false);
  assert.equal(fit.reset(ticket), false);
  view = VIEW;
  h.controller.render(100);
  assert.deepEqual(h.calls.draws.at(-1), neutral); // Includes sign of zero in the matrix.
  assert.deepEqual([body, face, hand, h.options.config, FIT, h.options.hand.rigs, POSE, HINGE], before);
  assert.equal(h.calls.reads.length, 5, 'fit and reset never reload an asset');
});

test('nonneutral Head fit clears the independent rolled-pivot case whose 2 CSS px offset rounds away', async t => {
  const h = setup(t);
  const pivot = [0, 2 ** 20, 0];
  h.options.fitCameraKey = 'fixture-camera-a';
  h.options.mappings = [MAPPINGS[0]];
  h.options.head.fit = { ...FIT, model: { ...FIT.model, pivot } };
  assert.equal(await h.attach(), true);
  h.offer(bodyAt(1), [h.face(1, undefined, [point(0.5, 0.625), FACE[1], FACE[2]])]);
  const neutral = h.calls.draws.at(-1);
  const row = markers(neutral, SKULL, pivot, [128, 120, 0]);
  const eyeX = row.matrix[3] + neutral.center[0];
  const product = Math.fround(row.matrix[1] * row.units) * Math.fround(pivot[1] / row.units);
  assert.equal(eyeX, 201326720);
  for (const term of [product, Math.fround(product)]) {
    assert.equal(Math.fround(term + Math.fround(eyeX)), 128);
    assert.equal(Math.fround(term + Math.fround(eyeX + 2)), 128);
  }
  const fit = h.surface.fit;
  assert.equal(fit.apply('head', { offsetXCssPx: 2 }, fit.ticket()), true);
  h.controller.render(100);
  assert.deepEqual(h.calls.front, [], 'inspect the current buffer after clear, not the previous draw');
  assert.equal(h.calls.draws.length, 1, 'no unsafe replacement is submitted');
  assert.equal(fit.reset(fit.ticket()), true);
  h.controller.render(100);
  assert.deepEqual(h.calls.front, [SKULL]);
  assert.deepEqual(h.calls.draws.at(-1), neutral); // Legacy matrix, including signed zero.
});

test('fitted jaw checks its own hinge in asset units without hiding an independently safe Head', async t => {
  const h = setup(t);
  const hinge = [0.5, 0.0625, 0.03125];
  const units = 1e-39;
  h.options.fitCameraKey = 'fixture-camera-a';
  h.options.head.jaw = { ...HINGE, pivot: hinge };
  for (const rows of [h.scene.manifest.assets, h.scene.reviewedAssets]) {
    rows.find(row => row.id === JAW).metersPerUnit = units;
  }
  assert.equal(await h.attach(), true);
  h.offer(bodyAt(1), [h.face(1)]);
  const neutral = h.calls.draws.at(-1);
  assert.deepEqual(h.calls.front, [SKULL, JAW]);
  assert.ok(Number.isFinite(Math.fround(FIT.model.pivot[0] / units)), 'the rigid pivot alone would pass');
  assert.equal(Math.fround(hinge[0] / units), Infinity, 'the articulated asset vertex cannot upload');
  const fit = h.surface.fit;
  assert.equal(fit.apply('head', { offsetXCssPx: 12 }, fit.ticket()), true);
  h.controller.render(100);
  assert.deepEqual(h.calls.front, [SKULL]);
  markers(h.calls.draws.at(-1), SKULL, FIT.model.pivot, [116, 120, 0]);
  assert.equal(fit.reset(fit.ticket()), true);
  h.controller.render(100);
  assert.deepEqual(h.calls.draws.at(-1), neutral);
});

test('ordinary fitted jaw preserves hinge and articulation through asset units, mirror and DPR', async t => {
  const h = setup(t);
  h.options.fitCameraKey = 'fixture-camera-a';
  h.options.readViewport = () => ({ ...VIEW, mirrored: true, dpr: 2 });
  for (const rows of [h.scene.manifest.assets, h.scene.reviewedAssets]) {
    rows.find(row => row.id === JAW).metersPerUnit = 0.001;
  }
  assert.equal(await h.attach(), true);
  const fit = h.surface.fit;
  assert.equal(fit.apply('head', { scale: 1.5, offsetXCssPx: 12, offsetYCssPx: -8 }, fit.ticket()), true);
  h.offer(bodyAt(1), [h.face(1)]);
  const draw = h.calls.draws.at(-1);
  assert.deepEqual(h.calls.front, [SKULL, JAW]);
  markers(draw, SKULL, FIT.model.pivot, [164, 112, 0]);
  markers(draw, JAW, [125, 62.5, 31.25], [182, 112, 9]);
  markers(draw, JAW, [125, 187.5, 31.25], [182, 112, 45]);
});

test('Hand fit clears a link whose otherwise valid neutral pivot loses the fitted offset in Float32', async t => {
  const h = setup(t);
  h.options.fitCameraKey = 'fixture-camera-a';
  const pivot = [2 ** 20, 0.0625, 0];
  h.options.hand.rigs.right.segments[0].pivot = pivot;
  const detect = await attachHands(t, h);
  assert.equal(await h.attach(), true);
  const body = bodyAt(1);
  h.offer(body, [h.face(1), await detect(body)]);
  const neutral = h.calls.draws.at(-1);
  const row = markers(neutral, RIGHT, pivot, [176, 96, 0]);
  assert.equal(Math.fround(row.matrix[3] + neutral.center[0] + 2), Math.fround(row.matrix[3] + neutral.center[0]));
  const fit = h.surface.fit;
  assert.equal(fit.apply('hand', { offsetXCssPx: 2 }, fit.ticket()), true);
  h.controller.render(100);
  assert.deepEqual(h.calls.front, [SKULL, JAW, LEFT]);
  assert.equal(fit.reset(fit.ticket()), true);
  h.controller.render(100);
  assert.deepEqual(h.calls.draws.at(-1), neutral);
});

test('neutral opt-in submits the exact default bytes, including a legacy authored head fit', async t => {
  const draws = [];
  for (const key of [undefined, 'fixture-camera-a']) {
    const h = setup(t);
    h.options.fitCameraKey = key;
    h.options.head.fit = { ...FIT, scale: 0.75, offsetX: -7, offsetY: 3 };
    assert.equal(await h.attach(), true);
    h.offer(bodyAt(1), [h.face(1)]);
    assert.equal(Boolean(h.surface.fit), key !== undefined);
    draws.push(h.calls.draws.at(-1));
  }
  assert.deepEqual(draws[0], draws[1]);
});

test('fit updates do not change same-frame gravity correction, computed measurements or export bytes', async t => {
  const h = setup(t);
  h.options.fitCameraKey = 'fixture-camera-a';
  assert.equal(await h.attach(), true);
  const image = bodyAt(1).landmarks.image.slice();
  image[11] = point(0.4, 0.25);
  image[13] = point(0.4, 0.5);
  const body = observation('body', 1, image);
  const gravity = Object.freeze({ x: 2, y: 9, z: 1 });
  function stock() {
    const tilt = cameraTiltFromGravity(gravity);
    const landmarks = correctImageRoll(body.landmarks.image, tilt.rollDeg, body.width, body.height);
    const measures = computeFrameAngles({ landmarks, width: body.width, height: body.height, mode: '2d' });
    const session = { frames: [{ timeMs: body.timeMs, ...measures, landmarks }] };
    return { tilt, landmarks, measures, json: exportToJSON(session), csv: exportToCSV(session) };
  }
  const before = stock();
  assert.notEqual(before.tilt.rollDeg, 0);
  assert.equal(before.measures.sources.leftElbow, '2d');
  assert.ok(Math.abs(before.measures.angles.leftElbow - 90) < 1e-6);
  assert.notDeepEqual(before.landmarks, body.landmarks.image);
  const fit = h.surface.fit;
  fit?.apply('head', { scale: 2, offsetYCssPx: -32 }, fit.ticket());
  h.offer(body, [h.face(1)]);
  markers(h.calls.draws.at(-1), SKULL, [0.25, 0, 0], [104, 40, 0]);
  assert.deepEqual(stock(), before);
  assert.equal(fit.reset(fit.ticket()), true);
  h.controller.render(100);
  assert.deepEqual(stock(), before);
});

test('fit edits are not accepted from inside a draw or across normalization-time retirement', async t => {
  const h = setup(t);
  h.options.fitCameraKey = 'fixture-camera-a';
  let nested;
  h.options.readViewport = () => {
    nested = h.surface.fit?.reset(h.surface.fit.ticket());
    return VIEW;
  };
  assert.equal(await h.attach(), true);
  h.offer(bodyAt(1), [h.face(1)]);
  assert.equal(nested, false);
  const fit = h.surface.fit;
  const ticket = fit.ticket();
  let retired = 0;
  const raw = new Proxy({ scale: 2 }, { getPrototypeOf(target) {
    retired++;
    h.controller.reset(TOKEN + 1);
    return Reflect.getPrototypeOf(target);
  } });
  assert.equal(fit.apply('head', raw, ticket), false);
  assert.equal(retired, 1);
  assert.equal(fit.ticket(), null);
  assert.deepEqual(h.calls.front, []);
});

test('fit capability and rendered evidence retire across same-camera restart, physical flip and return', async t => {
  const h = setup(t);
  for (const [step, cameraKey] of ['fixture-camera-a', 'fixture-camera-a', 'fixture-camera-b', 'fixture-camera-a'].entries()) {
    const generation = TOKEN + step;
    const frame = step + 1;
    const prior = h.surface;
    const ticket = prior?.fit?.ticket();
    h.controller.reset(generation);
    h.options.fitCameraKey = cameraKey;
    assert.equal(await h.attach(generation), true);
    const fit = h.surface.fit;
    if (prior) {
      const stale = bodyAt(frame, { sessionToken: generation - 1 });
      const staleFace = h.face(frame, undefined, FACE, generation - 1);
      const callsBefore = h.calls.draws.length;
      assert.equal(prior.fit.ticket(), null);
      assert.equal(prior.fit.apply('head', { scale: 2 }, ticket), false);
      assert.equal(fit.apply('head', { scale: 2 }, ticket), false);
      assert.equal(fit.reset(ticket), false);
      assert.equal(prior.draw({ config: CONFIG, nowMs: stale.timeMs, observations: [stale, staleFace] }), false);
      h.offer(stale, [staleFace]);
      assert.equal(h.calls.draws.length, callsBefore);
      assert.deepEqual(h.calls.front, []);
    }
    h.offer(bodyAt(frame, { sessionToken: generation }), [h.face(frame, undefined, FACE, generation)]);
    markers(h.calls.draws.at(-1), SKULL, FIT.model.pivot, [104, 120, 0]);
    fit?.apply('head', { offsetXCssPx: 19 }, fit.ticket());
    h.controller.render(frame * 100);
    markers(h.calls.draws.at(-1), SKULL, FIT.model.pivot, [123, 120, 0]);
  }
});

test('active fit cannot keep or resurrect old slots after evidence loss, a failed viewport or WebGL loss', async t => {
  const h = setup(t);
  h.options.fitCameraKey = 'fixture-camera-a';
  let view = VIEW;
  h.options.readViewport = () => view;
  assert.equal(await h.attach(), true);
  const fit = h.surface.fit;
  const ticket = fit?.ticket();
  fit?.apply('head', { offsetXCssPx: 19 }, ticket);
  h.offer(bodyAt(1), [h.face(1)]);
  markers(h.calls.draws.at(-1), SKULL, FIT.model.pivot, [123, 120, 0]);
  h.offer(bodyAt(2), [observation('face', 2, null, { quality: 'lost' })]);
  assert.deepEqual(h.calls.front, []);
  view = { ...VIEW, sourceWidth: 64 };
  h.offer(bodyAt(3), [h.face(3)]);
  assert.deepEqual(h.calls.front, []);
  view = VIEW;
  h.offer(bodyAt(4), [h.face(4)]);
  assert.deepEqual(h.calls.front, [SKULL, JAW]);
  assert.equal(h.loseContext(), true);
  assert.deepEqual(h.calls.front, []);
  assert.equal(fit.apply('head', { scale: 2 }, ticket), false);
  h.offer(bodyAt(5), [observation('face', 5, null, { quality: 'lost' })]);
  h.restoreContext();
  h.controller.render(500);
  assert.deepEqual(h.calls.front, []);
});

test('independent rigid head layers share the authored head frame without acquiring a new layer on a tick', async t => {
  const h = setup(t);
  const layers = { eyes: true, brain: true, facialMuscles: false };
  h.options.config.layers = layers;
  h.options.mappings = [{ layer: 'eyes', assetId: UNMAPPED }, { layer: 'brain', assetId: JAW },
    { layer: 'facialMuscles', assetId: SKULL }];
  h.controller.setConfig({ ...CONFIG, layers });
  assert.equal(await h.attach(), true);
  h.offer(bodyAt(1), [h.face(1)]);
  assert.deepEqual(h.calls.reads.map(row => row.id), [UNMAPPED, JAW]);
  const draw = h.calls.draws.at(-1);
  assert.deepEqual(ids(draw), [UNMAPPED, JAW]);
  assert.deepEqual(draw.rows[0].matrix, draw.rows[1].matrix, 'eyes follow only the rigid head, not the jaw');
  h.controller.setConfig({ ...CONFIG, layers: { eyes: false, brain: true, facialMuscles: true } });
  h.offer(bodyAt(2), [h.face(2)]);
  assert.deepEqual(h.calls.front, [JAW]);
  assert.equal(h.calls.reads.length, 2);
});

test('an unmapped, missing or mis-sided row does not suppress an independently valid row', async t => {
  const h = setup(t);
  h.options.mappings = [MAPPINGS[2], { layer: 'skull', assetId: 'absent-pack' }, { ...MAPPINGS[3], assetId: UNMAPPED }];
  const detect = await attachHands(t, h);
  assert.equal(await h.attach(), true);
  const body = bodyAt(1);
  h.offer(body, [h.face(1), await detect(body)]);
  assert.deepEqual(h.calls.reads.map(row => row.id), [LEFT]);
  assert.deepEqual(ids(h.calls.draws.at(-1)), [LEFT]);
  h.controller.setConfig({ ...CONFIG, layers: { ...CONFIG.layers, hands: false } });
  h.controller.render(body.timeMs);
  assert.equal(h.calls.draws.length, 1);
  assert.deepEqual(h.calls.clears.at(-1), []);
});

test('degenerate and left/right ambiguous evidence clears only the affected rows', async t => {
  const h = setup(t);
  const hands = [[LEFT_IMAGE, 'Left'], [RIGHT_IMAGE, 'Right']];
  const detect = await attachHands(t, h, hands);
  const fullBatch = h.options.hand.handsFor;
  let prune = false;
  h.options.hand.handsFor = carrier => prune ? fullBatch(carrier)?.slice(0, 1) : fullBatch(carrier);
  assert.equal(await h.attach(), true);
  const first = bodyAt(1);
  h.offer(first, [h.face(1), await detect(first)]);
  assert.deepEqual(ids(h.calls.draws.at(-1)), [SKULL, JAW, LEFT, RIGHT]);
  hands[0][0] = digit(0.25, 0.25); // zero-length left segment, but association stays valid
  const second = bodyAt(2);
  const collapsed = { inputConvention: AUTHORED, matrix: POSE.map((value, i) => i === 1 ? 0 : value), jawOpen: 1 };
  h.offer(second, [h.face(2, collapsed), await detect(second)]);
  assert.deepEqual(ids(h.calls.draws.at(-1)), [RIGHT]);
  hands[1][0] = digit(0.275, 0.4); // two high-confidence candidates at the left wrist
  hands[0][0] = LEFT_IMAGE;
  const third = bodyAt(3);
  h.offer(third, [h.face(3), await detect(third)]);
  assert.deepEqual(ids(h.calls.draws.at(-1)), [SKULL, JAW]);
  prune = true;
  const fourth = bodyAt(4);
  h.offer(fourth, [h.face(4), await detect(fourth)]);
  assert.deepEqual(h.calls.front, [SKULL, JAW], 'a partial lookup of a two-hand carrier cannot manufacture a winner');
});

test('an otherwise finite head transform is hidden if composed asset units collapse in Float32', async t => {
  const h = setup(t);
  h.options.head.fit = { ...FIT, model: { ...FIT.model, spanM: 1e21 } };
  for (const rows of [h.options.scene.manifest.assets, h.options.scene.reviewedAssets]) {
    rows.find(row => row.id === SKULL).metersPerUnit = 1e-20;
  }
  assert.equal(await h.attach(), true);
  h.offer(bodyAt(1), [h.face(1)]);
  assert.deepEqual(ids(h.calls.draws.at(-1)), [JAW]);
});

test('the composed renderer caps DPR and clears an over-budget viewport', async t => {
  const h = setup(t);
  let view = { ...VIEW, width: 2048, dpr: 3 };
  h.options.readViewport = () => view;
  assert.equal(await h.attach(), true);
  h.offer(bodyAt(1), [h.face(1)]);
  assert.deepEqual(h.calls.buffers, [[2048, 192, 2]]);
  assert.deepEqual(h.calls.colors, [[0, 0]], 'the owned scene clears transparent');
  assert.deepEqual(h.calls.front, [SKULL, JAW]);
  view = { ...view, width: 2049 };
  h.offer(bodyAt(2), [h.face(2)]);
  assert.deepEqual(h.calls.front, []);
  assert.equal(h.calls.draws.length, 1);
  assert.equal(h.calls.buffers.length, 1);
});

test('context loss suppresses submission and restore does not replay lost evidence', async t => {
  const h = setup(t);
  assert.equal(await h.attach(), true);
  h.offer(bodyAt(1), [h.face(1)]);
  assert.deepEqual(h.calls.front, [SKULL, JAW]);
  assert.equal(h.loseContext(), true);
  h.offer(bodyAt(2), [h.face(2)]);
  h.offer(bodyAt(3), [observation('face', 3, null, { quality: 'lost' })]);
  h.restoreContext();
  h.controller.render(300);
  assert.deepEqual(h.calls.front, []);
  assert.equal(h.calls.draws.length, 1);
  h.offer(bodyAt(4), [h.face(4)]);
  assert.deepEqual(h.calls.front, [SKULL, JAW]);
  assert.equal(h.calls.draws.length, 2);
  assert.deepEqual(h.calls.colors, [[0, 0], [0, 0]], 'restore reasserts transparent clear');
  assert.equal(h.calls.contexts, 1);
});

test('missing, stale, lost, cross-session, mismatched viewport and nonunique-body evidence never reuse a row', async t => {
  const h = setup(t);
  let view = VIEW;
  h.options.readViewport = () => view;
  const hands = [[LEFT_IMAGE, 'Left']];
  const detect = await attachHands(t, h, hands);
  assert.equal(await h.attach(), true);
  const a = bodyAt(1);
  const firstHand = await detect(a);
  h.offer(a, [h.face(1), firstHand]);
  assert.equal(h.calls.draws.length, 1);
  h.offer(bodyAt(2), [observation('face', 2, FACE, { sessionToken: 6 }), firstHand]);
  assert.deepEqual(h.calls.clears.at(-1), []);
  const b = bodyAt(3);
  h.offer(b, [h.face(3), await detect(b)]);
  h.controller.render(b.timeMs + 251);
  assert.equal(h.calls.draws.length, 2);
  assert.deepEqual(h.calls.clears.at(-1), []);
  const c = bodyAt(4);
  hands.length = 0; // Hand tracker emits a fresh loss carrier; the controller filters it from draw packets.
  h.offer(c, [observation('face', 4, null, { quality: 'lost' }), await detect(c)]);
  assert.deepEqual(h.calls.clears.at(-1), []);
  const d = bodyAt(5);
  h.offer(d, [h.face(5)], { subjectCount: 2 });
  assert.equal(h.calls.draws.length, 2);
  view = { ...VIEW, sourceWidth: 64 };
  h.offer(bodyAt(6), [h.face(6)]);
  assert.equal(h.calls.draws.length, 2);
});

test('the raw T12 pose and detector-world rows have no authorized world-to-lease conversion', async t => {
  const h = setup(t);
  const owner = await tracker(createFaceTracker, 'FaceLandmarker', () => ({
    faceLandmarks: [[...FACE, ...Array(475).fill(point(0.5))]],
    facialTransformationMatrixes: [{ rows: 4, columns: 4, data: POSE }],
    faceBlendshapes: [{ categories: [{ categoryName: 'jawOpen', score: 1 }] }],
  }));
  t.after(() => owner.close());
  h.options.head.authoredPoseFor = owner.poseFor; // Even a numerically rigid SDK-shaped pose provides no convention.
  h.options.hand.handsFor = carrier => [Object.freeze({ observation: carrier, handedness: 'left', score: 1 })];
  assert.equal(await h.attach(), true);
  const body = bodyAt(1);
  const rawFace = await owner.detect({ body, frame: {} }, body.timeMs);
  assert.deepEqual(owner.poseFor(rawFace), { matrix: POSE, jawOpen: 1 });
  const worldCannotRescueImage = observation('hand', 1, digit(0.25, 0.25), { world: LEFT_IMAGE });
  h.offer(body, [rawFace, worldCannotRescueImage]);
  assert.equal(h.calls.draws.length, 0);
  assert.equal(h.calls.clears.length, 1);
});

test('rejected async evidence cannot draw or leak an unhandled rejection', async t => {
  const h = setup(t);
  h.options.head.authoredPoseFor = async () => { throw new Error('fixture async provider is outside the contract'); };
  const detect = await attachHands(t, h);
  assert.equal(await h.attach(), true);
  const body = bodyAt(1);
  h.offer(body, [h.face(1), await detect(body)]);
  await setImmediate();
  assert.deepEqual(ids(h.calls.draws.at(-1)), [LEFT, RIGHT]);
});

test('withdrawal during activation aborts reads and an old controller surface cannot draw after retirement', async t => {
  let begin, supply;
  const started = new Promise(resolve => { begin = resolve; });
  const pending = new Promise(resolve => { supply = resolve; });
  const blocked = setup(t, { onFetch(response) { begin(response); return pending; } });
  const attach = blocked.attach();
  const response = await started;
  blocked.controller.reset(TOKEN + 1);
  assert.equal(await attach, false);
  supply(response());
  await setImmediate();
  assert.ok(blocked.calls.reads.length > 0 && blocked.calls.reads.every(row => row.signal.aborted));
  assert.deepEqual([blocked.calls.createThree, blocked.calls.contexts, blocked.calls.draws.length], [0, 0, 0]);

  const ready = setup(t);
  assert.equal(await ready.attach(), true);
  ready.offer(bodyAt(1), [ready.face(1)]);
  assert.equal(ready.calls.draws.length, 1);
  ready.options.head.authoredPoseFor = () => assert.fail('activation binds the evidence provider');
  ready.controller.setConfig({ ...CONFIG, mode: 'study' });
  assert.deepEqual(ready.calls.disposed.sort(), [SKULL, JAW, LEFT, RIGHT]);
  assert.equal(ready.listeners.size, 0);
  assert.equal(ready.surface.draw({ nowMs: 100, observations: [bodyAt(1), ready.face(1)], config: CONFIG }), false);
  assert.equal(ready.calls.draws.length, 1);
});

test('withdrawal from an evidence hook cannot publish the already computed placement', async t => {
  const h = setup(t);
  const getPose = h.options.head.authoredPoseFor;
  let reads = 0;
  h.options.head.authoredPoseFor = face => {
    reads++;
    h.controller.reset(TOKEN + 1);
    return getPose(face);
  };
  assert.equal(await h.attach(), true);
  h.offer(bodyAt(1), [h.face(1)]);
  assert.equal(reads, 1);
  assert.equal(h.calls.draws.length, 0);
  assert.equal(h.calls.disposed.length, 4);
});

test('controller withdrawal inside a render submission clears that submission before disposing', async t => {
  const h = setup(t, { onRender() { h.controller.reset(TOKEN + 1); } });
  assert.equal(await h.attach(), true);
  h.offer(bodyAt(1), [h.face(1)]);
  assert.equal(h.calls.draws.length, 1);
  assert.deepEqual(h.calls.front, []);
  assert.deepEqual(h.calls.disposed.sort(), [SKULL, JAW, LEFT, RIGHT]);
  assert.equal(h.listeners.size, 0);
});

test('binding ownership preserves the original stateful decoder and disposes once after the packs', async t => {
  const state = new WeakMap(), released = [];
  const h = setup(t, { onThree(binding) {
    state.set(binding, []);
    const decode = binding.decodeGlb;
    binding.decodeGlb = function (bytes, entry) {
      state.get(this).push(entry.id);
      return Reflect.apply(decode, this, [bytes, entry]);
    };
    binding.dispose = function () {
      released.push({ original: this === binding, decoded: state.get(this)?.slice().sort(),
        packs: [...h.calls.disposed].sort(), renderer: h.calls.rendererDisposals });
    };
    return binding;
  } });
  assert.equal(await h.attach(), true);
  h.offer(bodyAt(1), [h.face(1)]);
  assert.deepEqual(h.calls.front, [SKULL, JAW]);
  h.controller.reset(TOKEN + 1);
  h.surface.dispose();
  await setImmediate();
  assert.deepEqual(h.calls.front, []);
  assert.equal(h.listeners.size, 0);
  assert.deepEqual(released, [{ original: true, decoded: [SKULL, JAW, LEFT, RIGHT],
    packs: [SKULL, JAW, LEFT, RIGHT], renderer: 1 }]);
});

test('binding ownership accepts a native own-undefined constructor without reading public then', async t => {
  let probes = 0;
  const released = [];
  const h = setup(t, { onThree(binding) {
    binding.dispose = function () { released.push(this === binding); };
    return Object.defineProperties(Promise.resolve(binding), {
      constructor: { value: undefined },
      then: { get() { probes++; throw new Error('do not read public then on a native Promise'); } },
    });
  } });
  const accepted = await h.attach();
  h.controller.dispose();
  await setImmediate();
  assert.deepEqual({ accepted, probes, released, decodes: h.calls.decodes.length },
    { accepted: true, probes: 0, released: [true], decodes: 4 });
});

for (const shape of ['throwing accessor', 'inherited callable', 'counterfeit native']) {
  test(`binding ownership rejects a direct ${shape} then without observing it`, async t => {
    let probes = 0;
    const released = [];
    const h = setup(t, { onThree(binding) {
      const substitute = { ...binding };
      binding.dispose = function () { released.push(this === binding); };
      if (shape === 'inherited callable') {
        Object.setPrototypeOf(binding, { then(resolve) { probes++; resolve(substitute); } });
      } else {
        if (shape === 'counterfeit native') {
          Object.setPrototypeOf(binding, Promise.prototype);
          Object.defineProperty(binding, 'constructor', { value: undefined });
        }
        Object.defineProperty(binding, 'then', { get() { probes++; throw new Error('raw binding then'); } });
      }
      return binding;
    } });
    const accepted = await h.attach();
    h.controller.dispose();
    await setImmediate();
    assert.deepEqual({ accepted, probes, released, decodes: h.calls.decodes.length, contexts: h.calls.contexts },
      { accepted: false, probes: 0, released: [true], decodes: 0, contexts: 0 });
  });
}

for (const outcome of ['fulfills', 'rejects']) {
  test(`binding ownership settles withdrawal before the provider ${outcome}`, { timeout: 3000 }, async t => {
    const started = Promise.withResolvers(), pending = Promise.withResolvers();
    const released = [];
    const h = setup(t, { onThree(binding, cancel) {
      binding.dispose = function () { released.push(this === binding); };
      started.resolve({ binding, cancel });
      return Object.defineProperty(pending.promise, 'constructor', { value: undefined });
    } });
    const attachment = h.attach();
    const { binding, cancel } = await started.promise;
    assert.equal(cancel.aborted, false);
    h.controller.reset(TOKEN + 1);
    assert.equal(await attachment, false);
    await setImmediate();
    const settledWithoutProvider = h.surface === null;
    assert.equal(cancel.aborted, true);
    if (outcome === 'fulfills') pending.resolve(binding);
    else pending.reject(new Error('late provider rejection'));
    await setImmediate();
    assert.deepEqual({ settledWithoutProvider, released, decodes: h.calls.decodes.length, contexts: h.calls.contexts },
      { settledWithoutProvider: true, released: outcome === 'fulfills' ? [true] : [], decodes: 0, contexts: 0 });
  });
}

test('binding ownership drains a late pack and its asynchronous disposer before releasing Three', { timeout: 3000 }, async t => {
  const first = Promise.withResolvers(), late = Promise.withResolvers();
  const decodePending = Promise.withResolvers(), closePending = Promise.withResolvers();
  const releases = [];
  const h = setup(t, { onThree(binding) {
    const decode = binding.decodeGlb;
    binding.decodeGlb = function (bytes, entry) {
      const asset = Reflect.apply(decode, this, [bytes, entry]);
      if (entry.id === SKULL) { first.resolve(); return asset; }
      const close = asset.dispose;
      asset.dispose = function () { Reflect.apply(close, this, []); return closePending.promise; };
      late.resolve(asset);
      return decodePending.promise;
    };
    binding.dispose = function () { releases.push(this === binding); };
    return binding;
  } });
  h.options.config.layers = { skull: true, jaw: true };
  const attaching = h.attach();
  const [, lateAsset] = await Promise.all([first.promise, late.promise]);
  await setImmediate();
  h.controller.reset(TOKEN + 1);
  assert.equal(await attaching, false);
  await setImmediate();
  assert.equal(h.surface, null, 'adapter settlement does not wait for the borrowed GLB decode');
  assert.deepEqual(h.calls.disposed, [SKULL]);
  assert.deepEqual(releases, []);
  decodePending.resolve(lateAsset);
  await setImmediate();
  assert.deepEqual(h.calls.disposed, [SKULL, JAW]);
  assert.deepEqual(releases, [], 'the async late disposer still borrows the binding');
  closePending.resolve();
  await setImmediate();
  assert.deepEqual(releases, [true]);
  assert.equal(h.calls.contexts, 0);
});

test('binding ownership leaves malformed raw decoder results to the qualified loader', async t => {
  let probes = 0;
  const releases = [];
  const h = setup(t, { onThree(binding) {
    const decode = binding.decodeGlb;
    binding.decodeGlb = function (bytes, entry) {
      return Object.defineProperty(Reflect.apply(decode, this, [bytes, entry]), 'then', {
        get() { probes++; throw new Error('raw decoder result then'); },
      });
    };
    binding.dispose = function () { releases.push(this === binding); };
    return binding;
  } });
  h.options.config.layers = { skull: true };
  assert.equal(await h.attach(), false);
  await setImmediate();
  assert.deepEqual({ probes, packs: h.calls.disposed, releases, contexts: h.calls.contexts },
    { probes: 0, packs: [SKULL], releases: [true], contexts: 0 });
});

test('binding ownership uses the same review metadata for mapping, decoding and scaling', async t => {
  const pins = [];
  const h = setup(t, { onThree(binding) {
    const decode = binding.decodeGlb;
    binding.decodeGlb = function (bytes, entry) {
      pins.push([entry.id, entry.side, entry.metersPerUnit]);
      return Reflect.apply(decode, this, [bytes, entry]);
    };
    return binding;
  } });
  h.options.mappings = [MAPPINGS[2]];
  for (const inventory of [h.scene.manifest.assets, h.scene.reviewedAssets]) {
    const index = inventory.findIndex(row => row.id === LEFT);
    const read = new Set();
    inventory[index] = new Proxy(inventory[index], { getOwnPropertyDescriptor(target, key) {
      const row = Reflect.getOwnPropertyDescriptor(target, key);
      if (key !== 'side' && key !== 'metersPerUnit') return row;
      if (read.has(key)) return { ...row, value: key === 'side' ? 'right' : 1 };
      read.add(key);
      return row;
    } });
  }
  const detect = await attachHands(t, h, [[LEFT_IMAGE, 'Left']]);
  assert.equal(await h.attach(), true);
  const body = bodyAt(1);
  h.offer(body, [await detect(body)]);
  assert.deepEqual(pins, [[LEFT, 'left', 0.001]]);
  assert.deepEqual(h.calls.front, [LEFT]);
  assert.equal(markers(h.calls.draws.at(-1), LEFT, [375, 62.5, 0], [104, 96, 0]).units, 0.001);
});
