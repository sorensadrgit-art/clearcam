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
}
