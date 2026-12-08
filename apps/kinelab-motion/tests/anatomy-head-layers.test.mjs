import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { setImmediate as turn } from 'node:timers/promises';
import * as headLayers from '../src/anatomy/head-layers.mjs';
import { createAssetLoader } from '../src/anatomy/asset-loader.mjs';
import { solveHeadTransform } from '../src/anatomy/head-rig.mjs';
import { createObservation } from '../src/anatomy/observation.mjs';
import { createProjection } from '../src/anatomy/projection.mjs';
import { createDefaultSettings } from '../src/settings/settings-schema.mjs';

const { createHeadLayers } = headLayers;
const IDENTITY = Object.freeze([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const HEAD = Object.freeze({ visible: true, matrix: IDENTITY });
const HIDDEN = { visible: false, matrix: null, layers: [] };
const ALL_IDS = ['skull', 'jaw', 'eyes', 'brain', 'facial_muscles'];
const motion = layers => ({ enabled: true, mode: 'motion', layers });
const ids = view => view.layers.map(({ id }) => id);

function expectHidden(view, reason) {
  assert.deepEqual(view, HIDDEN, reason);
  assert.ok(Object.isFrozen(view) && Object.isFrozen(view.layers), 'hidden views must also be immutable');
}

function traceLoader({ load = () => Promise.resolve(null), release = () => {} } = {}) {
  const calls = [];
  const loader = {
    loadPack(id) { calls.push(`load:${id}`); return load(id); },
    release(id) { calls.push(`release:${id}`); release(id); },
    dispose() { calls.push('dispose:loader'); },
  };
  return { loader, calls };
}

// Like T09, the borrowed generation is keyed only by ID and an active load is reused.
function keyedLoader(cleanup) {
  const live = new Map();
  const traced = traceLoader({
    load(id) {
      if (!live.has(id)) live.set(id, { id });
      return Promise.resolve(live.get(id));
    },
    release(id) {
      live.delete(id);
      cleanup(id);
    },
  });
  return { ...traced, live };
}

// From T15-authored-layer-cases.json. The Road is not a runtime dependency.
const AUTHORED_DEMAND = [
  {"id":"stock-off","anatomy":{"enabled":false,"mode":"motion","layers":{"brain":false,"eyes":false,"facialMuscles":false,"hands":true,"jaw":false,"skull":true}},"expected_load_ids":[]},
  {"id":"skull-and-hands-preferences","anatomy":{"enabled":true,"mode":"motion","layers":{"brain":false,"eyes":false,"facialMuscles":false,"hands":true,"jaw":false,"skull":true}},"expected_load_ids":["skull"]},
  {"id":"brain-only","anatomy":{"enabled":true,"mode":"motion","layers":{"brain":true}},"expected_load_ids":["brain"]},
  {"id":"muscle-only","anatomy":{"enabled":true,"mode":"motion","layers":{"facialMuscles":true}},"expected_load_ids":["facial_muscles"]},
  {"id":"brain-and-muscle","anatomy":{"enabled":true,"mode":"motion","layers":{"brain":true,"facialMuscles":true}},"expected_load_ids":["brain","facial_muscles"]},
  {"id":"no-metadata-alias","anatomy":{"enabled":true,"mode":"motion","layers":{"brain":"true","facial_muscles":true}},"expected_load_ids":[]},
  {"id":"not-motion","anatomy":{"enabled":true,"mode":"study","layers":{"brain":true,"facialMuscles":true}},"expected_load_ids":[]},
  {"id":"not-boolean-opt-in","anatomy":{"enabled":1,"mode":"motion","layers":{"brain":true}},"expected_load_ids":[]}
];

for (const { id, anatomy, expected_load_ids: wanted } of AUTHORED_DEMAND) {
  test(`authored demand: ${id}`, async () => {
    const { loader, calls } = traceLoader();
    const coordinator = createHeadLayers({ loader });
    coordinator.sync(anatomy);
    coordinator.sync(anatomy);
    await turn();
    assert.deepEqual(calls, wanted.map(id => `load:${id}`));
    expectHidden(coordinator.frame(HEAD));
    coordinator.dispose();
    assert.deepEqual(calls, [...wanted.map(id => `load:${id}`), ...wanted.map(id => `release:${id}`)]);
  });
}

test('construction and idle disposal do not touch the injected loader', () => {
  const calls = [];
  const loader = {};
  for (const key of ['loadPack', 'release', 'dispose']) {
    Object.defineProperty(loader, key, { get() { calls.push(key); } });
  }
  const coordinator = createHeadLayers({ loader });
  assert.deepEqual(Object.keys(headLayers), ['createHeadLayers']);
  assert.deepEqual(Object.keys(coordinator).sort(), ['dispose', 'frame', 'sync']);
  expectHidden(coordinator.frame(HEAD));
  coordinator.dispose();
  coordinator.sync(motion({ skull: true }));
  assert.deepEqual(calls, []);
});

test('missing or malformed top-level snapshots retire the slot without reading accessors', () => {
  let getterReads = 0;
  const fields = motion({ skull: true, eyes: true });
  const invalid = [
    ['absent', undefined], ['null', null], ['primitive', 'motion'],
    ['array snapshot', Object.assign([], fields)],
    ['missing enabled', { mode: 'motion', layers: fields.layers }],
    ['missing mode', { enabled: true, layers: fields.layers }],
    ['missing layers', { enabled: true, mode: 'motion' }],
    ['null layers', motion(null)], ['string layers', motion('skull')],
    ['array layers', motion(Object.assign([], fields.layers))],
    ['off', { ...fields, enabled: false }], ['study', { ...fields, mode: 'study' }],
    ['mode is not coerced', { ...fields, mode: new String('motion') }],
  ];
  for (const key of ['enabled', 'mode', 'layers']) {
    const inherited = Object.assign(Object.create({ [key]: fields[key] }), fields);
    delete inherited[key];
    invalid.push([`inherited ${key}`, inherited]);
    invalid.push([`accessor ${key}`, Object.defineProperty({ ...fields }, key, {
      get() { getterReads++; return fields[key]; },
    })]);
  }
  for (const [reason, snapshot] of invalid) {
    const { loader, calls } = traceLoader();
    const coordinator = createHeadLayers({ loader });
    coordinator.sync(motion({ skull: true }));
    coordinator.sync(snapshot);
    coordinator.sync(snapshot);
    assert.deepEqual(calls, ['load:skull', 'release:skull'], reason);
    expectHidden(coordinator.frame(HEAD), reason);
  }
  assert.equal(getterReads, 0);
});

test('invalid layer fields do not activate packs or suppress good own siblings', () => {
  let getterReads = 0;
  const layers = Object.create({ jaw: true });
  Object.assign(layers, { skull: true, brain: 'true', hands: true, facial_muscles: true });
  Object.defineProperties(layers, {
    eyes: { get() { getterReads++; return true; } },
    facialMuscles: { value: true },
  });
  const { loader, calls } = traceLoader();
  const coordinator = createHeadLayers({ loader });
  coordinator.sync(Object.assign(Object.create(null), motion(layers)));
  assert.deepEqual(calls, ['load:skull', 'load:facial_muscles']);
  assert.equal(getterReads, 0);
  coordinator.dispose();
});

test('authored lifecycle: independent-loaded-sibling', async () => {
  const brain = Promise.withResolvers();
  const muscle = Promise.withResolvers();
  const asset = {};
  const { loader, calls } = traceLoader({ load: id => (id === 'brain' ? brain : muscle).promise });
  const coordinator = createHeadLayers({ loader });
  const selection = motion({ brain: true, facialMuscles: true });
  coordinator.sync(selection);
  const attempted = ['load:brain', 'load:facial_muscles'];
  assert.deepEqual(calls, attempted);
  expectHidden(coordinator.frame(HEAD));

  muscle.resolve(asset);
  await turn();
  assert.deepEqual(ids(coordinator.frame(HEAD)), ['facial_muscles']);
  assert.equal(coordinator.frame(HEAD).layers[0].asset, asset);
  assert.deepEqual(calls, attempted);

  brain.resolve(null);
  await turn();
  coordinator.sync(selection);
  assert.deepEqual(ids(coordinator.frame(HEAD)), ['facial_muscles']);
  assert.deepEqual(calls, attempted);
  expectHidden(coordinator.frame({ visible: false, matrix: IDENTITY }));
  assert.deepEqual(ids(coordinator.frame(HEAD)), ['facial_muscles']);
  assert.deepEqual(calls, attempted);

  coordinator.sync({ ...selection, enabled: false });
  assert.deepEqual(calls, [...attempted, 'release:brain', 'release:facial_muscles']);
  expectHidden(coordinator.frame(HEAD));
});

test('authored lifecycle: retired-pending-generation', async () => {
  const B1 = Promise.withResolvers(), B2 = Promise.withResolvers();
  const pending = [B1, B2];
  const { loader, calls } = traceLoader({ load: () => pending.shift().promise });
  const coordinator = createHeadLayers({ loader });
  const selection = motion({ brain: true });
  coordinator.sync(selection);
  assert.deepEqual(calls, ['load:brain']);
  expectHidden(coordinator.frame(HEAD));
  coordinator.sync(motion({}));
  assert.deepEqual(calls, ['load:brain', 'release:brain']);
  expectHidden(coordinator.frame(HEAD));
  coordinator.sync(selection);
  const attempted = ['load:brain', 'release:brain', 'load:brain'];
  assert.deepEqual(calls, attempted);
  expectHidden(coordinator.frame(HEAD));

  B1.resolve({ name: 'B1' });
  await turn();
  expectHidden(coordinator.frame(HEAD));
  assert.deepEqual(calls, attempted);
  const replacement = { name: 'B2' };
  B2.resolve(replacement);
  await turn();
  const view = coordinator.frame(HEAD);
  assert.deepEqual(ids(view), ['brain']);
  assert.equal(view.layers[0].asset, replacement);
  assert.deepEqual(calls, attempted);

  coordinator.dispose();
  coordinator.dispose();
  coordinator.sync(selection);
  assert.deepEqual(calls, [...attempted, 'release:brain']);
  expectHidden(coordinator.frame(HEAD));
});

test('rejection, synchronous throw and denial each wait for a new selected interval', async () => {
  let retry = false;
  const brain = {};
  const { loader, calls } = traceLoader({ load(id) {
    if (id === 'brain') return Promise.resolve(brain);
    if (retry) return Promise.resolve({ id });
    if (id === 'skull') return Promise.reject(new Error('authored rejection'));
    if (id === 'jaw') throw new Error('authored load throw');
    return Promise.resolve(null);
  } });
  const coordinator = createHeadLayers({ loader });
  const selection = motion({ skull: true, jaw: true, eyes: true, brain: true });
  coordinator.sync(selection);
  const attempted = ['load:skull', 'load:jaw', 'load:eyes', 'load:brain'];
  assert.deepEqual(calls, attempted);
  await turn();
  assert.deepEqual(ids(coordinator.frame(HEAD)), ['brain']);

  retry = true;
  coordinator.sync(motion({ ...selection.layers }));
  expectHidden(coordinator.frame(null));
  assert.deepEqual(ids(coordinator.frame(HEAD)), ['brain']);
  assert.deepEqual(calls, attempted);
  coordinator.sync(motion({ brain: true }));
  const retired = [...attempted, 'release:skull', 'release:jaw', 'release:eyes'];
  assert.deepEqual(calls, retired);
  coordinator.sync(selection);
  const reloaded = [...retired, 'load:skull', 'load:jaw', 'load:eyes'];
  assert.deepEqual(calls, reloaded);
  await turn();
  const view = coordinator.frame(HEAD);
  assert.deepEqual(ids(view), ['skull', 'jaw', 'eyes', 'brain']);
  assert.equal(view.layers[3].asset, brain);
  coordinator.dispose();
  assert.deepEqual(calls, [...reloaded, 'release:skull', 'release:jaw', 'release:eyes', 'release:brain']);
});

function authoredHead() {
  const clock = { sessionToken: 7, timeMs: 100, frameId: 1 };
  const dimensions = { width: 400, height: 400 };
  const image = [{ x: 0.375, y: 0.625, z: 0 }, { x: 0.25, y: 0.5, z: 0 }, { x: 0.75, y: 0.5, z: 0 }];
  const observation = createObservation({ ...clock, ...dimensions, source: 'face', quality: 'good', landmarks: { image } });
  return solveHeadTransform({ observation, sessionToken: 7, nowMs: 100, poseFor: () => ({ matrix: IDENTITY }) }, {
    inputConvention: 'authored-row-major-x-right-y-up-z-toward-viewer',
    model: { unit: 'm', axes: 'x-right-y-up-z-toward-viewer', pivot: [0, 0, 0], spanM: 0.25 },
    anchorIndex: 0, spanIndices: [1, 2],
  }, createProjection({ sourceWidth: 400, sourceHeight: 400, viewportWidth: 400, viewportHeight: 400 }));
}

test('ready packs keep fixed frame order and borrow exactly the immutable T13 matrix', async () => {
  let assetReads = 0;
  const assets = new Map(ALL_IDS.map(id => [id, { get dispose() { assetReads++; } }]));
  const pending = new Map(ALL_IDS.map(id => [id, Promise.withResolvers()]));
  const { loader, calls } = traceLoader({ load: id => pending.get(id).promise });
  const head = authoredHead();
  assert.equal(head.visible, true, 'the authored T13 fixture is visible');
  const coordinator = createHeadLayers({ loader });
  coordinator.sync(motion({ facialMuscles: true, brain: true, eyes: true, jaw: true, skull: true }));
  assert.deepEqual(calls, ALL_IDS.map(id => `load:${id}`));
  expectHidden(coordinator.frame(head));
  for (const id of [...ALL_IDS].reverse()) {
    pending.get(id).resolve(assets.get(id));
    await turn();
  }
  const view = coordinator.frame(head);
  assert.deepEqual(Object.keys(view).sort(), ['layers', 'matrix', 'visible']);
  assert.equal(view.visible, true);
  assert.equal(view.matrix, head.matrix);
  assert.ok(Object.isFrozen(view) && Object.isFrozen(view.matrix) && Object.isFrozen(view.layers));
  assert.deepEqual(ids(view), ALL_IDS);
  for (const entry of view.layers) {
    assert.deepEqual(Object.keys(entry).sort(), ['asset', 'id']);
    assert.ok(Object.isFrozen(entry));
    assert.equal(entry.asset, assets.get(entry.id));
    assert.ok(!Object.isFrozen(entry.asset));
  }
  coordinator.dispose();
  assert.equal(assetReads, 0);
  assert.deepEqual(calls, [...ALL_IDS.map(id => `load:${id}`), ...ALL_IDS.map(id => `release:${id}`)]);
});

test('malformed head frames hide without invoking getters or changing selection', async () => {
  let getterReads = 0;
  const sparse = [...IDENTITY];
  delete sparse[2];
  const getterMatrix = Object.defineProperty([...IDENTITY], 3, { get() { getterReads++; return 0; } });
  const altered = (i, value) => Object.freeze(IDENTITY.with(i, value));
  const withMatrix = matrix => ({ visible: true, matrix });
  const invalid = [
    ['absent', undefined], ['hidden', { visible: false, matrix: IDENTITY }], ['truthy visibility', { visible: 1, matrix: IDENTITY }],
    ['inherited visibility', Object.assign(Object.create({ visible: true }), { matrix: IDENTITY })],
    ['inherited matrix', Object.assign(Object.create({ matrix: IDENTITY }), { visible: true })],
    ['accessor visibility', { get visible() { getterReads++; return true; }, matrix: IDENTITY }],
    ['accessor matrix', { visible: true, get matrix() { getterReads++; return IDENTITY; } }],
    ['mutable matrix', withMatrix([...IDENTITY])], ['short matrix', withMatrix(Object.freeze(IDENTITY.slice(1)))],
    ['sparse matrix', withMatrix(Object.freeze(sparse))], ['accessor index', withMatrix(Object.freeze(getterMatrix))],
    ['typed array', withMatrix(Float64Array.from(IDENTITY))],
    ['array subtype', withMatrix(Object.freeze(class extends Array {}.from(IDENTITY)))],
    ['not finite', withMatrix(altered(0, Infinity))], ['NaN', withMatrix(altered(5, NaN))],
    ['not a number', withMatrix(altered(8, '0'))], ['nonaffine last row', withMatrix(altered(14, 0.25))],
    ['nonaffine homogeneous coordinate', withMatrix(altered(15, 0))],
  ];
  const asset = {};
  const { loader, calls } = traceLoader({ load: () => Promise.resolve(asset) });
  const coordinator = createHeadLayers({ loader });
  coordinator.sync(motion({ eyes: true }));
  await turn();
  const affine = altered(1, 0.75); // Affine, not necessarily rigid.
  assert.equal(coordinator.frame(withMatrix(affine)).matrix, affine);
  for (const [reason, head] of invalid) expectHidden(coordinator.frame(head), reason);
  assert.equal(getterReads, 0);
  assert.deepEqual(calls, ['load:eyes']);
  assert.equal(coordinator.frame(HEAD).layers[0].asset, asset);
});

test('release can re-enable a later ID without its older queued release touching the replacement', async () => {
  let firstCleanupView;
  const selection = motion({ skull: true, brain: true });
  const { loader, calls, live } = keyedLoader(id => {
    if (id === 'skull') {
      firstCleanupView = coordinator.frame(HEAD);
      coordinator.sync(motion({ brain: true }));
    }
  });
  const coordinator = createHeadLayers({ loader });
  coordinator.sync(selection);
  await turn();
  assert.deepEqual(ids(coordinator.frame(HEAD)), ['skull', 'brain']);
  const original = live.get('brain');
  coordinator.sync(motion({}));
  expectHidden(firstCleanupView);
  const reload = ['load:skull', 'load:brain', 'release:skull', 'release:brain', 'load:brain'];
  assert.deepEqual(calls, reload);
  await turn();
  assert.notEqual(live.get('brain'), original);
  const view = coordinator.frame(HEAD);
  assert.deepEqual(ids(view), ['brain']);
  assert.equal(view.layers[0].asset, live.get('brain'));
  coordinator.dispose();
  assert.deepEqual(calls, [...reload, 'release:brain']);
  assert.equal(live.size, 0);
});

test('disable then enable within a release hook retires the still-active sibling interval', async () => {
  const reentrantViews = [];
  const keepBrain = motion({ brain: true });
  const { loader, calls, live } = keyedLoader(id => {
    if (id === 'skull') {
      reentrantViews.push(coordinator.frame(HEAD));
      coordinator.sync(motion({}));
      reentrantViews.push(coordinator.frame(HEAD));
      coordinator.sync(keepBrain);
      reentrantViews.push(coordinator.frame(HEAD));
    }
  });
  const coordinator = createHeadLayers({ loader });
  coordinator.sync(motion({ skull: true, brain: true }));
  await turn();
  const original = live.get('brain');
  coordinator.sync(keepBrain);
  const reload = ['load:skull', 'load:brain', 'release:skull', 'release:brain', 'load:brain'];
  assert.deepEqual(calls, reload);
  assert.deepEqual(reentrantViews.map(ids), [['brain'], [], []]);
  await turn();
  assert.notEqual(live.get('brain'), original);
  assert.equal(coordinator.frame(HEAD).layers[0].asset, live.get('brain'));
  coordinator.dispose();
  assert.deepEqual(calls, [...reload, 'release:brain']);
});

test('disable then enable within a load hook replaces that generation and skips an obsolete sibling', async () => {
  const first = Promise.withResolvers(), second = Promise.withResolvers();
  const replacement = {};
  let skullLoads = 0;
  const { loader, calls } = traceLoader({ load(id) {
    if (id !== 'skull') return Promise.resolve(null);
    if (++skullLoads > 1) return second.promise;
    coordinator.sync(motion({}));
    coordinator.sync(motion({ eyes: true, skull: true }));
    calls.push('return:first-load');
    return first.promise;
  } });
  const coordinator = createHeadLayers({ loader });
  coordinator.sync(motion({ skull: true, jaw: true }));
  const reload = ['load:skull', 'return:first-load', 'release:skull', 'load:skull', 'load:eyes'];
  assert.deepEqual(calls, reload);
  second.resolve(replacement);
  await turn();
  assert.equal(coordinator.frame(HEAD).layers[0].asset, replacement);
  first.resolve({ stale: true });
  await turn();
  const view = coordinator.frame(HEAD);
  assert.deepEqual(ids(view), ['skull']);
  assert.equal(view.layers[0].asset, replacement);
  assert.deepEqual(calls, reload);
  coordinator.dispose();
  assert.deepEqual(calls, [...reload, 'release:skull', 'release:eyes']);
});

test('dispose is terminal before the first cleanup and finishes retiring siblings after a throw', async () => {
  const pending = Promise.withResolvers();
  const during = [];
  const { loader, calls } = traceLoader({
    load: id => id === 'jaw' ? pending.promise : Promise.resolve({ id }),
    release(id) {
      if (id !== 'skull') return;
      during.push(coordinator.frame(HEAD));
      coordinator.sync(motion({ skull: true, brain: true }));
      coordinator.dispose();
      during.push(coordinator.frame(HEAD));
      throw new Error('authored release throw');
    },
  });
  const coordinator = createHeadLayers({ loader });
  coordinator.sync(motion({ skull: true, jaw: true, eyes: true }));
  await turn();
  assert.deepEqual(ids(coordinator.frame(HEAD)), ['skull', 'eyes']);
  coordinator.dispose();
  assert.equal(during.length, 2);
  for (const view of during) expectHidden(view);
  pending.reject(new Error('retired rejection'));
  await turn();
  coordinator.sync(motion({ brain: true }));
  coordinator.dispose();
  expectHidden(coordinator.frame(HEAD));
  assert.deepEqual(calls, ['load:skull', 'load:jaw', 'load:eyes', 'release:skull', 'release:jaw', 'release:eyes']);
});

test('dispose from a load hook prevents all further attempts even before that hook returns', async () => {
  const pending = Promise.withResolvers();
  const { loader, calls } = traceLoader({ load() {
    coordinator.dispose();
    coordinator.sync(motion({ brain: true }));
    calls.push('return:terminal-load');
    return pending.promise;
  } });
  const coordinator = createHeadLayers({ loader });
  coordinator.sync(motion({ skull: true, jaw: true }));
  assert.deepEqual(calls, ['load:skull', 'return:terminal-load', 'release:skull']);
  pending.resolve({ late: true });
  await turn();
  coordinator.dispose();
  expectHidden(coordinator.frame(HEAD));
  assert.deepEqual(calls, ['load:skull', 'return:terminal-load', 'release:skull']);
});

test('the real T09 loader owns cleanup and stays usable after coordinator disposal', { timeout: 5000 }, async () => {
  // A minimal GLB header and a JSON version marker; no mesh, model, or external bytes.
  const json = Buffer.from('{"asset":{"version":"2.0"}}');
  const bytes = Buffer.alloc(20 + ((json.length + 3) & ~3), 0x20);
  for (const [i, value] of [0x46546c67, 2, bytes.length, bytes.length - 20, 0x4e4f534a].entries()) {
    bytes.writeUInt32LE(value, i * 4);
  }
  json.copy(bytes, 20);
  const digest = createHash('sha256').update(bytes).digest('hex');
  const row = id => ({
    id, path: `assets/anatomy/synthetic/${id}.glb`, sha256: digest, bytes: bytes.length, metersPerUnit: 1,
    side: 'none', parent: null, lod: 0,
    source: { url: 'https://example.invalid/handmade', version: '1', assetId: id, path: 'memory only' },
    license: { id: 'CC0-1.0', attribution: 'Authored synthetic fixture', changes: 'None' },
  });
  const rows = () => ['skull', 'sample-unrelated'].map(row);
  const paths = [], closed = [], errors = [];
  const decodedSkull = Promise.withResolvers();
  let directDisposals = 0;
  const skull = { dispose() { directDisposals++; } };
  const loader = createAssetLoader({
    manifest: { version: 1, assets: rows() }, reviewedAssets: rows(),
    fetchAsset(path) { paths.push(path); return bytes; },
    decode(_bytes, { id }) {
      if (id !== 'skull') return { id };
      decodedSkull.resolve();
      return skull;
    },
    dispose(asset) { closed.push(asset); },
    onError(error) { errors.push(error); },
  });
  const coordinator = createHeadLayers({ loader });
  coordinator.sync(createDefaultSettings().anatomy);
  expectHidden(coordinator.frame(HEAD));
  await turn();
  assert.deepEqual(paths, []);

  const unrelated = await loader.loadPack('sample-unrelated');
  assert.ok(unrelated);
  coordinator.sync(motion({ skull: true, facialMuscles: true })); // No real T09 catalogue entry for facial_muscles.
  await turn();
  assert.deepEqual(paths, ['assets/anatomy/synthetic/sample-unrelated.glb', 'assets/anatomy/synthetic/skull.glb']);
  await decodedSkull.promise;
  await turn();
  const view = coordinator.frame(HEAD);
  assert.deepEqual(ids(view), ['skull']);
  assert.equal(view.layers[0].asset, skull);
  coordinator.dispose();
  assert.deepEqual(closed, [skull]);
  assert.equal(unrelated, await loader.loadPack('sample-unrelated'));
  assert.equal(directDisposals, 0);
  assert.deepEqual(errors, []);
  loader.dispose();
  assert.deepEqual(closed, [skull, unrelated]);
});
