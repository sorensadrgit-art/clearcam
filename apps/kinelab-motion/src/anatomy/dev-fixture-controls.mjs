import { mountAnatomyControls } from './anatomy-ui.mjs';
import { createDevelopmentFixtureSurface } from './dev-fixture-scene.mjs';
import { applyFixtureReveal } from './dev-fixture-reveal.mjs';

const owned = new WeakSet();
const DEFAULT_APPEARANCE = Object.freeze({ opacity: .5, revealMode: 'xray', split: .5, lensMode: 'off', manualCenter: null });
const REVEAL = Object.freeze({ xray: 'X-ray', solid: 'Solid', split: 'Split', lens: 'Manual lens' });
const MANUAL_RADIUS = .2; // Fraction of the shorter projected source axis, not a fit adjustment.

/**
 * Dormant, camera-free binding for a dedicated canvas inside a marked fixture host.
 * The caller may prove each requested masked shader on this canvas's current
 * context via shaderSupported({ mode, canvas }); absent proof uses T19 fallback.
 * This mount owns the single T19 writer and does not expose its surface or actions.
 */
export function mountDevelopmentFixtureControls(host, options) {
  if (options?.localPreview !== true || host?.getAttribute?.('data-anatomy-controls-fixture') !== '') return null;
  const { canvas, three, viewport, shaderSupported, compact = true } = options;
  if (canvas?.localName !== 'canvas' || host === canvas || !host.contains(canvas) || owned.has(host) || owned.has(canvas)) return null;
  const { width, height, sourceWidth = width, sourceHeight = height, dpr = 1, fit = 'contain', mirrored = false } = viewport ?? {};
  const size = { width, height, sourceWidth, sourceHeight, dpr, fit, mirrored };
  const view = { sourceWidth, sourceHeight, viewportWidth: width, viewportHeight: height, fit, mirrored };
  let enabled = false;
  let mode = 'motion';
  let status = 'idle';
  let surface = null;
  let appearance = DEFAULT_APPEARANCE;
  let labels;
  let destroyed = false;
  const panel = mountAnatomyControls(host, { onAction, compact });
  owned.add(host);
  owned.add(canvas);
  canvas.hidden = true;
  project();
  return Object.freeze({ destroy });

  function project() {
    panel.update({ ...appearance, enabled, mode, status, labels,
      appearanceAvailable: status === 'ready', fitResetAvailable: false, fingertipAvailable: false });
  }

  function retire() {
    canvas.hidden = true;
    labels = undefined;
    const previous = surface;
    surface = null;
    if (!previous) return;
    canvas.removeEventListener('webglcontextlost', onContextLost);
    try { previous.clear(); } catch { /* Hide the canvas even if it cannot clear. */ }
    finally { previous.dispose(); }
  }

  function fail(state) {
    retire();
    status = state;
    project();
  }

  function onContextLost() { fail('error'); }

  function apply(next) {
    try {
      if (!surface) {
        surface = createDevelopmentFixtureSurface({ localPreview: true, canvas, three });
        if (!surface) return fail('unavailable');
        canvas.addEventListener('webglcontextlost', onContextLost);
        if (!surface.resize(size)) return fail('error');
      }
      const current = surface;
      const manual = next.lensMode === 'manual';
      const point = manual ? next.manualCenter : null;
      const requested = point ? 'lens' : manual && next.revealMode === 'split' ? 'solid' : next.revealMode;
      const proof = (requested === 'split' || requested === 'lens') && shaderSupported?.({ mode: requested, canvas }) === true;
      if (surface !== current) return;
      const handle = applyFixtureReveal(current, { three, view, mode: requested, opacity: next.opacity,
        split: next.split, lens: point && { ...point, radius: MANUAL_RADIUS }, shaderSupported: proof });
      if (!handle || !current.draw()) return fail('error');
      if (surface !== current) return;
      appearance = { ...next, opacity: handle.opacity };
      const detail = handle.mask?.kind === 'split' ? ` at ${handle.mask.fraction}` :
        handle.mask?.kind === 'lens' ? ` at (${point.x}, ${point.y})` : '';
      const fallback = handle.fallback ? `; fallback (${handle.fallback.replaceAll('-', ' ')})` : '';
      labels = ['Local procedural fixture. No camera or tracking.', handle.metadata.label,
        `Applied ${REVEAL[handle.mode]}${detail}; alpha ${handle.alpha}${fallback}.`];
      if (manual && !point) labels.push('No point set; the manual lens is not applied.');
      if (handle.alpha === 0 || handle.mask?.fraction === 0) labels.push('No fixture pixels are visible at this setting.');
      status = 'ready';
      canvas.hidden = false;
      project();
    } catch {
      fail('error');
    }
  }

  function onAction(action) {
    if (action.type === 'enable') {
      enabled = true;
      project();
    } else if (action.type === 'disable') {
      enabled = false;
      mode = 'motion';
      appearance = DEFAULT_APPEARANCE;
      fail('idle');
    } else if (action.type === 'mode') {
      mode = action.value;
      if (mode === 'anatomy') apply(appearance);
      else fail('idle');
    } else if (mode === 'anatomy') {
      if (action.type === 'retry') apply(appearance);
      else if (status === 'ready') {
        const field = { opacity: 'opacity', 'reveal-mode': 'revealMode', split: 'split',
          'lens-mode': 'lensMode', 'manual-center': 'manualCenter' }[action.type];
        // The existing native controls validate these deltas and their edit gates.
        if (field) apply({ ...appearance, [field]: action.value });
      }
    }
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    panel.destroy();
    retire();
    owned.delete(canvas);
    owned.delete(host);
  }
}
