import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { reconcileSelectedId, searchStructures, validateCatalog } from './input/catalog.mjs';
import { validateNeuroSchematic } from './input/neuro-schematic.mjs';

// RED control: use the unguarded join of the actual pinned modules, not a stub.
const buildFixtureSchematic = process.env.ATLAS_JOIN_BASELINE === 'direct-t26'
  ? (input) => validateNeuroSchematic(input?.routes, input?.catalog)
  : (await import('./atlas-schematic.mjs')).buildFixtureSchematic;

const read = (path) => readFileSync(new URL(path, import.meta.url));
const fixture = () => JSON.parse(read('./atlas-fixture.json'));
const validate = ({ records, sourceIds }, meshIds = []) => validateCatalog(records, { sourceIds, meshIds });
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const heldIds = [
  'eyes', 'cerebrum', 'hindbrain', 'muscles', 'cranium', 'jaw', 'skin',
  'hand_b_10_11', 'hand_b_11_12', 'hand_b_13_14', 'hand_b_14_15', 'hand_b_15_16',
  'hand_b_17_18', 'hand_b_18_19', 'hand_b_19_20', 'hand_b_1_2', 'hand_b_2_3',
  'hand_b_3_4', 'hand_b_5_6', 'hand_b_6_7', 'hand_b_7_8', 'hand_b_9_10', 'hand_palm'
];

function assertDeepFrozen(value) {
  if (value && typeof value === 'object') {
    assert.ok(Object.isFrozen(value));
    for (const child of Object.values(value)) assertDeepFrozen(child);
  }
}

test('T25 → T26 preserves ordered IDs in a detached, source-labeled fictional schematic', () => {
  const sample = fixture();
  sample.records[1].clinicalNote = 'TEST SENTINEL: do not copy this field.';
  const catalog = validate(sample);
  assert.ok(catalog);
  const [selected] = searchStructures(catalog, 'demo start', { system: 'fictional-signal' });
  assert.equal(selected.id, 'fixture-signal-seed');
  const workshop = { id: 'fixture-workshop-card', label: 'Fictional workshop card F-01 (test only)' };
  const notes = { id: 'fixture-node-notes', label: 'Fictional node notes F-02 (test only)' };
  const expected = {
    scope: 'fictional-education-only',
    notice: 'Fictional teaching example only. No model or asset admission.',
    routes: [{
      id: 'fixture-relay-demo', kind: 'schematic', interpretation: 'Illustrative reference only',
      source: workshop,
      path: [
        { id: 'fixture-signal-seed', sources: [workshop] },
        { id: 'fixture-signal-repeater', sources: [workshop, notes] }
      ]
    }]
  };
  const schematic = buildFixtureSchematic({ catalog, routes: sample.routes });
  assert.deepEqual(schematic, expected, 'detached output must carry explicit fixture labels and no admission fields');
  assert.equal(reconcileSelectedId(catalog, schematic.routes[0].path[0].id), selected.id);
  assert.notStrictEqual(schematic.routes[0].path[0], selected);
  sample.routes[0].pathIds.reverse();
  sample.routes[0].sourceRef = 'fixture-node-notes';
  sample.records[1].sourceRefs.length = 0;
  assert.deepEqual(schematic, expected);
  assertDeepFrozen(schematic);
});

test('the join requires the original T25 validated catalog, not raw rows or a cloned brand', () => {
  const sample = fixture();
  const catalog = validate(sample);
  assert.ok(catalog);
  for (const unbranded of [sample.records, structuredClone(catalog), Object.freeze([...catalog])]) {
    assert.equal(buildFixtureSchematic({ catalog: unbranded, routes: sample.routes }), null);
  }
});

test('T25 rejects missing citation/license, unknown citation and duplicate ID before the join', () => {
  for (const [reason, change] of [
    ['missing sourceRefs', ({ records }) => { delete records[0].sourceRefs; }],
    ['empty sourceRefs', ({ records }) => { records[0].sourceRefs = []; }],
    ['unknown sourceRef', ({ records }) => { records[0].sourceRefs = ['fixture-unlisted']; }],
    ['missing license', ({ records }) => { delete records[0].license; }],
    ['duplicate ID', ({ records }) => { records[0].id = records[1].id; }]
  ]) {
    const sample = fixture();
    change(sample);
    const catalog = validate(sample);
    assert.equal(catalog, null, reason);
    assert.equal(buildFixtureSchematic({ catalog, routes: sample.routes }), null, reason);
  }
});

test('T26 rejects a route with a missing citation, missing node, or citation not shared by all nodes', () => {
  const sample = fixture();
  const catalog = validate(sample);
  assert.ok(catalog);
  for (const [reason, change] of [
    ['missing route citation', (route) => { delete route.sourceRef; }],
    ['unknown route citation', (route) => { route.sourceRef = 'fixture-unlisted'; }],
    ['unknown path node', (route) => { route.pathIds[1] = 'fixture-missing-node'; }],
    ['known citation with incomplete coverage', (route) => { route.sourceRef = 'fixture-node-notes'; }]
  ]) {
    const route = structuredClone(sample.routes[0]);
    change(route);
    assert.equal(buildFixtureSchematic({ catalog, routes: [route] }), null, reason);
  }
});

test('a T25- and T26-valid citation needs a label in the adapter’s fixed fixture registry', () => {
  const sample = fixture();
  sample.sourceIds.push('fixture-unlabeled');
  for (const row of sample.records) row.sourceRefs.push('fixture-unlabeled');
  sample.routes[0].sourceRef = 'fixture-unlabeled';
  const catalog = validate(sample);
  assert.ok(catalog);
  assert.ok(validateNeuroSchematic(sample.routes, catalog));
  assert.equal(buildFixtureSchematic({ catalog, routes: sample.routes }), null, 'caller allowlist is not a display citation');
});

test('already-admitted fields are refused, not silently treated as fixture provenance', () => {
  const sample = fixture();
  const plain = { catalog: validate(sample), routes: sample.routes };
  assert.ok(plain.catalog);
  const manifest = JSON.parse(read('./input/manifest.json'));
  const pretendAdmission = { id: 'cerebrum', admitted: true };
  const hidden = Object.defineProperty({ ...plain }, 'admitted', { value: true });
  for (const input of [
    { ...plain, admitted: true }, { ...plain, admitted: false }, hidden,
    Object.assign(Object.create({ admitted: true }), plain),
    { ...plain, assets: [pretendAdmission] }, { ...plain, manifest },
    { ...plain, manifest: { version: 1, assets: [pretendAdmission] } }
  ]) {
    assert.equal(buildFixtureSchematic(input), null, 'an envelope cannot include any admission metadata');
  }
  for (const admitted of [true, false]) {
    assert.equal(buildFixtureSchematic({ ...plain, routes: [{ ...sample.routes[0], admitted }] }), null);
    const altered = fixture();
    altered.records[0].admitted = admitted;
    assert.equal(validate(altered), null);
  }
  assert.equal(buildFixtureSchematic({ ...plain, catalog: manifest }), null, 'T02 manifest is not a T25 catalog');
});

test('even a valid T25 fixture mesh is refused, on a path and off it', () => {
  for (const id of ['fixture-signal-seed', 'fixture-signal-spare']) {
    const sample = fixture();
    sample.records.find((row) => row.id === id).meshId = 'fixture-test-mesh';
    const catalog = validate(sample, ['fixture-test-mesh']);
    assert.ok(catalog);
    assert.ok(validateNeuroSchematic(sample.routes, catalog));
    assert.equal(buildFixtureSchematic({ catalog, routes: sample.routes }), null, `mesh on ${id}`);
  }
});

test('T02 manifest stays byte-pinned and empty, and all 23 exact upstream holds stay pinned', () => {
  const manifest = read('./input/manifest.json');
  const candidates = read('./input/asset-candidates.csv');
  assert.equal(sha256(manifest), 'a8174f5941573d1acd5d5df5dee4bca235701e21c29685694d143512d3247acf');
  assert.equal(sha256(candidates), '12e3965affe6ebbf6605134e31def83fbd681ffbd11430909828e23416a7413f');
  assert.deepEqual(JSON.parse(manifest), { version: 1, assets: [] });
  const [header, ...lines] = candidates.toString('utf8').trimEnd().split(/\r?\n/);
  const statusColumn = header.split(',').indexOf('redistribution_status');
  assert.notEqual(statusColumn, -1);
  const rows = lines.map((line) => line.split(',')); // The byte-pinned CSV has no quoted fields.
  assert.deepEqual(rows.map((row) => row[0]), heldIds);
  assert.ok(rows.every((row) => row[statusColumn] === 'HOLD: exact source mapping and output hash not reviewed'));

  const sample = fixture();
  const catalog = validate(sample);
  assert.ok(buildFixtureSchematic({ catalog, routes: sample.routes }));
  for (const heldId of heldIds) {
    const route = { ...sample.routes[0], pathIds: ['fixture-signal-seed', heldId] };
    assert.equal(buildFixtureSchematic({ catalog, routes: [route] }), null, heldId);
  }
  assert.deepEqual(read('./input/manifest.json'), manifest);
  assert.deepEqual(read('./input/asset-candidates.csv'), candidates);
});
