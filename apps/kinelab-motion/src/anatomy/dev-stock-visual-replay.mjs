import { SessionRecorder } from '../sessions/session-recorder.mjs';
import { TimelinePlayer } from '../sessions/timeline-player.mjs';
import { VideoStore } from '../sessions/video-store.mjs';
import { stripRawAngles } from '../sessions/offline-analysis.mjs';
import { MAX_VISUAL_FRAMES, MAX_VISUAL_PAYLOAD_BYTES, validBaseId } from './anatomy-session-store.mjs';
import { createStockBaseWitness, validCaptureId } from './dev-stock-visual-base.mjs';
import { createStockVisualDb, createStockVideoProbe } from './dev-stock-visual-db.mjs';
import { createStockVisualAuthority } from './dev-stock-visual-authority.mjs';
import { selectVisualFrame } from './select-visual-frame.mjs';
import { encodeVisualFrame, hasRecordingGrant, MAX_VISUAL_TIME_MS, ownValue } from './visual-frame.mjs';

const STOCK_LOCK = 'kinelab-motion-stock-visual-v1';
const CHANGES = 'kinelab-motion-stock-visual-retirement-v2';
const GRANT = Object.freeze({ consent: true, manualRecording: true });
const MAX_IN_FLIGHT = 20;
const handle = () => Object.freeze(Object.create(null));
const result = status => ({ status });
const validTime = ms => Number.isFinite(ms) && ms >= 0 && ms <= MAX_VISUAL_TIME_MS;
const noWork = (visualStatus = 'skipped', cleanupStatus = 'skipped') => ({ visualStatus, cleanupStatus });
const isRemoved = ({ status }) => status === 'removed' || status === 'missing';

/**
 * Unwired preview bridge. `cooperatingRealm:true` asserts an isolated origin
 * where all stock save/delete/clear writers use this protocol, even with consent
 * off. Inject the real same-context recorder, storage, IndexedDB, locks, crypto,
 * VideoStore, and optionally Window/onInvalidate. Do not bypass a failed fence
 * in that realm. Without qualification only the ordinary stock path is active.
 *
 * `prepare({consent:true})` observes the native clear epoch BEFORE manual REC;
 * it never collects a frame. `start({manualRecording:true,consent,...})` starts
 * stock immediately and uses only an already armed epoch. `offer` takes an
 * exact receipt and recorder-relative time. `finish(receipt,{onEvict})` returns
 * untouched stock sessionData/Blob before optional `completion`; `authority-
 * unavailable` means stock was not written, not permission to bypass the fence.
 * `completion` separates visualStatus from cleanupStatus (clean/pending/skipped).
 *
 * `getSession` is ordinary, unbranded stock read. `select(id)` binds current
 * native generation for optional `open({consent:true,telemetryOnly:true,
 * baseRecord,player})` on the exact TimelinePlayer session with no video. Use
 * `seek(lease,player.playbackTimeMs)` and an app-owned render epoch. Video-driven,
 * memory-fallback and uncertain media associations do not release visual frames.
 * `erase({confirmed:true,baseRecord})` withdraws only the exact selected sidecar,
 * even with consent OFF. `deleteSession(id,{baseRecord})` optionally requires the
 * selected generation; the id-only call is the ordinary stock current-id action.
 * `clearSessions` cuts off earlier visual epochs, not ordinary late stock saves.
 * Delete/clear expose provisional `cleanupStatus:'pending'` in this realm;
 * only `completion` or `sweep()` can confirm cleanup. `revoke(receiptOrLease?)`
 * is local; the app must propagate any origin-wide consent preference.
 *
 * Real IDB completion is authoritative. Optional digest, payload, media probes
 * and physical cleanup do not hold the stock lock. A mandatory native catalog
 * journal fences stock mutations; interruptions may leave unpublished orphans.
 * This is not cross-store atomicity, a mixed-build guarantee, or a defense
 * against arbitrary same-origin code. Storage/BroadcastChannel events only hide UI.
 */
export function createDevStockVisualReplay({ localPreview, cooperatingRealm, recorder, storage,
  indexedDB, locks, crypto, videoStore, eventTarget, onInvalidate } = {}) {
  const realm = cooperatingRealm === true;
  const enabled = localPreview === true && realm;
  const base = createStockBaseWitness(storage);
  const makeId = () => crypto.randomUUID();
  const authority = createStockVisualAuthority(indexedDB, makeId);
  const payload = createStockVisualDb(indexedDB);
  const probeVideo = createStockVideoProbe(indexedDB);
  const captures = new Map(), selections = new WeakMap();
  let recording, view, armed, armRequest, armFailure, disposed = false, channel;

  const native = () => realm && typeof locks?.request === 'function' && typeof indexedDB?.open === 'function' &&
    typeof crypto?.randomUUID === 'function';
  const visuals = () => enabled && !disposed && native() && typeof crypto?.subtle?.digest === 'function';
  async function exclusive(name, work, { signal, ifAvailable = false } = {}) {
    if (!native()) return result('unavailable');
    let accepting = true, entered = false;
    try {
      return await locks.request(name, { mode: 'exclusive', ...(signal ? { signal } : {}),
        ...(ifAvailable ? { ifAvailable: true } : {}) }, lock => {
        if (!lock && ifAvailable) return result('pending');
        if (!accepting || entered || lock?.name !== name || lock.mode !== 'exclusive') return result('unavailable');
        entered = true;
        return work();
      });
    } catch { return result(signal?.aborted ? 'stale' : 'unavailable'); }
    finally { accepting = false; }
  }
  const stockLock = (work, options) => exclusive(STOCK_LOCK, work, options);
  const generationLock = (captureId, work, options) => exclusive(`${STOCK_LOCK}:generation:${captureId}`, work, options);

  async function digest(captureId, bytes) {
    const value = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${captureId}\0${bytes}`)));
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

  function retireCapture(state) {
    if (captures.get(state.receipt) !== state) return false;
    captures.delete(state.receipt);
    state.cancel.abort();
    state.frames.length = 0;
    return true;
  }

  function revoke(receiptOrLease) {
    let changed = receiptOrLease === undefined && !!(armed || armRequest);
    if (receiptOrLease === undefined) { armed = armRequest = armFailure = undefined; }
    for (const state of captures.values()) {
      if (receiptOrLease === undefined || state.receipt === receiptOrLease) changed = retireCapture(state) || changed;
    }
    if (view && (receiptOrLease === undefined || view.lease === receiptOrLease)) changed = retireView() || changed;
    return changed ? 'revoked' : 'stale';
  }

  function hint(message) {
    if (view && (message === '*' || message === view.ref.baseId)) retireView();
  }
  function notify(message) {
    hint(message);
    try { channel?.postMessage(message); } catch { /* Only a UI hint. */ }
  }
  function onStorage(event) {
    if (view && base.relevantEvent(event, view.ref.baseId)) retireView();
  }
  if (enabled) {
    eventTarget?.addEventListener('storage', onStorage);
    try {
      if (eventTarget?.BroadcastChannel) {
        channel = new eventTarget.BroadcastChannel(CHANGES);
        channel.onmessage = ({ data }) => hint(data);
      }
    } catch { /* Seeks still verify native state. */ }
  }

  async function prepare(options) {
    if (ownValue(options, 'consent') !== true) return result('skipped');
    if (!visuals()) return result('unavailable');
    const request = handle();
    armRequest = request;
    armed = undefined;
    const outcome = await stockLock(() => authority.arm({ create: true }));
    if (armRequest !== request || disposed) return result('stale');
    if (outcome.status === 'ready') armed = outcome.epoch;
    else armFailure = outcome.status;
    return result(outcome.status);
  }

  const ownsRecorder = state => recorder.sessionId === state.baseId && recorder.startTimeMs === state.startTimeMs &&
    recorder.frames === state.stockFrames;
  const currentCapture = state => !!state?.cancel && captures.get(state.receipt) === state &&
    !state.cancel.signal.aborted && !disposed;

  function start(options) {
    if (ownValue(options, 'manualRecording') !== true) return result('skipped');
    if (!(recorder instanceof SessionRecorder)) return result('unavailable');
    if (recording || recorder.isRecording) return result('busy');
    const epoch = armed;
    try {
      recorder.start({ exerciseId: ownValue(options, 'exerciseId'), mediaStream: ownValue(options, 'mediaStream') });
      if (!recorder.isRecording) return result('unavailable');
    } catch { return result('unavailable'); }
    const state = { receipt: handle(), baseId: recorder.sessionId, startTimeMs: recorder.startTimeMs,
      stockFrames: recorder.frames, phase: 'recording', visualStatus: 'skipped' };
    recording = state;
    retireView(); // Do not revoke a different, already-finishing capture.
    if (localPreview === true && hasRecordingGrant(options)) {
      state.visualStatus = 'unavailable';
      if (visuals() && Number.isFinite(state.startTimeMs) && state.startTimeMs >= 0 && validBaseId(state.baseId)) {
        if (!validCaptureId(epoch) || armed !== epoch) state.visualStatus = armFailure ?? 'unarmed';
        else if (captures.size >= MAX_IN_FLIGHT) state.visualStatus = 'full';
        else {
          try {
            const captureId = makeId();
            if (validCaptureId(captureId)) {
              Object.assign(state, { epoch, captureId, cancel: new AbortController(), frames: [], visualStatus: 'ready' });
              captures.set(state.receipt, state);
            }
          } catch { /* Stock has already started. */ }
        }
      }
    }
    return { status: 'started', receipt: state.receipt, startTimeMs: state.startTimeMs, visualStatus: state.visualStatus };
  }

  function offer(receipt, sourceNowMs, produce) {
    const state = captures.get(receipt);
    const willing = () => state && state.phase === 'recording' && currentCapture(state) && recorder.isRecording && ownsRecorder(state);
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
      state.frames.push(frame);
      while (state.frames.length > MAX_VISUAL_FRAMES || JSON.stringify(state.frames).length > MAX_VISUAL_PAYLOAD_BYTES) state.frames.shift();
      return 'accepted';
    } catch { return 'invalid'; }
    finally { state.offering = false; }
  }

  async function stockMutate(operation, { clear, target, selected, state, candidateId } = {}) {
    if (!realm) return { status: 'completed', value: base.ordinary(operation), visualStatus: state?.visualStatus };
    const outcome = await stockLock(async () => {
      const access = selected ? { allow: () => base.matches(selected.proof) } : undefined;
      const fence = await authority.begin({ clear, expect: selected?.ref }, access);
      if (fence.status === 'missing' && !selected) {
        // Verified no native publication ever armed this realm (or it was removed).
        // A later arm chooses a fresh epoch; nothing may adopt a v1-only row.
        return { status: 'completed', value: base.ordinary(operation),
          visualStatus: state?.visualStatus === 'ready' ? 'stale' : state?.visualStatus };
      }
      if (fence.status !== 'fenced') return result(fence.status === 'stale' ? 'stale' : 'authority-unavailable');
      const observed = base.mutate(operation, candidateId);
      if (target !== undefined) observed.touched.push(target);
      let visualStatus = state?.visualStatus, candidate;
      if (visualStatus === 'ready') {
        if (!currentCapture(state) || state.epoch !== fence.epoch) visualStatus = 'stale';
        else if (observed.value !== true) visualStatus = 'base-unsaved';
        else if (!observed.vacant || fence.occupied.includes(state.baseId)) visualStatus = 'collision';
        else if (!observed.proof) visualStatus = 'unverified';
        else if (!state.frames.length) visualStatus = 'empty';
        else if (state.frames.at(-1).timeMs > observed.proof.durationMs) visualStatus = 'invalid';
        else candidate = state;
      }
      const catalog = await authority.end(fence, { ...observed, candidate });
      // If end fails, the already-committed journal denies all releases. A
      // later cooperating writer/sweep can retire exactly the abandoned realm.
      const reconciled = catalog.status === 'committed';
      return { status: 'completed', value: observed.value, proof: observed.proof,
        visualStatus: candidate && !catalog.binding ? (reconciled ? 'full' : 'unavailable') : visualStatus,
        binding: catalog.binding, retired: catalog.retired, journalPending: !reconciled };
    });
    if (outcome.status === 'completed') {
      if (clear || outcome.journalPending) { armed = undefined; notify('*'); }
      else for (const retired of outcome.retired ?? []) notify(retired.baseId);
    }
    return outcome.status === 'unavailable' ? result('authority-unavailable') : outcome;
  }

  async function persist(state, { proof, binding }) {
    const signal = state.cancel.signal;
    let entered = false;
    const outcome = await generationLock(binding.captureId, async () => {
      entered = true;
      let row, added = false, failure = 'stale';
      const allow = () => currentCapture(state) && base.matches(proof);
      const access = { signal, allow };
      try {
        if (allow()) {
          const baseDigest = await digest(binding.captureId, proof.raw); // No stock writer lock.
          if (allow()) {
            const stage = await stockLock(() => authority.stage(binding, baseDigest, access), { signal });
            failure = stage.status;
            if (stage.status === 'pending' && allow()) {
              row = { captureId: binding.captureId, baseId: binding.baseId, baseDigest, framesJson: JSON.stringify(state.frames) };
              const outcome = await payload.add(row, access); // Independent DB and lock lane.
              added = outcome.status === 'saved';
              failure = outcome.status;
              if (added && allow()) {
                const commit = await stockLock(() => authority.confirm(binding, baseDigest, access), { signal });
                if (commit.status === 'confirmed' && allow()) return { status: 'saved' };
                failure = commit.status;
              }
            }
          }
        }
      } catch { failure = 'unavailable'; }
      // The exact generation may already have been retired (clear/delete/replacement).
      // Never touch payload before the authoritative withdrawal is confirmed.
      const withdrawal = await stockLock(() => authority.withdraw(binding));
      const gone = ['withdrawn', 'gone', 'missing'].includes(withdrawal.status);
      const cleaned = gone && (!added || isRemoved(await payload.remove(row)));
      return { status: allow() && failure !== 'saved' && failure !== 'confirmed' ? failure : 'stale', pending: !cleaned };
    });
    if (!entered) {
      // Canceled queued work wrote no row but may have bound its generation.
      const withdrawal = await stockLock(() => authority.withdraw(binding));
      return { status: outcome.status, pending: !['withdrawn', 'gone', 'missing'].includes(withdrawal.status) };
    }
    if (outcome.pending || outcome.status === 'unavailable') return { status: outcome.status, pending: true };
    return outcome;
  }

  async function cleanOne(ref, recover) {
    const outcome = await generationLock(ref.captureId, async () => {
      const found = await payload.metadata(ref.captureId);
      if (found.status !== 'loaded' && found.status !== 'missing') return result('pending');
      const row = found.row;
      if (row && (row.baseId !== ref.baseId || (ref.baseDigest && row.baseDigest !== ref.baseDigest))) return result('pending');
      const owner = await authority.reconcile(ref, row, recover);
      if (owner.status === 'keep') return result('clean');
      if (owner.status !== 'orphan' && owner.status !== 'missing') return result('pending');
      return result(!row || isRemoved(await payload.remove(row)) ? 'clean' : 'pending');
    }, { ifAvailable: true });
    return outcome.status === 'clean';
  }

  async function cleanScope(targets, scope) {
    const work = new Map(targets.map(ref => [ref.captureId, ref]));
    let clean = true;
    if (scope) {
      const [catalog, rows] = await Promise.all([authority.catalog(), payload.list()]);
      if (!['loaded', 'missing'].includes(catalog.status) || catalog.state?.journal ||
          !['loaded', 'missing'].includes(rows.status)) return 'pending';
      const relevant = ref => scope === '*' || ref.baseId === scope;
      const active = new Map((catalog.state?.active ?? []).map(ref => [ref.captureId, ref]));
      const listed = new Set();
      for (const row of rows.rows ?? []) {
        listed.add(row.captureId);
        if (!relevant(row)) continue;
        const owner = active.get(row.captureId);
        if (!work.has(row.captureId) &&
            (!owner || owner.baseId !== row.baseId || owner.phase !== 'confirmed' || owner.baseDigest !== row.baseDigest)) {
          work.set(row.captureId, row);
        }
      }
      for (const ref of catalog.state?.retired ?? []) {
        if (relevant(ref) && !work.has(ref.captureId)) work.set(ref.captureId, ref);
      }
      for (const ref of active.values()) {
        if (relevant(ref) && ref.phase !== 'bound' && !listed.has(ref.captureId)) work.set(ref.captureId, ref);
      }
      clean = base.removeOldMarkers(scope === '*' ? undefined : new Set([scope]));
    }
    for (const ref of work.values()) if (!(await cleanOne(ref, !!scope))) clean = false;
    return clean ? 'clean' : 'pending';
  }

  async function completion(outcome, state, scope) {
    if (outcome.status !== 'completed') {
      if (state) retireCapture(state);
      return noWork(outcome.status, realm ? 'pending' : 'skipped');
    }
    const retired = outcome.retired ?? [];
    const cleanup = async () => outcome.journalPending ? 'pending' : realm && (scope || retired.length)
      ? cleanScope(retired, scope) : 'skipped';
    const cleaning = cleanup().catch(() => 'pending');
    let visualStatus = outcome.visualStatus ?? 'skipped', pending = false;
    try {
      if (state && outcome.value !== true) visualStatus = 'base-unsaved';
      else if (state && outcome.binding) ({ status: visualStatus, pending } = await persist(state, outcome));
    } catch { visualStatus = 'unavailable'; pending = true; }
    finally { if (state) retireCapture(state); }
    const cleanupStatus = await cleaning;
    return { visualStatus, cleanupStatus: pending ? 'pending' : cleanupStatus };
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
      const outcome = await stockMutate(stock => stock.saveSession(sessionData, { compact: stripRawAngles, onEvict }),
        { candidateId: sessionData.id, state });
      const status = outcome.status === 'completed' ? (outcome.value === true ? 'saved' : 'base-unsaved') : outcome.status;
      return { status, sessionData, completion: completion(outcome, state) };
    } catch {
      retireCapture(state);
      return { status: 'base-unsaved', completion: Promise.resolve(noWork('base-unsaved')) };
    } finally {
      state.stockFrames = null;
      if (recording === state) recording = null;
    }
  }

  async function select(id) {
    if (realm && validBaseId(id)) {
      const chosen = await stockLock(async () => {
        const current = await authority.current(id);
        const observed = current.status === 'confirmed' && base.selection(id);
        if (!observed) return result('unbound');
        selections.set(observed.record, { ref: current.ref, proof: observed.proof });
        return { status: 'selected', baseRecord: observed.record };
      });
      if (chosen.status === 'selected') return chosen;
    }
    return { status: 'unbound', baseRecord: base.getSession(id) };
  }

  function telemetry(state) {
    return state.proof.telemetryOnly && state.player instanceof TimelinePlayer && state.player.session === state.baseRecord &&
      state.player.videoEl === null && videoStore instanceof VideoStore && videoStore.useMemoryFallback === false &&
      videoStore.memoryStore instanceof Map && !videoStore.memoryStore.has(state.ref.baseId);
  }

  async function visualRead(state, signal, current) {
    const allow = () => !signal.aborted && current() && telemetry(state);
    if (!allow()) return result('video-unproven');
    const access = { signal, allow };
    const [video, outcome] = await Promise.all([probeVideo(state.ref.baseId, access), payload.read(state.ref, access)]);
    if (!allow()) return result('stale');
    if (video.status !== 'absent' && video.status !== 'missing') return result('video-unproven');
    if (outcome.status !== 'loaded') return outcome;
    if (outcome.frames.at(-1).timeMs > state.proof.durationMs) return result('invalid');
    // Payload is immutable for its generation. Read the current native owner
    // last, in its complete transaction, with corroboration under the stock lock.
    const release = { signal, allow: () => allow() && base.matches(state.proof) };
    const confirmed = await stockLock(() => authority.release(state.ref, release), { signal });
    return release.allow() && confirmed.status === 'confirmed' ? outcome : result('stale');
  }

  async function open(options) {
    retireView();
    if (ownValue(options, 'consent') !== true) return result('skipped');
    const baseRecord = ownValue(options, 'baseRecord');
    const pinned = selections.get(baseRecord);
    if (!pinned || !base.matches(pinned.proof)) return result('unbound');
    if (!visuals()) return result('unavailable');
    const state = { ...pinned, baseRecord, player: ownValue(options, 'player'), lease: handle(), cancel: new AbortController() };
    if (ownValue(options, 'telemetryOnly') !== true || !telemetry(state)) return result('video-unproven');
    view = state;
    try {
      if (await digest(state.ref.captureId, state.proof.raw) !== state.ref.baseDigest) {
        retireView(state); return result('mismatch');
      }
      const outcome = await visualRead(state, state.cancel.signal, () => view === state);
      if (view !== state || state.cancel.signal.aborted) return result('stale');
      if (outcome.status !== 'loaded') { retireView(state); return result(outcome.status); }
      state.playing = true;
      return { status: 'loaded', lease: state.lease };
    } catch { retireView(state); return result('unavailable'); }
  }

  async function seek(lease, timeMs) {
    const state = view;
    if (!state?.playing || state.lease !== lease) return null;
    state.query?.abort();
    state.query = null;
    if (!validTime(timeMs) || timeMs > state.proof.durationMs) return null;
    const query = new AbortController();
    state.query = query;
    const current = () => view === state && state.query === query && !state.cancel.signal.aborted;
    const outcome = await visualRead(state, query.signal, current);
    if (!current()) return null;
    state.query = null;
    if (outcome.status !== 'loaded') { retireView(state); return null; }
    return selectVisualFrame(outcome.frames, timeMs);
  }

  async function exactSelection(baseRecord) {
    const selected = selections.get(baseRecord);
    if (!selected || !base.matches(selected.proof)) return null;
    try {
      return await digest(selected.ref.captureId, selected.proof.raw) === selected.ref.baseDigest ? selected : null;
    } catch { return null; }
  }

  async function erase(options) {
    if (ownValue(options, 'confirmed') !== true) return 'skipped';
    const selected = await exactSelection(ownValue(options, 'baseRecord'));
    if (!selected) return 'unbound';
    const { ref, proof } = selected;
    const access = { allow: () => base.matches(proof) };
    const withdrawal = await stockLock(() => authority.withdraw(ref, { publishedOnly: true, access }));
    if (withdrawal.status === 'gone' || withdrawal.status === 'stale') return 'unbound';
    if (withdrawal.status !== 'withdrawn') return 'pending';
    notify(ref.baseId);
    return await cleanOne(ref, false) ? 'removed' : 'pending';
  }

  async function deleteSession(id, options) {
    const exact = ownValue(options, 'baseRecord');
    const selected = exact === undefined ? undefined : await exactSelection(exact);
    if (exact !== undefined && selected?.ref.baseId !== id) return { status: 'stale', completion: Promise.resolve(noWork('stale')) };
    const outcome = await stockMutate(stock => stock.deleteSession(id), { target: id, selected });
    return { status: outcome.status === 'completed' ? (outcome.value ? 'removed' : 'unavailable') : outcome.status,
      cleanupStatus: realm && validBaseId(id) ? 'pending' : 'skipped',
      completion: completion(outcome, undefined, validBaseId(id) ? id : undefined) };
  }

  async function clearSessions() {
    const outcome = await stockMutate(stock => { stock.clearAll(); return base.cleared(); }, { clear: true });
    return { status: outcome.status === 'completed' ? (outcome.value ? 'removed' : 'unavailable') : outcome.status,
      cleanupStatus: realm ? 'pending' : 'skipped',
      completion: completion(outcome, undefined, '*') };
  }

  async function sweep() {
    if (!native()) return 'unavailable';
    const armedState = await stockLock(() => authority.arm());
    if (armedState.status !== 'ready' && armedState.status !== 'missing') return 'pending';
    return cleanScope([], '*');
  }

  function dispose() {
    disposed = true;
    revoke();
    if (enabled) eventTarget?.removeEventListener('storage', onStorage);
    channel?.close();
  }

  return Object.freeze({ prepare, start, offer, finish, getIndex: base.getIndex, getSession: base.getSession, select,
    open, seek, revoke, erase, deleteSession, clearSessions, sweep, dispose });
}
