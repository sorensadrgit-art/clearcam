import { hasUnsafeThen } from './qualified-binding.mjs';
import { createAnatomyRenderer } from './renderer.mjs';

const IDENTITY = Object.freeze([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const leases = new WeakMap();

function applyIdentity(marker) {
  marker.matrixAutoUpdate = false;
  marker.visible = true;
  marker.matrix?.set?.(...IDENTITY);
}

export function fixtureSurfaceLease(surface) {
  return leases.get(surface) ?? null;
}

/**
 * Caller-ticked localPreview fixture. Places a procedural identity marker through
 * the existing renderer lease. No fetch, GLB, or manifest admission.
 */
export function createDevelopmentFixtureSurface(options = {}) {
  let renderer;
  let marker;
  let lease;
  let operation = null;
  let tracked = null;
  let disposed = false;
  let lifecycle = Symbol();
  try {
    if (options == null || options.localPreview !== true) return null;
    const { canvas, three } = options;
    if (hasUnsafeThen(canvas) || hasUnsafeThen(three)) return null;
    renderer = createAnatomyRenderer({
      canvas,
      three,
      onStatus(status) {
        if (status === 'context-lost') {
          marker.visible = false;
          lease?.application?.dispose();
          retireApplication();
        }
      },
    });
    if (!renderer) return null;
    marker = new three.Group();
    applyIdentity(marker);
    if (!renderer.setScene({ root: marker })) {
      renderer.dispose();
      return null;
    }
  } catch {
    renderer?.dispose();
    return null;
  }

  const surface = Object.freeze({
    get status() { return renderer.status; },
    resize: viewport => renderer.resize(viewport),
    draw() {
      if (renderer.status !== 'ready') return false;
      applyIdentity(marker);
      return renderer.draw();
    },
    clear: () => renderer.clear(),
    dispose() {
      try { lease?.application?.dispose(); } catch { /* Shade retirement must not skip renderer dispose. */ }
      renderer.dispose();
    },
  });
  lease = { marker, three: options.three, renderer, application: null };
  leases.set(surface, lease);
  return surface;
    get status() { return disposed ? 'disposed' : renderer.status; },
    resize: viewport => !disposed && renderer.resize(viewport),
    draw,
    clear: () => !disposed && renderer.clear(),
    dispose() {
      if (disposed) return;
      disposed = true;
      try { retireApplication(); } finally { renderer.dispose(); }
    },
  });
  lease = { marker, three: options.three, renderer, application: null, beginLensUpdate };
  leases.set(surface, lease);
  return surface;

  function activeTrack() {
    if (tracked && tracked.application !== lease.application) tracked = null;
    return tracked;
  }

  function retireTracked(application) {
    const current = activeTrack();
    if (!current || current.application !== application) return;
    tracked = null;
    application.dispose();
  }

  function retireApplication() {
    // The real event/disposal, not a readiness read, fences lifecycle replay.
    lifecycle = Symbol();
    tracked = null;
    const prior = operation;
    operation ??= Symbol();
    try { lease?.application?.dispose(); } catch { /* Still complete the fixture lifecycle. */ }
    finally { operation = prior; }
  }

  function beginLensUpdate() {
    if (operation !== null || disposed) return null;
    const token = operation = Symbol();
    const generation = lifecycle;
    const open = () => operation === token && lifecycle === generation && !disposed;
    return {
      isPaintReady: () => open() && renderer.isPaintReady() && open(),
      track(application, isCurrent) {
        if (!open() || lease.application !== application || !isCurrent()) return false;
        tracked = { application, isCurrent };
        return true;
      },
      retire(previous) {
        if (operation === token) retireTracked(previous);
      },
      end() {
        if (operation !== token) return;
        activeTrack();
        operation = null;
      },
    };
  }

  function draw() {
    if (operation !== null || disposed || renderer.status !== 'ready') return false;
    operation = Symbol();
    try {
      applyIdentity(marker);
      const ready = !activeTrack() || renderer.isPaintReady();
      // Readiness/identity hooks can reenter. Only the exact active shade is ours.
      const current = activeTrack();
      if (current && !current.isCurrent()) {
        retireTracked(current.application);
        return false;
      }
      return ready && !disposed && renderer.draw();
    } finally {
      operation = null;
    }
  }
}
