import { SessionStorage } from '../sessions/session-storage.mjs';
import { validBaseId } from './anatomy-session-store.mjs';
import { MAX_VISUAL_TIME_MS } from './visual-frame.mjs';

const INDEX = 'kinelab_sessions_index_v1';
const DATA = 'kinelab_session_data_';
const OLD_MARKER = 'kinelab_motion_stock_visual_binding_v1_';
const MAX_BASE_UNITS = 5 * 1024 * 1024;
const dataKey = id => DATA + id;
export const validCaptureId = id => typeof id === 'string' && id.length === 36 &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(id);

function index(raw) {
  const rows = raw === null ? [] : JSON.parse(raw);
  if (!Array.isArray(rows)) throw Error('Invalid stock index');
  return rows;
}

function indexed(rows, { baseId, summary }) {
  const found = rows.filter(row => row?.id === baseId);
  return found.length === 1 && JSON.stringify(found[0]) === summary;
}

function snapshot(baseId, raw, rows) {
  if (typeof raw !== 'string' || raw.length > MAX_BASE_UNITS) return null;
  const record = JSON.parse(raw);
  if (record?.id !== baseId || !Number.isSafeInteger(record.durationMs) || record.durationMs < 0 ||
      record.durationMs > MAX_VISUAL_TIME_MS || !Array.isArray(record.frames) || !record.frames.length ||
      record.frameCount !== record.frames.length || record.frames.at(-1)?.timeMs !== record.durationMs ||
      typeof record.hasVideo !== 'boolean' || JSON.stringify(record) !== raw) return null;
  const { id, recordedAt, exerciseId, frameCount, durationMs, finalReps, hasVideo } = record;
  const summary = JSON.stringify({ id, recordedAt, exerciseId, frameCount, durationMs, finalReps, hasVideo });
  const proof = { baseId, raw, summary, durationMs, telemetryOnly: hasVideo === false && record.videoMimeType === null };
  return indexed(rows, proof) ? { proof, record } : null;
}

function freezeTree(record) {
  const pending = [record];
  while (pending.length) {
    const object = pending.pop();
    for (const value of Object.values(object)) if (value && typeof value === 'object') pending.push(value);
    Object.freeze(object);
  }
}

/** Stock bytes corroborate native generations; they never establish one alone. */
export function createStockBaseWitness(storage) {
  const stock = new SessionStorage({ storage });
  const get = key => storage.getItem(key);
  const getIndex = () => stock.getIndex();
  const getSession = id => stock.getSession(id);

  function matches(proof) {
    try { return get(dataKey(proof.baseId)) === proof.raw && indexed(index(get(INDEX)), proof); }
    catch { return false; }
  }

  function selection(id) {
    if (!validBaseId(id)) return null;
    try {
      const selected = snapshot(id, get(dataKey(id)), index(get(INDEX)));
      if (!selected || !matches(selected.proof)) return null;
      freezeTree(selected.record);
      return selected;
    } catch { return null; }
  }

  function ordinary(operation) {
    try { return operation(stock); } catch { return false; }
  }

  function mutate(operation, candidateId) {
    let vacant = false;
    try { vacant = validBaseId(candidateId) && get(dataKey(candidateId)) === null &&
      !index(get(INDEX)).some(row => row?.id === candidateId); } catch { /* no exact proof */ }
    let observedData, observedIndex, indexWrote = false, value = false;
    const touched = new Map();
    function touch(key) {
      if (!key.startsWith(DATA)) return;
      const id = key.slice(DATA.length);
      if (!validBaseId(id) || touched.has(id)) return;
      let before;
      if (id !== candidateId) {
        try { before = get(key); } catch { /* uncertain, do not restore ownership */ }
      }
      touched.set(id, { before, writes: [] });
    }
    const facade = {
      getItem: get,
      setItem(key, raw) {
        touch(key);
        storage.setItem(key, raw);
        if (key === INDEX) { observedIndex = raw; indexWrote = true; }
        else if (key === dataKey(candidateId)) observedData = raw;
        else touched.get(key.slice(DATA.length))?.writes.push(raw);
      },
      removeItem(key) {
        touch(key);
        storage.removeItem(key);
        if (key === INDEX) { observedIndex = null; indexWrote = true; }
        else if (key === dataKey(candidateId)) observedData = undefined;
        else touched.get(key.slice(DATA.length))?.writes.push(null);
      },
    };
    try { value = operation(new SessionStorage({ storage: facade })); } catch { /* Preserve stock failure. */ }

    let proof = null, indexedIds = null;
    try {
      const finalIndex = get(INDEX);
      const rows = index(finalIndex);
      if (!indexWrote || finalIndex === observedIndex) {
        const unique = new Set(), repeated = new Set();
        for (const { id } of rows) (unique.has(id) ? repeated : unique).add(id);
        indexedIds = [...unique].filter(id => !repeated.has(id));
        if (value === true && vacant && indexWrote && observedData && get(dataKey(candidateId)) === observedData) {
          proof = snapshot(candidateId, observedData, rows)?.proof ?? null;
        }
        // Preserve a different slot only when our stock rollback actually put
        // its exact original bytes back and its index entry is still present.
        const present = new Set(indexedIds);
        for (const [id, { before, writes }] of touched) {
          if (id !== candidateId && typeof before === 'string' && writes.length >= 2 &&
              writes[0] === null && writes.at(-1) === before && present.has(id) && get(dataKey(id)) === before) touched.delete(id);
        }
      }
    } catch { /* No optional trust on malformed or unavailable storage. */ }
    return { value, proof, vacant, touched: [...touched.keys()], indexedIds };
  }

  // These v1 markers are not credentials. Only exact, owned residue is removed;
  // no marker is created or trusted by the new protocol.
  function removeOldMarkers(ids) {
    try {
      const keys = [];
      for (let i = 0; i < storage.length; i++) {
        const key = storage.key(i);
        if (key?.startsWith(OLD_MARKER)) keys.push(key);
      }
      for (const key of keys) {
        const id = key.slice(OLD_MARKER.length);
        if (!validBaseId(id) || (ids && !ids.has(id))) continue;
        const old = get(key);
        if (old === null) return false; // The key was enumerated but its current value is uncertain.
        if (!validCaptureId(old)) continue;
        storage.removeItem(key);
        if (get(key) === old) return false;
      }
      return true;
    } catch { return false; }
  }

  function relevantEvent(event, id) {
    return event.storageArea === storage && (event.key === null || event.key === dataKey(id));
  }

  function cleared() {
    try { return get(INDEX) === null; } catch { return false; }
  }

  return { getIndex, getSession, cleared, matches, selection, mutate, ordinary, removeOldMarkers, relevantEvent };
}
