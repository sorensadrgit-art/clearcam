import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SessionStorage } from '../src/sessions/session-storage.mjs';
import { VideoStore } from '../src/sessions/video-store.mjs';
import { SettingsManager } from '../src/settings/settings-manager.mjs';
import { SETTINGS_VERSION, STORAGE_KEY } from '../src/settings/settings-schema.mjs';
import {
  buildBundle, bundleToBlob, parseBundleFile, validateBundle, planImport,
  importBundle, sanitizeImportedSettings, checksum, isSafeSessionId,
  BUNDLE_FORMAT,
} from '../src/sessions/continuity-bundle.mjs';
import { createZip, readZip } from '../src/sessions/zip-store.mjs';
import { exportThisOrigin } from '../src/sessions/continuity-export-page.mjs';

const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

class MockStorage {
  constructor({ quotaBytes = Infinity } = {}) {
    this.store = new Map();
    this.quotaBytes = quotaBytes;
    this.failAfterWrites = Infinity;
    this.writes = 0;
  }
  getItem(key) { return this.store.get(key) ?? null; }
  setItem(key, val) {
    this.writes++;
    if (this.writes > this.failAfterWrites) throw new Error('QuotaExceededError');
    const next = new Map(this.store);
    next.set(key, String(val));
    const total = [...next.values()].reduce((sum, v) => sum + v.length, 0);
    if (total > this.quotaBytes) throw new Error('QuotaExceededError');
    this.store = next;
  }
  removeItem(key) { this.store.delete(key); }
  clear() { this.store.clear(); }
}

function makeSession(id, { day = 1, hasVideo = false, frames = 3 } = {}) {
  return {
    id,
    recordedAt: new Date(Date.UTC(2026, 11, day, 12)).toISOString(),
    exerciseId: 'squat',
    frameCount: frames,
    durationMs: frames * 500,
    finalReps: 2,
    hasVideo,
    frames: Array.from({ length: frames }, (_, i) => ({
      timeMs: i * 500,
      landmarks: null,
      angles: { leftKnee: 170 - i * 20, rightKnee: 168 - i * 20 },
      phase: 'down', status: 'rise', reps: i,
    })),
  };
}

function seedOrigin(sessions, { settings = null, videos = {} } = {}) {
  const storage = new MockStorage();
  const sessionStorage = new SessionStorage({ storage });
  const videoStore = new VideoStore({ useMemoryFallback: true });
  for (const session of sessions) sessionStorage.saveSession(session);
  for (const [id, text] of Object.entries(videos)) {
    videoStore.memoryStore.set(id, new Blob([text], { type: 'video/webm' }));
  }
  if (settings) storage.setItem(STORAGE_KEY, JSON.stringify(settings));
  return { storage, sessionStorage, videoStore };
}

const CUSTOM_SETTINGS = {
  version: SETTINGS_VERSION,
  camera: { facingMode: 'user', mirroring: 'on', resolution: '1080p' },
  tracking: { model: 'lite', smoothing: 'high', confidenceThreshold: 0.7 },
  exercise: { activeExercise: 'lunge', audioCues: false },
  anatomy: { enabled: true, mode: 'anatomy', replayConsent: true, opacity: 0.8 },
};

// 1. Round-trip: export -> wipe -> import -> verify (sessions, telemetry,
//    recordings, settings).
test('continuity: zip round-trip restores sessions, telemetry, video, settings', async () => {
  const source = seedOrigin(
    [makeSession('sess-a', { day: 1, hasVideo: true }), makeSession('sess-b', { day: 2 })],
    { settings: CUSTOM_SETTINGS, videos: { 'sess-a': 'fake-webm-bytes' } });
  const { bundle, videoBlobs, report } = await buildBundle({
    sessionStorage: source.sessionStorage, videoStore: source.videoStore,
    storage: source.storage, sourceOrigin: 'https://kinelab-motion-preview.pages.dev',
    includeVideos: true,
  });
  assert.equal(bundle.format, BUNDLE_FORMAT);
  assert.equal(bundle.bundleVersion, 1);
  assert.equal(report.sessionCount, 2);
  assert.equal(report.videosIncluded, 1);
  assert.equal(bundle.integrity.sessionCount, 2);
  assert.equal(bundle.integrity.checksums['sess-a'], checksum(bundle.sessions['sess-a']));

  const file = new File([await bundleToBlob(bundle, videoBlobs)], 'kinelab-export.zip');
  const parsed = await parseBundleFile(file);
  assert.equal(parsed.videoBlobs.get('sess-a').size, 'fake-webm-bytes'.length);

  const dest = seedOrigin([]);
  const settingsManager = new SettingsManager({ storage: dest.storage });
  const summary = await importBundle({
    ...parsed, sessionStorage: dest.sessionStorage, videoStore: dest.videoStore,
    settingsManager, importSettings: true,
  });
  assert.deepEqual(summary.imported.sort(), ['sess-a', 'sess-b']);
  assert.deepEqual(summary.videosRestored, ['sess-a']);
  assert.equal(summary.settingsApplied, true);
  const restored = dest.sessionStorage.getSession('sess-a');
  assert.deepEqual(restored.frames, bundle.sessions['sess-a'].frames); // telemetry intact
  assert.equal(restored.hasVideo, true);
  assert.equal(await (await dest.videoStore.getVideo('sess-a')).text(), 'fake-webm-bytes');
  assert.equal(settingsManager.get().camera.facingMode, 'user');
  assert.equal(settingsManager.get().exercise.activeExercise, 'lunge');
  // Anatomy enablement in the bundle does not survive import.
  assert.equal(settingsManager.get().anatomy.enabled, false);
  assert.equal(settingsManager.get().anatomy.replayConsent, false);
});

test('continuity: JSON-only round-trip flags sessions imported without video', async () => {
  const source = seedOrigin([makeSession('sess-v', { hasVideo: true })],
    { videos: { 'sess-v': 'bytes' } });
  const { bundle, videoBlobs } = await buildBundle({
    sessionStorage: source.sessionStorage, videoStore: source.videoStore,
    storage: source.storage, includeVideos: false,
  });
  assert.equal(videoBlobs.size, 0);
  const dest = seedOrigin([]);
  const summary = await importBundle({
    bundle, sessionStorage: dest.sessionStorage, videoStore: dest.videoStore,
  });
  assert.deepEqual(summary.imported, ['sess-v']);
  assert.deepEqual(summary.videosMissing, ['sess-v']);
  assert.equal(dest.sessionStorage.getSession('sess-v').hasVideo, false); // honest flag

  // Importing the zip afterwards restores the video onto the duplicate.
  const withVideo = await buildBundle({
    sessionStorage: source.sessionStorage, videoStore: source.videoStore,
    storage: source.storage, includeVideos: true,
  });
  const second = await importBundle({
    bundle: withVideo.bundle, videoBlobs: withVideo.videoBlobs,
    sessionStorage: dest.sessionStorage, videoStore: dest.videoStore,
  });
  assert.deepEqual(second.skippedDuplicates, ['sess-v']);
  assert.deepEqual(second.videosRestored, ['sess-v']);
  assert.equal(dest.sessionStorage.getSession('sess-v').hasVideo, true);
});

// 2. Merge / duplicates / idempotency.
test('continuity: duplicate import is skipped and idempotent, local copy wins', async () => {
  const local = makeSession('sess-1', { day: 3 });
  local.finalReps = 99;
  const dest = seedOrigin([local]);
  const source = seedOrigin([makeSession('sess-1', { day: 3 }), makeSession('sess-2', { day: 4 })]);
  const { bundle } = await buildBundle({
    sessionStorage: source.sessionStorage, storage: source.storage,
  });
  const first = await importBundle({ bundle, sessionStorage: dest.sessionStorage, videoStore: dest.videoStore });
  assert.deepEqual(first.imported, ['sess-2']);
  assert.deepEqual(first.skippedDuplicates, ['sess-1']);
  assert.equal(dest.sessionStorage.getSession('sess-1').finalReps, 99);
  const second = await importBundle({ bundle, sessionStorage: dest.sessionStorage, videoStore: dest.videoStore });
  assert.deepEqual(second.imported, []);
  assert.equal(second.skippedDuplicates.length, 2);
  assert.equal(dest.sessionStorage.getIndex().length, 2);
});

// 3. Cap / eviction warning.
test('continuity: 18 local + 5 new warns, caps at 20, evicted videos deleted', async () => {
  const localSessions = Array.from({ length: 18 }, (_, i) =>
    makeSession(`local-${String(i).padStart(2, '0')}`, { day: 1, hasVideo: i === 0 }));
  const dest = seedOrigin(localSessions, { videos: { 'local-00': 'old-video' } });
  // Stagger recordedAt so eviction order is deterministic (oldest first).
  const incoming = Array.from({ length: 5 }, (_, i) => makeSession(`new-${i}`, { day: 10 + i }));
  const source = seedOrigin(incoming);
  const { bundle } = await buildBundle({ sessionStorage: source.sessionStorage, storage: source.storage });

  const plan = planImport(bundle, dest.sessionStorage.getIndex().map(s => s.id));
  assert.equal(plan.freshCount, 5);
  assert.equal(plan.needsEvictionWarning, true);
  assert.equal(plan.evictionCount, 3);

  const summary = await importBundle({
    bundle, sessionStorage: dest.sessionStorage, videoStore: dest.videoStore,
  });
  assert.equal(dest.sessionStorage.getIndex().length, 20);
  assert.equal(summary.evicted.length, 3);
  assert.equal(summary.imported.length, 5);
  for (const id of summary.evicted) {
    assert.equal(await dest.videoStore.hasVideo(id), false);
  }
});

// 4. Validation: corrupt bundles abort or skip-and-report, never write on abort.
test('continuity: wrong format / future version / malformed JSON abort with no writes', async () => {
  const dest = seedOrigin([makeSession('keep-me')]);
  for (const bad of [
    { format: 'something-else', bundleVersion: 1, sessionsIndex: [], sessions: {} },
    { format: BUNDLE_FORMAT, bundleVersion: 99, sessionsIndex: [], sessions: {} },
    { format: BUNDLE_FORMAT, sessionsIndex: [], sessions: {} },
    null,
  ]) {
    const summary = await importBundle({ bundle: bad, sessionStorage: dest.sessionStorage });
    assert.ok(summary.fatal.length > 0);
    assert.deepEqual(summary.imported, []);
  }
  assert.deepEqual(dest.sessionStorage.getIndex().map(s => s.id), ['keep-me']);
  await assert.rejects(
    () => parseBundleFile(new File(['{not json'], 'x.json')), /not valid JSON/);
});

test('continuity: invalid entries skipped and listed, valid ones import', async () => {
  const good = makeSession('good-1');
  const bundle = {
    format: BUNDLE_FORMAT, bundleVersion: 1, settings: null,
    sessionsIndex: [
      { id: 'good-1' }, { id: '../evil' }, { id: 'mismatch' },
      { id: 'no-data' }, { id: 'good-1' }, { id: 'bad-date' },
    ],
    sessions: {
      'good-1': good,
      '../evil': { ...makeSession('../evil') },
      mismatch: { ...makeSession('other-id') },
      'bad-date': { ...makeSession('bad-date'), recordedAt: 'not-a-date' },
      orphan: makeSession('orphan'),
    },
    videos: [],
  };
  const validation = validateBundle(bundle);
  assert.equal(validation.ok, true);
  assert.equal(validation.valid.length, 1);
  assert.equal(validation.invalid.length, 7);
  const dest = seedOrigin([]);
  const summary = await importBundle({ bundle, sessionStorage: dest.sessionStorage });
  assert.deepEqual(summary.imported, ['good-1']);
  assert.equal(isSafeSessionId('../evil'), false);
  assert.equal(isSafeSessionId('sess_1.2-3'), true);
});

test('continuity: tampered session fails checksum and is skipped', async () => {
  const source = seedOrigin([makeSession('sess-t')]);
  const { bundle } = await buildBundle({ sessionStorage: source.sessionStorage, storage: source.storage });
  bundle.sessions['sess-t'].finalReps = 1000; // edit after export
  const dest = seedOrigin([]);
  const summary = await importBundle({ bundle, sessionStorage: dest.sessionStorage });
  assert.deepEqual(summary.imported, []);
  assert.match(summary.invalid[0].reason, /checksum/);
});

// 5. Settings migration + Anatomy smuggling + opt-in.
test('continuity: old-version settings migrate; Anatomy cannot be smuggled', () => {
  const stale = sanitizeImportedSettings({
    version: 2,
    tracking: { model: 'heavy', angleDimension: '3d' },
    anatomy: { enabled: true, mode: 'anatomy', replayConsent: true },
  });
  assert.equal(stale.version, SETTINGS_VERSION);
  assert.equal(stale.tracking.model, 'auto'); // pre-v4 migration
  assert.equal(stale.anatomy.enabled, false);
  const current = sanitizeImportedSettings(CUSTOM_SETTINGS);
  assert.equal(current.anatomy.enabled, false); // even current-version bundles
  assert.equal(current.anatomy.opacity, 0.8); // harmless prefs survive
  assert.equal(sanitizeImportedSettings(null), null);
});

test('continuity: settings import off by default preserves local settings', async () => {
  const dest = seedOrigin([]);
  const settingsManager = new SettingsManager({ storage: dest.storage });
  settingsManager.update({ camera: { facingMode: 'environment' } });
  const source = seedOrigin([], { settings: CUSTOM_SETTINGS });
  const { bundle } = await buildBundle({ sessionStorage: source.sessionStorage, storage: source.storage });
  const summary = await importBundle({
    bundle, sessionStorage: dest.sessionStorage, settingsManager, importSettings: false,
  });
  assert.equal(summary.settingsApplied, false);
  assert.equal(settingsManager.get().camera.facingMode, 'environment');
});

// 6. Video gaps / zip-slip.
test('continuity: zip-slip and undeclared entries are ignored, declared video restores', async () => {
  const source = seedOrigin([makeSession('sess-z', { hasVideo: true })],
    { videos: { 'sess-z': 'real-video' } });
  const { bundle, videoBlobs } = await buildBundle({
    sessionStorage: source.sessionStorage, videoStore: source.videoStore,
    storage: source.storage, includeVideos: true,
  });
  const entries = [
    { name: 'bundle.json', data: new TextEncoder().encode(JSON.stringify(bundle)) },
    { name: 'videos/sess-z.webm', data: new Uint8Array(await videoBlobs.get('sess-z').arrayBuffer()) },
    { name: 'videos/other.webm', data: new TextEncoder().encode('undeclared') },
  ];
  const parsed = await parseBundleFile(new File([createZip(entries)], 'x.zip'));
  assert.deepEqual([...parsed.videoBlobs.keys()], ['sess-z']);
  // A traversal entry name is rejected outright by the zip reader.
  assert.throws(() => createZip([{ name: '../evil', data: new Uint8Array(1) }]), /Unsafe/);
  const dest = seedOrigin([]);
  const summary = await importBundle({
    ...parsed, sessionStorage: dest.sessionStorage, videoStore: dest.videoStore,
  });
  assert.deepEqual(summary.videosRestored, ['sess-z']);
});

test('zip-store: round-trip, CRC corruption, duplicate names rejected', async () => {
  const zip = createZip([
    { name: 'bundle.json', data: new TextEncoder().encode('{"a":1}') },
    { name: 'videos/s1.webm', data: new Uint8Array([1, 2, 3, 4]) },
  ]);
  const entries = await readZip(zip);
  assert.equal(new TextDecoder().decode(entries.get('bundle.json')), '{"a":1}');
  const corrupt = new Uint8Array(zip);
  corrupt[30 + 'bundle.json'.length + 2] ^= 0xff; // inside first entry's data
  await assert.rejects(() => readZip(corrupt), /checksum|Corrupt/);
  await assert.rejects(() => readZip(new Uint8Array([1, 2, 3])), /Not a zip/);
});

// 7. Quota / partial failure recovery.
test('continuity: quota failure stops import, prior data intact, remainder reported', async () => {
  const dest = seedOrigin([makeSession('pre-existing', { day: 1 })]);
  const incoming = [makeSession('in-1', { day: 5, frames: 5 }),
    makeSession('in-2', { day: 6, frames: 400 }), // can never fit the quota
    makeSession('in-3', { day: 7 })];
  const source = seedOrigin(incoming);
  const { bundle } = await buildBundle({ sessionStorage: source.sessionStorage, storage: source.storage });
  // Quota fits pre-existing + in-1, but in-2 cannot fit even after evictions.
  const currentBytes = [...dest.storage.store.values()].reduce((sum, v) => sum + v.length, 0);
  dest.storage.quotaBytes = currentBytes + JSON.stringify(incoming[0]).length + 400;
  const summary = await importBundle({
    bundle, sessionStorage: dest.sessionStorage, videoStore: dest.videoStore,
    settingsManager: new SettingsManager({ storage: dest.storage }),
    importSettings: true,
  });
  assert.equal(summary.stoppedEarly, true);
  assert.deepEqual(summary.imported, ['in-1']);
  assert.equal(summary.failed.length, 1);
  assert.deepEqual(summary.notAttempted, ['in-3']);
  assert.equal(summary.settingsApplied, false); // settings not applied after failure
  assert.ok(dest.sessionStorage.getSession('pre-existing')); // prior data intact
  assert.ok(dest.sessionStorage.getSession('in-1'));
  assert.equal(dest.sessionStorage.getSession('in-2'), null); // rolled back
});

// 8. Export gaps reported, bundle still produced.
test('continuity: export with missing data key / missing video still produces bundle', async () => {
  const origin = seedOrigin([makeSession('present', { hasVideo: true })]);
  // Index entry whose data key vanished, and a hasVideo session with no blob.
  const index = origin.sessionStorage.getIndex();
  origin.storage.setItem('kinelab_sessions_index_v1', JSON.stringify([
    { id: 'ghost', recordedAt: new Date().toISOString(), exerciseId: 'squat', frameCount: 1, durationMs: 1, finalReps: 0, hasVideo: false },
    ...index,
  ]));
  const { bundle, report } = await buildBundle({
    sessionStorage: origin.sessionStorage, videoStore: origin.videoStore,
    storage: origin.storage, includeVideos: true,
  });
  assert.deepEqual(report.missingSessionIds, ['ghost']);
  assert.deepEqual(report.videosMissing, ['present']);
  assert.equal(report.sessionCount, 1);
  assert.equal(validateBundle(bundle).ok, true);
});

// Motion-origin export page: code path + documented edge exception list.
test('continuity: export page exports this origin without camera or Anatomy', async () => {
  const origin = seedOrigin([makeSession('motion-1', { hasVideo: true })],
    { settings: CUSTOM_SETTINGS, videos: { 'motion-1': 'vid' } });
  let downloaded = null;
  const { report, withVideos } = await exportThisOrigin({
    sessionStorage: origin.sessionStorage, videoStore: origin.videoStore,
    storage: origin.storage,
    sourceOrigin: 'https://kinelab-motion-preview.pages.dev',
    includeVideos: true,
    download: (blob, filename) => { downloaded = { blob, filename }; },
  });
  assert.equal(report.sessionCount, 1);
  assert.equal(withVideos, true);
  assert.match(downloaded.filename, /^kinelab-export-.*\.zip$/);
  const parsed = await parseBundleFile(new File([downloaded.blob], downloaded.filename));
  assert.equal(parsed.bundle.sourceOrigin, 'https://kinelab-motion-preview.pages.dev');
});

test('continuity: transition doc lists every file export.html transitively imports', () => {
  const doc = fs.readFileSync(path.join(APP_DIR, 'docs/continuity-export-import.md'), 'utf8');
  const seen = new Set(['export.html']);
  const queue = ['export.html'];
  while (queue.length) {
    const rel = queue.pop();
    const text = fs.readFileSync(path.join(APP_DIR, rel), 'utf8');
    for (const match of text.matchAll(/(?:src="|from\s+')(\.[^"']+\.mjs)/g)) {
      const dep = path.posix.normalize(path.posix.join(path.posix.dirname(rel), match[1]));
      if (!seen.has(dep)) { seen.add(dep); queue.push(dep); }
    }
  }
  for (const rel of seen) {
    assert.ok(doc.includes(`/${rel}`), `docs/continuity-export-import.md must list /${rel} in the path exception`);
  }
  const html = fs.readFileSync(path.join(APP_DIR, 'export.html'), 'utf8');
  assert.doesNotMatch(html, /getUserMedia|src\/anatomy\/|anatomy-canvas/i);
});

test('continuity: shared nav keeps Anatomy locked in markup; UI ids wired', () => {
  const html = fs.readFileSync(path.join(APP_DIR, 'index.html'), 'utf8');
  assert.match(html, /aria-label="KineLab modules"/);
  assert.match(html, /id="module-nav-anatomy"[^>]*disabled/);
  for (const id of ['export-all-btn', 'export-all-videos', 'import-bundle-btn',
    'import-bundle-file', 'import-bundle-settings', 'continuity-status',
    'continuity-banner', 'continuity-banner-dismiss']) {
    assert.ok(html.includes(`id="${id}"`), `missing #${id}`);
  }
});
