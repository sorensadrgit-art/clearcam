import test from 'node:test'; import assert from 'node:assert/strict';
import { openCaseStore, exportText, EXPORT_FORMAT } from '../src/detective/case-store.mjs';
import { createFrameRecorder } from '../src/detective/capture.mjs';
import { fakeIndexedDB } from './fixtures/detective-fake-indexeddb.mjs';

const aCase = (n, extra = {}) => ({ id: `case-${n}`, schema: 1, personCode: `P${String(n).padStart(2, '0')}`, side: 'right', task: 'squat',
  findingId: 'knee_path_in', captures: {}, results: [], log: [], ...extra });
const code = expected => problem => problem.code === expected;

/** 40 s at 30 frames a second of a made-up tracker output, with a few missing world points. */
function longCapture(id = 'cap-1', caseId = 'case-1') {
  const recorder = createFrameRecorder();
  for (let f = 0; f < 1200; f++) {
    const point = i => ({ x: Math.sin(f * .01 + i), y: Math.cos(f * .02 + i), z: i / 100, visibility: .5 + (i % 5) / 10 });
    recorder.add({ nowMs: 1000 + f * (1000 / 30), model: 'heavy', landmarks: Array.from({ length: 33 }, (_, i) => point(i)),
      worldLandmarks: f % 100 === 99 ? null : Array.from({ length: 33 }, (_, i) => point(i + 7)) });
  }
  return { id, caseId, condition: 'own', ...recorder.finish() };
}

test('30 saved cases are 30 cases after a reload; nothing is evicted', async () => {
  const idb = fakeIndexedDB();
  const store = await openCaseStore(idb);
  for (let n = 1; n <= 30; n++) await store.saveCase(aCase(n));
  const reopened = await openCaseStore(idb);
  const cases = await reopened.listCases();
  assert.equal(cases.length, 30);
  assert.deepEqual(await reopened.getCase('case-1'), aCase(1));
  assert.equal(await reopened.getCase('nobody'), undefined);
});

test('saving the same id again replaces that case and no other', async () => {
  const store = await openCaseStore(fakeIndexedDB());
  await store.saveCase(aCase(1)); await store.saveCase(aCase(2)); await store.saveCase(aCase(1, { ending: 'stopped' }));
  assert.equal((await store.listCases()).length, 2);
  assert.equal((await store.getCase('case-1')).ending, 'stopped');
  await assert.rejects(store.saveCase({ side: 'left' }), TypeError);
});

test('a 40 s capture comes back identical from the database and from an export', async () => {
  const idb = fakeIndexedDB(), store = await openCaseStore(idb), capture = longCapture();
  assert.equal(capture.frames.t.length, 1200);
  await store.saveCase(aCase(1, { captures: { own: capture.id } })); await store.saveCapture(capture);
  const back = await (await openCaseStore(idb)).getCapture(capture.id);
  assert.deepEqual(back, capture);
  assert.ok(back.frames.t instanceof Float64Array && back.frames.image instanceof Float32Array && back.frames.world instanceof Float32Array);
  assert.ok(Number.isNaN(back.frames.world[99 * 99]), 'a missing world point stays missing, it is not turned into 0');

  const text = await store.exportAll();
  const other = await openCaseStore(fakeIndexedDB());
  assert.deepEqual(await other.importAll(text), { cases: 1, captures: 1, renamed: [] });
  assert.deepEqual(await other.getCapture(capture.id), capture);
  const { t, image, world } = capture.frames;
  console.log(JSON.stringify({ frames: t.length, rawBytes: t.byteLength + image.byteLength + world.byteLength, exportBytes: text.length }));
});

test('a blocked or missing database is an error, never a silent fallback to memory', async () => {
  await assert.rejects(openCaseStore(fakeIndexedDB({ blocked: true })), code('storage_blocked'));
  await assert.rejects(openCaseStore(undefined), code('storage_blocked'));
  await assert.rejects(openCaseStore({ open() { throw new Error('SecurityError'); } }), code('storage_blocked'));
});

test('a failed write says so and leaves what was saved before untouched', async () => {
  const idb = fakeIndexedDB(), store = await openCaseStore(idb);
  await store.saveCase(aCase(1));
  idb.failWrites = true;
  await assert.rejects(store.saveCase(aCase(2)), code('storage_full'));
  await assert.rejects(store.saveCase(aCase(1, { ending: 'stopped' })), code('storage_full'));
  await assert.rejects(store.importAll(exportText({ cases: [aCase(3)], captures: [] })), code('storage_full'));
  idb.failWrites = false;
  assert.deepEqual(await store.listCases(), [aCase(1)]);
  // the open case can still be exported without the database
  assert.equal(JSON.parse(exportText({ cases: [aCase(2)], captures: [] })).format, EXPORT_FORMAT);
});

test('a broken import is refused whole', async () => {
  const store = await openCaseStore(fakeIndexedDB());
  const good = aCase(1), text = change => JSON.stringify(change({ format: EXPORT_FORMAT, cases: [good], captures: [{ id: 'c', caseId: 'case-1' }] }));
  for (const broken of ['not json', '{}', 'null',
    text(x => ({ ...x, format: 'kinelab-detective.cases/2' })),
    text(x => ({ ...x, cases: 'none' })),
    text(x => ({ ...x, cases: [good, { side: 'left' }] })),
    text(x => ({ ...x, cases: [good, good] })),
    text(x => ({ ...x, captures: [{ id: 'c' }] })),
    text(x => ({ ...x, captures: [{ id: 'c', caseId: 'case-1', frames: { t: { $f64: 'AAAA' } } }] })),
  ]) await assert.rejects(store.importAll(broken), code('import_broken'), broken.slice(0, 60));
  assert.deepEqual(await store.listCases(), []);
});

test('importing an id that exists keeps both; the import never wins', async () => {
  const store = await openCaseStore(fakeIndexedDB());
  const mine = aCase(1, { ending: 'stopped', captures: { own: 'cap-1' }, results: [{ testId: 'heels_raised', outcome: 'better', captureId: 'cap-1' }] });
  await store.saveCase(mine); await store.saveCapture(longCapture());
  const theirs = exportText({ cases: [aCase(1, { ending: 'cannot_tell', captures: { own: 'cap-1' }, results: [{ testId: 'one_cue', outcome: 'better', captureId: 'cap-1' }] }), aCase(9)],
    captures: [{ ...longCapture(), condition: 'theirs' }] });
  const report = await store.importAll(theirs);
  assert.deepEqual([report.cases, report.captures, report.renamed.length], [2, 1, 1]);
  assert.deepEqual(await store.getCase('case-1'), mine);
  assert.equal((await store.getCapture('cap-1')).condition, 'own');
  const copy = await store.getCase(report.renamed[0]);
  assert.equal(copy.ending, 'cannot_tell');
  assert.equal(copy.log.at(-1).code, 'import_duplicate');
  assert.notEqual(copy.captures.own, 'cap-1');
  assert.equal(copy.results[0].captureId, copy.captures.own);
  const moved = await store.getCapture(copy.captures.own);
  assert.deepEqual([moved.condition, moved.caseId], ['theirs', copy.id]);
  assert.equal((await store.listCases()).length, 3);
});

test('deleting a case removes its captures and nothing else', async () => {
  const store = await openCaseStore(fakeIndexedDB());
  await store.saveCase(aCase(1)); await store.saveCase(aCase(2));
  await store.saveCapture({ id: 'a', caseId: 'case-1' }); await store.saveCapture({ id: 'b', caseId: 'case-1' }); await store.saveCapture({ id: 'c', caseId: 'case-2' });
  await store.deleteCase('case-1');
  assert.deepEqual((await store.listCases()).map(c => c.id), ['case-2']);
  assert.deepEqual([await store.getCapture('a'), await store.getCapture('b'), (await store.getCapture('c')).id], [undefined, undefined, 'c']);
});

test('200 cases stay 200', async () => {
  const store = await openCaseStore(fakeIndexedDB());
  for (let n = 1; n <= 200; n++) await store.saveCase(aCase(n));
  assert.equal((await store.listCases()).length, 200);
});
