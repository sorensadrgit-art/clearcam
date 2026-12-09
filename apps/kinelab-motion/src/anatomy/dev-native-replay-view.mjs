import { TimelinePlayer } from '../sessions/timeline-player.mjs';
import { validBaseId } from './anatomy-session-store.mjs';
import { createReplayReferenceSurface } from './dev-replay-view.mjs';
import { createDevStockVisualReplay } from './dev-stock-visual-replay.mjs';
import { MAX_VISUAL_TIME_MS, ownValue } from './visual-frame.mjs';

const allowed = options => ownValue(options, 'localPreview') === true && ownValue(options, 'consent') === true;
const validTime = time => Number.isFinite(time) && time >= 0 && time <= MAX_VISUAL_TIME_MS;
const result = status => ({ status });

/**
 * Dormant, display-only binding for the cooperating local preview realm. The
 * caller owns the real player: select(id, grant), then load selection.baseRecord
 * on that player and open(selection, { ...grant, telemetryOnly: true, player }).
 * Tick after stock clock/session/media updates; close on exit or consent loss.
 * Use the exact selection to scope asynchronous close/revoke handlers. An
 * argumentless close/revoke cancels even an in-flight selection. No tick before
 * a lease is ready is remembered, and re-entry requires a fresh selection.
 *
 * This owns a detached stock replay bridge, never the active recording bridge.
 * Pass its same-context stock read ports (especially the same VideoStore), not
 * a recorder, raw media, a substitute runtime, or a caller-created sidecar.
 */
export function createDevNativeReplayView({ canvas, stock } = {}) {
  let current, surface, disposed = false;
  if (canvas) canvas.hidden = true;

  function clear() {
    try { surface?.clear(); } catch { /* The optional surface hides before clearing pixels. */ }
  }

  function retire(owner) {
    if (!owner || current !== owner) return;
    current = null;
    clear();
    // Disposal revokes this private bridge's lease (including a pending open)
    // and removes its listeners, without revoking any recording bridge.
    try { owner.runtime?.dispose(); } catch { /* The view is already retired. */ }
  }

  function close(...args) {
    if (!args.length || (current?.selection && current.selection === args[0])) retire(current);
  }

  async function select(id, options) {
    if (disposed) return result('stale');
    retire(current);
    if (!allowed(options)) return result('skipped');
    if (!validBaseId(id)) return result('unbound');
    const owner = { selection: null, player: null, lease: null, wanted: null, work: null, time: undefined };
    current = owner;
    try {
      const { cooperatingRealm, coordinatingMedia, storage, indexedDB, locks, crypto, videoStore, eventTarget } = stock;
      owner.runtime = createDevStockVisualReplay({ localPreview: true, cooperatingRealm, coordinatingMedia,
        storage, indexedDB, locks, crypto, videoStore, eventTarget, onInvalidate: () => retire(owner) });
      const selection = await owner.runtime.select(id);
      if (current !== owner) return result('stale');
      if (selection.status === 'selected') owner.selection = Object.freeze(selection);
      else retire(owner);
      return selection;
    } catch {
      if (current !== owner) return result('stale');
      retire(owner);
      return result('unavailable');
    }
  }

  const paired = owner => owner.player instanceof TimelinePlayer &&
    owner.player.session === owner.selection.baseRecord && owner.player.videoEl === null;

  async function open(selection, options) {
    if (disposed) return 'stale';
    const owner = current;
    if (!owner?.selection || owner.selection !== selection) return 'unbound';
    if (!allowed(options) || ownValue(options, 'telemetryOnly') !== true) {
      retire(owner);
      return 'skipped';
    }
    if (owner.player) return 'busy'; // One open attempt per selected generation in this view.
    owner.player = ownValue(options, 'player');
    try {
      const outcome = await owner.runtime.open({ consent: true, telemetryOnly: true, baseRecord: selection.baseRecord,
        player: owner.player });
      if (current !== owner) return 'stale';
      if (outcome.status !== 'loaded' || !paired(owner)) {
        retire(owner);
        return outcome.status === 'loaded' ? 'stale' : outcome.status;
      }
      owner.lease = outcome.lease;
      return 'loaded';
    } catch {
      if (current !== owner) return 'stale';
      retire(owner);
      return 'unavailable';
    }
  }

  async function drain(owner) {
    try {
      while (current === owner && owner.wanted) {
        const request = owner.wanted;
        try {
          const frame = await owner.runtime.seek(owner.lease, request.time);
          if (current !== owner) return;
          if (!paired(owner)) { retire(owner); return; }
          if (owner.wanted !== request) continue;
          if (frame && owner.player.playbackTimeMs === request.time && canvas) {
            surface ??= createReplayReferenceSurface(canvas);
            if (surface.draw(frame)) continue;
          }
          clear();
        } catch {
          if (current === owner && owner.wanted === request) clear();
        } finally {
          if (owner.wanted === request) owner.wanted = null;
        }
      }
    } finally { owner.work = null; }
  }

  function tick() {
    const owner = current;
    if (!owner?.lease) return;
    if (!paired(owner)) { retire(owner); return; }
    const time = owner.player.playbackTimeMs;
    if (!validTime(time)) {
      owner.wanted = null;
      owner.time = undefined;
      clear();
      return owner.work;
    }
    if (owner.time !== time) clear();
    owner.time = time;
    if (owner.wanted?.time !== time) owner.wanted = { time };
    // One read at a time per lease; intervening ticks replace one wanted slot.
    return owner.work ??= Promise.resolve().then(() => drain(owner));
  }

  return Object.freeze({
    select, open, tick, close, revoke: close,
    dispose() {
      if (disposed) return;
      disposed = true;
      retire(current);
      try { surface?.dispose(); } catch { /* Optional display only. */ }
      surface = null;
    },
  });
}
