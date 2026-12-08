const DEFAULT_VIEW = Object.freeze({
  selected: null, isolatedLayer: null, yaw: 0, pitch: 0, zoom: 1, opacity: 1,
});

const KEY_ACTIONS = new Map([
  ['ArrowLeft', 'orbit-left'], ['ArrowRight', 'orbit-right'],
  ['ArrowUp', 'orbit-up'], ['ArrowDown', 'orbit-down'],
  ['+', 'zoom-in'], ['=', 'zoom-in'], ['-', 'zoom-out'], ['Home', 'reset'],
]);

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const snapshot = (phase, packId = null, reason = null) =>
  Object.freeze({ phase, packId, reason, ...DEFAULT_VIEW });

/**
 * One camera-free Study entry. Construction starts nothing; exit/dispose is final.
 * catalog: reviewed pack metadata [{ id, structures: [{ id, label, layer }] }].
 * assets: an exclusive borrow of loadPack(id) / release(id); the loader owns resources.
 * renderer: sync attach(asset, state), update(state), dispose(); it owns only the surface.
 * The caller supplies stopLive on open even if it knows there is nothing to stop.
 */
export function createStudyView({ renderer, assets, catalog }) {
  let state = snapshot('idle');
  let structures = [];
  let entry = null;
  let borrowedId = null;
  let hasSurface = false;

  function end(phase, reason = null) {
    const id = borrowedId;
    const disposeSurface = hasSurface;
    state = snapshot(phase, phase === 'disposed' ? null : state.packId, reason);
    structures = [];
    entry = null;
    borrowedId = null;
    hasSurface = false;
    // The asset must stay alive through renderer teardown, even on a partial attach.
    try {
      if (disposeSurface) renderer.dispose();
    } finally {
      if (id !== null) assets.release(id);
    }
  }

  function unavailable(reason) {
    if (state.phase !== 'disposed') end('unavailable', reason);
    return false;
  }

  async function enter(packId, items, stopLive) {
    if (state.phase !== 'opening') return false;
    let stopped;
    try { stopped = await stopLive(); } catch { return unavailable('stop-live'); }
    if (state.phase !== 'opening') return false;
    if (stopped === false) return unavailable('stop-live');

    borrowedId = packId;
    let asset;
    try { asset = await assets.loadPack(packId); } catch { return unavailable('pack-unavailable'); }
    // release() is a request to the loader, not a guarantee its pending work stopped.
    if (state.phase !== 'opening') return false;
    if (asset == null) return unavailable('pack-unavailable');

    const ready = snapshot('ready', packId);
    hasSurface = true;
    try { renderer.attach(asset, ready); } catch { return unavailable('renderer'); }
    if (state.phase !== 'opening') return false;
    structures = items;
    state = ready;
    return true;
  }

  function open({ packId, stopLive } = {}) {
    if (entry && state.packId === packId) return entry;
    if (state.phase !== 'idle' || typeof packId !== 'string' || typeof stopLive !== 'function') {
      return Promise.resolve(false);
    }
    const pack = catalog.find(item => item.id === packId);
    if (!pack) return Promise.resolve(false);
    const items = pack.structures.map(({ id, label, layer }) => Object.freeze({ id, label, layer }));
    state = snapshot('opening', packId);
    // Publish the entry before any adapter can observe it.
    entry = Promise.resolve().then(() => enter(packId, items, stopLive));
    return entry;
  }

  function update(edit) {
    if (state.phase !== 'ready') return false;
    if (Object.keys(edit).every(key => state[key] === edit[key])) return true;
    state = Object.freeze({ ...state, ...edit });
    try { renderer.update(state); } catch { return unavailable('renderer'); }
    return state.phase === 'ready';
  }

  function search(query = '') {
    if (state.phase !== 'ready' || typeof query !== 'string') return [];
    const term = query.trim().toLowerCase();
    return structures.filter(({ id, label, layer }) =>
      [id, label, layer].some(text => text.toLowerCase().includes(term)));
  }

  function select(id) {
    const selected = structures.find(item => item.id === id);
    return selected !== undefined && update({ selected });
  }

  function isolate(layer) {
    return (layer === null || structures.some(item => item.layer === layer)) && update({ isolatedLayer: layer });
  }

  function setOpacity(value) {
    return Number.isFinite(value) && update({ opacity: clamp(value, 0, 1) });
  }

  function orbit(yawDelta, pitchDelta) {
    return Number.isFinite(yawDelta) && Number.isFinite(pitchDelta) && update({
      yaw: clamp(state.yaw + yawDelta, -180, 180),
      pitch: clamp(state.pitch + pitchDelta, -80, 80),
    });
  }

  function zoom(delta) {
    return Number.isFinite(delta) && update({ zoom: clamp(state.zoom + delta, .5, 3) });
  }

  function reset() { return update(DEFAULT_VIEW); }

  function navigate(action) {
    switch (action) {
      case 'orbit-left': return orbit(-15, 0);
      case 'orbit-right': return orbit(15, 0);
      case 'orbit-up': return orbit(0, 15);
      case 'orbit-down': return orbit(0, -15);
      case 'zoom-in': return zoom(.25);
      case 'zoom-out': return zoom(-.25);
      case 'reset': return reset();
      default: return false;
    }
  }

  // Both the scoped key handler and single-pointer buttons use these same commands.
  function handleKey(key) { return navigate(KEY_ACTIONS.get(key)); }

  function dispose() {
    if (state.phase !== 'disposed') end('disposed');
  }

  return Object.freeze({
    get state() { return state; },
    open, search, select, isolate, setOpacity, orbit, zoom, reset, navigate, handleKey, exit: dispose, dispose,
  });
}
