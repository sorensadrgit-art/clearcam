/**
 * Continuity bundle: versioned export-all / import for origin migration.
 *
 * Settings, sessions (localStorage) and session videos (IndexedDB) are
 * origin-scoped, so moving KineLab between origins strands them. This module
 * packs them into one local file (JSON, or a zip when videos are included)
 * and merges a bundle back in on another origin. Nothing here touches the
 * network: export is a download, import reads a user-picked file.
 *
 * Import guarantees:
 * - The whole bundle is validated before any write; format/version failures
 *   abort with zero writes.
 * - Sessions merge by id; ids already present are skipped (local copy wins),
 *   so re-importing the same bundle is a no-op.
 * - Invalid entries are skipped and reported; valid ones still import.
 * - Each imported session is read back and checksum-verified; a mismatch
 *   rolls that session back (delete + video delete) and is reported.
 * - A storage/quota failure stops the import, reports what landed and what
 *   was not attempted, and leaves prior local data intact (SessionStorage
 *   saves are themselves rollback-safe).
 * - Imported settings pass through validateSettings() and Anatomy is forced
 *   off: a bundle can never smuggle an Anatomy enablement past the preview
 *   gate, whatever settings version it carries.
 */

import { SETTINGS_VERSION, STORAGE_KEY, validateSettings } from '../settings/settings-schema.mjs';
import { createZip, readZip, isSafeZipEntryName } from './zip-store.mjs';

export const BUNDLE_FORMAT = 'kinelab-continuity-bundle';
export const BUNDLE_VERSION = 1;
export const MAX_BUNDLE_JSON_BYTES = 50 * 1024 * 1024;
export const MAX_SESSIONS = 20; // mirrors SessionStorage's cap
export const CONTINUITY_NOTICE_KEY = 'kinelab_continuity_notice_dismissed_v1';

/** Session ids become localStorage keys and zip paths; keep them inert. */
export function isSafeSessionId(id) {
  return typeof id === 'string' && id.length > 0 && id.length <= 128 &&
    /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id) && !id.includes('..');
}

function canonical(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  const keys = Object.keys(value).filter(k => value[k] !== undefined).sort();
  return `{${keys.map(k => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
}

/** FNV-1a 64-bit over the canonical JSON form. Corruption check, not a MAC. */
export function checksum(value) {
  const text = typeof value === 'string' ? value : canonical(value);
  let hash = 0xcbf29ce484222325n;
  for (let i = 0; i < text.length; i++) {
    hash ^= BigInt(text.charCodeAt(i) & 0xff);
    hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
    hash ^= BigInt(text.charCodeAt(i) >> 8);
    hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return hash.toString(16).padStart(16, '0');
}

function videoExtension(mimeType) {
  if (mimeType?.includes('mp4')) return 'mp4';
  if (mimeType?.includes('webm')) return 'webm';
  return 'bin';
}

/**
 * Build a bundle from live stores. Index entries whose data key is missing
 * are skipped and reported, never fatal. Videos are only fetched when
 * includeVideos is set; otherwise the bundle lists them as metadata so a
 * later zip import of the same library can restore them.
 * @returns {Promise<{bundle: Object, videoBlobs: Map<string, Blob>, report: Object}>}
 */
export async function buildBundle({
  sessionStorage,
  videoStore = null,
  storage = null, // localStorage-like, for raw settings
  settings = null, // explicit settings object overrides storage read
  sourceOrigin = null,
  includeVideos = false,
  now = new Date(),
} = {}) {
  const report = { missingSessionIds: [], videosMissing: [], videosIncluded: 0, sessionCount: 0 };
  let rawSettings = settings;
  if (rawSettings === null && storage) {
    try {
      const raw = storage.getItem(STORAGE_KEY);
      rawSettings = raw ? JSON.parse(raw) : null;
    } catch {
      rawSettings = null; // unparseable settings are reset to defaults on load anyway
    }
  }

  const sessions = {};
  const sessionsIndex = [];
  const videos = [];
  const videoBlobs = new Map();
  for (const item of sessionStorage.getIndex()) {
    const session = isSafeSessionId(item?.id) ? sessionStorage.getSession(item.id) : null;
    if (!session) {
      report.missingSessionIds.push(item?.id ?? '(unknown)');
      continue;
    }
    const { videoBlob, ...persisted } = session;
    sessions[item.id] = persisted;
    sessionsIndex.push({ ...item, hasVideo: Boolean(session.hasVideo) });
    if (session.hasVideo) {
      let blob = null;
      if (includeVideos && videoStore) blob = await videoStore.getVideo(item.id);
      if (includeVideos && blob) {
        videoBlobs.set(item.id, blob);
        report.videosIncluded++;
        videos.push({
          sessionId: item.id,
          mimeType: blob.type || 'video/webm',
          size: blob.size,
          file: `videos/${item.id}.${videoExtension(blob.type)}`,
        });
      } else {
        if (includeVideos) report.videosMissing.push(item.id);
        videos.push({ sessionId: item.id, mimeType: null, size: null, file: null });
      }
    }
  }
  report.sessionCount = sessionsIndex.length;

  const checksums = {};
  for (const [id, session] of Object.entries(sessions)) checksums[id] = checksum(session);
  const bundle = {
    format: BUNDLE_FORMAT,
    bundleVersion: BUNDLE_VERSION,
    exportedAt: now.toISOString(),
    sourceOrigin,
    app: { settingsVersion: SETTINGS_VERSION },
    settings: rawSettings,
    sessionsIndex,
    sessions,
    videos,
    integrity: {
      algorithm: 'fnv1a64-canonical-json',
      sessionCount: sessionsIndex.length,
      videoCount: videos.filter(v => v.file).length,
      checksums,
    },
  };
  bundle.integrity.bundleChecksum = checksum({
    settings: bundle.settings, sessionsIndex, sessions, videos,
  });
  return { bundle, videoBlobs, report };
}

/** Serialize a built bundle to a downloadable Blob (zip when videos ride along). */
export async function bundleToBlob(bundle, videoBlobs = new Map()) {
  const json = JSON.stringify(bundle, null, 2);
  if (videoBlobs.size === 0) return new Blob([json], { type: 'application/json' });
  const entries = [{ name: 'bundle.json', data: new TextEncoder().encode(json) }];
  for (const video of bundle.videos) {
    const blob = video.file && videoBlobs.get(video.sessionId);
    if (blob) entries.push({ name: video.file, data: new Uint8Array(await blob.arrayBuffer()) });
  }
  return new Blob([createZip(entries)], { type: 'application/zip' });
}

export function bundleFilename(bundle, { withVideos = false } = {}) {
  const stamp = String(bundle.exportedAt || new Date().toISOString())
    .replace(/[-:]/g, '').replace('T', '-').slice(0, 13);
  return `kinelab-export-${stamp}.${withVideos ? 'zip' : 'json'}`;
}

/**
 * Parse an import file (JSON bundle or zip with bundle.json + videos/).
 * @returns {Promise<{bundle: Object, videoBlobs: Map<string, Blob>}>}
 */
export async function parseBundleFile(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const isZip = bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b;
  if (!isZip) {
    if (bytes.length > MAX_BUNDLE_JSON_BYTES) {
      throw new Error(`Bundle is ${(bytes.length / 1048576).toFixed(1)} MB; the limit is 50 MB.`);
    }
    let bundle;
    try {
      bundle = JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      throw new Error('That file is not valid JSON. Pick a KineLab export (.json or .zip).');
    }
    return { bundle, videoBlobs: new Map() };
  }
  const entries = await readZip(bytes);
  const bundleBytes = entries.get('bundle.json');
  if (!bundleBytes) throw new Error('Zip has no bundle.json; pick a KineLab export zip.');
  if (bundleBytes.length > MAX_BUNDLE_JSON_BYTES) throw new Error('Bundle JSON inside the zip exceeds 50 MB.');
  let bundle;
  try {
    bundle = JSON.parse(new TextDecoder().decode(bundleBytes));
  } catch {
    throw new Error('bundle.json inside the zip is not valid JSON.');
  }
  // Only videos/<safe-id>.<ext> entries named by the bundle are accepted;
  // anything else in the archive is ignored, never extracted to a path.
  const videoBlobs = new Map();
  const declared = new Map((Array.isArray(bundle?.videos) ? bundle.videos : [])
    .filter(v => v && typeof v.file === 'string')
    .map(v => [v.file, v]));
  for (const [name, data] of entries) {
    if (name === 'bundle.json') continue;
    const meta = declared.get(name);
    if (!meta || !isSafeZipEntryName(name) || !isSafeSessionId(meta.sessionId) ||
        !name.startsWith(`videos/${meta.sessionId}.`)) continue;
    videoBlobs.set(meta.sessionId, new Blob([data], { type: meta.mimeType || 'video/webm' }));
  }
  return { bundle, videoBlobs };
}

function validateSessionEntry(id, session) {
  if (!isSafeSessionId(id)) return 'unsafe session id';
  if (!session || typeof session !== 'object' || Array.isArray(session)) return 'session data is not an object';
  if (session.id !== id) return 'session id does not match its bundle key';
  if (!Number.isFinite(Date.parse(session.recordedAt))) return 'recordedAt is not a parseable date';
  for (const field of ['frameCount', 'durationMs', 'finalReps']) {
    if (!Number.isFinite(session[field]) || session[field] < 0) return `${field} is not a non-negative number`;
  }
  if (session.frames !== undefined && !Array.isArray(session.frames)) return 'frames is not an array';
  if (typeof session.exerciseId !== 'string' || session.exerciseId.length === 0) return 'exerciseId missing';
  return null;
}

/**
 * Structural validation. Fatal problems (format/version/shape) abort before
 * any write; per-session problems skip-and-report.
 */
export function validateBundle(bundle) {
  const result = { ok: false, fatal: [], valid: [], invalid: [], warnings: [] };
  if (!bundle || typeof bundle !== 'object' || Array.isArray(bundle)) {
    result.fatal.push('Bundle is not a JSON object.');
    return result;
  }
  if (bundle.format !== BUNDLE_FORMAT) {
    result.fatal.push(`Not a KineLab continuity bundle (format: ${JSON.stringify(bundle.format ?? null)}).`);
    return result;
  }
  if (!Number.isInteger(bundle.bundleVersion) || bundle.bundleVersion < 1) {
    result.fatal.push('Bundle version is missing or invalid.');
    return result;
  }
  if (bundle.bundleVersion > BUNDLE_VERSION) {
    result.fatal.push(`Bundle was created by a newer KineLab (version ${bundle.bundleVersion}); update first. Nothing was imported.`);
    return result;
  }
  if (!Array.isArray(bundle.sessionsIndex) || !bundle.sessions ||
      typeof bundle.sessions !== 'object' || Array.isArray(bundle.sessions)) {
    result.fatal.push('Bundle is missing its session index or session data.');
    return result;
  }
  const indexIds = new Set();
  for (const item of bundle.sessionsIndex) {
    if (!isSafeSessionId(item?.id)) {
      result.invalid.push({ id: String(item?.id ?? '(unknown)'), reason: 'unsafe session id in index' });
      continue;
    }
    if (indexIds.has(item.id)) {
      result.invalid.push({ id: item.id, reason: 'duplicate id in bundle index' });
      continue;
    }
    indexIds.add(item.id);
    const session = bundle.sessions[item.id];
    if (!session) {
      result.invalid.push({ id: item.id, reason: 'index entry has no session data' });
      continue;
    }
    const problem = validateSessionEntry(item.id, session);
    if (problem) {
      result.invalid.push({ id: item.id, reason: problem });
      continue;
    }
    const expected = bundle.integrity?.checksums?.[item.id];
    if (expected && expected !== checksum(session)) {
      result.invalid.push({ id: item.id, reason: 'checksum mismatch (corrupt or edited session data)' });
      continue;
    }
    if (Array.isArray(session.frames) && session.frameCount !== session.frames.length) {
      result.warnings.push(`Session ${item.id}: frameCount ${session.frameCount} differs from ${session.frames.length} stored frames.`);
    }
    result.valid.push(session);
  }
  for (const id of Object.keys(bundle.sessions)) {
    if (!indexIds.has(id)) result.invalid.push({ id, reason: 'session data has no index entry' });
  }
  if (bundle.integrity?.sessionCount !== undefined &&
      bundle.integrity.sessionCount !== bundle.sessionsIndex.length) {
    result.warnings.push('Bundle session count does not match its index; importing the entries that validate.');
  }
  result.ok = true;
  return result;
}

/** What an import would do, computed before any write (for the eviction warning). */
export function planImport(bundle, existingIds) {
  const validation = validateBundle(bundle);
  const existing = new Set(existingIds);
  const fresh = validation.valid.filter(s => !existing.has(s.id));
  const duplicates = validation.valid.filter(s => existing.has(s.id));
  const overflow = existing.size + fresh.length - MAX_SESSIONS;
  return {
    validation,
    freshCount: fresh.length,
    duplicateCount: duplicates.length,
    invalidCount: validation.invalid.length,
    evictionCount: Math.max(0, overflow),
    needsEvictionWarning: overflow > 0,
  };
}

/**
 * Settings from a bundle, made safe to apply: validated/coerced by the
 * existing schema, with Anatomy forced off regardless of bundle contents.
 */
export function sanitizeImportedSettings(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const validated = validateSettings(raw);
  validated.anatomy = { ...validated.anatomy, enabled: false, mode: 'motion', replayConsent: false };
  return validated;
}

/**
 * Merge a bundle into the live stores. See module header for guarantees.
 * @returns {Promise<Object>} summary with imported/skipped/invalid/evicted/
 *   videosRestored/videosMissing/failed/notAttempted/settingsApplied counts
 *   and id lists; `fatal` non-empty means nothing was written.
 */
export async function importBundle({
  bundle,
  videoBlobs = new Map(),
  sessionStorage,
  videoStore = null,
  settingsManager = null,
  storage = null,
  importSettings = false,
} = {}) {
  const summary = {
    fatal: [], imported: [], skippedDuplicates: [], invalid: [], evicted: [],
    videosRestored: [], videosMissing: [], failed: [], notAttempted: [],
    settingsApplied: false, warnings: [], stoppedEarly: false,
  };
  const validation = validateBundle(bundle);
  summary.invalid = validation.invalid;
  summary.warnings = validation.warnings;
  if (!validation.ok) {
    summary.fatal = validation.fatal;
    return summary;
  }

  const existing = new Map(sessionStorage.getIndex().map(item => [item.id, item]));
  // Snapshot pre-existing sessions so anything that vanishes without a
  // committed eviction (e.g. eviction attempts inside a save that ultimately
  // fails) can be restored: import must never silently lose local data.
  const snapshot = new Map();
  for (const id of existing.keys()) {
    const session = sessionStorage.getSession(id);
    if (session) snapshot.set(id, session);
  }
  const ordered = [...validation.valid].sort(
    (a, b) => Date.parse(a.recordedAt) - Date.parse(b.recordedAt)); // oldest first
  const evictDeletes = [];
  const onEvict = id => {
    summary.evicted.push(id);
    if (videoStore) evictDeletes.push(Promise.resolve(videoStore.deleteVideo(id)).catch(() => {}));
  };

  for (let i = 0; i < ordered.length; i++) {
    const session = ordered[i];
    const blob = videoBlobs.get(session.id) || null;
    if (existing.has(session.id)) {
      summary.skippedDuplicates.push(session.id);
      // A duplicate can still gain its video (e.g. JSON import, then zip).
      if (blob && videoStore && !(await videoStore.hasVideo(session.id))) {
        if (await videoStore.saveVideo(session.id, blob)) {
          summary.videosRestored.push(session.id);
          const local = sessionStorage.getSession(session.id);
          if (local && !local.hasVideo) {
            sessionStorage.saveSession({ ...local, hasVideo: true }, { onEvict });
          }
        } else summary.videosMissing.push(session.id);
      }
      continue;
    }
    // hasVideo must tell the truth on this origin: only true when the video
    // bytes actually came with the bundle (or are restored below).
    const toStore = { ...session, hasVideo: Boolean(session.hasVideo && blob && videoStore) };
    delete toStore.videoBlob;
    if (!sessionStorage.saveSession(toStore, { onEvict })) {
      summary.failed.push({ id: session.id, reason: 'storage full or unavailable' });
      summary.notAttempted = ordered.slice(i + 1).filter(s => !existing.has(s.id)).map(s => s.id);
      summary.stoppedEarly = true;
      break;
    }
    // Integrity read-back: what landed must match what the bundle carried.
    const landed = sessionStorage.getSession(session.id);
    const expected = { ...session, hasVideo: toStore.hasVideo };
    delete expected.videoBlob;
    if (!landed || checksum(landed) !== checksum(expected)) {
      sessionStorage.deleteSession(session.id); // roll this item back
      if (videoStore) await videoStore.deleteVideo(session.id).catch(() => {});
      summary.failed.push({ id: session.id, reason: 'integrity check failed after save; rolled back' });
      continue;
    }
    summary.imported.push(session.id);
    existing.set(session.id, { id: session.id });
    snapshot.set(session.id, landed);
    if (session.hasVideo && !blob) summary.videosMissing.push(session.id);
    if (blob && videoStore) {
      const saved = await videoStore.saveVideo(session.id, blob);
      if (saved && await videoStore.hasVideo(session.id)) summary.videosRestored.push(session.id);
      else summary.videosMissing.push(session.id);
    }
  }
  await Promise.all(evictDeletes);
  summary.restoredAfterFailure = [];
  {
    const remaining = new Set(sessionStorage.getIndex().map(item => item.id));
    for (const [id, session] of snapshot) {
      if (!remaining.has(id) && !summary.evicted.includes(id)) {
        if (sessionStorage.saveSession(session, { onEvict })) {
          summary.restoredAfterFailure.push(id);
          remaining.add(id);
        }
      }
    }
    await Promise.all(evictDeletes);
  }
  // An imported session may itself have been evicted by a later, newer one
  // when the bundle alone exceeds the cap; report only what remains.
  if (summary.evicted.length) {
    const remaining = new Set(sessionStorage.getIndex().map(item => item.id));
    summary.imported = summary.imported.filter(id => remaining.has(id));
  }

  if (importSettings && !summary.stoppedEarly && bundle.settings) {
    const sanitized = sanitizeImportedSettings(bundle.settings);
    if (sanitized) {
      if (settingsManager) settingsManager.update(sanitized);
      else if (storage) storage.setItem(STORAGE_KEY, JSON.stringify(sanitized));
      summary.settingsApplied = Boolean(settingsManager || storage);
    }
  }
  return summary;
}

/** One-line human summary for the status region. */
export function describeImportSummary(summary) {
  if (summary.fatal.length) return summary.fatal.join(' ');
  const parts = [
    `${summary.imported.length} imported`,
    `${summary.skippedDuplicates.length} already present (skipped)`,
    `${summary.invalid.length} invalid (skipped)`,
    `${summary.videosRestored.length} videos restored`,
  ];
  if (summary.videosMissing.length) parts.push(`${summary.videosMissing.length} without video`);
  if (summary.evicted.length) parts.push(`${summary.evicted.length} oldest evicted (20-session limit)`);
  if (summary.failed.length) parts.push(`${summary.failed.length} failed: ${summary.failed.map(f => f.id).join(', ')}`);
  if (summary.notAttempted.length) parts.push(`${summary.notAttempted.length} not attempted (storage full)`);
  if (summary.settingsApplied) parts.push('settings restored (Anatomy stays off)');
  return `Import complete: ${parts.join('; ')}.`;
}
