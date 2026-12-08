import { createFaceTracker } from './face-tracker.mjs';
import { createHandTracker } from './hand-tracker.mjs';
import { admitVisionResources, createQualifiedTransport } from './qualified-resources.mjs';

const NOT_READY = Promise.resolve(false);

function configuration(options) {
  try {
    const { origin, fetch, manifest, reviewedManifest, createRuntime, preferredDelegate = 'GPU' } = options ?? {};
    if (typeof createRuntime !== 'function' || (preferredDelegate !== 'GPU' && preferredDelegate !== 'CPU')) return null;
    const pins = admitVisionResources(manifest, reviewedManifest);
    const transport = pins && createQualifiedTransport(origin, fetch);
    return transport ? { pins, transport, createRuntime, preferredDelegate } : null;
  } catch { return null; }
}

// PR0's SDK/fileset cache is outside Motion's publish tree. The live equivalent
// shares a promise per activation, not task ownership. Reset does not revoke a
// fileset an in-flight SDK call still borrows.
function sharedRuntime(load) {
  let cached = null;
  return {
    load: () => cached ??= Promise.resolve().then(load),
    reset() { cached = null; },
  };
}

function bindTask(module, key) {
  const task = module?.[key];
  const create = task?.createFromOptions;
  if (typeof create !== 'function') throw new Error('Qualified task factory unavailable');
  return { createFromOptions: (fileset, options) => Reflect.apply(create, task, [fileset, options]) };
}

/**
 * No work before enable(sessionToken). The independently reviewed provider
 * consumes the verified SDK/WASM bytes, never refetches their URLs, and returns
 * { module, fileset }; it owns any provider-specific bootstrap cleanup and can
 * read (but not subscribe to) cancellation.aborted. Frames come only from
 * the caller's scheduler, borrowed through the existing adapters.
 */
export function createOptionalVisionOwner(options) {
  const config = configuration(options);
  let current = null;
  let latestSession = -1;
  let status = config ? 'disabled' : 'unavailable';
  const live = entry => current === entry && entry.live;

  async function loadRuntime(entry) {
    if (!live(entry)) return null;
    const { pins, transport, createRuntime } = config;
    const signal = entry.abort.signal;
    const [sdk, wasmLoader, wasmBinary] = await Promise.all([
      transport.readPinned(pins.sdk, signal), transport.readPinned(pins.wasmLoader, signal),
      transport.readPinned(pins.wasmBinary, signal),
    ]);
    if (!live(entry)) return null;
    const cancellation = Object.freeze({ get aborted() { return !live(entry); } });
    const loaded = await createRuntime(Object.freeze({ sdk, wasmLoader, wasmBinary }), cancellation);
    if (!live(entry)) return null;
    const { module, fileset } = loaded ?? {};
    if (!fileset || typeof fileset !== 'object' || Array.isArray(fileset)) throw new Error('Qualified fileset unavailable');
    return {
      module: { FaceLandmarker: bindTask(module, 'FaceLandmarker'), HandLandmarker: bindTask(module, 'HandLandmarker') },
      fileset,
    };
  }

  async function initialize(entry) {
    if (!live(entry)) return;
    try {
      const { pins, transport, preferredDelegate } = config;
      const { signal } = entry.abort;
      const [faceModel, handModel] = await Promise.all([
        transport.readPinned(pins.faceModel, signal), transport.readPinned(pins.handModel, signal),
      ]);
      if (!live(entry)) return;
      const runtime = entry.runtime = sharedRuntime(() => loadRuntime(entry));
      const face = entry.face = createFaceTracker(runtime, { modelAssetBuffer: faceModel, preferredDelegate });
      const hand = entry.hand = createHandTracker(runtime, { modelAssetBuffer: handModel, preferredDelegate });
      const init = async tracker => {
        if (!await tracker.init()) fail(entry); // Retire the sibling even if its constructor is still pending.
      };
      await Promise.all([init(face), init(hand)]);
      if (!live(entry)) return;
      status = 'ready';
      entry.settle(true);
    } catch { fail(entry); }
  }

  function retire(entry) {
    if (!entry?.live) return;
    entry.live = false;
    entry.settle(false);
    const { face, hand, runtime } = entry;
    entry.face = entry.hand = entry.runtime = null;
    // Close owners before cache reset. The adapters fence late constructions,
    // suppress stale CPU fallback, and release already borrowed frames themselves.
    face?.close();
    hand?.close();
    runtime?.reset();
    entry.abort.abort();
  }

  function fail(entry) {
    if (!live(entry)) return;
    status = 'unavailable';
    retire(entry); // Latch failure until withdrawal or a new session.
  }

  function enable(sessionToken) {
    if (!config || !Number.isSafeInteger(sessionToken) || sessionToken < 0 || sessionToken < latestSession) return NOT_READY;
    if (current?.token === sessionToken) return current.promise;
    const previous = current;
    let settle;
    const promise = new Promise(resolve => { settle = resolve; });
    const entry = { token: sessionToken, live: true, promise, settle, abort: new AbortController(), face: null, hand: null, runtime: null };
    current = entry;
    latestSession = sessionToken;
    status = 'loading';
    retire(previous);
    queueMicrotask(() => { void initialize(entry); });
    return promise;
  }

  function disable() {
    const previous = current;
    current = null;
    status = config ? 'disabled' : 'unavailable';
    retire(previous);
  }

  async function run(source, input) {
    const entry = current;
    if (status !== 'ready') return null;
    const tracker = source === 'face' ? entry.face : source === 'hand' ? entry.hand : null;
    if (!tracker) return null;
    try {
      const { body, frame } = input ?? {};
      if (body?.sessionToken !== entry.token || !live(entry)) return null;
      const output = await tracker.detect({ body, frame }, body.timeMs);
      return live(entry) ? output : null;
    } catch { return null; }
  }

  return Object.freeze({
    get status() { return status; },
    enable, disable, stop: disable, run,
    poseFor: observation => current?.face?.poseFor(observation) ?? null,
    handsFor: observation => current?.hand?.handsFor(observation) ?? null,
  });
}
