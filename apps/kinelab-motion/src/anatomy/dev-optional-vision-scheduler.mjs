import { createScheduler } from './inference-scheduler.mjs';
import { isCurrentObservation } from './observation.mjs';
import { createOptionalVisionOwner } from './optional-vision-owner.mjs';
import { ignoreFailure, ownData } from './qualified-resources.mjs';

const FACE = 1, HAND = 2;
const DEMAND = [Object.freeze({}), Object.freeze({ face: true }), Object.freeze({ hand: true }),
  Object.freeze({ face: true, hand: true })];
const noop = () => {};
const OFF = Object.freeze({ status: 'off', reset: noop, tick: noop, offer: () => false, read: () => null, dispose: noop });
const byteLength = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array.prototype), 'byteLength').get;
let claimedFrames; // Single-consumer transfers even across instances, with no strong retention.

function data(record, key) {
  if (record == null || typeof record !== 'object') return undefined;
  try { return ownData(record, key); } catch { return undefined; }
}

function plainFrame(frame) {
  if (frame == null || typeof frame !== 'object') return false;
  const prototype = Object.getPrototypeOf(frame);
  return prototype === Object.prototype || prototype === null;
}

function matchesFixture(frame, body) {
  const bytes = data(frame, 'rgba');
  return data(frame, 'width') === body.width && data(frame, 'height') === body.height &&
    ArrayBuffer.isView(bytes) && Object.getPrototypeOf(bytes) === Uint8Array.prototype &&
    Reflect.apply(byteLength, bytes, []) === body.width * body.height * 4;
}

/**
 * Detached development fixture only. Supply an in-memory pinned transport and
 * fake runtime to the existing owner. There is no ambient transport, camera,
 * Body producer or app wiring here. The caller's clock is the fixture clock.
 *
 * After reset(token) and a ready visibility tick, call offer(completedBody,
 * takeOwnedFrame). The synchronous handoff returns { body, frame, dispose },
 * pairing the exact Body with its exclusively owned plain fixture RGBA frame.
 * Even refused samples consume a valid transfer (plain frame plus disposer).
 * Off or not-ready offers never call the handoff; anything not handed off
 * remains the producer's responsibility. Report every completed Body while
 * active (omit the handoff on loss) to retract superseded results. A later
 * tick dispatches optional work. read(source, exactBody) pulls a current
 * observation, not a subject or placement claim.
 */
export function createDevOptionalVisionScheduler(options) {
  if (data(options, 'developmentFixture') !== true) return OFF;
  const clock = data(options, 'clock');
  if (typeof clock !== 'function') return OFF;
  let token = null, phase = 0, visibility = 0, active = 0;
  let disposed = false, transitioning = false, transferring = false;
  let owner, scheduler, releases;
  let latest = null, face = null, hand = null;

  function clear() { latest = face = hand = null; }

  function release(frame) {
    const dispose = releases.get(frame);
    releases.delete(frame); // Fence ownership before invoking producer cleanup.
    return dispose?.();
  }

  function createLane() {
    owner = createOptionalVisionOwner(data(options, 'vision'));
    releases = new WeakMap();
    scheduler = createScheduler({ clock, disposeFrame: release,
      run: (source, input) => input.body === latest ? owner.run(source, input) : null,
      onObservation(observation) {
        // Underlying scheduler has already checked freshness and activation. A
        // newer core offer might also have superseded the running observation.
        if (!latest || observation.frameId !== latest.frameId || observation.timeMs !== latest.timeMs) return;
        if (observation.source === 'face') face = observation;
        else hand = observation;
      },
    });
    scheduler.reset(token);
  }

  function tick(flags) {
    if (disposed || transitioning || token === null) return;
    transitioning = true;
    try {
      const demand = (data(flags, 'face') === true ? FACE : 0) | (data(flags, 'hand') === true ? HAND : 0);
      const before = visibility;
      if (demand !== before) phase++;
      visibility = demand;
      if (!demand) {
        active = 0;
        clear();
        if (before) {
          scheduler.tick(DEMAND[0]);
          owner.disable();
        }
        return;
      }
      if (!(demand & FACE)) face = null;
      if (!(demand & HAND)) hand = null;
      if (!scheduler) createLane();
      // The owner deliberately initializes BOTH pinned models on enable. The
      // scheduler gates inference by active source, not per-model downloads.
      if (!before) void owner.enable(token);
      active = owner.status === 'ready' ? demand : 0;
      if (active) scheduler.tick(DEMAND[active]);
    } finally { transitioning = false; }
  }

  function offer(body, takeOwnedFrame) {
    if (!active || transitioning || transferring) return false;
    const started = phase;
    transferring = true;
    try {
      const context = { sessionToken: token, nowMs: clock() };
      if (phase !== started || !isCurrentObservation(body, context) || body.source !== 'body') return false;
      if (body !== latest) {
        // Even a new loss or missing handoff supersedes old output. Only the
        // scheduler decides whether an owned frame enters its queue.
        if (latest && !isCurrentObservation(body, { ...context, previous: latest })) return false;
        latest = body;
        face = hand = null;
      }
      if (body.quality === 'lost' || typeof takeOwnedFrame !== 'function') return false;
      const lease = takeOwnedFrame(body);
      const frame = data(lease, 'frame');
      const close = data(lease, 'dispose');
      if (typeof close !== 'function' || !plainFrame(frame) || (claimedFrames ??= new WeakSet()).has(frame)) return false;
      claimedFrames.add(frame);
      releases.set(frame, () => Reflect.apply(close, lease, []));
      let handedToScheduler = false;
      try {
        if (data(lease, 'body') !== body || !matchesFixture(frame, body) || phase !== started) return false;
        // From this point the scheduler retires the frame on all paths, including rejection.
        handedToScheduler = true;
        return scheduler.offer({ body, frame }) && phase === started;
      } finally {
        if (!handedToScheduler) void ignoreFailure(() => release(frame));
      }
    } catch { return false; }
    finally { transferring = false; }
  }

  function read(source, body) {
    const bit = source === 'face' ? FACE : source === 'hand' ? HAND : 0;
    if (!(active & bit) || body !== latest || transitioning || transferring) return null;
    const value = bit === FACE ? face : hand;
    if (!value) return null;
    const started = phase;
    try {
      return isCurrentObservation(value, { sessionToken: token, nowMs: clock() }) &&
        phase === started && latest === body ? value : null;
    } catch { return null; }
  }

  function retire(nextToken, stop) {
    transitioning = true;
    try {
      disposed = stop;
      token = nextToken;
      phase++;
      const wasVisible = visibility;
      active = visibility = 0;
      clear();
      if (stop) scheduler?.dispose();
      else scheduler?.reset(token);
      if (wasVisible) owner.disable();
    } finally { transitioning = false; }
  }

  return Object.freeze({
    get status() { return visibility ? owner?.status ?? 'loading' : 'off'; },
    reset(nextToken) {
      if (!disposed && !transitioning && Number.isSafeInteger(nextToken) && nextToken >= 0 && nextToken >= token) retire(nextToken, false);
    },
    tick, offer, read,
    dispose() { if (!disposed && !transitioning) retire(null, true); },
  });
}
