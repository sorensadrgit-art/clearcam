import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { exportToCSV, exportToJSON } from '../input/export-helpers.mjs';
import { assertFixtureHasSidecar, assertNoSyntheticSidecar, separatedFixture } from '../input/legacy-export-fixture.mjs';

const baseFile = new URL('../fixtures/base-session.json', import.meta.url);
const visualFile = new URL('../fixtures/visual-sidecar.json', import.meta.url);
const { session: legacy, visualSidecar } = separatedFixture();
const serializers = { json: exportToJSON, csv: exportToCSV };
const wrongKind = { name: 'TypeError', message: 'Expected a legacy-session record' };
const readRecord = (file) => JSON.parse(readFileSync(file, 'utf8'));

// A scratch base-only store, independent of the visual file and its reader.
function readBaseSession(id) {
  return id === legacy.id ? readRecord(baseFile) : undefined;
}

function baseRecord(session) {
  return { kind: 'legacy-session', session };
}

function sourcesWithSidecar(consultations, visualConfig = {}) {
  return {
    ...visualConfig,
    readBaseSession,
    get readVisualSidecar() {
      consultations.push('source lookup');
      return (id) => {
        consultations.push('read attempt');
        return visualConfig.visualReplay === 'OFF' || id !== legacy.id ? undefined : readRecord(visualFile);
      };
    },
  };
}

function assertLegacyBytes(exportLegacy, session, format) {
  const actual = exportLegacy(session.id, format);
  assertNoSyntheticSidecar(actual);
  assert.ok(Buffer.from(actual, 'utf8').equals(Buffer.from(serializers[format](session), 'utf8')),
    `${format} bytes differ from the pinned legacy helper`);
}

export function registerLegacyExportContract(createLegacyExporter) {
  test('the separate files match the pinned synthetic fixture for the same session ID', () => {
    assert.deepEqual(readBaseSession(legacy.id), baseRecord(legacy));
    const visual = readRecord(visualFile);
    assert.equal(visual.kind, 'visual-sidecar');
    assert.equal(visual.sessionId, legacy.id);
    assert.deepEqual(visual.visualSidecar, visualSidecar);
    assertFixtureHasSidecar(visual);
  });

  for (const format of Object.keys(serializers)) {
    test(`default ${format} matches the real legacy helper byte-for-byte`, () => {
      assertLegacyBytes(createLegacyExporter({ readBaseSession }), legacy, format);
    });
  }

  test('a trusted session with no frames keeps the legacy CSV and JSON bytes', () => {
    const empty = { ...legacy, frameCount: 0, durationMs: 0, finalReps: 0, frames: [] };
    const exportLegacy = createLegacyExporter({ readBaseSession: () => baseRecord(empty) });
    for (const format of Object.keys(serializers)) assertLegacyBytes(exportLegacy, empty, format);
  });

  test('trusted legacy metadata and nonstandard field order are not dropped or rewritten', () => {
    const historical = {
      exerciseId: legacy.exerciseId,
      legacyNote: 'Synthetic café',
      ...legacy,
      frames: legacy.frames.map((frame) => ({ qualityHint: 'synthetic', ...frame })),
    };
    const exportLegacy = createLegacyExporter({ readBaseSession: () => baseRecord(historical) });
    for (const format of Object.keys(serializers)) assertLegacyBytes(exportLegacy, historical, format);
  });

  for (const [label, visualConfig] of [['OFF', { visualReplay: 'OFF' }], ['implicit default', {}]]) {
    test(`${label}: neither CSV nor JSON consults the separate sidecar source`, () => {
      const consultations = [];
      const exportLegacy = createLegacyExporter(sourcesWithSidecar(consultations, visualConfig));
      for (const format of Object.keys(serializers)) assertLegacyBytes(exportLegacy, legacy, format);
      assert.deepEqual(consultations, [], 'default export consulted the sidecar source');
    });
  }

  for (const format of Object.keys(serializers)) {
    test(`${format} refuses a miswired base reader returning the sidecar record`, () => {
      const exportLegacy = createLegacyExporter({ readBaseSession: () => readRecord(visualFile) });
      assert.throws(() => exportLegacy(legacy.id, format), wrongKind);
    });
  }

  test('wrong kind is refused before inspecting even a legacy-shaped payload', () => {
    let payloadReads = 0;
    const exportLegacy = createLegacyExporter({
      readBaseSession: () => ({
        kind: 'visual-sidecar',
        get session() { payloadReads++; return legacy; },
      }),
    });
    for (const format of Object.keys(serializers)) {
      assert.throws(() => exportLegacy(legacy.id, format), wrongKind);
    }
    assert.equal(payloadReads, 0);
  });

  test('a bare legacy payload is not a trusted source record', () => {
    const exportLegacy = createLegacyExporter({ readBaseSession: () => legacy });
    assert.throws(() => exportLegacy(legacy.id, 'json'), wrongKind);
  });

  test('a missing base record is refused without falling back to a sidecar', () => {
    const consultations = [];
    const exportLegacy = createLegacyExporter(sourcesWithSidecar(consultations));
    assert.throws(() => exportLegacy('t32_synthetic_missing', 'json'), wrongKind);
    assert.deepEqual(consultations, [], 'missing legacy record fell back to the sidecar source');
  });

  test('the returned legacy record must match the requested session ID', () => {
    const exportLegacy = createLegacyExporter({ readBaseSession: () => baseRecord(legacy) });
    assert.throws(() => exportLegacy('t32_synthetic_other', 'json'), {
      name: 'TypeError', message: 'Legacy session does not match requested ID',
    });
  });

  test('a non-ID input is refused before base lookup', () => {
    let lookups = 0;
    const exportLegacy = createLegacyExporter({ readBaseSession: () => { lookups++; return baseRecord(legacy); } });
    assert.throws(() => exportLegacy(legacy, 'json'), {
      name: 'TypeError', message: 'Expected a legacy session ID',
    });
    assert.equal(lookups, 0);
  });

  test('an unsupported format is refused before base lookup', () => {
    let lookups = 0;
    const exportLegacy = createLegacyExporter({ readBaseSession: () => { lookups++; return baseRecord(legacy); } });
    assert.throws(() => exportLegacy(legacy.id, 'visual'), {
      name: 'TypeError', message: 'Expected csv or json export',
    });
    assert.equal(lookups, 0);
  });
}
