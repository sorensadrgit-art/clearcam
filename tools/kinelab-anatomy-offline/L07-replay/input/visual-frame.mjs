// T29 offline slice: transform-only v1 for the eight pinned T23 limb IDs.
// This does not collect, persist, export, or anonymize anything. Limits are
// preflight choices; sourceNowMs must share the input's session-relative clock.
const VERSION = 1;
const MAX_TIME_MS = 86_400_000;
const MAX_AGE_MS = 250;
const MAX_BYTES = 1024;
const UNIT_TOLERANCE = 1e-9;
const IDS = new Set([
  'left-upper-arm', 'right-upper-arm', 'left-forearm', 'right-forearm',
  'left-thigh', 'right-thigh', 'left-shank', 'right-shank',
]);
const QUALITIES = new Set(['good', 'partial', 'lost']);
const FRAME_FIELDS = ['version', 'timeMs', 'quality', 'rigTransforms'];
const TRANSFORM_FIELDS = ['id', 'translation', 'rotation'];
const own = (obj, key) => Object.getOwnPropertyDescriptor(obj, key);
const plain = obj => obj !== null && typeof obj === 'object' && Object.getPrototypeOf(obj) === Object.prototype;
const sourceClock = n => Number.isFinite(n) && n >= 0;
const zero = n => n === 0 ? 0 : n;

function data(obj, key) {
  const d = own(obj, key);
  return d?.enumerable && Object.hasOwn(d, 'value') ? d : null;
}

function readRecord(obj, keys) {
  if (!plain(obj) || Reflect.ownKeys(obj).length !== keys.length) return null;
  const out = Object.create(null);
  for (const key of keys) {
    const d = data(obj, key);
    if (!d) return null;
    out[key] = d.value;
  }
  return out;
}

function readArray(src, cap) {
  if (!Array.isArray(src) || Object.getPrototypeOf(src) !== Array.prototype) return null;
  const length = own(src, 'length')?.value;
  if (!Number.isInteger(length) || length < 0 || length > cap ||
      Reflect.ownKeys(src).length !== length + 1) return null;
  const out = [];
  for (let i = 0; i < length; i++) {
    const d = data(src, i);
    if (!d) return null;
    out.push(d.value);
  }
  return out;
}

function readVector(src, size, bound) {
  const xs = readArray(src, size);
  if (!xs || xs.length !== size || !xs.every(x => Number.isFinite(x) && Math.abs(x) <= bound)) return null;
  return Object.freeze(xs.map(zero));
}

function projectFrame(timeMs, quality, rawTransforms) {
  if (!sourceClock(timeMs) || timeMs > MAX_TIME_MS || !QUALITIES.has(quality)) return null;
  const rows = readArray(rawTransforms, IDS.size);
  if (!rows || (quality === 'lost') !== (rows.length === 0)) return null;
  const seen = new Set();
  const rigTransforms = [];
  for (const row of rows) {
    const t = readRecord(row, TRANSFORM_FIELDS);
    if (!t || !IDS.has(t.id) || seen.has(t.id)) return null;
    const translation = readVector(t.translation, 3, 10);
    const rotation = readVector(t.rotation, 4, 1);
    if (!translation || !rotation || Math.abs(Math.hypot(...rotation) - 1) > UNIT_TOLERANCE) return null;
    seen.add(t.id);
    rigTransforms.push(Object.freeze({ id: t.id, translation, rotation }));
  }
  const frame = Object.freeze({ version: VERSION, timeMs: zero(timeMs), quality,
    rigTransforms: Object.freeze(rigTransforms) });
  // On the rebuilt object all property names, enum values and numeric spellings
  // are ASCII: canonical JSON code-unit length is its UTF-8 byte length.
  return JSON.stringify(frame).length <= MAX_BYTES ? frame : null;
}

/** Validate an already-parsed v1 frame. Unframed text and legacy sessions are not frames. */
export function decodeVisualFrame(payload) {
  try {
    const f = readRecord(payload, FRAME_FIELDS);
    return f?.version === VERSION ? projectFrame(f.timeMs, f.quality, f.rigTransforms) : null;
  } catch {
    return null;
  }
}

/** Project opted-in data; never inspect raw observation fields. */
export function encodeVisualFrame(input, sourceNowMs) {
  try {
    if (!input || typeof input !== 'object' || data(input, 'consent')?.value !== true) return null;
    if (!plain(input) || !sourceClock(sourceNowMs)) return null;
    const timeMs = data(input, 'timeMs')?.value;
    if (!sourceClock(timeMs) || timeMs > sourceNowMs || sourceNowMs - timeMs > MAX_AGE_MS) return null;
    return projectFrame(timeMs, data(input, 'quality')?.value, data(input, 'rigTransforms')?.value);
  } catch {
    return null;
  }
}
