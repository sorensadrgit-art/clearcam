import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { validateManifest as validate } from '../src/anatomy/asset-manifest.mjs';

const reviewedFixture = () => ({
  id: 'test-head', path: 'assets/anatomy/fixtures/test-head.glb',
  sha256: 'ab'.repeat(32), bytes: 128, metersPerUnit: 1, side: 'midline', parent: null, lod: 0,
  source: { url: 'https://example.invalid/reference/v1/tree', version: 'v1', assetId: 'demo-1', path: 'demo.obj' },
  license: { id: 'CC-BY-4.0', attribution: 'Invented metadata for a test; not a clearance', changes: 'Converted to GLB' },
});
const manifest = (...assets) => ({ version: 1, assets });

// The test registry stands in for a separately reviewed, source-controlled inventory.
test('a complete entry matching reviewed metadata exactly is accepted', async () => {
  const asset = reviewedFixture();
  assert.deepEqual(validate(manifest(asset), { reviewedAssets: [reviewedFixture()] }), { valid: true, errors: [] });
});

test('an entry cannot clear itself or pass without a separate review', async () => {
  for (const asset of [reviewedFixture(), { ...reviewedFixture(), approved: true }]) {
    assert.equal(validate(manifest(asset)).valid, false);
  }
});

test('replacing any reviewed metadata, even with another well-formed value, invalidates clearance', async () => {
  const asset = reviewedFixture();
  for (const entry of [
    { ...asset, sha256: 'cd'.repeat(32) },
    { ...asset, bytes: 130 },
    { ...asset, path: 'assets/anatomy/fixtures/other.glb' },
    { ...asset, source: { ...asset.source, url: 'https://elsewhere.invalid/reference/v1/tree' } },
    { ...asset, source: { ...asset.source, assetId: 'demo-2' } },
    { ...asset, license: { ...asset.license, attribution: 'Other attribution' } },
    { ...asset, license: { ...asset.license, changes: 'Translated' } },
  ]) {
    assert.equal(validate(manifest(entry), { reviewedAssets: [reviewedFixture()] }).valid, false, entry);
  }
});

for (const field of ['license', 'sha256']) {
  test(`a candidate missing only ${field} fails even with a complete independent review`, () => {
    const candidate = reviewedFixture();
    delete candidate[field];
    assert.deepEqual(validate(manifest(candidate), { reviewedAssets: [reviewedFixture()] }), {
      valid: false, errors: ['Entry 0: invalid fields'],
    });
  });
}

test('malformed candidate fields fail validation against a well-formed review', () => {
  const asset = reviewedFixture();
  for (const [entry, field] of [
    [{ ...asset, path: 'assets/anatomy/../test-head.glb' }, 'local GLB path'],
    [{ ...asset, sha256: 'ab'.repeat(31) }, 'SHA-256'],
    [{ ...asset, bytes: 0 }, 'byte count'],
    [{ ...asset, source: { ...asset.source, version: '' } }, 'source provenance'],
    [{ ...asset, license: { ...asset.license, attribution: '' } }, 'license or attribution'],
  ]) {
    assert.deepEqual(validate(manifest(entry), { reviewedAssets: [reviewedFixture()] }), {
      valid: false, errors: [`Entry 0: invalid ${field}`],
    });
  }
});

test('a well-formed candidate fails if the separate review input is ill-formed', () => {
  const asset = reviewedFixture();
  for (const entry of [
    null, {}, { ...asset, path: 'https://example.invalid/model.glb' },
    { ...asset, path: 'assets/anatomy/../test-head.glb' },
    { ...asset, path: 'assets/anatomy/fixtures/test-head.gltf' },
    { ...asset, path: 'assets/anatomy/fixtures/test-head.glb?download' },
    { ...asset, path: 'assets/anatomy/fixtures/test-head.glb\n' },
    { ...asset, sha256: 'a'.repeat(63) }, { ...asset, sha256: 'AB'.repeat(32) },
    { ...asset, bytes: 0 }, { ...asset, metersPerUnit: Infinity },
    { ...asset, license: { ...asset.license, id: 'MIT' } }, { ...asset, license: undefined },
    { ...asset, source: { ...asset.source, version: '' } },
  ]) {
    assert.deepEqual(validate(manifest(asset), { reviewedAssets: [entry] }), {
      valid: false, errors: ['Invalid or duplicate reviewed entry'],
    });
  }
});

test('duplicate IDs, duplicate paths, dangling parents and parent cycles fail closed', async () => {
  const head = reviewedFixture();
  const jaw = { ...head, id: 'test-jaw', path: 'assets/anatomy/fixtures/test-jaw.glb', parent: head.id };
  assert.equal(validate(manifest(head, jaw), { reviewedAssets: [head, jaw] }).valid, true);
  for (const entries of [[head, head], [head, { ...jaw, path: head.path }], [jaw], [{ ...head, parent: jaw.id }, jaw]]) {
    assert.equal(validate(manifest(...entries), { reviewedAssets: entries }).valid, false);
  }
});

test('the checked-in manifest is well-formed without granting unpublished assets clearance', async () => {
  const text = await readFile(new URL('../assets/anatomy/manifest.json', import.meta.url), 'utf8');
  const packaged = JSON.parse(text);
  assert.deepEqual(validate(packaged), { valid: true, errors: [] });
  assert.equal(validate({ ...packaged, assets: [...packaged.assets, reviewedFixture()] }).valid, false);
  assert.equal(validate({ ...packaged, version: 2 }).valid, false);
  assert.equal(validate(null).valid, false);
});
