// Benchmark: restoring settings from a synthetic continuity backup close to the 50 MB import limit.
// Measures the end-to-end JSON import with and without settings restoration, and the whole-bundle checksum pass
// that settings restoration adds. Synthetic data only. Usage: node bench-settings-restore.mjs [runs]
import { performance } from 'node:perf_hooks';
import { SessionStorage } from '../../src/sessions/session-storage.mjs';
import { SettingsManager } from '../../src/settings/settings-manager.mjs';
import { STORAGE_KEY, SETTINGS_VERSION } from '../../src/settings/settings-schema.mjs';
import { buildBundle, importBundle, parseBundleFile, checksum, MAX_BUNDLE_JSON_BYTES } from '../../src/sessions/continuity-bundle.mjs';

const RUNS = Number(process.argv[2] ?? 5);

class MemoryStorage {
  constructor() { this.map = new Map(); }
  get length() { return this.map.size; }
  key(i) { return [...this.map.keys()][i] ?? null; }
  getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
  setItem(k, v) { this.map.set(k, String(v)); }
  removeItem(k) { this.map.delete(k); }
  clear() { this.map.clear(); }
}

function frame(i) {
  const landmarks = Array.from({ length: 33 }, (_, j) => ({
    x: +(0.3 + ((i * 7 + j * 13) % 400) / 1000).toFixed(5), y: +(0.2 + ((i * 11 + j * 5) % 600) / 1000).toFixed(5),
    z: +(((i + j) % 200) / 1000 - 0.1).toFixed(5), visibility: +(0.9 + ((i * j) % 100) / 1000).toFixed(4),
  }));
  return { timeMs: i * 33, landmarks, angles: { leftKnee: 120 + (i % 40), rightKnee: 118 + (i % 37) } };
}

// Grow sessions until the serialized bundle approaches (but stays under) the 50 MB import limit.
const source = new MemoryStorage();
const sessionStorage = new SessionStorage({ storage: source, maxSessions: 20, quotaBytes: Infinity });
source.setItem(STORAGE_KEY, JSON.stringify({ version: SETTINGS_VERSION, camera: { mirroring: 'on' } }));
const FRAMES = 1800;
let built;
for (let n = 1; n <= 20; n++) {
  const r = sessionStorage.insertSession({ id: `synthetic-${n}`, exerciseId: 'squat',
    recordedAt: new Date(Date.UTC(2026, 0, n)).toISOString(), frameCount: FRAMES,
    frames: Array.from({ length: FRAMES }, (_, i) => frame(i + n)), durationMs: FRAMES * 33, finalReps: 10, hasVideo: false });
  if (r !== 'saved') throw new Error(`seed ${n}: ${r}`);
  const { bundle } = await buildBundle({ sessionStorage, storage: source });
  const bytes = Buffer.byteLength(JSON.stringify(bundle));
  if (bytes > MAX_BUNDLE_JSON_BYTES * 0.97) { sessionStorage.deleteSession?.(`synthetic-${n}`); break; }
  built = { bundle, bytes, sessions: n };
  if (bytes > MAX_BUNDLE_JSON_BYTES * 0.9) break;
}
const json = JSON.stringify(built.bundle);
const file = new Blob([json], { type: 'application/json' });

async function once(importSettings) {
  const dest = new MemoryStorage();
  const t0 = performance.now();
  const { bundle } = await parseBundleFile(file);
  const t1 = performance.now();
  const summary = await importBundle({ bundle, sessionStorage: new SessionStorage({ storage: dest, maxSessions: 20, quotaBytes: Infinity }),
    settingsManager: new SettingsManager({ storage: dest }), importSettings });
  const t2 = performance.now();
  if (summary.imported.length !== built.sessions) throw new Error(`imported ${summary.imported.length}`);
  if (importSettings && !summary.settingsApplied) throw new Error('settings were not restored');
  return { parse: t1 - t0, import: t2 - t1, total: t2 - t0 };
}

const median = xs => {
  const s = [...xs].sort((a, b) => a - b), mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};
const rows = { withoutSettings: [], withSettings: [], checksumOnly: [] };
await once(false); await once(true); // warm-up
for (let i = 0; i < RUNS; i++) {
  rows.withoutSettings.push((await once(false)).total);
  rows.withSettings.push((await once(true)).total);
  const b = JSON.parse(json);
  const t = performance.now();
  checksum({ settings: b.settings, sessionsIndex: b.sessionsIndex, sessions: b.sessions, videos: b.videos });
  rows.checksumOnly.push(performance.now() - t);
}
const out = {
  node: process.version, platform: `${process.platform}-${process.arch}`, runs: RUNS,
  bundleJsonBytes: built.bytes, limitBytes: MAX_BUNDLE_JSON_BYTES, percentOfLimit: +(100 * built.bytes / MAX_BUNDLE_JSON_BYTES).toFixed(1),
  sessions: built.sessions, framesPerSession: FRAMES,
  medianMs: Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, +median(v).toFixed(1)])),
  samplesMs: Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, v.map(x => +x.toFixed(1))])),
};
out.medianMs.settingsOverhead = +(out.medianMs.withSettings - out.medianMs.withoutSettings).toFixed(1);
console.log(JSON.stringify(out, null, 1));
