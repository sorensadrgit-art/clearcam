import { createAnatomyAppBridge } from './app-bridge.mjs';

/** Adapt the development surface without changing Motion's observation or controller contracts. */
export function createDevelopmentLiveBridge({
  canvas, video, clock = () => performance.now(), onError, readOptions, onVisualFrame, allowVisualFrame,
  loadSurface = async () => (await import('./dev-body-surface.mjs')).createDevelopmentBodySurface,
} = {}) {
  let rendering = false;
  let ownsVisiblePixels = false;
  const bridge = createAnatomyAppBridge({
    canvas, video, clock, onError,
    async createRenderer(input) {
      const makeSurface = await loadSurface();
      if (input.cancellation.aborted) return null;
      const surface = await makeSurface({ ...input, clock, readOptions, onVisualFrame, allowVisualFrame });
      if (!surface || ['draw', 'clear', 'dispose'].some(name => typeof surface[name] !== 'function')) {
        throw new TypeError('Development body surface is unavailable');
      }
      return {
        draw(packet) {
          const result = surface.draw(packet);
          ownsVisiblePixels = result === true;
          return result;
        },
        clear: () => surface.clear(),
        dispose: () => surface.dispose(),
      };
    },
  });
  return Object.freeze({
    get ready() { return bridge.ready; },
    sync: bridge.sync,
    offerBody: bridge.offerBody,
    render(nowMs) {
      if (rendering || !bridge.ready) return;
      rendering = true;
      ownsVisiblePixels = false;
      try {
        bridge.render(nowMs);
      } finally {
        rendering = false;
        if ((!ownsVisiblePixels || !bridge.ready) && !canvas.hidden) canvas.hidden = true;
      }
    },
    dispose: bridge.dispose,
  });
}
