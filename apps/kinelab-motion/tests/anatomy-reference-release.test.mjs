import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createAssetLoader } from '../src/anatomy/asset-loader.mjs';
import { REFERENCE_ATLAS_RELEASE as release, REFERENCE_ATLAS_LIVE_BINDINGS } from '../src/anatomy/reference-atlas-release.mjs';
import { REFERENCE_ATLAS_REVIEWED_ASSETS as pins } from '../src/anatomy/reference-atlas-pins.mjs';

const app = new URL('../', import.meta.url);
const offline = new URL('../../tools/kinelab-anatomy-offline/reference-atlas/', app);
const pack = new URL('pack/', offline);
const metadata = JSON.parse(readFileSync(new URL('assets/anatomy/bodyparts3d-4-0/asset-metadata.json', pack), 'utf8'));
const selectionBytes = readFileSync(new URL('selection.json', offline));
const selection = JSON.parse(selectionBytes);
const sourceLockBytes = readFileSync(new URL('input/source-lock.json', offline));
const sourceLock = JSON.parse(sourceLockBytes);
const licenceReview = JSON.parse(readFileSync(new URL('licence-review.json', offline), 'utf8'));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const actualBytes = new Map(release.manifest.assets.map(entry => [entry.id, readFileSync(new URL(entry.path, pack))]));
const expectedParts = {
  elbow: {
    bone: ['humerus', 'radius', 'ulna'],
    muscle: ['biceps-short-head', 'biceps-long-head', 'triceps-long-head', 'triceps-medial-head', 'triceps-lateral-head'],
  },
  knee: {
    bone: ['femur', 'tibia', 'fibula', 'patella'],
    muscle: ['rectus-femoris', 'vastus-lateralis', 'semitendinosus', 'biceps-femoris-long-head'],
  },
};

function frozenObjects(value, objects = new Set()) {
  if (!value || typeof value !== 'object' || objects.has(value)) return objects;
  assert.ok(Object.isFrozen(value), 'release records must be deeply immutable');
  objects.add(value);
  for (const child of Object.values(value)) frozenObjects(child, objects);
  return objects;
}

// Inspect actual binary position values rather than trusting JSON accessor bounds.
// This intentionally accepts only the audited static single-structure GLB format.
function geometry(bytes, entry) {
  assert.equal(bytes.readUInt32LE(0), 0x46546c67);
  assert.equal(bytes.readUInt32LE(4), 2);
  assert.equal(bytes.readUInt32LE(8), bytes.length);
  const jsonLength = bytes.readUInt32LE(12);
  assert.equal(bytes.readUInt32LE(16), 0x4e4f534a);
  const document = JSON.parse(bytes.subarray(20, 20 + jsonLength).toString('utf8'));
  const binHeader = 20 + jsonLength;
  assert.equal(bytes.readUInt32LE(binHeader + 4), 0x004e4942);
  const binary = bytes.subarray(binHeader + 8);
  assert.equal(bytes.readUInt32LE(binHeader), binary.length);
  assert.equal(document.nodes.length, 1);
  assert.equal(document.meshes.length, 1);
  assert.equal(document.nodes[0].name, entry.id);
  assert.equal(document.nodes[0].extras.side, entry.side);
  assert.equal(document.nodes[0].extras.referenceOnly, true);
  for (const key of ['matrix', 'translation', 'rotation', 'scale', 'skin']) assert.equal(document.nodes[0][key], undefined);
  for (const key of ['skins', 'animations', 'images', 'textures']) assert.equal(document[key], undefined);
  const [primitive] = document.meshes[0].primitives;
  assert.equal(document.meshes[0].primitives.length, 1);
  assert.equal(primitive.mode, 4);
  const position = document.accessors[primitive.attributes.POSITION];
  const positionView = document.bufferViews[position.bufferView];
  assert.equal(position.componentType, 5126);
  assert.equal(position.type, 'VEC3');
  assert.equal(positionView.buffer, 0);
  assert.equal(positionView.byteStride, undefined);
  assert.equal(positionView.byteLength, position.count * 12);
  const offset = (positionView.byteOffset ?? 0) + (position.byteOffset ?? 0);
  const bounds = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  for (let vertex = 0; vertex < position.count; vertex++) {
    for (let axis = 0; axis < 3; axis++) {
      const value = binary.readFloatLE(offset + vertex * 12 + axis * 4);
      assert.ok(Number.isFinite(value));
      if (axis === 0) assert.ok(entry.side === 'left' ? value > 0 : value < 0, `${entry.id} source laterality`);
      bounds.min[axis] = Math.min(bounds.min[axis], value);
      bounds.max[axis] = Math.max(bounds.max[axis], value);
    }
  }
  assert.deepEqual(position.min, bounds.min, `${entry.id} minimum bounds`);
  assert.deepEqual(position.max, bounds.max, `${entry.id} maximum bounds`);
  const indices = document.accessors[primitive.indices];
  assert.equal(indices.type, 'SCALAR');
  assert.equal(indices.count % 3, 0);
  return { bounds, triangles: indices.count / 3, vertices: position.count,
    geometryBytes: document.bufferViews.reduce((sum, view) => sum + view.byteLength, 0),
    extras: document.nodes[0].extras };
}

test('the released 32 local GLBs pass real loader admission against separate immutable literal pins', async () => {
  assert.equal(release.id, 'bodyparts3d-4-0-regions-v1');
  assert.equal(release.manifest.version, 1);
  assert.equal(release.manifest.assets.length, 32);
  assert.equal(pins.length, 32);
  assert.strictEqual(release.reviewedAssets, pins);
  const candidates = frozenObjects(release.manifest.assets);
  for (const object of frozenObjects(pins)) assert.ok(!candidates.has(object), 'pins cannot alias the candidate graph');
  frozenObjects(release);

  // The exported review inventory must be authored JSON data. A runtime clone,
  // import of the candidate, or computed pin expression cannot pass this audit.
  const pinSource = readFileSync(new URL('../src/anatomy/reference-atlas-pins.mjs', import.meta.url), 'utf8');
  const literal = pinSource.match(/export const REFERENCE_ATLAS_REVIEWED_ASSETS = freeze\((\[[\s\S]*\])\);?\s*$/)?.[1];
  assert.ok(literal, 'review pins must remain an independent literal inventory');
  assert.deepEqual(JSON.parse(literal), pins);
  assert.deepEqual(release.manifest.assets, pins);

  const fetched = [], decoded = [], disposed = [], errors = [];
  const byPath = new Map(release.manifest.assets.map(entry => [entry.path, entry]));
  const loader = createAssetLoader({ manifest: release.manifest, reviewedAssets: pins,
    fetchAsset(path) {
      assert.ok(byPath.has(path), 'only admitted local asset paths are read');
      fetched.push(path);
      return new Uint8Array(actualBytes.get(byPath.get(path).id));
    },
    decode(bytes, entry) {
      assert.equal(bytes.length, entry.bytes, entry.id);
      assert.equal(hash(bytes), entry.sha256, entry.id);
      decoded.push(entry.id);
      return { id: entry.id };
    },
    dispose(asset) { disposed.push(asset.id); },
    onError(error) { errors.push(error); },
  });
  try {
    for (const entry of release.manifest.assets) assert.equal((await loader.loadPack(entry.id))?.id, entry.id);
  } finally { loader.dispose(); }
  assert.deepEqual(errors, []);
  assert.equal(new Set(fetched).size, 32);
  assert.deepEqual(decoded, release.manifest.assets.map(entry => entry.id));
  assert.deepEqual(disposed, decoded);
});

test('exact regional membership, source laterality, metre bounds and geometry stay inside the audited release limits', () => {
  assert.deepEqual(release.budgets, { maxRegionAssets: 8, maxRegionTriangles: 27000,
    maxRegionTransferBytes: 550000, maxRegionGeometryBytes: 550000, maxDevicePixelRatio: 1.5 });
  assert.deepEqual(release.regions.map(region => region.id), ['left-elbow', 'right-elbow', 'left-knee', 'right-knee']);
  const byId = new Map(release.manifest.assets.map(entry => [entry.id, entry]));
  const selected = new Map(selection.structures.map(entry => [entry.id, entry]));
  const reports = new Map(metadata.assets.map(entry => [entry.id, entry]));
  const covered = new Set();
  assert.equal(selected.size, 32);
  assert.equal(reports.size, 32);

  for (const region of release.regions) {
    const [side, joint] = region.id.split('-');
    assert.equal(region.side, side);
    assert.equal(region.jointId, joint);
    const expected = Object.entries(expectedParts[joint]).flatMap(([kind, suffixes]) =>
      suffixes.map(suffix => ({ id: `bp3d-${side}-${suffix}`, kind })));
    assert.deepEqual(region.assetIds, expected.map(row => row.id));
    assert.equal(region.assetIds.length, release.budgets.maxRegionAssets);
    assert.deepEqual(region.structures.map(({ id, assetId, kind }) => ({ id, assetId, kind })),
      expected.map(row => ({ ...row, assetId: row.id })));
    let transfer = 0, triangles = 0, geometryBytes = 0;
    const bounds = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
    for (const { id, kind } of expected) {
      assert.ok(!covered.has(id), 'a source structure belongs to exactly one released region');
      covered.add(id);
      const entry = byId.get(id), source = selected.get(id), report = reports.get(id);
      assert.equal(entry.metersPerUnit, 1);
      assert.equal(entry.side, side);
      assert.equal(entry.parent, null);
      assert.equal(entry.lod, 0);
      assert.equal(source.region, region.id);
      assert.equal(source.side, side);
      assert.equal(source.kind, kind);
      const measured = geometry(actualBytes.get(id), entry);
      assert.equal(measured.extras.kind, kind);
      assert.equal(measured.extras.conceptId, source.conceptId);
      assert.equal(measured.extras.label, report.title);
      const structure = region.structures.find(row => row.id === id);
      assert.equal(structure.label, report.title[0].toUpperCase() + report.title.slice(1));
      assert.deepEqual(measured.bounds, report.bounds);
      assert.equal(measured.triangles, report.triangles);
      assert.equal(measured.vertices, report.vertices);
      assert.equal(measured.geometryBytes, report.decodedGeometryBytes);
      transfer += actualBytes.get(id).length;
      triangles += measured.triangles;
      geometryBytes += measured.geometryBytes;
      for (let axis = 0; axis < 3; axis++) {
        bounds.min[axis] = Math.min(bounds.min[axis], measured.bounds.min[axis]);
        bounds.max[axis] = Math.max(bounds.max[axis], measured.bounds.max[axis]);
      }
    }
    assert.deepEqual(region.bounds, bounds, region.id);
    assert.ok(transfer <= release.budgets.maxRegionTransferBytes, `${region.id} transfer budget`);
    assert.ok(triangles <= release.budgets.maxRegionTriangles, `${region.id} triangle budget`);
    assert.ok(geometryBytes <= release.budgets.maxRegionGeometryBytes, `${region.id} decoded geometry budget`);
  }
  assert.deepEqual([...covered].sort(), [...byId.keys()].sort());
});

test('source and licence records remain traceable to release 4.0 while all patient/live qualification stays held', () => {
  assert.equal(selection.dataset, 'BodyParts3D');
  assert.equal(selection.release, '4.0');
  assert.equal(metadata.release, '4.0');
  assert.equal(sourceLock.release, '4.0');
  assert.equal(hash(selectionBytes), sourceLock.selectionSha256);
  assert.equal(hash(selectionBytes), metadata.selectionSha256);
  assert.equal(hash(sourceLockBytes), metadata.sourceLockSha256);
  assert.equal(sourceLock.sourceArchiveHash, 'ac7d9ab0b3d75b4c75445f0f39e3782f309bbb321d2191f449773107ae504793');
  assert.equal(sourceLock.sourceArchiveBytes, 142717267);
  const reports = new Map(metadata.assets.map(entry => [entry.id, entry]));
  const sourceMeshes = new Map(sourceLock.meshes.map(entry => [entry.elementId, entry]));
  for (const entry of release.manifest.assets) {
    const report = reports.get(entry.id), sourceMesh = sourceMeshes.get(report.sourceElementId);
    assert.equal(entry.source.url, sourceLock.sourceArchiveUrl);
    assert.equal(entry.source.version, '4.0 (2013-06-19), ISA obj_99');
    assert.equal(entry.source.assetId, [report.conceptId, report.representationId, report.sourceElementId].join('/'));
    assert.equal(entry.source.path, sourceMesh.archivePath);
    assert.equal(report.sourceSha256, sourceMesh.sha256);
    assert.deepEqual(entry.source, report.source);
    assert.equal(entry.license.id, 'CC-BY-4.0');
    assert.equal(entry.license.attribution, release.source.attribution);
    assert.deepEqual(entry.license, report.license);
    assert.match(entry.license.changes, /OBJ.*GLB2/);
    assert.match(entry.license.changes, /Y-up metres/);
    assert.equal(report.liveJointFrame, null);
  }
  // These are evidence-record checks, not a fresh legal or clinical review.
  assert.equal(licenceReview.license, 'CC-BY-4.0');
  assert.equal(licenceReview.anatomicalExpertReview, 'pending');
  const evidence = new Map(licenceReview.evidence.map(row => [row.purpose, row]));
  assert.equal(evidence.get('grant')?.url, release.source.licenseUrl);
  assert.equal(evidence.get('header-clarification')?.url, metadata.licenseClarificationUrl);
  for (const purpose of ['grant', 'header-clarification']) {
    assert.match(evidence.get(purpose).sha256, /^[a-f0-9]{64}$/);
    assert.ok(evidence.get(purpose).bytes > 0);
    assert.match(evidence.get(purpose).accessDate, /^\d{4}-\d{2}-\d{2}$/);
  }
  assert.equal(release.source.licenseUrl, 'https://dbarchive.biosciencedbc.jp/en/bodyparts3d/lic.html');
  const credits = readFileSync(new URL('assets/anatomy/bodyparts3d-4-0/CREDITS.md', pack), 'utf8');
  for (const text of [release.source.attribution, release.source.licenseUrl, metadata.licenseClarificationUrl,
    'https://creativecommons.org/licenses/by/4.0/', 'https://doi.org/10.1093/nar/gkn613']) assert.ok(credits.includes(text));
  assert.equal(metadata.coordinates.outputUnits, 'metres');
  assert.equal(metadata.coordinates.sourceToViewer, '[x, y, z] -> [x, z, -y] / 1000');
  assert.equal(metadata.review.patientRegistration, 'not performed');
  assert.equal(release.qualification.anatomicalExpertReview, 'pending');
  assert.equal(release.qualification.clinicalValidation, 'not performed');
  assert.match(release.qualification.liveRegistration, /^held:/);
  assert.deepEqual(REFERENCE_ATLAS_LIVE_BINDINGS, []);
  assert.ok(Object.isFrozen(REFERENCE_ATLAS_LIVE_BINDINGS));
});
