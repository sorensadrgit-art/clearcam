import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { searchStructures } from '../src/anatomy/catalog.mjs';
import { createStudyReleaseInventory, loadStudyRelease, LOCAL_STUDY_RELEASE_INVENTORY } from '../src/anatomy/study-release.mjs';
import { challengeStudyText, STUDY_SAMPLE_TEXT, syntheticStudyManifest } from './fixtures/study-release-fixture.mjs';

const open = (manifest) => loadStudyRelease(createStudyReleaseInventory(manifest));
const pin = (bytes) => {
  const manifest = syntheticStudyManifest();
  Object.assign(manifest.entries[0], { bytes, byteLength: bytes.byteLength,
    sha256: createHash('sha256').update(bytes).digest('hex') });
  return manifest;
};
const encoded = (text) => new TextEncoder().encode(text);
const pack = () => JSON.parse(STUDY_SAMPLE_TEXT);

// The fixed positive uses a hard-coded digest; re-pinning intentionally bad input in
// the negatives exercises schema validation without bypassing the byte gate.
test('bundled inventory is empty, while an exact pinned fixture yields an immutable searchable catalog and conceptual route', async () => {
  assert.deepEqual(await loadStudyRelease(LOCAL_STUDY_RELEASE_INVENTORY), { kind: 'empty' });
  const { kind, content } = await open(syntheticStudyManifest());
  assert.equal(kind, 'admitted');
  assert.equal(content.classification, 'synthetic-test');
  assert.equal(content.version, 1);
  const [selected] = searchStructures(content.catalog, '  SKY PIVOT ', { system: 'Stops' });
  assert.deepEqual([selected.id, selected.meshId], ['study-indigo', 'study-mesh-indigo']);
  assert.equal(content.routes[0].interpretation, 'Illustrative reference only');
  assert.deepEqual(content.routes[0].pathIds, ['study-copper', 'study-indigo', 'study-paper']);
  for (const member of [content, content.catalog, selected, selected.aliases, content.routes[0].pathIds]) {
    assert.ok(Object.isFrozen(member));
  }
});

test('the release pin covers exact bytes and the inventory privately snapshots its input', async () => {
  const changed = STUDY_SAMPLE_TEXT.replace('Invented solids atlas', 'Invented solids model');
  const changedManifest = syntheticStudyManifest(changed);
  assert.equal(changedManifest.entries[0].bytes.byteLength, changedManifest.entries[0].byteLength);
  assert.equal((await open(changedManifest)).kind, 'unavailable');
  for (const text of [STUDY_SAMPLE_TEXT + '\n', STUDY_SAMPLE_TEXT.replace('1,"classification"', '2,"classification"')]) {
    assert.equal((await open(syntheticStudyManifest(text))).kind, 'unavailable');
  }
  const mutable = syntheticStudyManifest();
  const inventory = createStudyReleaseInventory(mutable);
  mutable.entries[0].bytes.fill(0);
  mutable.entries[0].sha256 = '0'.repeat(64);
  mutable.activeId = null;
  assert.equal((await loadStudyRelease(inventory)).kind, 'admitted');
});

test('canonically equivalent queries find the exact authored names and aliases without changing release bytes', async () => {
  const value = pack();
  const alias = 'Cafe\u0301 / Caf\u00e9 pivot';
  value.structures[1].aliases = [alias, 'point Caf\u00e9'];
  value.structures[0].name = 'Balanc\u0327on';
  value.sources[0].title = 'Invented Cafe\u0301 notes';
  const text = JSON.stringify(value);
  const manifest = pin(encoded(text));
  const result = await open(manifest);
  assert.equal(result.kind, 'admitted');
  for (const query of [' CAF\u00c9 /', '/ Cafe\u0301 pivot', 'POINT CAFE\u0301']) {
    const [indigo] = searchStructures(result.content.catalog, query);
    assert.equal(indigo?.id, 'study-indigo', `canonical alias should resolve for ${JSON.stringify(query)}`);
    assert.equal(indigo.meshId, 'study-mesh-indigo');
    assert.equal(indigo.aliases[0], alias, 'display text stays authored');
  }
  assert.equal(searchStructures(result.content.catalog, 'BALAN\u00c7ON')[0]?.id, 'study-copper');
  assert.equal(result.content.structureAttribution('study-indigo').description.sources[0].title, 'Invented Cafe\u0301 notes');

  const changed = encoded(text.replace(alias, 'Caf\u00e9 / Cafe\u0301 pivot'));
  assert.equal(changed.byteLength, manifest.entries[0].byteLength);
  manifest.entries[0].bytes = changed;
  assert.deepEqual(await open(manifest), { kind: 'unavailable', reason: 'integrity' }, 'equivalent text is not the same release bytes');
});

test('alias search treats visible whitespace consistently without normalizing the authored text or pin', async () => {
  const value = pack();
  const alias = 'sky  pivot point';
  value.structures[1].aliases = [alias];
  const text = JSON.stringify(value);
  const manifest = pin(encoded(text));
  const { kind, content } = await open(manifest);
  assert.equal(kind, 'admitted');
  for (const query of ['SKY PIVOT POINT', 'sky    pivot point', ' sky\tpivot  point ']) {
    const [match] = searchStructures(content.catalog, query);
    assert.equal(match?.id, 'study-indigo', JSON.stringify(query));
    assert.deepEqual(match.aliases, [alias]);
  }
  manifest.entries[0].bytes = encoded(text.replace(alias, 'sky pivot  point'));
  assert.equal((await open(manifest)).kind, 'unavailable');
});

test('alias search treats a word joiner as display-equivalent without changing authored text or pin', async () => {
  const value = pack();
  const alias = 'sky\u2060 pivot';
  value.structures[1].aliases = [alias];
  const text = JSON.stringify(value);
  const manifest = pin(encoded(text));
  const { kind, content } = await open(manifest);
  assert.equal(kind, 'admitted');
  for (const query of ['SKY PIVOT', 'sky pivot', 'sky\u2060 pivot']) {
    const [match] = searchStructures(content.catalog, query);
    assert.equal(match?.id, 'study-indigo', JSON.stringify(query));
    assert.deepEqual(match.aliases, [alias], 'display text stays authored');
  }
  manifest.entries[0].bytes = encoded(text.replace(alias, 'sky pivot'));
  assert.equal((await open(manifest)).kind, 'unavailable');
});

test('a tall asymmetric practical target retains admission and has a ring-safe visual cue', async () => {
  const { kind, content } = await open(pin(encoded(challengeStudyText('tall'))));
  assert.equal(kind, 'admitted', 'a valid linked, attributed target must not fail the entire pack at the atlas lens');
  const practical = content.createPractical();
  const item = practical.next();
  const { items, width, height } = practical.preview(item);
  const [target] = items.filter(({ marked }) => marked);
  assert.ok(target?.faces.length);
  const [x, y] = target.center;
  assert.ok(x - target.radius > 0 && x + target.radius < width && y - target.radius > 0 && y + target.radius < height);
  assert.equal(practical.reveal(), null);
  assert.equal(practical.answer(item, '2'), true);
  assert.deepEqual(practical.score(), { correct: 1, answered: 1, total: 1 });
});

test('unbranded inventory, invalid selection, review mismatch and oversized entries never give content', async () => {
  assert.equal((await loadStudyRelease(syntheticStudyManifest())).kind, 'unavailable');
  const edit = (change) => { const value = syntheticStudyManifest(); change(value); return value; };
  const changes = [
    (value) => { value.activeId = 'study-absent'; },
    (value) => { value.activeId = null; },
    (value) => { value.activeId = 'https://example.invalid/pack'; },
    (value) => { value.entries.push({ ...value.entries[0] }); },
    (value) => { value.entries.push(...Array.from({ length: 9 }, (_, n) => ({ ...value.entries[0], id: `study-extra-${n}` }))); },
    (value) => { value.entries[0].byteLength = 1_000_000_000; },
    (value) => { value.entries[0].sha256 = value.entries[0].sha256.toUpperCase(); },
    (value) => { value.entries[0].rightsReviewId = 'study-wrong-review'; },
    (value) => { value.entries[0].version = 2; },
    (value) => { value.entries[0].classification = 'educational-reference'; },
    (value) => { value.entries[0].url = 'https://example.invalid/pack'; },
    (value) => { Object.defineProperty(value.entries[0], 'id', { get: () => assert.fail('read an accessor') }); },
  ];
  for (const change of changes) assert.equal((await open(edit(change))).kind, 'unavailable', change.toString());
});

const rejects = [
  ['held release schema', (value) => { value.schema = 'kinelab-review-atlas-v1'; value.status = 'review-only'; }],
  ['pending education', (value) => { value.review.educator.status = 'pending'; }],
  ['declined rights', (value) => { value.review.rights.status = 'held'; }],
  ['wrong rights scope', (value) => { value.review.rights.scope = 'personal-reading'; }],
  ['missing reviewer', (value) => { delete value.review.educator.reviewer; }],
  ['unresolved rights evidence', (value) => { value.licenses[0].evidenceRef = 'study-another-review'; }],
  ['missing license notice', (value) => { value.licenses[0].notice = ' '; }],
  ['unrecognized license', (value) => { value.licenses[0].id = 'copyright-unclear'; }],
  ['duplicate source', (value) => { value.sources.push(value.sources[0]); }],
  ['missing source locator', (value) => { value.sources[0].section = ''; }],
  ['synthetic source pretending to be external', (value) => { value.sources[0].url = 'https://example.invalid/'; }],
  ['duplicate structure', (value) => { value.structures.push(value.structures[0]); }],
  ['duplicate alias', (value) => { value.structures[0].aliases.push('WARM CONNECTOR'); }],
  ['canonically duplicate alias', (value) => { value.structures[0].aliases.push('Caf\u00e9', 'CAFE\u0301'); }],
  ['display-whitespace duplicate alias', (value) => { value.structures[0].aliases.push('warm   connector'); }],
  ['word-joiner duplicate alias', (value) => { value.structures[1].aliases.push('sky\u2060 pivot'); }],
  ['uncited structure', (value) => { value.structures[0].sourceRefs = []; }],
  ['wrong source ID', (value) => { value.structures[0].sourceRefs = ['study-missing']; }],
  ['wrong structure license', (value) => { value.structures[0].license = 'unapproved'; }],
  ['invalid structure mesh reference', (value) => { value.structures[0].meshId = 'study-missing'; }],
  ['orphan geometry', (value) => { value.structures[0].meshId = null; }],
  ['shared geometry ID', (value) => { value.structures[2].meshId = value.structures[0].meshId; }],
  ['physical measurement units', (value) => { value.geometry.units = 'mm'; }],
  ['missing mesh attribution', (value) => { delete value.geometry.meshes[0].license; }],
  ['out-of-bounds vertex', (value) => { value.geometry.meshes[0].vertices[0][1] = 90; }],
  ['zero-area triangle', (value) => { value.geometry.meshes[0].triangles[0] = [0, 1, 1]; }],
  ['out-of-range vertex index', (value) => { value.geometry.meshes[0].triangles[0][1] = 7; }],
  ['duplicate triangle', (value) => { value.geometry.meshes[0].triangles[0] = [1, 0, 3]; }],
  ['inconsistent triangle winding', (value) => { value.geometry.meshes[0].triangles[0].reverse(); }],
  ['extra remote geometry field', (value) => { value.geometry.meshes[0].url = 'https://example.invalid/model.glb'; }],
  ['missing route station', (value) => { value.routes[0].pathIds[1] = 'study-absent'; }],
  ['duplicate route', (value) => { value.routes.push(value.routes[0]); }],
  ['measurement route', (value) => { value.routes[0].kind = 'tract-measurement'; }],
  ['missing route limitation', (value) => { value.routes[0].limitation = ''; }],
  ['duplicate question', (value) => { value.questions.push(value.questions[0]); }],
  ['duplicate choice', (value) => { value.questions[0].choices.push(value.questions[0].correctChoiceId); }],
  ['canonically identical display choices with different answer IDs', (value) => {
    value.structures[0].name = 'Caf\u00e9';
    value.structures[1].name = 'Cafe\u0301';
  }],
  ['display-whitespace duplicate choices with different answer IDs', (value) => {
    value.structures[1].name = 'Copper  spindle';
  }],
  ['word-joiner duplicate choices with different answer IDs', (value) => {
    value.structures[1].name = 'Copper spindle\u2060';
  }],
  ['missing choice structure', (value) => { value.questions[0].choices[0] = 'study-missing'; }],
  ['wrong key for visual target', (value) => { value.questions[0].correctChoiceId = 'study-copper'; }],
  ['choice key outside choices', (value) => { value.questions[1].correctChoiceId = 'study-missing'; }],
  ['missing visual mesh', (value) => { value.questions[0].focusId = value.questions[0].correctChoiceId = 'study-paper'; }],
  ['missing standalone text cue', (value) => { value.questions[0].textPrompt = ''; }],
  ['unlicensed item', (value) => { value.questions[0].license = 'private-course'; }],
  ['unresolved item citation', (value) => { value.questions[0].sourceRefs = ['study-missing']; }],
  ['unapproved remote cue', (value) => { value.questions[0].imageUrl = 'https://example.invalid/course.png'; }],
];

for (const [name, change] of rejects) {
  test(`a correctly pinned pack still rejects ${name}`, async () => {
    const value = pack();
    change(value);
    const result = await open(pin(encoded(JSON.stringify(value))));
    assert.equal(result.kind, 'unavailable');
    assert.deepEqual(Object.keys(result).sort(), ['kind', 'reason'], 'rejection cannot carry pack data');
  });
}

// Add a smaller, non-anatomical tetrahedron to the existing copper mesh. It
// shares at most one vertex index and has no edges in common with the first.
function compoundStudyPack({ sharedVertex = false, shell = 'outward' } = {}) {
  const value = pack();
  const [mesh] = value.geometry.meshes;
  const origin = sharedVertex ? mesh.vertices[1] : [-.75, -.85, .3];
  const [x, y, z] = origin;
  const a = sharedVertex ? 1 : mesh.vertices.push(origin) - 1;
  const b = mesh.vertices.push([x + .25, y, z]) - 1;
  const c = mesh.vertices.push([x, y + .25, z]) - 1;
  const d = mesh.vertices.push([x + .0625, y + .0625, shell === 'flat' ? z : z - .25]) - 1;
  const faces = [[a, b, c], [b, a, d], [c, b, d], [a, c, d]];
  if (shell === 'inward') faces.forEach((face) => face.reverse());
  if (shell === 'inconsistent') faces[0].reverse();
  if (shell === 'open') faces.pop();
  mesh.triangles.push(...faces);
  return pin(encoded(JSON.stringify(value)));
}

for (const [connection, sharedVertex] of [['disjoint', false], ['vertex-touching', true]]) {
  test(`compound schematic projects both outward shells when ${connection}`, async () => {
    const { kind, content } = await open(compoundStudyPack({ sharedVertex }));
    assert.equal(kind, 'admitted');
    const { items } = content.project({ yaw: 0, pitch: 0 });
    const copper = items.find(({ id }) => id === 'study-copper');
    assert.equal(copper.faces.length, 2, 'both front caps are visible');
  });

  test(`compound schematic rejects a smaller inward shell when ${connection}`, async () => {
    const result = await open(compoundStudyPack({ sharedVertex, shell: 'inward' }));
    assert.deepEqual({ kind: result.kind, reason: result.reason }, { kind: 'unavailable', reason: 'geometry' });
  });
}

for (const shell of ['open', 'inconsistent', 'flat']) {
  test(`compound schematic rejects a smaller ${shell} shell`, async () => {
    const result = await open(compoundStudyPack({ shell }));
    assert.deepEqual({ kind: result.kind, reason: result.reason }, { kind: 'unavailable', reason: 'geometry' });
  });
}

test('strict JSON rejects escaped duplicate field names and invalid UTF-8 even when pinned', async () => {
  const duplicate = STUDY_SAMPLE_TEXT.replace('"title":"Invented', '"ti\\u0074le":"decoy","title":"Invented');
  const malformed = encoded(STUDY_SAMPLE_TEXT);
  malformed[malformed.indexOf(73)] = 0xff;
  for (const bytes of [encoded(duplicate), malformed]) {
    assert.deepEqual(await open(pin(bytes)), { kind: 'unavailable', reason: 'invalid-content' });
  }
});

test('Study release failures give bounded reasons rather than rejected text or data', async () => {
  const cases = [
    ['invalid-content', (value) => { value.schema = 'invalid-fixture-schema'; }],
    ['geometry', (value) => { value.structures[1].meshId = 'study-missing-mesh'; }],
    ['geometry', (value) => { delete value.geometry; }],
    ['attribution', (value) => { delete value.sources; }],
    ['attribution', (value) => { value.sources[0].section = ''; }],
    ['attribution', (value) => { delete value.structures[0].license; }],
    ['attribution', (value) => { delete value.geometry.meshes[0].sourceRefs; }],
    ['attribution', (value) => { value.routes[0].sourceRefs = ['study-missing-credit']; }],
    ['attribution', (value) => { delete value.questions[0].license; }],
    ['unapproved', (value) => { value.review.educator.status = 'pending'; }],
  ];
  for (const [reason, mutate] of cases) {
    const value = pack();
    value.title = 'Private rejected title';
    mutate(value);
    const result = await open(pin(encoded(JSON.stringify(value))));
    assert.deepEqual(result, { kind: 'unavailable', reason }, mutate.toString());
  }
  const tampered = syntheticStudyManifest();
  tampered.entries[0].bytes[0] ^= 1;
  assert.deepEqual(await open(tampered), { kind: 'unavailable', reason: 'integrity' });
});

test('a local verifier failure returns a safe loading reason, not its exception', async (t) => {
  t.mock.method(globalThis.crypto.subtle, 'digest', async () => { throw new Error('Private verifier path'); });
  assert.deepEqual(await open(syntheticStudyManifest()), { kind: 'unavailable', reason: 'load-failed' });
});
