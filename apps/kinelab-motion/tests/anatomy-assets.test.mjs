import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { setImmediate as turn } from 'node:timers/promises';
import { createAssetLoader } from '../src/anatomy/asset-loader.mjs';

const JSON_CHUNK = 0x4e4f534a;
const BIN_CHUNK = 0x004e4942;
const JSON_2 = { asset: { version: '2.0' } };
const encoder = new TextEncoder();

function glb(json = JSON_2, extra = []) {
  const text = json instanceof Uint8Array ? json : encoder.encode(JSON.stringify(json));
  const padded = new Uint8Array(Math.ceil(text.length / 4) * 4).fill(0x20);
  padded.set(text);
  const chunks = [[JSON_CHUNK, padded], ...extra];
  const bytes = new Uint8Array(12 + chunks.reduce((n, [, data]) => n + 8 + data.length, 0));
  const header = new DataView(bytes.buffer);
  header.setUint32(0, 0x46546c67, true);
  header.setUint32(4, 2, true);
  header.setUint32(8, bytes.length, true);
  let offset = 12;
  for (const [kind, data] of chunks) {
    header.setUint32(offset, data.length, true);
    header.setUint32(offset + 4, kind, true);
    bytes.set(data, offset + 8);
    offset += 8 + data.length;
  }
  return bytes;
}

function setWord(bytes, offset, value) {
  const changed = bytes.slice();
  new DataView(changed.buffer).setUint32(offset, value, true);
  return changed;
}

function specimen(id, bytes) {
  const path = `assets/anatomy/synthetic/${id}.glb`;
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  // Construct each side separately from an authored synthetic pin, never from a candidate manifest.
  const row = () => ({
    id, path, sha256, bytes: bytes.length, metersPerUnit: 1, side: 'none',
    parent: 'not-a-runtime-graph', lod: 0,
    source: { url: 'https://example.invalid/handmade', version: '1', assetId: id, path: 'memory only' },
    license: { id: 'CC0-1.0', attribution: 'Authored synthetic fixture', changes: 'None' },
  });
  return { id, path, bytes, row };
}

const LEFT = specimen('sample-left', glb());
const RIGHT = specimen('sample-right', glb({ ...JSON_2, buffers: [{ byteLength: 4 }] },
  [[BIN_CHUNK, Uint8Array.of(1, 3, 5, 7)]]));
const inventory = (...fixtures) => fixtures.map(fixture => fixture.row());
const catalog = (...fixtures) => ({ version: 1, assets: inventory(...fixtures) });

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

async function reached(signal, request) {
  const state = await Promise.race([signal.promise.then(() => 'entered'), request.then(() => 'settled')]);
  assert.equal(state, 'entered', 'the pipeline should reach the controlled stage');
}

async function promptlyNull(request) {
  const nextTurn = Symbol('still pending');
  assert.strictEqual(await Promise.race([request, turn(nextTurn)]), null, 'cancelled waiter must not wait for its provider');
}

function harness({ fixtures = [LEFT], manifest = catalog(...fixtures), reviewedAssets = inventory(...fixtures),
  fetch, decode, dispose, onError } = {}) {
  const paths = [], decodes = [], closed = [], errors = [];
  const bytesByPath = new Map(fixtures.map(fixture => [fixture.path, fixture.bytes]));
  const loader = createAssetLoader({
    manifest, reviewedAssets,
    fetchAsset(path) {
      paths.push(path);
      return fetch ? fetch(path) : bytesByPath.get(path);
    },
    decode(bytes, entry) {
      decodes.push({ bytes, entry });
      return decode ? decode(bytes, entry) : { id: entry.id };
    },
    dispose(asset) { closed.push(asset); return dispose?.(asset); },
    onError(error) { errors.push(error); return onError?.(error); },
  });
  return { loader, paths, decodes, closed, errors };
}

async function assertInert(spec, label) {
  const { loader, paths, decodes } = harness(spec);
  assert.equal(await loader.loadPack(LEFT.id), null, label);
  assert.equal(await loader.loadPack(RIGHT.id), null, label);
  assert.deepEqual(paths, [], label);
  assert.deepEqual(decodes, [], label);
}

test('constructor requires callable transport, decoder, and disposer', () => {
  const dependencies = { fetchAsset() {}, decode() {}, dispose() {} };
  assert.throws(() => createAssetLoader(), TypeError);
  for (const key of Object.keys(dependencies)) {
    assert.throws(() => createAssetLoader({ ...dependencies, [key]: false }), TypeError, key);
  }
  assert.throws(() => createAssetLoader({ ...dependencies, onError: true }), TypeError);
});

test('idle, empty, unknown, and never-activated packs do not reach transport or hash', async t => {
  const subtle = globalThis.crypto.subtle;
  const digest = t.mock.method(subtle, 'digest');
  const idle = harness();
  let called = 0;
  const count = () => { called++; };
  const omitted = createAssetLoader({ manifest: catalog(LEFT), fetchAsset: count, decode: count, dispose: count });
  assert.equal(await omitted.loadPack(LEFT.id), null, 'review defaults to empty');
  assert.equal(called, 0);
  await assertInert({ manifest: catalog(), reviewedAssets: inventory(LEFT) }, 'empty candidate');
  for (const id of [undefined, null, '', 'unknown', 'SAMPLE-LEFT', 'sample-left\n', LEFT.path,
    new String(LEFT.id), { toString() { throw new Error('no coercion'); } }]) {
    assert.equal(await idle.loader.loadPack(id), null);
  }
  idle.loader.release(LEFT.id);
  await turn();
  assert.deepEqual(idle.paths, []);
  assert.deepEqual(idle.decodes, []);
  assert.equal(digest.mock.callCount(), 0);
});

test('explicit activation coalesces by promise and uses the frozen admitted snapshot', async () => {
  const manifest = catalog(LEFT);
  const reviewedAssets = inventory(LEFT, RIGHT);
  const { loader, paths, decodes, closed } = harness({ manifest, reviewedAssets });
  manifest.version = 18;
  manifest.assets[0].path = 'unreviewed.glb';
  manifest.assets[0].source.url = 'https://different.invalid/';
  manifest.assets[0].license.attribution = 'rewritten';
  manifest.assets.length = 0;
  reviewedAssets[0].sha256 = 'a'.repeat(64);
  reviewedAssets[0].source.path = 'rewritten';
  reviewedAssets.length = 0;

  const first = loader.loadPack(LEFT.id);
  assert.equal(paths.length, 0, 'activation must not start fetch on the call stack');
  assert.strictEqual(loader.loadPack(LEFT.id), first);
  const asset = await first;
  assert.deepEqual(asset, { id: LEFT.id });
  assert.strictEqual(loader.loadPack(LEFT.id), first);
  assert.equal(await loader.loadPack(RIGHT.id), null, 'a review alone cannot activate a pack');
  assert.deepEqual(paths, [LEFT.path]);
  assert.equal(decodes.length, 1);
  assert.deepEqual(decodes[0].entry, LEFT.row());
  for (const value of [decodes[0].entry, decodes[0].entry.source, decodes[0].entry.license]) {
    assert.ok(Object.isFrozen(value));
  }
  loader.release(LEFT.id);
  loader.release(LEFT.id);
  loader.dispose();
  assert.deepEqual(closed, [asset], 'one release suffices despite multiple borrowers');
  assert.strictEqual(closed[0], asset);
});

test('a missing, self-declared, or aliased review cannot admit any candidate', async () => {
  const manifest = catalog(LEFT, RIGHT);
  const flagged = catalog(LEFT, RIGHT);
  flagged.assets[1].reviewed = true;
  const sourceAlias = inventory(LEFT, RIGHT);
  sourceAlias[1].source = manifest.assets[1].source;
  const licenseAlias = inventory(LEFT, RIGHT);
  licenseAlias[1].license = manifest.assets[1].license;
  for (const [label, candidate, review] of [
    ['missing row', manifest, inventory(LEFT)],
    ['self-declared', flagged, []],
    ['same array', manifest, manifest.assets],
    ['same row', manifest, [LEFT.row(), manifest.assets[1]]],
    ['same provenance record', manifest, sourceAlias],
    ['same license record', manifest, licenseAlias],
  ]) {
    await assertInert({ manifest: candidate, reviewedAssets: review }, label);
  }
});

test('noncanonical IDs and paths are invalid even when candidate and review agree', async () => {
  const cases = [
    ...['Sample-right', '-leading', 'x'.repeat(65), 'sample-right\n', 'sample_right'].map(id => ({ id })),
    ...['/assets/anatomy/a.glb', '//example.invalid/a.glb', 'https://example.invalid/a.glb',
      'assets/anatomy/../a.glb', 'assets/anatomy/./a.glb', 'assets/anatomy//a.glb',
      'assets/anatomy/%61.glb', 'assets/anatomy/a.glb?b', 'assets/anatomy/a.glb#b',
      'assets\\anatomy\\a.glb', 'assets/anatomy/A.glb', 'assets/anatomy/a.GLB',
      'assets/anatomy/a.glb\n', `assets/anatomy/${'long/'.repeat(47)}a.glb`].map(path => ({ path })),
  ];
  for (const patch of cases) {
    const manifest = catalog(LEFT, RIGHT);
    const reviewedAssets = inventory(LEFT, RIGHT);
    Object.assign(manifest.assets[1], patch);
    Object.assign(reviewedAssets[1], patch);
    await assertInert({ manifest, reviewedAssets }, JSON.stringify(patch));
  }
});

test('changing any single pinned field invalidates the entire catalog', async () => {
  const replacements = [
    ['id', 'changed'], ['path', 'assets/anatomy/changed.glb'], ['sha256', '1'.repeat(64)], ['bytes', 55],
    ['metersPerUnit', 0.5], ['side', 'left'], ['parent', null], ['lod', 1],
    ['source.url', 'https://other.invalid/'], ['source.version', '2'], ['source.assetId', 'other'],
    ['source.path', 'other'], ['license.id', 'CC-BY-4.0'], ['license.attribution', 'other'], ['license.changes', 'other'],
  ];
  for (const [field, value] of replacements) {
    const manifest = catalog(LEFT, RIGHT);
    const [outer, inner] = field.split('.');
    if (inner) manifest.assets[1][outer][inner] = value;
    else manifest.assets[1][outer] = value;
    await assertInert({ manifest, reviewedAssets: inventory(LEFT, RIGHT) }, field);
  }
});

test('catalogs must be bounded, dense, plain own data with no getters', async () => {
  let reads = 0;
  const access = catalog(LEFT, RIGHT);
  Object.defineProperty(access.assets[1].source, 'path', { get() { reads++; return 'memory only'; } });
  const accessIndex = inventory(LEFT, RIGHT);
  Object.defineProperty(accessIndex, '1', { get() { reads++; return RIGHT.row(); } });
  const sparse = [LEFT.row(), , RIGHT.row()];
  const missing = catalog(LEFT, RIGHT);
  delete missing.assets[1].license.changes;
  const extra = catalog(LEFT, RIGHT);
  Object.defineProperty(extra.assets[1], 'extra', { value: false });
  const inherited = catalog(LEFT, RIGHT);
  Object.setPrototypeOf(inherited.assets[1], { ignored: true });
  const cases = [
    [access, inventory(LEFT, RIGHT)], [catalog(LEFT), accessIndex],
    [{ version: 1, assets: sparse }, inventory(LEFT, RIGHT)], [catalog(LEFT), sparse],
    [missing, inventory(LEFT, RIGHT)], [extra, inventory(LEFT, RIGHT)], [inherited, inventory(LEFT, RIGHT)],
    [Object.assign(Object.create({ version: 1 }), { assets: inventory(LEFT) }), inventory(LEFT)],
    [{ version: '1', assets: inventory(LEFT) }, inventory(LEFT)],
    [catalog(LEFT), [LEFT.row(), { id: 'bad-unused-review' }]],
    [null, inventory(LEFT)], [catalog(LEFT), null],
  ];
  for (const [manifest, reviewedAssets] of cases) await assertInert({ manifest, reviewedAssets });
  assert.equal(reads, 0);
});

test('duplicate IDs or paths in either inventory fail closed', async () => {
  const duplicatePath = () => [LEFT.row(), { ...RIGHT.row(), path: LEFT.path }];
  for (const rows of [() => inventory(LEFT, LEFT), duplicatePath]) {
    await assertInert({ manifest: { version: 1, assets: rows() }, reviewedAssets: rows() });
    await assertInert({ manifest: catalog(LEFT), reviewedAssets: rows() }, 'review cannot have unused duplicates');
  }
});

test('the exact metadata bounds and PR 0 field grammar apply to both inventories', async () => {
  const maxBytes = 32 * 1024 * 1024;
  const invalid = [
    { bytes: 0 }, { bytes: maxBytes + 1 }, { bytes: 1.25 }, { sha256: 'A'.repeat(64) },
    { sha256: 'a'.repeat(63) }, { metersPerUnit: 0 }, { metersPerUnit: Infinity }, { lod: 4 },
    { side: 'both' }, { parent: 'Needs-Slug' },
    { source: { ...RIGHT.row().source, url: 'http://example.invalid/' } },
    { source: { ...RIGHT.row().source, url: 'https://user@example.invalid/' } },
    { source: { ...RIGHT.row().source, version: 'v'.repeat(129) } },
    { license: { ...RIGHT.row().license, id: 'CC-BY-2.0' } },
    { license: { ...RIGHT.row().license, changes: ' control\n character ' } },
  ];
  for (const patch of invalid) {
    const rows = () => [LEFT.row(), { ...RIGHT.row(), ...structuredClone(patch) }];
    await assertInert({ manifest: { version: 1, assets: rows() }, reviewedAssets: rows() }, Object.keys(patch)[0]);
  }
  for (const [bytes, id] of [[1, 'CC-BY-SA-2.1-JP'], [maxBytes, 'CC-BY-SA-4.0'], [maxBytes, 'CC-BY-4.0']]) {
    const rows = () => [{ ...LEFT.row(), bytes, license: { ...LEFT.row().license, id } }];
    const { loader, paths, decodes } = harness({ manifest: { version: 1, assets: rows() }, reviewedAssets: rows() });
    assert.equal(await loader.loadPack(LEFT.id), null, 'tiny fixture cannot meet this reviewed size');
    assert.deepEqual(paths, [LEFT.path], 'metadata at the exact bound should pass admission');
    assert.deepEqual(decodes, []);
  }
  const many = count => [LEFT.row(), ...Array.from({ length: count - 1 }, (_, i) => {
    const id = `row-${i}`;
    return { ...RIGHT.row(), id, path: `assets/anatomy/${id}.glb` };
  })];
  const bounded = harness({ manifest: { version: 1, assets: many(256) }, reviewedAssets: many(256) });
  assert.deepEqual(await bounded.loader.loadPack(LEFT.id), { id: LEFT.id });
  bounded.loader.dispose();
  await assertInert({ manifest: { version: 1, assets: many(257) }, reviewedAssets: many(256) });
  await assertInert({ manifest: { version: 1, assets: many(256) }, reviewedAssets: many(257) });
});

test('a sliced byte view is copied before hashing and the decoder gets that same copy', async t => {
  const padded = new Uint8Array(LEFT.bytes.length + 8).fill(0xa5);
  const supplied = padded.subarray(4, padded.length - 4);
  supplied.set(LEFT.bytes);
  const hashing = deferred(), proceed = deferred();
  const subtle = globalThis.crypto.subtle;
  const nativeDigest = subtle.digest.bind(subtle);
  let hashInput;
  t.mock.method(subtle, 'digest', (algorithm, bytes) => {
    hashInput = bytes;
    hashing.resolve();
    return proceed.promise.then(() => nativeDigest(algorithm, bytes));
  });
  const { loader, decodes } = harness({ fetch: () => supplied });
  const request = loader.loadPack(LEFT.id);
  await reached(hashing, request);
  padded.fill(0);
  assert.notStrictEqual(hashInput.buffer, supplied.buffer);
  assert.deepEqual(hashInput, LEFT.bytes);
  proceed.resolve();
  assert.deepEqual(await request, { id: LEFT.id });
  assert.strictEqual(decodes[0].bytes, hashInput);
  loader.dispose();
});

test('accepts an ArrayBuffer containing JSON and one embedded BIN chunk', async () => {
  const supplied = RIGHT.bytes.slice().buffer;
  const { loader, decodes } = harness({ fixtures: [RIGHT], fetch: () => supplied });
  assert.deepEqual(await loader.loadPack(RIGHT.id), { id: RIGHT.id });
  assert.deepEqual(decodes[0].bytes, RIGHT.bytes);
  assert.notStrictEqual(decodes[0].bytes.buffer, supplied);
  loader.dispose();
});

test('wrong byte types, lengths, or same-size corrupt bytes are never decoded', async () => {
  const corrupt = LEFT.bytes.slice();
  corrupt[corrupt.length - 1] ^= 1;
  const detached = LEFT.bytes.slice().buffer;
  structuredClone(detached, { transfer: [detached] });
  for (const supplied of [null, [...LEFT.bytes], new DataView(LEFT.bytes.buffer),
    new Uint8ClampedArray(LEFT.bytes), detached, LEFT.bytes.subarray(1), new Uint8Array(LEFT.bytes.length + 1), corrupt]) {
    const { loader, paths, decodes, errors } = harness({ fetch: () => supplied });
    assert.equal(await loader.loadPack(LEFT.id), null);
    assert.deepEqual(paths, [LEFT.path]);
    assert.deepEqual(decodes, []);
    assert.equal(errors.length, 1);
  }
});

async function assertBadGlb(bytes, label) {
  const fixture = specimen('invalid-synthetic', bytes);
  const { loader, paths, decodes, errors } = harness({ fixtures: [fixture] });
  assert.equal(await loader.loadPack(fixture.id), null, label);
  assert.deepEqual(paths, [fixture.path], label);
  assert.deepEqual(decodes, [], label);
  assert.equal(errors.length, 1, label);
}

test('even digest-matched GLBs must have strict bounded framing and UTF-8 JSON 2.0', async () => {
  const tail = new Uint8Array(LEFT.bytes.length + 4);
  tail.set(LEFT.bytes);
  new DataView(tail.buffer).setUint32(8, tail.length, true);
  const bin = [BIN_CHUNK, Uint8Array.of(0, 0, 0, 0)];
  for (const [label, bytes] of [
    ['short header', LEFT.bytes.subarray(0, 11)], ['magic', setWord(LEFT.bytes, 0, 0)],
    ['version', setWord(LEFT.bytes, 4, 1)], ['total length', setWord(LEFT.bytes, 8, 12)],
    ['first type', setWord(LEFT.bytes, 16, BIN_CHUNK)], ['JSON alignment', setWord(LEFT.bytes, 12, 3)],
    ['truncated JSON', setWord(LEFT.bytes, 12, LEFT.bytes.length)],
    ['oversized JSON declaration', setWord(LEFT.bytes, 12, 1024 * 1024 + 4)],
    ['invalid UTF-8', glb(Uint8Array.of(0xc0, 0xaf))], ['malformed JSON', glb(encoder.encode('{'))],
    ['no own version', glb({ asset: {} })], ['wrong asset version', glb({ asset: { version: '1.0' } })],
    ['root not a glTF object', glb([])], ['partial trailing header', tail],
    ['unknown chunk', glb(JSON_2, [[0x12345678, bin[1]]])], ['two BIN chunks', glb(JSON_2, [bin, bin])],
    ['unaligned BIN', glb(JSON_2, [[BIN_CHUNK, Uint8Array.of(0)]])],
    ['truncated BIN', setWord(RIGHT.bytes, RIGHT.bytes.length - 12, 8)],
    ['second JSON', glb(JSON_2, [[JSON_CHUNK, bin[1]]])],
  ]) await assertBadGlb(bytes, label);
});

test('rejects URI and GLTF extension fields anywhere in digest-matched JSON', async () => {
  for (const json of [
    { ...JSON_2, buffers: [{ uri: 'local.bin' }] },
    { ...JSON_2, images: [{ uri: 'data:application/octet-stream;base64,AA==' }] },
    { ...JSON_2, extras: { nested: [{ uri: '' }] } },
    { ...JSON_2, extensions: null }, { ...JSON_2, extensionsUsed: [] },
    { ...JSON_2, extras: [{ deep: { extensionsRequired: [] } }] },
    encoder.encode('{"asset":{"version":"2.0"},"extras":{"u\\u0072i":"relative.bin"}}'),
  ]) await assertBadGlb(glb(json), 'forbidden parsed JSON field');
});

test('unavailable native hashing fails closed only on an explicit load', async t => {
  t.mock.getter(globalThis, 'crypto', () => undefined);
  const { loader, paths, decodes, errors } = harness();
  assert.deepEqual(errors, []);
  assert.equal(await loader.loadPack(LEFT.id), null);
  assert.deepEqual(paths, [LEFT.path]);
  assert.deepEqual(decodes, []);
  assert.equal(errors.length, 1);
});

test('a rejected native digest call returns null and never starts decode', async t => {
  const error = new Error('digest unavailable');
  t.mock.method(globalThis.crypto.subtle, 'digest', () => Promise.reject(error));
  const { loader, decodes, errors } = harness();
  assert.equal(await loader.loadPack(LEFT.id), null);
  assert.deepEqual(decodes, []);
  assert.strictEqual(errors[0], error);
});

test('fetch and decode failures require a later deliberate retry', async () => {
  for (const stage of ['fetch', 'decode']) {
    for (const method of ['throw', 'reject']) {
      const error = new Error(`${stage} ${method}`);
      let first = true;
      const failure = success => () => {
        if (!first) return success();
        first = false;
        if (method === 'throw') throw error;
        return Promise.reject(error);
      };
      const { loader, paths, decodes, errors } = harness(stage === 'fetch'
        ? { fetch: failure(() => LEFT.bytes) } : { decode: failure(() => ({})) });
      assert.equal(await loader.loadPack(LEFT.id), null);
      await turn();
      assert.deepEqual(paths, [LEFT.path]);
      assert.equal(decodes.length, stage === 'fetch' ? 0 : 1);
      assert.deepEqual(errors, [error]);
      assert.ok(await loader.loadPack(LEFT.id));
      assert.deepEqual(paths, [LEFT.path, LEFT.path]);
      loader.dispose();
    }
  }
});

test('different IDs have independent pipelines and one release does not stop the other', async () => {
  const pending = deferred();
  const { loader, paths, decodes } = harness({ fixtures: [LEFT, RIGHT],
    fetch(path) { return path === LEFT.path ? pending.promise : RIGHT.bytes; } });
  const left = loader.loadPack(LEFT.id);
  const right = loader.loadPack(RIGHT.id);
  assert.notStrictEqual(left, right);
  assert.deepEqual(await right, { id: RIGHT.id });
  assert.deepEqual(paths, [LEFT.path, RIGHT.path]);
  loader.release(LEFT.id);
  await promptlyNull(left);
  assert.strictEqual(loader.loadPack(RIGHT.id), right);
  pending.resolve(LEFT.bytes);
  await turn();
  assert.deepEqual(decodes.map(({ entry }) => entry.id), [RIGHT.id]);
  loader.dispose();
});

test('release before dispatch suppresses transport and permits a later activation', async () => {
  const { loader, paths } = harness();
  const first = loader.loadPack(LEFT.id);
  loader.release(LEFT.id);
  await promptlyNull(first);
  await turn();
  assert.deepEqual(paths, []);
  const stopped = loader.loadPack(LEFT.id);
  loader.release(LEFT.id);
  const next = loader.loadPack(LEFT.id);
  await promptlyNull(stopped);
  assert.deepEqual(await next, { id: LEFT.id });
  assert.deepEqual(paths, [LEFT.path]);
  loader.dispose();
});

test('release during fetch settles waiters promptly and stale bytes never start hashing', async t => {
  const subtle = globalThis.crypto.subtle;
  const digest = t.mock.method(subtle, 'digest');
  const pending = deferred();
  let attempts = 0;
  const { loader, paths, decodes } = harness({ fetch: () => attempts++ ? LEFT.bytes : pending.promise });
  const first = loader.loadPack(LEFT.id);
  await turn();
  assert.deepEqual(paths, [LEFT.path]);
  loader.release(LEFT.id);
  const next = loader.loadPack(LEFT.id);
  assert.strictEqual(loader.loadPack(LEFT.id), next);
  await promptlyNull(first);
  await turn();
  assert.deepEqual(paths, [LEFT.path]);
  pending.resolve(LEFT.bytes);
  assert.deepEqual(await next, { id: LEFT.id });
  assert.deepEqual(paths, [LEFT.path, LEFT.path]);
  assert.equal(digest.mock.callCount(), 1);
  assert.equal(decodes.length, 1);
  loader.dispose();
});

test('release during hashing settles waiters promptly and stale digest never starts decode', async t => {
  const hashing = deferred(), wait = deferred();
  const subtle = globalThis.crypto.subtle;
  const nativeDigest = subtle.digest.bind(subtle);
  let actualDigest;
  t.mock.method(subtle, 'digest', (algorithm, bytes) => {
    actualDigest = nativeDigest(algorithm, bytes);
    hashing.resolve();
    return wait.promise.then(() => actualDigest);
  });
  const { loader, paths, decodes } = harness();
  const request = loader.loadPack(LEFT.id);
  await reached(hashing, request);
  loader.release(LEFT.id);
  await promptlyNull(request);
  await actualDigest;
  wait.resolve();
  await turn();
  assert.deepEqual(paths, [LEFT.path]);
  assert.deepEqual(decodes, []);
  loader.dispose();
});

test('many release/reloads during a decode keep one latest replacement and close the late asset once', async () => {
  const entered = deferred(), blocked = deferred();
  const never = deferred();
  const late = { late: true };
  const fresh = { fresh: true };
  let attempts = 0;
  const { loader, paths, decodes, closed } = harness({
    decode() {
      if (attempts++) return fresh;
      entered.resolve();
      return blocked.promise;
    },
    dispose: () => never.promise,
  });
  const first = loader.loadPack(LEFT.id);
  await reached(entered, first);
  loader.release(LEFT.id);
  await promptlyNull(first);
  for (let i = 0; i < 40; i++) {
    const cancelled = loader.loadPack(LEFT.id);
    assert.strictEqual(loader.loadPack(LEFT.id), cancelled);
    loader.release(LEFT.id);
    await promptlyNull(cancelled);
  }
  const latest = loader.loadPack(LEFT.id);
  assert.notStrictEqual(latest, first);
  await turn();
  assert.deepEqual(paths, [LEFT.path]);
  blocked.resolve(late);
  assert.strictEqual(await latest, fresh, 'a pending cleanup hook must not block replacement');
  assert.strictEqual(loader.loadPack(LEFT.id), latest);
  assert.deepEqual(paths, [LEFT.path, LEFT.path]);
  assert.equal(decodes.length, 2);
  assert.deepEqual(closed, [late]);
  loader.dispose();
  loader.dispose();
  assert.deepEqual(closed, [late, fresh]);
  never.resolve();
});

async function assertInvalidDecoderAsset({ loader, closed, errors }, asset, thenCalls = () => 0) {
  const outcome = await loader.loadPack(LEFT.id).then(
    value => value === null ? 'null' : value === asset ? 'asset' : 'other',
    () => 'rejected',
  );
  const closedAtOutcome = closed.length;
  loader.dispose();
  assert.deepEqual({ outcome, thenCalls: thenCalls(), closedAtOutcome,
    disposals: closed.length, closedOriginal: closed[0] === asset, diagnostics: errors.length },
  { outcome: 'null', thenCalls: 0, closedAtOutcome: 1, disposals: 1, closedOriginal: true, diagnostics: 1 });
  assert.ok(errors[0] instanceof TypeError);
}

for (const mode of ['reentrant release', 'throwing property']) {
  test(`sync decoder asset rejects a then accessor without reading it: ${mode}`, async () => {
    const asset = {};
    let reads = 0;
    const state = harness({ decode: () => asset });
    const getter = () => {
      if (++reads === 2) {
        if (mode === 'reentrant release') state.loader.release(LEFT.id);
        else throw new Error('synthetic then property failure');
      }
    };
    Object.defineProperty(asset, 'then', { get: getter });
    await assertInvalidDecoderAsset(state, asset, () => reads);
    assert.strictEqual(Object.getOwnPropertyDescriptor(asset, 'then').get, getter);
  });
}

test('an inherited callable then on a decoder asset is never assimilated', async () => {
  let calls = 0;
  class Handle {
    then(resolve) { calls++; resolve({ substituted: true }); }
  }
  const asset = new Handle();
  await assertInvalidDecoderAsset(harness({ decode: () => asset }), asset, () => calls);
});

test('a decoder-native Promise fulfillment is checked for an inherited then accessor', async () => {
  class Handle {}
  const asset = new Handle();
  const ready = Promise.resolve(asset);
  let reads = 0;
  // Already fulfilled: this accessor is present only when the loader receives the asset.
  Object.defineProperty(Handle.prototype, 'then', { get() { reads++; } });
  await assertInvalidDecoderAsset(harness({ decode: () => ready }), asset, () => reads);
});

test('an object inheriting Promise.prototype without the native brand is disposed as an invalid result', async () => {
  const asset = Object.create(Promise.prototype);
  await assertInvalidDecoderAsset(harness({ decode: () => asset }), asset);
});

test('ordinary synchronous resources and same-realm native Promise results retain their identities', async () => {
  const syncAsset = Object.freeze({ then: false });
  const asyncAsset = new Blob();
  const ready = Promise.resolve(asyncAsset);
  let publicThenReads = 0;
  Object.defineProperty(ready, 'then', { get() { publicThenReads++; throw new Error('use the native Promise'); } });
  const { loader, closed, errors } = harness({ fixtures: [LEFT, RIGHT],
    decode: (_bytes, entry) => entry.id === LEFT.id ? syncAsset : ready });
  assert.strictEqual(await loader.loadPack(LEFT.id), syncAsset);
  assert.strictEqual(await loader.loadPack(RIGHT.id), asyncAsset);
  assert.equal(publicThenReads, 0);
  assert.deepEqual(errors, []);
  loader.dispose();
  assert.equal(closed.length, 2);
  assert.strictEqual(closed[0], syncAsset);
  assert.strictEqual(closed[1], asyncAsset);
});

test('a release queued by synchronous decode prevents publication before replacement', async () => {
  const first = { generation: 1 }, next = { generation: 2 };
  const order = [];
  let attempts = 0, replacement;
  const { loader, paths, closed, errors } = harness({
    decode() {
      if (attempts++ !== 0) {
        order.push('decode replacement');
        return next;
      }
      queueMicrotask(() => {
        loader.release(LEFT.id);
        replacement = loader.loadPack(LEFT.id);
      });
      return first;
    },
    dispose(asset) { if (asset === first) order.push('dispose first'); },
  });
  const original = loader.loadPack(LEFT.id);
  const outcome = await original;
  assert.ok(replacement);
  assert.notStrictEqual(replacement, original);
  assert.strictEqual(await replacement, next);
  assert.deepEqual(order, ['dispose first', 'decode replacement']);
  assert.deepEqual(paths, [LEFT.path, LEFT.path]);
  assert.strictEqual(closed.length, 1);
  assert.strictEqual(closed[0], first);
  loader.dispose();
  assert.strictEqual(closed.length, 2);
  assert.strictEqual(closed[1], next);
  assert.deepEqual(errors, []);
  assert.strictEqual(outcome, null, 'the old waiter must not see an already-disposed asset');
});

test('an intermediate native Promise prototype still delivers the resource, not the wrapper', async () => {
  const asset = {};
  const wrapper = Promise.resolve(asset);
  let thenReads = 0;
  Object.setPrototypeOf(wrapper, Object.create(Promise.prototype, {
    then: { get() { thenReads++; throw new Error('do not read public then'); } },
  }));
  const { loader, closed, errors } = harness({ decode: () => wrapper });
  const outcome = await loader.loadPack(LEFT.id);
  const closedBeforeDispose = closed.length;
  loader.dispose();
  assert.strictEqual(outcome, asset);
  assert.equal(thenReads, 0);
  assert.equal(closedBeforeDispose, 0);
  assert.equal(closed.length, 1);
  assert.strictEqual(closed[0], asset);
  assert.deepEqual(errors, []);
});

test('an intermediate Promise prototype cannot invoke custom constructor or species hooks', async () => {
  let calls = 0;
  class CustomPromise extends Promise {
    static get [Symbol.species]() { calls++; return Promise; }
  }
  for (const constructor of [{ get() { calls++; return Promise; } }, { value: CustomPromise }]) {
    const wrapper = Promise.resolve({});
    Object.setPrototypeOf(wrapper, Object.create(Promise.prototype, { constructor }));
    const { loader, errors } = harness({ decode: () => wrapper });
    assert.strictEqual(await loader.loadPack(LEFT.id), null);
    assert.equal(errors.length, 1);
    loader.dispose();
  }
  assert.equal(calls, 0);
});

test('replaced species on the native Promise constructor is not executed by the loader', async () => {
  const original = Object.getOwnPropertyDescriptor(Promise, Symbol.species);
  const restoreSpecies = () => Object.defineProperty(Promise, Symbol.species, original);
  const wrapper = Promise.resolve({});
  let calls = 0;
  const { loader, errors } = harness({ decode() {
    queueMicrotask(restoreSpecies);
    Object.defineProperty(Promise, Symbol.species, {
      configurable: true,
      get() { calls++; return Promise; },
    });
    return wrapper;
  } });
  try {
    const outcome = await loader.loadPack(LEFT.id);
    assert.deepEqual({ outcome, calls, diagnostics: errors.length }, { outcome: null, calls: 0, diagnostics: 1 });
  } finally {
    restoreSpecies();
    loader.dispose();
  }
});

test('invalid decoder result settles and detaches before cleanup can reactivate the same ID', async () => {
  const bad = { then(resolve) { resolve({ substituted: true }); } }, fresh = {};
  const order = [];
  let deliveries = 0, replacement;
  const { loader, paths, closed, errors } = harness({
    decode: () => deliveries++ === 0 ? bad : fresh,
    dispose(asset) {
      if (asset === bad) {
        queueMicrotask(() => order.push('cleanup microtask'));
        replacement = loader.loadPack(LEFT.id);
      }
    },
  });
  const failed = loader.loadPack(LEFT.id);
  const outcome = await failed.then(value => { order.push('settled'); return value; });
  assert.equal(outcome, null);
  assert.ok(replacement);
  assert.notStrictEqual(replacement, failed);
  assert.strictEqual(await replacement, fresh);
  assert.deepEqual(order, ['settled', 'cleanup microtask']);
  assert.deepEqual(paths, [LEFT.path, LEFT.path]);
  assert.equal(errors.length, 1);
  loader.dispose();
  assert.equal(closed.length, 2);
  assert.strictEqual(closed[0], bad);
  assert.strictEqual(closed[1], fresh);
});

test('stale invalid decoder returns are disposed without reading then or reporting a current error', async () => {
  let reads = 0;
  const asset = { get then() { reads++; } };
  const { loader, closed, errors } = harness({ decode() {
    loader.release(LEFT.id);
    return asset;
  } });
  assert.equal(await loader.loadPack(LEFT.id), null);
  await turn();
  loader.dispose();
  assert.equal(reads, 0);
  assert.deepEqual(errors, []);
  assert.equal(closed.length, 1);
  assert.strictEqual(closed[0], asset);
});

test('an already borrowed or previously closed decoder object is never supplied again', async () => {
  const asset = { exclusive: true };
  const { loader, closed, errors } = harness({ fixtures: [LEFT, RIGHT], decode: () => asset });
  assert.strictEqual(await loader.loadPack(LEFT.id), asset);
  assert.equal(await loader.loadPack(RIGHT.id), null, 'other ID cannot borrow an object that is still owned');
  assert.deepEqual(closed, []);
  assert.strictEqual(await loader.loadPack(LEFT.id), asset);
  loader.release(LEFT.id);
  assert.equal(await loader.loadPack(LEFT.id), null, 'released object cannot become current again');
  assert.equal(await loader.loadPack(RIGHT.id), null, 'released object cannot move to another ID');
  loader.dispose();
  assert.deepEqual(closed, [asset]);
  assert.equal(errors.length, 3);
});

test('a stale duplicate return cannot close an object another ID still owns', async () => {
  const entered = deferred(), blocked = deferred();
  const asset = { exclusive: true };
  const { loader, closed, errors } = harness({ fixtures: [LEFT, RIGHT],
    decode(_bytes, entry) {
      if (entry.id === LEFT.id) return asset;
      entered.resolve();
      return blocked.promise;
    },
  });
  assert.strictEqual(await loader.loadPack(LEFT.id), asset);
  const right = loader.loadPack(RIGHT.id);
  await reached(entered, right);
  loader.release(RIGHT.id);
  await promptlyNull(right);
  blocked.resolve(asset);
  await turn();
  assert.deepEqual(closed, []);
  assert.deepEqual(errors, []);
  loader.dispose();
  assert.deepEqual(closed, [asset]);
});

test('permanent disposal invalidates all slots and owns late returns without restarting', async () => {
  const entered = deferred(), blocked = deferred();
  const late = { late: true }, loaded = { loaded: true };
  let reentrant;
  const { loader, paths, closed } = harness({ fixtures: [LEFT, RIGHT],
    decode(_bytes, entry) {
      if (entry.id === LEFT.id) return loaded;
      entered.resolve();
      return blocked.promise;
    },
    dispose(asset) { if (asset === loaded) reentrant = loader.loadPack(RIGHT.id); },
  });
  assert.strictEqual(await loader.loadPack(LEFT.id), loaded);
  const pending = loader.loadPack(RIGHT.id);
  await reached(entered, pending);
  loader.release(RIGHT.id);
  const replacement = loader.loadPack(RIGHT.id);
  loader.dispose();
  await promptlyNull(pending);
  await promptlyNull(replacement);
  await promptlyNull(reentrant);
  assert.equal(await loader.loadPack(LEFT.id), null);
  blocked.resolve(late);
  await turn();
  loader.dispose();
  loader.release(RIGHT.id);
  assert.deepEqual(paths, [LEFT.path, RIGHT.path]);
  assert.deepEqual(closed, [loaded, late]);
});

test('reentrant fetch, decode, and cleanup can replace activation without leaking work or assets', { timeout: 5000 }, async t => {
  const digests = t.mock.method(globalThis.crypto.subtle, 'digest');
  const decodeEntered = deferred(), cleanupEntered = deferred();
  let fetches = 0, decodes = 0, fromFetch, fromDecode, fromCleanup;
  const discarded = { discard: true }, fresh = { fresh: true };
  const { loader, paths, closed } = harness({
    fetch() {
      if (fetches++ === 0) {
        loader.release(LEFT.id);
        fromFetch = loader.loadPack(LEFT.id);
      }
      return LEFT.bytes;
    },
    decode() {
      if (decodes++ !== 0) return fresh;
      decodeEntered.resolve();
      loader.release(LEFT.id);
      fromDecode = loader.loadPack(LEFT.id);
      return discarded;
    },
    dispose(asset) {
      if (asset === discarded) {
        cleanupEntered.resolve();
        loader.release(LEFT.id);
        fromCleanup = loader.loadPack(LEFT.id);
      }
    },
  });
  await promptlyNull(loader.loadPack(LEFT.id));
  assert.ok(fromFetch);
  // Native SHA-256 may complete on a later event-loop turn. Start the
  // cancellation deadline only when the corresponding hook has been entered.
  await reached(decodeEntered, fromFetch);
  await promptlyNull(fromFetch);
  assert.ok(fromDecode);
  await reached(cleanupEntered, fromDecode);
  await promptlyNull(fromDecode);
  assert.ok(fromCleanup);
  assert.strictEqual(await fromCleanup, fresh);
  assert.deepEqual(paths, [LEFT.path, LEFT.path, LEFT.path]);
  assert.equal(digests.mock.callCount(), 2, 'obsolete fetch never hashes');
  loader.dispose();
  assert.deepEqual(closed, [discarded, fresh]);
});

test('stale provider errors are silent, but current error hooks can deliberately retry', async () => {
  for (const stage of ['fetch', 'decode']) {
    const entered = deferred(), blocked = deferred();
    const stale = new Error('obsolete request');
    const current = new Error('current request');
    let attempt = 0, retry;
    const invoke = success => () => {
      if (attempt++ === 0) { entered.resolve(); return blocked.promise; }
      if (attempt === 2) throw current;
      return success;
    };
    const { loader, errors } = harness({
      ...(stage === 'fetch' ? { fetch: invoke(LEFT.bytes) } : { decode: invoke({}) }),
      onError(error) { if (error === current) retry = loader.loadPack(LEFT.id); },
    });
    const first = loader.loadPack(LEFT.id);
    await reached(entered, first);
    loader.release(LEFT.id);
    const latest = loader.loadPack(LEFT.id);
    await promptlyNull(first);
    blocked.reject(stale);
    assert.equal(await latest, null);
    assert.deepEqual(errors, [current]);
    assert.ok(await retry);
    loader.dispose();
  }
});

function rejectWithShadowedCatch(error) {
  const promise = Promise.reject(error);
  Object.defineProperty(promise, 'catch', { get() { throw new Error('must not read public catch'); } });
  return promise;
}

test('cleanup and error hooks contain synchronous throws and shadowed-catch rejections after stop', async () => {
  const entered = deferred(), blocked = deferred();
  const sync = new Error('synchronous cleanup failure');
  const asyncFailure = new Error('asynchronous cleanup failure');
  const loaded = { loaded: true }, late = { late: true };
  const { loader, closed, errors } = harness({ fixtures: [LEFT, RIGHT],
    decode(_bytes, entry) {
      if (entry.id === LEFT.id) return loaded;
      entered.resolve();
      return blocked.promise;
    },
    dispose(asset) {
      if (asset === loaded) throw sync;
      return rejectWithShadowedCatch(asyncFailure);
    },
    onError(error) {
      if (error === sync) throw new Error('synchronous reporter failure');
      return rejectWithShadowedCatch(new Error('asynchronous reporter failure'));
    },
  });
  assert.strictEqual(await loader.loadPack(LEFT.id), loaded);
  const pending = loader.loadPack(RIGHT.id);
  await reached(entered, pending);
  assert.doesNotThrow(() => loader.dispose());
  await promptlyNull(pending);
  blocked.resolve(late);
  await turn();
  assert.deepEqual(closed, [loaded, late]);
  assert.deepEqual(errors, [sync, asyncFailure]);
});

test('a never-settling error hook cannot delay null or a later successful request', async () => {
  const blocked = deferred();
  let attempt = 0;
  const { loader, errors } = harness({ fetch() {
    if (attempt++ === 0) throw new Error('current failure');
    return LEFT.bytes;
  }, onError: () => blocked.promise });
  await promptlyNull(loader.loadPack(LEFT.id));
  assert.equal(errors.length, 1);
  assert.deepEqual(await loader.loadPack(LEFT.id), { id: LEFT.id });
  loader.dispose();
  blocked.resolve();
});
