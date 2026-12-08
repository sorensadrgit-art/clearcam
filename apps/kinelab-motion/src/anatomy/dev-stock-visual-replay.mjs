import { SessionRecorder } from '../sessions/session-recorder.mjs';
import { stripRawAngles } from '../sessions/offline-analysis.mjs';
import { MAX_VISUAL_FRAMES, MAX_VISUAL_PAYLOAD_BYTES } from './anatomy-session-store.mjs';
import { createStockBaseWitness, validCaptureId } from './dev-stock-visual-base.mjs';
import { createStockVisualDb } from './dev-stock-visual-db.mjs';
import { selectVisualFrame } from './select-visual-frame.mjs';
import { encodeVisualFrame, hasRecordingGrant, MAX_VISUAL_TIME_MS, ownValue } from './visual-frame.mjs';

const LOCK = 'kinelab-motion-stock-visual-v1';
const GRANT = Object.freeze({ consent: true, manualRecording: true });
const handle = () => Object.freeze(Object.create(null));
const result = status => ({ status });
const validTime = ms => Number.isFinite(ms) && ms >= 0 && ms <= MAX_VISUAL_TIME_MS;
const noWork = (visualStatus = 'skipped') => ({ visualStatus, cleanupStatus: 'skipped' });

/**
 * Unwired local-preview bridge. Inject the app's real SessionRecorder and the
 * native localStorage, IndexedDB, Web Locks, Crypto and (optional) Window from
 * the same context. At literal manual REC use start({manualRecording:true,
 * consent, exerciseId, mediaStream}); continue stock recorder.recordFrame().
 * offer(receipt, elapsedNowMs, () => ({timeMs, quality, rigTransforms})) takes
 * already recorder-relative milliseconds. It retains the latest bounded V1
 * window, not a second full recording. finish(receipt, {onEvict}) owns the exact
 * stop and stock save; its sessionData (including Blob) is available before
 * `completion` ({visualStatus,cleanupStatus}). Keep the stock VideoStore.
 *
 * Use getSession() to select a stock session, then open({consent, baseRecord}) and
 * seek(lease, player.playbackTimeMs). Use an app render epoch around async seeks;
 * onInvalidate drops a displayed overlay. revoke() cancels visual work only and
 * never erases committed clips; erase({confirmed:true, baseRecord}) is independent
 * of consent and never deletes the stock base. Use deleteSession/clearSessions for
 * stock deletion in all participating tabs; sweep() retries exact orphan cleanup.
 * Before publication no sidecar is selectable; use the capture receipt to revoke
 * pending work. Revocation is per adapter; propagate app consent changes to peers
 * if the app makes that preference cross-tab. `dispose()` also unhooks storage events.
 *
 * Stock Storage and IndexedDB do not share a transaction. A unique marker is
 * published only after a native visual commit and exact byte/index recheck, and
 * withdrawn before every cooperating mutation of that stock base. The digest
 * covers the indexed telemetry bytes, not the separate stock VideoStore Blob.
 * An interruption can leave an unreadable orphan. Legacy/uncoordinated writers
 * are not locked: changed bytes do not authenticate, but withdrawing and
 * restoring byte-identical stock data without changing the marker cannot be
 * distinguished. Not a boundary against arbitrary same-origin code. No stock
 * schema edits, media access, inference or transport.
 */
export function createDevStockVisualReplay({ localPreview, recorder, storage, indexedDB, locks, crypto,
  eventTarget, onInvalidate } = {}) {
  const enabled = localPreview === true;
  const base = createStockBaseWitness({ storage, enabled });
  const db = createStockVisualDb(enabled ? indexedDB : undefined);
  let recording = null, capture = null, view = null, disposed = false;

  function supported() {
    return enabled && !disposed && typeof locks?.request === 'function' && db.available() &&
      typeof crypto?.randomUUID === 'function' && typeof crypto?.subtle?.digest === 'function';
  }

  async function exclusive(work, { signal, fallback } = {}) {
    let entered = false, accepting = true;
    try {
      if (enabled && typeof locks?.request === 'function' && !signal?.aborted) {
        const options = { mode: 'exclusive', ...(signal ? { signal } : {}) };
        const returned = await locks.request(LOCK, options, lock => {
          if (!accepting || entered || lock?.name !== LOCK || lock.mode !== 'exclusive') return result('unavailable');
          entered = true;
          return work();
        });
        if (entered) return returned;
      }
    } catch { if (entered) return result('unavailable'); }
    finally { accepting = false; }
    // Do not retry a stock mutation after entry. Without the native lock it can
    // still run, but cannot publish/adopt any optional evidence.
    return fallback ? fallback() : result(signal?.aborted ? 'stale' : 'unavailable');
  }

  async function digest(captureId, canonicalBytes) {
    const bytes = new TextEncoder().encode(`${captureId}\0${canonicalBytes}`);
    const value = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    if (value.length !== 32) throw Error('Invalid stock visual digest');
    return Array.from(value, byte => byte.toString(16).padStart(2, '0')).join('');
  }

  function retireView(state = view) {
    if (!state || view !== state) return false;
    view = null;
    state.cancel.abort();
    state.query?.abort();
    try { onInvalidate?.(); } catch { /* The optional renderer is not stock state. */ }
    return true;
  }

  function retireCapture(state = capture) {
    if (!state || capture !== state) return false;
    capture = null;
    state.cancel.abort();
    state.frames.length = 0;
    return true;
  }

  function revoke(lease) {
    const track = capture && (lease === undefined || capture.receipt === lease) && retireCapture();
    const playback = view && (lease === undefined || view.lease === lease) && retireView();
    return track || playback ? 'revoked' : 'stale';
  }

  function staleView() {
    if (view && !base.matches(view.proof)) retireView();
  }

  function onStorage(event) {
    if (view && base.relevantEvent(event, view.proof.baseId)) staleView();
  }

  if (enabled) eventTarget?.addEventListener('storage', onStorage);

  const ownsRecorder = state => recorder.sessionId === state.baseId && recorder.startTimeMs === state.startTimeMs &&
    recorder.frames === state.stockFrames;
  const currentCapture = state => capture === state && !state.cancel.signal.aborted && !disposed;

  function start(options) {
    if (ownValue(options, 'manualRecording') !== true) return result('skipped');
    if (!(recorder instanceof SessionRecorder)) return result('unavailable');
    if (recording || recorder.isRecording) return result('busy');
    revoke();
    try {
      recorder.start({ exerciseId: ownValue(options, 'exerciseId'), mediaStream: ownValue(options, 'mediaStream') });
      if (!recorder.isRecording) return result('unavailable');
    } catch { return result('unavailable'); }
    const state = { receipt: handle(), baseId: recorder.sessionId, startTimeMs: recorder.startTimeMs,
      stockFrames: recorder.frames, phase: 'recording', visualStatus: 'skipped' };
    recording = state;
    if (enabled && hasRecordingGrant(options)) {
      if (!supported() || !Number.isFinite(state.startTimeMs) || state.startTimeMs < 0) state.visualStatus = 'unavailable';
      else if (!base.vacant(state.baseId)) state.visualStatus = 'collision';
      else {
        capture = state;
        state.cancel = new AbortController();
        state.frames = [];
        state.visualStatus = 'ready';
      }
    }
    return { status: 'started', receipt: state.receipt, startTimeMs: state.startTimeMs, visualStatus: state.visualStatus };
  }

  function offer(receipt, sourceNowMs, produce) {
    const state = capture;
    const willing = () => state && state.receipt === receipt && state.phase === 'recording' && currentCapture(state) &&
      recorder.isRecording && ownsRecorder(state);
    if (!willing()) return 'stale';
    if (state.offering) return 'busy';
    if (typeof produce !== 'function' || !validTime(sourceNowMs)) return 'invalid';
    state.offering = true;
    try {
      const sample = produce();
      if (sample instanceof Promise) { void Promise.prototype.then.call(sample, undefined, () => {}); return 'invalid'; }
      const frame = encodeVisualFrame({ ...GRANT, timeMs: ownValue(sample, 'timeMs'), quality: ownValue(sample, 'quality'),
        rigTransforms: ownValue(sample, 'rigTransforms') }, sourceNowMs);
      if (!willing()) return 'stale';
      if (!frame || (state.frames.length && frame.timeMs <= state.frames.at(-1).timeMs)) return 'invalid';
      // Retain the most recent bounded samples, including loss. No held state,
      // synthesized coverage, or raw fields get into the sidecar.
      state.frames.push(frame);
      while (state.frames.length > MAX_VISUAL_FRAMES || JSON.stringify(state.frames).length > MAX_VISUAL_PAYLOAD_BYTES) {
        state.frames.shift();
      }
      return 'accepted';
    } catch { return 'invalid'; }
    finally { state.offering = false; }
  }

  async function persist(state, observed, locked) {
    if (state.visualStatus !== 'ready') return state.visualStatus;
    if (!currentCapture(state)) return 'stale';
    if (!locked) return 'unavailable';
    if (!observed.vacant) return 'collision';
    if (!observed.proof) return 'unverified';
    if (!state.frames.length) return 'empty';
    if (state.frames.at(-1).timeMs > observed.proof.durationMs) return 'invalid';
    const proof = { ...observed.proof, captureId: crypto.randomUUID() };
    if (!validCaptureId(proof.captureId)) return 'unavailable';
    const allow = () => currentCapture(state) && base.matches(proof, null);
    if (!allow()) return 'stale';
    const baseDigest = await digest(proof.captureId, proof.raw);
    if (!allow()) return 'stale';
    const row = { captureId: proof.captureId, baseId: proof.baseId, baseDigest, framesJson: JSON.stringify(state.frames) };
    const outcome = await db.add(row, { signal: state.cancel.signal, allow });
    if (outcome.status !== 'saved') return allow() ? outcome.status : 'stale';
    // Even a revoke after native commit but before the completion handler wins
    // over publication. Only this invocation can clean up this exact new row.
    const publication = allow() ? base.publish(proof) : 'stale';
    if (publication === 'saved') return 'saved';
    const cleared = base.clearMarker(proof.baseId, proof.captureId);
    const removed = await db.remove(row);
    return cleared && (removed.status === 'removed' || removed.status === 'missing') ? publication : 'cleanup-unavailable';
  }

  async function cleanupTouched(observed, locked) {
    if (!observed.touched.size && !observed.unfenced.size) return 'skipped';
    if (!locked || observed.unfenced.size) return 'cleanup-unavailable';
    let clean = true;
    for (const touched of observed.touched.values()) {
      // A restored or new marker must not be erased by a stale cleanup.
      if (base.getMarker(touched.baseId) === touched.captureId) { clean = false; continue; }
      const { status } = await db.remove(touched);
      if (status !== 'removed' && status !== 'missing') clean = false;
    }
    return clean ? 'clean' : 'cleanup-unavailable';
  }

  function mutate(operation, { candidateId, state } = {}) {
    return new Promise(resolve => {
      const run = async locked => {
        const observed = base.mutate(operation, { candidateId, locked });
        staleView();
        // Expose the stock result before waiting on optional IDB work (and keep
        // the cooperative lock held until it finishes). Video is the caller's.
        const completion = (async () => {
          let cleanupStatus, visualStatus = 'skipped';
          try { cleanupStatus = await cleanupTouched(observed, locked); }
          catch { cleanupStatus = 'cleanup-unavailable'; }
          try {
            if (state) visualStatus = observed.value === true ? await persist(state, observed, locked) : 'base-unsaved';
          } catch { visualStatus = 'unavailable'; }
          finally { if (state) retireCapture(state); }
          return { visualStatus, cleanupStatus };
        })();
        resolve({ value: observed.value, completion });
        return completion;
      };
      void exclusive(() => run(true), { fallback: () => run(false) }).then(
        () => resolve({ value: false, completion: Promise.resolve(noWork('unavailable')) }),
        () => resolve({ value: false, completion: Promise.resolve(noWork('unavailable')) }),
      );
    });
  }

  async function finish(receipt, options) {
    const state = recording;
    if (!state || receipt !== state.receipt || state.phase !== 'recording' || !recorder.isRecording || !ownsRecorder(state)) {
      return { status: 'stale', completion: Promise.resolve(noWork('stale')) };
    }
    state.phase = 'finishing';
    try {
      const sessionData = await recorder.stop();
      if (!sessionData?.frameCount) {
        retireCapture(state);
        return { status: 'empty', sessionData, completion: Promise.resolve(noWork('empty')) };
      }
      if (sessionData.id !== state.baseId || sessionData.frames !== state.stockFrames || !ownsRecorder(state)) retireCapture(state);
      const onEvict = ownValue(options, 'onEvict');
      const { value, completion } = await mutate(stock => stock.saveSession(sessionData, { compact: stripRawAngles, onEvict }),
        { candidateId: sessionData.id, state });
      return { status: value === true ? 'saved' : 'base-unsaved', sessionData, completion };
    } catch {
      retireCapture(state);
      return { status: 'base-unsaved', completion: Promise.resolve(noWork('base-unsaved')) };
    } finally { if (recording === state) recording = null; }
  }

  function canPlay(state) {
    return !disposed && view === state && !state.cancel.signal.aborted && base.matches(state.proof);
  }

  async function open(options) {
    retireView();
    if (ownValue(options, 'consent') !== true) return result('skipped');
    const proof = base.brand(ownValue(options, 'baseRecord'));
    if (!proof || !base.matches(proof)) return result('unbound');
    if (!supported()) return result('unavailable');
    const state = { proof, lease: handle(), cancel: new AbortController() };
    view = state;
    const allow = () => canPlay(state);
    const outcome = await exclusive(async () => {
      if (!allow()) return result('stale');
      state.baseDigest = await digest(proof.captureId, proof.raw);
      return db.read({ ...proof, baseDigest: state.baseDigest }, { signal: state.cancel.signal, allow });
    }, { signal: state.cancel.signal });
    if (!allow() || outcome.status !== 'loaded' || outcome.frames.at(-1).timeMs > proof.durationMs) {
      const status = !allow() ? 'stale' : outcome.status === 'loaded' ? 'invalid' : outcome.status;
      retireView(state);
      return result(status);
    }
    state.playing = true;
    return { status: 'loaded', lease: state.lease };
  }

  async function seek(lease, timeMs) {
    const state = view;
    if (!state?.playing || state.lease !== lease) return null;
    state.query?.abort();
    state.query = null;
    if (!canPlay(state)) { retireView(state); return null; }
    if (!validTime(timeMs) || timeMs > state.proof.durationMs) return null;
    const query = new AbortController();
    state.query = query;
    const allow = () => state.query === query && !query.signal.aborted && canPlay(state);
    const outcome = await exclusive(() => db.read({ ...state.proof, baseDigest: state.baseDigest },
      { signal: query.signal, allow }), { signal: query.signal });
    if (view !== state || state.query !== query) return null;
    const visible = allow() && outcome.status === 'loaded' && outcome.frames.at(-1).timeMs <= state.proof.durationMs;
    state.query = null;
    if (!visible) { retireView(state); return null; }
    return selectVisualFrame(outcome.frames, timeMs);
  }

  async function erase(options) {
    if (ownValue(options, 'confirmed') !== true) return 'skipped';
    const proof = base.brand(ownValue(options, 'baseRecord'));
    if (!proof || !base.matches(proof)) return 'unbound';
    if (!supported()) return 'unavailable';
    if (view?.proof.captureId === proof.captureId) retireView();
    const outcome = await exclusive(async () => {
      if (!base.matches(proof)) return result('unbound');
      const baseDigest = await digest(proof.captureId, proof.raw);
      if (!base.matches(proof)) return result('stale');
      // Withdraw access before trying physical erasure. Even if the native
      // delete aborts, no tab can reopen this row; sweep can retry by exact key.
      if (!base.clearMarker(proof.baseId, proof.captureId)) return result('cleanup-unavailable');
      const removed = await db.remove({ ...proof, baseDigest });
      return result(removed.status === 'removed' || removed.status === 'missing' ? 'removed' : 'cleanup-unavailable');
    });
    staleView();
    return outcome.status;
  }

  async function deleteSession(id) {
    const { value, completion } = await mutate(stock => stock.deleteSession(id));
    return { status: value === true ? 'removed' : 'unavailable', completion };
  }

  async function clearSessions() {
    const { value, completion } = await mutate(stock => { stock.clearAll(); return base.cleared(); });
    return { status: value === true ? 'removed' : 'unavailable', completion };
  }

  async function sweep() {
    if (!supported()) return 'unavailable';
    const outcome = await exclusive(async () => {
      const listing = await db.list();
      if (listing.status === 'missing') return result('clean');
      if (listing.status !== 'loaded') return listing;
      let clean = true;
      for (const row of listing.rows) {
        const inspected = base.inspect(row.baseId);
        if (!inspected) { clean = false; continue; }
        const proof = inspected.selected?.proof;
        if (inspected.marker === row.captureId && inspected.unknown) { clean = false; continue; }
        if (inspected.marker === row.captureId && proof) {
          const hashed = await digest(row.captureId, proof.raw);
          if (!base.matches(proof)) { clean = false; continue; }
          if (hashed === row.baseDigest) continue;
        }
        // Different/missing marker, missing indexed base, or proven changed bytes.
        // Keep unknown/unreadable bases untouched; never delete a different row.
        if (!base.clearMarker(row.baseId, row.captureId)) { clean = false; continue; }
        const removed = await db.remove(row);
        if (removed.status !== 'removed' && removed.status !== 'missing') clean = false;
      }
      return result(clean ? 'clean' : 'cleanup-unavailable');
    });
    staleView();
    return outcome.status;
  }

  function dispose() {
    disposed = true;
    revoke();
    if (enabled) eventTarget?.removeEventListener('storage', onStorage);
  }

  return Object.freeze({ start, offer, finish, getIndex: base.getIndex, getSession: base.getSession,
    open, seek, revoke, erase, deleteSession, clearSessions, sweep, dispose });
}
