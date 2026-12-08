import { SessionStorage } from '../sessions/session-storage.mjs';
import { validBaseId } from './anatomy-session-store.mjs';
import { MAX_VISUAL_TIME_MS } from './visual-frame.mjs';

// These are SessionStorage's native keys; the port below neither replaces its
// implementation nor adds fields to its index, data, exports, or video store.
const INDEX = 'kinelab_sessions_index_v1';
const DATA = 'kinelab_session_data_';
const MARKER = 'kinelab_motion_stock_visual_binding_v1_';
const MAX_BASE_UNITS = 5 * 1024 * 1024;
const markerKey = id => MARKER + id;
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

function snapshot(baseId, raw, rows, captureId) {
  if (typeof raw !== 'string' || raw.length > MAX_BASE_UNITS) return null;
  const record = JSON.parse(raw);
  if (record?.id !== baseId || !Number.isSafeInteger(record.durationMs) || record.durationMs < 0 ||
      record.durationMs > MAX_VISUAL_TIME_MS || !Array.isArray(record.frames) || !record.frames.length ||
      record.frameCount !== record.frames.length || record.frames.at(-1)?.timeMs !== record.durationMs ||
      JSON.stringify(record) !== raw) return null;
  const { id, recordedAt, exerciseId, frameCount, durationMs, finalReps, hasVideo } = record;
  const summary = JSON.stringify({ id, recordedAt, exerciseId, frameCount, durationMs, finalReps, hasVideo: Boolean(hasVideo) });
  const proof = { baseId, raw, summary, captureId, durationMs };
  return indexed(rows, proof) ? { proof, record } : null;
}

function freezeTree(record) {
  // Selected stock telemetry is only read by TimelinePlayer and the exporters.
  // Freeze just the opt-in selection, so its proof cannot outlive a changed object.
  const pending = [record];
  while (pending.length) {
    const object = pending.pop();
    for (const value of Object.values(object)) if (value && typeof value === 'object') pending.push(value);
    Object.freeze(object);
  }
  return record;
}

export function createStockBaseWitness({ storage, enabled }) {
  const stock = new SessionStorage({ storage });
  const brands = new WeakMap();
  const get = key => storage.getItem(key);
  const getMarker = id => get(markerKey(id));
  const getIndex = () => stock.getIndex();

  function vacant(id) {
    if (!validBaseId(id)) return false;
    try { return getMarker(id) === null && get(dataKey(id)) === null && !index(get(INDEX)).some(row => row?.id === id); }
    catch { return false; }
  }

  function matches(proof, captureId = proof.captureId) {
    try {
      return getMarker(proof.baseId) === captureId && get(dataKey(proof.baseId)) === proof.raw &&
        indexed(index(get(INDEX)), proof) && getMarker(proof.baseId) === captureId;
    } catch { return false; }
  }

  function inspect(id) {
    let marker;
    try { marker = getMarker(id); } catch { return null; }
    if (!validCaptureId(marker)) return { marker };
    try {
      const raw = get(dataKey(id));
      const rows = index(get(INDEX));
      return { marker, selected: snapshot(id, raw, rows, marker) };
    } catch { return { marker, unknown: true }; }
  }

  function getSession(id) {
    if (enabled && validBaseId(id)) {
      const found = inspect(id)?.selected;
      if (found && validCaptureId(found.proof.captureId) && matches(found.proof)) {
        const record = freezeTree(found.record);
        brands.set(record, found.proof);
        return record;
      }
    }
    return stock.getSession(id);
  }

  function clearMarker(baseId, captureId) {
    if (!validCaptureId(captureId)) return false;
    try {
      if (getMarker(baseId) === captureId) storage.removeItem(markerKey(baseId));
      return getMarker(baseId) !== captureId;
    } catch { return false; }
  }

  function publish(proof) {
    if (!matches(proof, null)) return 'stale';
    try { storage.setItem(markerKey(proof.baseId), proof.captureId); }
    catch (error) { return error?.name === 'QuotaExceededError' ? 'quota' : 'unavailable'; }
    return matches(proof) ? 'saved' : 'stale';
  }

  function mutate(operation, { candidateId, locked } = {}) {
    const touched = new Map();
    const unfenced = new Set();
    let observedData, observedIndex, value;
    const initiallyVacant = enabled && locked && vacant(candidateId);
    const facade = {
      getItem: get,
      setItem(key, raw) {
        invalidate(key);
        storage.setItem(key, raw);
        if (initiallyVacant && key === dataKey(candidateId)) observedData = raw;
        if (initiallyVacant && key === INDEX) observedIndex = raw;
      },
      removeItem(key) {
        invalidate(key);
        if (initiallyVacant && key === dataKey(candidateId)) observedData = undefined;
        storage.removeItem(key);
      },
    };
    function invalidate(key) {
      if (!enabled || !key.startsWith(DATA)) return;
      const id = key.slice(DATA.length);
      if (!validBaseId(id)) return;
      try {
        const marker = getMarker(id);
        if (marker === null) return;
        // A crash, rollback or even byte-identical replacement cannot silently
        // inherit the selected incarnation. Invalidate before touching stock bytes.
        if (validCaptureId(marker)) {
          const prior = locked && candidateId && id !== candidateId ? inspect(id)?.selected?.proof : null;
          touched.set(marker, { baseId: id, captureId: marker, prior });
        }
        storage.removeItem(markerKey(id));
        if (getMarker(id) !== null) unfenced.add(id);
      } catch { unfenced.add(id); }
    }

    try { value = operation(enabled ? new SessionStorage({ storage: facade }) : stock); }
    catch { return { value: false, touched, unfenced, vacant: initiallyVacant, proof: null }; }
    // SessionStorage may tentatively evict before deciding the new recording
    // cannot fit. Restore an unrelated marker only if its exact old bytes and
    // index entry were restored while the same stock mutation lock is still held.
    for (const [token, { prior }] of touched) {
      if (prior?.captureId === token && !unfenced.has(prior.baseId) && publish(prior) === 'saved') touched.delete(token);
    }
    let proof = null;
    try {
      if (value === true && initiallyVacant && !unfenced.has(candidateId) && typeof observedData === 'string' &&
          typeof observedIndex === 'string' && get(INDEX) === observedIndex &&
          get(dataKey(candidateId)) === observedData && getMarker(candidateId) === null) {
        proof = snapshot(candidateId, observedData, index(observedIndex), null)?.proof ?? null;
      }
    } catch { /* Stock outcome is independent of optional evidence. */ }
    return { value, touched, unfenced, vacant: initiallyVacant, proof };
  }

  function relevantEvent(event, id) {
    return event.storageArea === storage && (event.key === null || event.key === INDEX ||
      event.key === dataKey(id) || event.key === markerKey(id));
  }

  function cleared() {
    try { return get(INDEX) === null; } catch { return false; }
  }

  return { getIndex, getSession, cleared, vacant, matches, inspect, getMarker, clearMarker, publish, mutate,
    relevantEvent, brand: record => brands.get(record) };
}
