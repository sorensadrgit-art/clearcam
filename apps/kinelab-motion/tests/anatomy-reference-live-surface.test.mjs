import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { createObservation } from '../src/anatomy/observation.mjs';
import { createReferenceEvidence, createReferenceRetarget, REFERENCE_ORIENTATION } from '../src/anatomy/reference-retarget.mjs';
import { createReferenceLiveSurface } from '../src/anatomy/reference-live-surface.mjs';

const binding = { assetId: 'left-radius', segmentId: 'left-forearm', side: 'left', kind: 'bone', unit: 'm',
  proximal: [0, 0, 0], distal: [.3, 0, 0], up: [0, 1, 0], orientation: REFERENCE_ORIENTATION };
const config = Object.freeze({ enabled: true, mode: 'anatomy', style: 'solid', opacity: 1 });
function frame(frameId, timeMs, overrides = {}) {
  const image = Array(33).fill(null);
  for (const [i, x, y] of [[11, .2, .2], [13, .3, .4], [15, .6, .4]]) image[i] = { x, y, z: 0, visibility: .95 };
  return createObservation({ sessionToken: 7, frameId, timeMs, width: 640, height: 480,
    source: 'body', quality: 'good', landmarks: { image, world: null }, ...overrides });
}
function cancellationOwner() {
  const callbacks = new Set();
  let aborted = false;
  return {
    cancellation: Object.freeze({ get aborted() { return aborted; }, onAbort(fn) { callbacks.add(fn); return () => callbacks.delete(fn); } }),
    abort() { aborted = true; for (const fn of [...callbacks]) fn(); callbacks.clear(); },
    get listeners() { return callbacks.size; },
  };
}
function harness({ createScene, cost = 0 } = {}) {
  let time = 0, draws = 0, clears = 0, disposes = 0, loads = 0;
  const cancel = cancellationOwner(), views = [], tiers = [], errors = [], hooks = {};
  const events = new Map();
  const options = { referenceEnabled: true, quality: 'auto', mirrored: false };
  const states = Array(33).fill('observed');
  const scene = {
    status: 'ready',
    resize(view) { views.push(view); hooks.resize?.(); return true; },
    draw(placements) { draws++; time += cost; hooks.draw?.(); return placements.length > 0; },
    clear() { clears++; return true; },
    dispose() { disposes++; },
  };
  const video = { clientWidth: 640, clientHeight: 480, videoWidth: 640, videoHeight: 480,
    addEventListener(name, fn) { events.set(name, fn); }, removeEventListener(name) { events.delete(name); } };
  const canvas = { ownerDocument: { defaultView: { devicePixelRatio: 2 } } };
  const input = { enabled: true, canvas, video, sessionToken: 7, cancellation: cancel.cancellation,
    retarget: createReferenceRetarget({ bindings: [binding] }),
    readEvidence(pose) { return createReferenceEvidence({ sessionToken: pose.sessionToken, frameId: pose.frameId, timeMs: pose.timeMs, states }); },
    readOptions: () => options, clock: () => time,
    createScene(args) { loads++; assert.deepEqual(args.assetIds, ['left-radius']); return createScene ? createScene(args, scene) : scene; },
    onBudgetTier: tier => tiers.push(tier), onError: error => errors.push(error),
  };
  return { input, scene, options, states, video, cancel, hooks, events, views, tiers, errors,
    get counts() { return { draws, clears, disposes, loads }; },
    packet(id, nowMs, labels = { leftElbow: '90°' }) { return { config, nowMs, observations: [frame(id, nowMs)], measuredLabels: labels }; },
  };
}

test('explicit opt-in and authored retargeting are required before any scene or network work', async () => {
  const h = harness();
  for (const changes of [{ enabled: false }, { enabled: undefined }, { retarget: null }, { readEvidence: undefined }]) {
    assert.equal(await createReferenceLiveSurface({ ...h.input, ...changes }), null);
  }
  assert.equal(h.counts.loads, 0);
});

test('surface uses the owner tick, enforces cadence and clears numeric labels when absent', async () => {
  const h = harness(), surface = await createReferenceLiveSurface(h.input);
  assert.equal(surface.draw(h.packet(1, 100)), true);
  assert.equal(surface.labels[0].text, 'L elbow 90°');
  assert.equal(h.views[0].dpr, 1.5);
  assert.equal(Object.hasOwn(h.views[0], 'follow'), false);
  assert.equal(surface.draw(h.packet(2, 120, null)), true);
  assert.deepEqual(surface.labels, []);
  assert.equal(h.counts.draws, 1);
  assert.equal(surface.draw(h.packet(3, 200)), true);
  assert.equal(h.counts.draws, 2);
  surface.dispose();
  assert.equal(h.counts.disposes, 1);
  assert.equal(h.events.size, 0);
  assert.equal(h.cancel.listeners, 0);
});

test('held or missing evidence hides prior pixels immediately, even before the next budget slot', async () => {
  const h = harness(), surface = await createReferenceLiveSurface(h.input);
  assert.equal(surface.draw(h.packet(1, 100)), true);
  h.states[11] = 'held';
  assert.equal(surface.draw(h.packet(2, 110)), false);
  assert.deepEqual(surface.labels, []);
  assert.equal(h.counts.draws, 1);
  assert.ok(h.counts.clears >= 1);
  surface.dispose();
});

test('stale observations, duplicate source rows and mismatched source dimensions fail closed', async () => {
  const h = harness(), surface = await createReferenceLiveSurface(h.input);
  assert.equal(surface.draw(h.packet(1, 100)), true);
  assert.equal(surface.draw({ ...h.packet(2, 120), observations: [frame(2, 120), frame(3, 120)] }), false);
  assert.equal(surface.draw({ ...h.packet(2, 120), nowMs: 400 }), false);
  h.video.videoWidth = 1280;
  assert.equal(surface.draw(h.packet(3, 410)), false);
  assert.equal(h.counts.draws, 1);
  surface.dispose();
});

test('the optional layer downgrades then suspends after repeated expensive paints', async () => {
  const h = harness({ cost: 20 }), surface = await createReferenceLiveSurface(h.input);
  for (const [i, time] of [100, 200, 300, 500, 700, 900].entries()) surface.draw(h.packet(i + 1, time));
  assert.equal(surface.budgetTier, 'suspended');
  assert.deepEqual(h.tiers.slice(0, 3), ['standard', 'low', 'suspended']);
  assert.equal(h.views.at(-1).dpr, 1);
  assert.equal(surface.draw(h.packet(7, 1100)), false);
  assert.equal(h.counts.draws, 6);
  assert.deepEqual(surface.labels, []);
  surface.dispose();
});

test('viewport changes withdraw misaligned pixels instead of bypassing budget', async () => {
  const h = harness(), surface = await createReferenceLiveSurface(h.input);
  assert.equal(surface.draw(h.packet(1, 100)), true);
  h.video.clientWidth = 320;
  assert.equal(surface.draw(h.packet(2, 120)), false);
  assert.equal(h.counts.draws, 1);
  assert.equal(surface.draw(h.packet(3, 200)), true);
  assert.equal(h.views.at(-1).width, 320);
  surface.dispose();
});

test('camera resize retires the old frame; new input is required after source change', async () => {
  const h = harness(), surface = await createReferenceLiveSurface(h.input);
  assert.equal(surface.draw(h.packet(1, 100)), true);
  h.events.get('resize')();
  assert.equal(surface.draw(h.packet(1, 100)), false);
  assert.equal(surface.draw(h.packet(2, 200)), true);
  surface.dispose();
});

test('unsupported opacity/style and explicit off request never substitute another appearance', async () => {
  const h = harness(), surface = await createReferenceLiveSurface(h.input);
  for (const override of [{ opacity: .5 }, { style: 'wireframe' }, { enabled: false }]) {
    assert.equal(surface.draw({ ...h.packet(1, 100), config: { ...config, ...override } }), false);
  }
  h.options.referenceEnabled = false;
  assert.equal(surface.draw(h.packet(1, 100)), false);
  assert.equal(h.counts.draws, 0);
  surface.dispose();
});

test('cancelled pending load settles promptly and releases the eventual scene once', async () => {
  let release;
  const h = harness({ createScene: () => new Promise(resolve => { release = resolve; }) });
  const pending = createReferenceLiveSurface(h.input);
  h.cancel.abort();
  assert.equal(await pending, null);
  release(h.scene);
  await nextTurn();
  assert.equal(h.counts.disposes, 1);
  assert.equal(h.counts.draws, 0);
});

test('cancellation in the load-settlement microtask cannot leak an acquired scene', async () => {
  const h = harness(), pending = createReferenceLiveSurface(h.input);
  await Promise.resolve();
  h.cancel.abort();
  assert.equal(await pending, null);
  assert.equal(h.counts.disposes, 1);
});

test('disposal during resize does not submit a frame or touch a released scene', async () => {
  const h = harness(), surface = await createReferenceLiveSurface(h.input);
  h.hooks.resize = () => surface.dispose();
  assert.equal(surface.draw(h.packet(1, 100)), false);
  assert.equal(h.counts.draws, 0);
  assert.equal(h.counts.disposes, 1);
  surface.dispose();
  assert.equal(h.counts.disposes, 1);
});

test('context loss withdraws retained pixels; restoration paints only current admitted state', async () => {
  const h = harness(), surface = await createReferenceLiveSurface(h.input);
  assert.equal(surface.draw(h.packet(1, 100)), true);
  h.scene.status = 'context-lost';
  assert.equal(surface.draw(h.packet(2, 110)), false);
  h.scene.status = 'ready';
  assert.equal(surface.draw(h.packet(3, 200)), true);
  assert.equal(h.counts.draws, 2);
  surface.dispose();
});
