import { validBaseId } from './anatomy-session-store.mjs';
import { validCaptureId } from './dev-stock-visual-base.mjs';
import { createVisualNativeStore, validDigest } from './dev-stock-visual-db.mjs';

const KEY = 'catalog';
const MAX_ACTIVE = 20;
const MAX_RETIRED = 40;
const result = status => ({ status });
const ownShape = (item, fields) => item && Object.getPrototypeOf(item) === Object.prototype &&
  Object.keys(item).length === fields.length && fields.every(key => Object.hasOwn(item, key));
const identity = item => validBaseId(item.baseId) && validCaptureId(item.captureId);
const pin = ({ baseId, captureId }) => ({ baseId, captureId });
const same = (a, b) => a?.baseId === b?.baseId && a?.captureId === b?.captureId;
const validSlot = slot => ownShape(slot, ['baseId', 'captureId', 'phase', 'baseDigest']) && identity(slot) &&
  (slot.phase === 'bound' ? slot.baseDigest === null :
    (slot.phase === 'pending' || slot.phase === 'confirmed') && validDigest(slot.baseDigest));

function validCatalog(state) {
  if (!ownShape(state, ['epoch', 'journal', 'active', 'retired']) || !validCaptureId(state.epoch) ||
      !(state.journal === null || validCaptureId(state.journal)) ||
      !Array.isArray(state.active) || state.active.length > MAX_ACTIVE || !state.active.every(validSlot) ||
      !Array.isArray(state.retired) || state.retired.length > MAX_RETIRED ||
      !state.retired.every(slot => ownShape(slot, ['baseId', 'captureId']) && identity(slot))) return false;
  return new Set(state.active.map(slot => slot.baseId)).size === state.active.length &&
    new Set([...state.active, ...state.retired].map(slot => slot.captureId)).size === state.active.length + state.retired.length;
}

function retire(state, shouldRetire) {
  const retired = [];
  state.active = state.active.filter(slot => {
    if (!shouldRetire(slot)) return true;
    retired.push(pin(slot));
    return false;
  });
  state.retired = [...state.retired, ...retired].slice(-MAX_RETIRED);
  // After compaction an absent generation remains retired: capture UUIDs are
  // never reused. Exact orphan recovery also scans the owned payload store.
  return retired;
}

const find = (state, baseId) => state.active.find(slot => slot.baseId === baseId);
const confirmed = (state, ref) => state.epoch === ref.epoch && state.active.some(slot =>
  same(slot, ref) && slot.phase === 'confirmed' && slot.baseDigest === ref.baseDigest);

/** The only source of publication ownership. No payload, stock bytes, or media. */
export function createStockVisualAuthority(indexedDB, makeId) {
  const run = createVisualNativeStore(indexedDB, {
    name: 'kinelab_motion_stock_visual_authority_v1', store: 'authority', keyPath: null,
  });
  function withState(mode, mutate, { create = false, access } = {}) {
    return run(mode, create, access, (store, watch, done) => watch(store.get(KEY), state => {
      if (state !== undefined && !validCatalog(state)) { done(result('invalid')); return; }
      mutate(state, done, (next, outcome) => {
        if (!validCatalog(next)) { done(result('invalid')); return; }
        watch(store.put(next, KEY), () => done(outcome));
      });
    }));
  }

  function arm({ create = false } = {}) {
    return withState('readwrite', (state, done, commit) => {
      if (!state) {
        if (!create) { done(result('missing')); return; }
        const next = { epoch: makeId(), journal: null, active: [], retired: [] };
        commit(next, { status: 'ready', epoch: next.epoch, state: next });
      } else if (state.journal) {
        // Caller holds the stock writer lock: an existing journal is abandoned.
        // No byte-identical reinstall can inherit the authority of this crash.
        retire(state, () => true);
        state.epoch = makeId();
        state.journal = null;
        commit(state, { status: 'ready', epoch: state.epoch, state });
      } else done({ status: 'ready', epoch: state.epoch, state });
    }, { create });
  }

  function begin({ clear, expect }, access) {
    return withState('readwrite', (state, done, commit) => {
      if (!state) { done(result('missing')); return; }
      if (expect && (state.journal || !confirmed(state, expect))) { done(result('stale')); return; }
      const reset = clear || state.journal !== null;
      const retired = reset ? retire(state, () => true) : [];
      if (reset) state.epoch = makeId();
      state.journal = makeId();
      commit(state, { status: 'fenced', journal: state.journal, epoch: state.epoch, retired,
        occupied: state.active.map(slot => slot.baseId) });
    }, { access });
  }

  function end(fence, { touched, indexedIds, candidate }) {
    return withState('readwrite', (state, done, commit) => {
      if (!state || state.journal !== fence.journal || state.epoch !== fence.epoch) { done(result('stale')); return; }
      const retired = retire(state, slot => touched.includes(slot.baseId) || !indexedIds?.includes(slot.baseId));
      let binding = null;
      if (candidate?.epoch === state.epoch && state.active.length < MAX_ACTIVE && !find(state, candidate.baseId)) {
        const slot = { ...pin(candidate), phase: 'bound', baseDigest: null };
        state.active.push(slot);
        binding = { ...pin(slot), epoch: state.epoch };
      }
      state.journal = null;
      commit(state, { status: 'committed', binding, retired: [...fence.retired, ...retired] });
    });
  }

  function advance(ref, baseDigest, from, to, access) {
    return withState('readwrite', (state, done, commit) => {
      const slot = state && find(state, ref.baseId);
      if (state?.journal || state?.epoch !== ref.epoch || !same(slot, ref) || slot.phase !== from ||
          (from === 'pending' && slot.baseDigest !== baseDigest)) { done(result('stale')); return; }
      slot.phase = to;
      slot.baseDigest = baseDigest;
      commit(state, result(to));
    }, { access });
  }

  function withdraw(ref, { publishedOnly = false, access } = {}) {
    return withState('readwrite', (state, done, commit) => {
      if (state?.journal) { done(result('pending')); return; }
      const slot = state && find(state, ref.baseId);
      if (state?.epoch !== ref.epoch || !same(slot, ref)) { done(result('gone')); return; }
      if (publishedOnly && !confirmed(state, ref)) { done(result('gone')); return; }
      retire(state, candidate => candidate === slot);
      commit(state, result('withdrawn'));
    }, { access });
  }

  function catalog() {
    return withState('readonly', (state, done) => done(state ? { status: 'loaded', state } : result('missing')));
  }

  function current(baseId) {
    return withState('readonly', (state, done) => {
      const slot = state && !state.journal && find(state, baseId);
      done(slot?.phase === 'confirmed' ? { status: 'confirmed', ref: { ...slot, epoch: state.epoch } } : result('unbound'));
    });
  }

  function release(ref, access) {
    return withState('readonly', (state, done) => done(result(state && !state.journal && confirmed(state, ref)
      ? 'confirmed' : 'stale')), { access });
  }

  // Called only with this generation's native liveness lock held, after reading
  // its exact payload row (or verified absence). Payload collection never uses
  // cached or even currently read stock bytes to infer loss of ownership.
  function reconcile(ref, row, recover) {
    return withState('readwrite', (state, done, commit) => {
      if (state?.journal) { done(result('pending')); return; }
      const owner = state?.active.find(slot => slot.captureId === ref.captureId);
      if (!owner) {
        const tombstone = state?.retired.find(slot => slot.captureId === ref.captureId);
        done(result(tombstone && !same(tombstone, ref) ? 'pending' : 'orphan'));
        return;
      }
      if (!same(owner, ref) || (row && owner.baseDigest !== row.baseDigest)) { done(result('pending')); return; }
      if (!recover || owner.phase === 'bound' || (row && owner.phase === 'confirmed')) {
        done(result('keep')); return;
      }
      retire(state, candidate => candidate === owner);
      commit(state, result('orphan'));
    });
  }

  return { arm, begin, end, stage: (ref, hash, access) => advance(ref, hash, 'bound', 'pending', access),
    confirm: (ref, hash, access) => advance(ref, hash, 'pending', 'confirmed', access),
    withdraw, catalog, current, release, reconcile };
}
