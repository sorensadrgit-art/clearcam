import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SessionStorage } from '../src/sessions/session-storage.mjs';
import { VideoStore } from '../src/sessions/video-store.mjs';
import { SettingsManager } from '../src/settings/settings-manager.mjs';
import { SETTINGS_VERSION, STORAGE_KEY } from '../src/settings/settings-schema.mjs';
import {
  buildBundle, bundleToBlob, parseBundleFile, validateBundle, planImport,
  importBundle, describeImportSummary, sanitizeImportedSettings, checksum, isSafeSessionId,
  BUNDLE_FORMAT, MAX_BUNDLE_JSON_BYTES,
} from '../src/sessions/continuity-bundle.mjs';
import {
  createZip, readZip, MAX_IMPORT_ENTRIES, MAX_IMPORT_ENTRY_BYTES, MAX_IMPORT_TOTAL_BYTES,
} from '../src/sessions/zip-store.mjs';
import { exportThisOrigin } from '../src/sessions/continuity-export-page.mjs';

const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('v1 checksum retains the published code-unit key order independent of locale', () => {
  const value = { 'é': 0, Z: 1, a: 2, A: 3, 'ä': 4, nested: { b: 5, B: 6 } };
  assert.equal(checksum(value), 'b2d37e22157ec9e8');
});

// The original v1 definition, kept verbatim as the reference for the limb implementation.
function referenceChecksum(text) {
  let hash = 0xcbf29ce484222325n;
  for (let i = 0; i < text.length; i++) {
    hash ^= BigInt(text.charCodeAt(i) & 0xff);
    hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
    hash ^= BigInt(text.charCodeAt(i) >> 8);
    hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return hash.toString(16).padStart(16, '0');
}

test('v1 checksum is bit-identical to the BigInt reference definition', () => {
  assert.equal(checksum(''), 'cbf29ce484222325', 'empty input is the offset basis');
  let seed = 0x9e3779b9;
  const next = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed; };
  const pools = [[0x20, 0x7e], [0x00, 0xff], [0x100, 0xffff], [0xd800, 0xdfff]]; // ASCII, Latin-1, BMP, lone surrogates
  for (let n = 0; n < 2000; n++) {
    const [lo, hi] = pools[n % pools.length];
    const text = String.fromCharCode(...Array.from({ length: next() % 97 }, () => lo + (next() % (hi - lo + 1))));
    assert.equal(checksum(text), referenceChecksum(text), JSON.stringify(text));
  }
  const sessionJson = JSON.stringify(makeSession('ref', { frames: 400 })) + '\u00e9\u4e2d\ud83d\ude00';
  assert.equal(checksum(sessionJson), referenceChecksum(sessionJson), 'realistic session text');
});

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

// Successful import adapter for bundle/telemetry cases. The failure fixtures
// below and Chromium tests exercise the real VideoStore instead.
function seedImportDestination(sessions) {
  const dest = seedOrigin(sessions);
  const videos = new Map();
  const save = async (id, blob) => { videos.set(id, blob); return true; };
  dest.videoStore = {
    hasVideo: async id => videos.has(id),
    getVideo: async id => videos.get(id) ?? null,
    saveVideo: save,
    saveImportedVideo: save,
  };
  return dest;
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

  const dest = seedImportDestination([]);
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

test('continuity: a settings quota failure reports partial import and preserves prior settings', async t => {
  const source = seedOrigin([makeSession('incoming')], { settings: CUSTOM_SETTINGS });
  const { bundle } = await buildBundle({ sessionStorage: source.sessionStorage, storage: source.storage });
  for (const useManager of [true, false]) {
    await t.test(useManager ? 'settings manager' : 'direct storage', async () => {
      const dest = seedOrigin([makeSession('local')]);
      const settingsManager = new SettingsManager({ storage: dest.storage });
      settingsManager.update({ tracking: { model: 'heavy' } });
      const prior = dest.storage.getItem(STORAGE_KEY);
      const current = structuredClone(settingsManager.get());
      const originalSet = dest.storage.setItem.bind(dest.storage);
      dest.storage.setItem = (key, value) => {
        if (key === STORAGE_KEY) throw new DOMException('quota exceeded', 'QuotaExceededError');
        originalSet(key, value);
      };
      let notifications = 0;
      settingsManager.subscribe(() => notifications++);
      const summary = await importBundle({ bundle, sessionStorage: dest.sessionStorage,
        settingsManager: useManager ? settingsManager : null, storage: dest.storage, importSettings: true });
      assert.deepEqual(summary.imported, ['incoming']);
      assert.equal(summary.settingsApplied, false);
      assert.match(describeImportSummary(summary), /settings could not be saved/i);
      assert.doesNotMatch(describeImportSummary(summary), /settings restored/i);
      assert.equal(dest.storage.getItem(STORAGE_KEY), prior);
      assert.deepEqual(settingsManager.get(), current);
      assert.equal(notifications, 0);
      assert.deepEqual(dest.sessionStorage.getIndex().map(row => row.id).sort(), ['incoming', 'local']);
    });
  }
});

test('continuity: invalid backup settings do not hide imported sessions or change local settings', async () => {
  const source = seedOrigin([makeSession('incoming')], {
    settings: { version: { toString: null }, tracking: { model: 'heavy' } },
  });
  const { bundle } = await buildBundle({ sessionStorage: source.sessionStorage, storage: source.storage });
  const dest = seedOrigin([makeSession('local')], { settings: CUSTOM_SETTINGS });
  const settingsManager = new SettingsManager({ storage: dest.storage });
  const prior = dest.storage.getItem(STORAGE_KEY);
  const current = structuredClone(settingsManager.get());
  let notifications = 0;
  settingsManager.subscribe(() => notifications++);

  const summary = await importBundle({ bundle, sessionStorage: dest.sessionStorage, settingsManager, importSettings: true });
  assert.deepEqual(summary.imported, ['incoming']);
  assert.equal(summary.settingsApplied, false);
  assert.equal(summary.settingsFailed, true);
  assert.match(describeImportSummary(summary), /^Import partially complete:.*1 imported.*Settings in the backup are invalid/);
  assert.equal(dest.storage.getItem(STORAGE_KEY), prior);
  assert.deepEqual(settingsManager.get(), current);
  assert.equal(notifications, 0);
  assert.deepEqual(dest.sessionStorage.getIndex().map(row => row.id).sort(), ['incoming', 'local']);
});

test('continuity: settings are restored only when the whole-bundle checksum verifies', async t => {
  const source = seedOrigin([makeSession('incoming')], { settings: CUSTOM_SETTINGS });
  const { bundle: original } = await buildBundle({ sessionStorage: source.sessionStorage, storage: source.storage });
  const cases = {
    'edited settings': bundle => { bundle.settings.camera.mirroring = 'off'; },
    'missing bundle checksum': bundle => { delete bundle.integrity.bundleChecksum; },
    'missing integrity block': bundle => { delete bundle.integrity; },
    'settings removed': bundle => { delete bundle.settings; },
    'settings set to null': bundle => { bundle.settings = null; },
  };
  for (const [name, tamper] of Object.entries(cases)) {
    await t.test(name, async () => {
      const bundle = structuredClone(original);
      tamper(bundle);
      const dest = seedOrigin([makeSession('local')], { settings: CUSTOM_SETTINGS });
      const settingsManager = new SettingsManager({ storage: dest.storage });
      const prior = dest.storage.getItem(STORAGE_KEY);
      let notifications = 0;
      settingsManager.subscribe(() => notifications++);
      const summary = await importBundle({ bundle, sessionStorage: dest.sessionStorage, settingsManager, importSettings: true });
      assert.deepEqual(summary.imported, ['incoming'], 'verified sessions still import');
      assert.equal(summary.settingsApplied, false);
      assert.equal(summary.settingsFailed, true);
      assert.match(describeImportSummary(summary), /^Import partially complete:.*integrity could not be verified/);
      assert.equal(dest.storage.getItem(STORAGE_KEY), prior);
      assert.equal(notifications, 0);
    });
  }
  await t.test('intact bundle', async () => {
    const dest = seedOrigin([]);
    const settingsManager = new SettingsManager({ storage: dest.storage });
    const summary = await importBundle({ bundle: structuredClone(original), sessionStorage: dest.sessionStorage,
      settingsManager, importSettings: true });
    assert.equal(summary.settingsApplied, true);
    assert.equal(settingsManager.get().camera.mirroring, 'on');
  });
  await t.test('intact bundle exported without settings', async () => {
    const bare = seedOrigin([makeSession('bare')]);
    const { bundle } = await buildBundle({ sessionStorage: bare.sessionStorage, storage: bare.storage });
    assert.equal(bundle.settings, null);
    const dest = seedOrigin([], { settings: CUSTOM_SETTINGS });
    const prior = dest.storage.getItem(STORAGE_KEY);
    const summary = await importBundle({ bundle, sessionStorage: dest.sessionStorage,
      settingsManager: new SettingsManager({ storage: dest.storage }), importSettings: true });
    assert.equal(summary.settingsFailed, false, 'nothing to restore is not an integrity failure');
    assert.match(describeImportSummary(summary), /^Import complete:/);
    assert.equal(dest.storage.getItem(STORAGE_KEY), prior);
  });
});

test('continuity: export refuses a backup that import would reject, before reading video bytes', async t => {
  const source = seedOrigin([makeSession('big', { hasVideo: true }), makeSession('big-2', { day: 2, hasVideo: true })]);
  const { bundle } = await buildBundle({ sessionStorage: source.sessionStorage, storage: source.storage });
  const unread = size => ({ size, type: 'video/webm', arrayBuffer() { throw new Error('video bytes were read'); } });
  bundle.videos = [
    { sessionId: 'big', mimeType: 'video/webm', size: 0, file: 'videos/big.webm' },
    { sessionId: 'big-2', mimeType: 'video/webm', size: 0, file: 'videos/big-2.webm' },
  ];
  await t.test('one video over the per-entry import limit', async () => {
    await assert.rejects(() => bundleToBlob(bundle, new Map([['big', unread(MAX_IMPORT_ENTRY_BYTES + 1)]])),
      /too large to import.*without videos/i);
  });
  await t.test('videos over the total import limit', async () => {
    const half = MAX_IMPORT_TOTAL_BYTES / 2;
    await assert.rejects(() => bundleToBlob(bundle, new Map([['big', unread(half)], ['big-2', unread(half)]])),
      /too large to import.*without videos/i);
  });
  await t.test('telemetry JSON over the bundle limit', async () => {
    const json = structuredClone(bundle);
    json.videos = [];
    json.sessions.big.notes = 'x'.repeat(MAX_BUNDLE_JSON_BYTES);
    await assert.rejects(() => bundleToBlob(json), /too large to import/i);
  });
});

test('continuity: export and import agree on the zip entry-count limit at its boundary', async t => {
  assert.equal(MAX_IMPORT_ENTRIES, 64, 'bundle.json plus at most 63 videos');
  const source = seedOrigin([makeSession('base')]);
  const { bundle: base } = await buildBundle({ sessionStorage: source.sessionStorage, storage: source.storage });
  const withVideos = (count, blobFor) => {
    const bundle = structuredClone(base);
    bundle.videos = Array.from({ length: count }, (_, i) => (
      { sessionId: `v${i}`, mimeType: 'video/webm', size: 1, file: `videos/v${i}.webm` }));
    return { bundle, blobs: new Map(bundle.videos.map((v, i) => [v.sessionId, blobFor(i)])) };
  };
  const unread = () => ({ size: 1, type: 'video/webm', arrayBuffer() { throw new Error('video bytes were read'); } });

  await t.test('63 videos (64 entries) export and the importer accepts the zip', async () => {
    const { bundle, blobs } = withVideos(MAX_IMPORT_ENTRIES - 1, i => new Blob([new Uint8Array([i])]));
    const blob = await bundleToBlob(bundle, blobs);
    const entries = await readZip(new Uint8Array(await blob.arrayBuffer()));
    assert.equal(entries.size, MAX_IMPORT_ENTRIES);
    assert.ok(entries.has('bundle.json'));
    assert.deepEqual([...entries.get('videos/v62.webm')], [62]);
  });
  await t.test('64 videos (65 entries) are refused before any video bytes are read', async () => {
    const { bundle, blobs } = withVideos(MAX_IMPORT_ENTRIES, unread);
    await assert.rejects(() => bundleToBlob(bundle, blobs), /too large to import.*without videos/i);
  });
  await t.test('videos without a stored blob do not count toward the limit', async () => {
    const { bundle, blobs } = withVideos(MAX_IMPORT_ENTRIES + 5, i => new Blob([new Uint8Array([i])]));
    for (let i = MAX_IMPORT_ENTRIES - 1; i < MAX_IMPORT_ENTRIES + 5; i++) blobs.delete(`v${i}`);
    const entries = await readZip(new Uint8Array(await (await bundleToBlob(bundle, blobs)).arrayBuffer()));
    assert.equal(entries.size, MAX_IMPORT_ENTRIES);
  });
  await t.test('the importer accepts exactly 64 entries and refuses 65', async () => {
    const zipOf = n => createZip(Array.from({ length: n }, (_, i) => ({ name: `e${i}.bin`, data: new Uint8Array([i]) })));
    assert.equal((await readZip(zipOf(MAX_IMPORT_ENTRIES))).size, MAX_IMPORT_ENTRIES);
    await assert.rejects(() => readZip(zipOf(MAX_IMPORT_ENTRIES + 1)), /65 entries; at most 64/);
  });
});

test('continuity: JSON-only round-trip flags sessions imported without video', async () => {
  const source = seedOrigin([makeSession('sess-v', { hasVideo: true })],
    { videos: { 'sess-v': 'bytes' } });
  const { bundle, videoBlobs } = await buildBundle({
    sessionStorage: source.sessionStorage, videoStore: source.videoStore,
    storage: source.storage, includeVideos: false,
  });
  assert.equal(videoBlobs.size, 0);
  const dest = seedImportDestination([]);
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
  assert.deepEqual(first.skippedDuplicates, []);
  assert.deepEqual(first.conflicts.map(c => c.id), ['sess-1']);
  assert.equal(dest.sessionStorage.getSession('sess-1').finalReps, 99);
  const beforeRetry = new Map(dest.storage.store);
  const second = await importBundle({ bundle, sessionStorage: dest.sessionStorage, videoStore: dest.videoStore });
  assert.deepEqual(second.imported, []);
  assert.deepEqual(second.skippedDuplicates, ['sess-2']);
  assert.deepEqual(second.conflicts.map(c => c.id), ['sess-1']);
  assert.deepEqual(dest.storage.store, beforeRetry);
  assert.equal(dest.sessionStorage.getIndex().length, 2);
});

test('continuity: a same-id recording with different telemetry never gains the incoming video', async () => {
  const id = 'same-id';
  const mine = makeSession(id);
  mine.frames[0].angles.leftKnee = 89; // same metadata and id, different recording
  const dest = seedOrigin([mine]);
  const source = seedOrigin([makeSession(id, { hasVideo: true })], { videos: { [id]: 'not-my-video' } });
  const built = await buildBundle({ ...source, includeVideos: true });
  const parsed = await parseBundleFile(await bundleToBlob(built.bundle, built.videoBlobs));
  const before = new Map(dest.storage.store);
  const summary = await importBundle({ ...parsed, sessionStorage: dest.sessionStorage, videoStore: dest.videoStore });
  assert.equal(await dest.videoStore.getVideo(id), null);
  assert.deepEqual(dest.storage.store, before);
  assert.deepEqual(summary.skippedDuplicates, []);
  assert.deepEqual(summary.videosRestored, []);
  assert.deepEqual(summary.conflicts.map(c => c.id), [id]);
  assert.match(describeImportSummary(summary), /conflict.*skipped.*same-id/i);
});

// 3. Cap: this import policy must not evict. Stock recording is tested separately.
test('continuity: 18 local + 5 new imports only 2, leaving local sessions and videos intact', async () => {
  const localSessions = Array.from({ length: 18 }, (_, i) =>
    makeSession(`local-${String(i).padStart(2, '0')}`, { day: 10, hasVideo: i === 0 }));
  const dest = seedOrigin(localSessions, { videos: { 'local-00': 'local-video' } });
  const incoming = Array.from({ length: 5 }, (_, i) => makeSession(`new-${i}`, { day: 1 + i }));
  const source = seedOrigin(incoming);
  const { bundle } = await buildBundle({ sessionStorage: source.sessionStorage, storage: source.storage });

  const plan = planImport(bundle, dest.sessionStorage.getIndex().map(s => s.id));
  assert.equal(plan.freshCount, 5);

  const summary = await importBundle({
    bundle, sessionStorage: dest.sessionStorage, videoStore: dest.videoStore,
  });
  assert.equal(dest.sessionStorage.getIndex().length, 20);
  for (const session of localSessions) assert.deepEqual(dest.sessionStorage.getSession(session.id), session);
  assert.equal(await (await dest.videoStore.getVideo('local-00')).text(), 'local-video');
  assert.deepEqual(summary.imported, ['new-0', 'new-1']);
  assert.deepEqual(summary.skippedAtCapacity, ['new-2', 'new-3', 'new-4']);
  assert.equal(plan.overCapacityCount, 3);
  assert.match(describeImportSummary(summary), /3 skipped.*20-session limit/i);
});

test('continuity: byte quota that would permit eviction instead fails without changing local bytes or video', async () => {
  const mine = makeSession('local', { hasVideo: true, frames: 20 });
  const dest = seedOrigin([mine], { videos: { local: 'keep-this-video' } });
  const source = seedOrigin([makeSession('incoming', { frames: 20 })]);
  const { bundle } = await buildBundle(source);
  const before = new Map(dest.storage.store);
  dest.storage.quotaBytes = [...before.values()].reduce((n, v) => n + v.length, 0) + 50;
  const summary = await importBundle({ bundle, sessionStorage: dest.sessionStorage, videoStore: dest.videoStore });
  assert.deepEqual(dest.storage.store, before);
  assert.equal(await (await dest.videoStore.getVideo('local')).text(), 'keep-this-video');
  assert.deepEqual(summary.imported, []);
  assert.equal(summary.stoppedEarly, true);
  assert.deepEqual(summary.failed.map(f => f.id), ['incoming']);
  assert.match(describeImportSummary(summary), /failed.*(quota|storage)/i);
});

test('continuity: does not overwrite unindexed session bytes', async () => {
  const id = 'orphan';
  const dest = seedOrigin([makeSession(id, { day: 9 })]);
  dest.storage.removeItem('kinelab_sessions_index_v1'); // interrupted earlier write
  const before = new Map(dest.storage.store);
  const { bundle } = await buildBundle(seedOrigin([makeSession(id)]));
  const summary = await importBundle({ bundle, sessionStorage: dest.sessionStorage });
  assert.deepEqual(dest.storage.store, before);
  assert.deepEqual(summary.imported, []);
  assert.deepEqual(summary.conflicts.map(c => c.id), [id]);
});

test('continuity: does not import telemetry over orphaned video bytes', async () => {
  const id = 'orphan';
  const dest = seedOrigin([], { videos: { [id]: 'local-video' } });
  const { bundle } = await buildBundle(seedOrigin([makeSession(id)]));
  const summary = await importBundle({ bundle, sessionStorage: dest.sessionStorage, videoStore: dest.videoStore });
  assert.equal(dest.sessionStorage.getSession(id), null);
  assert.equal(await (await dest.videoStore.getVideo(id)).text(), 'local-video');
  assert.deepEqual(summary.conflicts.map(c => c.id), [id]);
});

for (const failure of ['memory only', 'open error', 'transaction error', 'request quota error']) {
  test(`continuity: ${failure} does not report a video restored or set either flag`, async t => {
    const id = 'video-failure';
    const source = seedOrigin([makeSession(id, { hasVideo: true })], { videos: { [id]: 'incoming-video' } });
    const { bundle, videoBlobs } = await buildBundle({ ...source, includeVideos: true });
    const dest = seedOrigin([]);
    if (failure !== 'memory only') {
      const request = (result, error = null) => {
        const req = { result, error };
        queueMicrotask(() => (error ? req.onerror : req.onsuccess)?.({ target: req }));
        return req;
      };
      const db = { transaction(_name, mode) {
        if (mode === 'readwrite' && failure === 'transaction error') {
          throw new DOMException('closed', 'InvalidStateError');
        }
        const rejectWrite = () => request(undefined, new DOMException('full', 'QuotaExceededError'));
        return { objectStore: () => ({ add: rejectWrite, put: rejectWrite, count: () => request(0) }) };
      } };
      const previous = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
      Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: {
        open: () => failure === 'open error'
          ? request(undefined, new DOMException('blocked', 'SecurityError')) : request(db),
      } });
      t.after(() => {
        if (previous) Object.defineProperty(globalThis, 'indexedDB', previous);
        else delete globalThis.indexedDB;
      });
      dest.videoStore = new VideoStore();
    }

    const summary = await importBundle({ bundle, videoBlobs, sessionStorage: dest.sessionStorage, videoStore: dest.videoStore });
    assert.deepEqual(summary.videosRestored, []);
    assert.deepEqual(summary.videosMissing, [id]);
    assert.deepEqual(summary.imported, [id]);
    assert.deepEqual(dest.sessionStorage.getSession(id), { ...bundle.sessions[id], hasVideo: false });
    assert.equal(dest.sessionStorage.getIndex()[0].hasVideo, false);
    assert.equal(await dest.videoStore.hasVideo(id), false);
    assert.equal(await dest.videoStore.getVideo(id), null);
    assert.match(describeImportSummary(summary), /1 videos? not restored.*keep the original bundle.*retry/i);

    // The stock recording path still uses its original best-effort API.
    const stockBlob = new Blob(['stock-bytes']);
    assert.equal(await dest.videoStore.saveVideo('stock', stockBlob), true);
    assert.equal(await dest.videoStore.getVideo('stock'), stockBlob);
  });
}

test('continuity: a full library can restore a matching recording’s missing video without reordering it', async () => {
  const id = 'match';
  const local = [makeSession(id), ...Array.from({ length: 19 }, (_, i) => makeSession(`other-${i}`))];
  const dest = seedImportDestination(local);
  const source = seedOrigin([makeSession(id, { hasVideo: true })], { videos: { [id]: 'matching-video' } });
  const { bundle, videoBlobs } = await buildBundle({ ...source, includeVideos: true });
  const beforeOrder = dest.sessionStorage.getIndex().map(s => s.id);
  const summary = await importBundle({ bundle, videoBlobs, sessionStorage: dest.sessionStorage, videoStore: dest.videoStore });
  assert.deepEqual(summary.videosRestored, [id]);
  assert.equal(await (await dest.videoStore.getVideo(id)).text(), 'matching-video');
  assert.deepEqual(dest.sessionStorage.getIndex().map(s => s.id), beforeOrder);
  assert.equal(dest.sessionStorage.getIndex().at(-1).hasVideo, true);
});

test('continuity: a failed video flag update reports the partial result and preserves all telemetry', async () => {
  const id = 'match';
  const dest = seedImportDestination([makeSession(id), makeSession('unrelated')]);
  const source = seedOrigin([makeSession(id, { hasVideo: true })], { videos: { [id]: 'matching-video' } });
  const { bundle, videoBlobs } = await buildBundle({ ...source, includeVideos: true });
  const before = new Map(dest.storage.store);
  dest.storage.setItem = new Proxy(dest.storage.setItem, {
    apply(set, receiver, [key, value]) {
      if (key === 'kinelab_sessions_index_v1') throw new Error('index write blocked');
      return Reflect.apply(set, receiver, [key, value]);
    },
  });
  const summary = await importBundle({ bundle, videoBlobs, sessionStorage: dest.sessionStorage, videoStore: dest.videoStore });
  assert.deepEqual(dest.storage.store, before);
  assert.equal(await (await dest.videoStore.getVideo(id)).text(), 'matching-video');
  assert.deepEqual(summary.videosRestored, []);
  assert.match(describeImportSummary(summary), /Video for match.*could not be marked/);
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
  const dest = seedImportDestination([]);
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

// The export page's full module closure. Static imports are read by V8 itself
// (vm.SourceTextModule in a child process, since it needs --experimental-vm-modules),
// so same-line, multi-line, `export ... from`, side-effect and `.js` imports are all
// seen and strings or comments are not. Anything V8 cannot list statically
// (dynamic import(), workers, importScripts, non-module scripts, preloads) fails
// the test instead of being skipped.
const STATIC_IMPORTS = `
  import vm from 'node:vm';
  let input = '';
  for await (const chunk of process.stdin) input += chunk;
  const out = JSON.parse(input).map((source) => {
    const m = new vm.SourceTextModule(source);
    return m.moduleRequests ? m.moduleRequests.map((r) => r.specifier) : m.dependencySpecifiers;
  });
  process.stdout.write(JSON.stringify(out));
`;
function staticImports(sources) {
  const run = spawnSync(process.execPath,
    ['--experimental-vm-modules', '--no-warnings', '--input-type=module', '-e', STATIC_IMPORTS],
    { input: JSON.stringify(sources), encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout);
}

// Parse the attribute subset used by the static export document. Reject malformed
// and duplicate attributes rather than treating an unfamiliar src as inline JS.
function readExportAttributes(text) {
  const attrs = new Map();
  const attr = /\s+([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/y;
  while (text.slice(attr.lastIndex).trim()) {
    const match = attr.exec(text);
    assert.ok(match, 'unsupported export-page tag attribute');
    const key = match[1].toLowerCase();
    assert.ok(!attrs.has(key), `duplicate export-page attribute: ${key}`);
    attrs.set(key, match[2] ?? match[3] ?? match[4] ?? '');
  }
  return attrs;
}

test('continuity: export markup recognizes spaced and unquoted script src attributes', () => {
  assert.equal(readExportAttributes(' type=module src = ./extra.js').get('src'), './extra.js');
  assert.equal(readExportAttributes(' TYPE = "module" SRC = "./extra.js"').get('src'), './extra.js');
  assert.equal(readExportAttributes(' type=module data-src="./extra.js"').has('src'), false);
  assert.throws(() => readExportAttributes(' type=module src='), /unsupported/);
});

function exportPageClosure() {
  const seen = new Set(['export.html']);
  let frontier = ['export.html'];
  while (frontier.length) {
    const units = [];
    for (const rel of frontier) {
      const text = fs.readFileSync(path.join(APP_DIR, rel), 'utf8');
      if (rel.endsWith('.html')) {
        const html = text.replace(/<!--[\s\S]*?-->/g, '');
        const tags = /<(script|link)\b((?:[^"'<>]|"[^"]*"|'[^']*')*)>/gi;
        const openings = [...html.matchAll(tags)];
        assert.equal(openings.length, [...html.matchAll(/<(?:script|link)\b/gi)].length,
          `${rel}: unrecognized script or link tag`);
        for (const opening of openings) {
          const [tag, name, markup] = opening;
          const attrs = readExportAttributes(markup.replace(/\s+\/$/, ''));
          if (name.toLowerCase() === 'link') {
            assert.equal(attrs.get('rel'), 'icon', `${rel}: only the inline favicon link is allowed`);
            assert.equal(attrs.get('href'), 'data:,', `${rel}: no external linked resources`);
            continue;
          }
          assert.equal(attrs.get('type'), 'module', `${rel}: only module scripts are allowed`);
          const body = html.slice(opening.index + tag.length).match(/^([\s\S]*?)<\/script\s*>/i)?.[1];
          assert.notEqual(body, undefined, `${rel}: script must have a closing tag`);
          if (attrs.has('src')) {
            assert.equal(body?.trim(), '', `${rel}: a module script with src must be empty`);
            units.push({ rel, specs: [attrs.get('src')] });
          } else {
            units.push({ rel, source: body });
          }
        }
      } else {
        units.push({ rel, source: text });
      }
    }
    const parsed = staticImports(units.filter((u) => 'source' in u).map((u) => u.source));
    for (const u of units) if ('source' in u) u.specs = parsed.shift();
    for (const u of units) {
      if ('source' in u) {
        assert.doesNotMatch(u.source, /\bimport\s*\(|\b(?:Shared)?Worker\s*\(|\bimportScripts\s*\(|\bserviceWorker\b/,
          `${u.rel} must not load code dynamically; the Motion path exception cannot follow it`);
      }
    }
    frontier = [];
    for (const { rel, specs } of units) {
      for (const spec of specs) {
        assert.match(spec, /^\.\.?\//, `${rel}: export-path imports must be relative (${spec})`);
        const dep = path.posix.normalize(path.posix.join(path.posix.dirname(rel), spec.split(/[?#]/)[0]));
        if (!seen.has(dep)) { seen.add(dep); frontier.push(dep); }
      }
    }
  }
  return seen;
}

test('continuity: transition doc lists exactly the files export.html transitively imports', () => {
  const closure = [...exportPageClosure()].map(rel => `/${rel}`).sort();
  const doc = fs.readFileSync(path.join(APP_DIR, 'docs/continuity-export-import.md'), 'utf8');
  const section = doc.split(/^## /m).find(s => s.startsWith('Motion-origin export path'));
  assert.ok(section, 'docs/continuity-export-import.md must keep the Motion-origin export path section');
  const block = section.match(/```\r?\n([\s\S]*?)```/);
  assert.ok(block, 'the Motion-origin export path section must contain a fenced path list');
  const listed = block[1].trim().split(/\r?\n/).map(s => s.trim()).sort();
  assert.deepEqual(listed, closure);
  const html = fs.readFileSync(path.join(APP_DIR, 'export.html'), 'utf8');
  assert.doesNotMatch(html, /getUserMedia|src\/anatomy\/|anatomy-canvas/i);
});

test('continuity: deployed Motion _redirects serves exactly the export closure and 302s the rest', () => {
  const closure = [...exportPageClosure()];
  const rulesFile = path.join(APP_DIR, '../../docs/engineering/evidence/2026-12-12-motion-export/_redirects.txt');
  const rules = fs.readFileSync(rulesFile, 'utf8').trim().split('\n').map(line => line.trim().split(/\s+/));
  assert.deepEqual(rules.at(-1), ['/*', 'https://kinelab-anatomy-preview.pages.dev/:splat', '302'],
    'the wildcard must stay last and must stay a 302 to the canonical origin');
  const served = rules.slice(0, -1);
  for (const rule of served) assert.equal(rule.length, 3, `malformed rule: ${rule.join(' ')}`);
  for (const [, , status] of served) assert.equal(status, '200');
  const PAGE_PATHS = new Set(['/export', '/export-page', '/export.html']);
  const modules = served.filter(([from]) => !PAGE_PATHS.has(from));
  for (const [from, to] of modules) assert.equal(to, from, `${from} must be served from its own path`);
  // Every closure file except the page itself, whatever its extension, needs its own rule.
  assert.deepEqual(modules.map(([from]) => from).sort(),
    closure.filter(rel => rel !== 'export.html').map(rel => `/${rel}`).sort());
  // The page itself is an extension-less asset, reachable at the three d45ff824-compatible paths.
  assert.deepEqual(served.filter(([from]) => PAGE_PATHS.has(from)).sort(),
    [['/export', '/export-page', '200'], ['/export-page', '/export-page', '200'], ['/export.html', '/export-page', '200']]);
});

test('continuity: legacy recovery copy preserves recordings on the original origin', async (t) => {
  for (const file of ['export.html', 'docs/continuity-export-import.md']) {
    await t.test(file, () => {
      const source = fs.readFileSync(path.join(APP_DIR, file), 'utf8');
      const copy = (file.endsWith('.html') ? source.replace(/<[^>]+>/g, ' ') : source)
        .replace(/\s+/g, ' ');
      const unsafeAdvice = /clear site data \/ cached redirects|or (?:try|use) a private window/i;
      assert.equal(unsafeAdvice.test(copy), false,
        'must not recommend clearing site data or trying a private window');
      assert.match(copy, /do not clear site data/i);
      assert.match(copy, /original browser profile/i);
      assert.match(copy, /exact origin/i);
      assert.match(copy, /do not use a private window/i);
      assert.match(copy, /(?:another|alternate) hostname cannot read/i);
      assert.match(copy, /if (?:you are|the page) redirected, stop/i);
      assert.match(copy, /only (?:with|via) an owner-verified same-origin export route/i);
      if (file.endsWith('.md')) {
        assert.match(copy, /HOLD[^.!?]*do not (?:deploy|execute)/i);
      }
    });
  }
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
