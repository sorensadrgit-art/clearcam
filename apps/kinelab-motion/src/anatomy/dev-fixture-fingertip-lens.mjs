import { applyFixtureReveal } from './dev-fixture-reveal.mjs';
import { mapFingertipLens, selectFingertipLens } from './fingertip-lens.mjs';

function own(object, key) {
  try {
    return Object.getOwnPropertyDescriptor(object, key)?.value;
  } catch {
    return undefined;
  }
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function sameCaptureLease(lease, handObservation) {
  const stamp = own(lease, 'stamp');
  if (!stamp || !isRecord(handObservation)) return false;
  return own(stamp, 'sessionToken') === own(handObservation, 'sessionToken') &&
    own(stamp, 'frameId') === own(handObservation, 'frameId') &&
    own(stamp, 'timeMs') === own(handObservation, 'timeMs');
}

function revealArgs(reveal) {
  if (!isRecord(reveal)) return { surface: reveal, options: {} };
  const surface = own(reveal, 'surface');
  const options = {};
  for (const key of Reflect.ownKeys(reveal)) {
    if (key === 'surface') continue;
    const value = own(reveal, key);
    if (value !== undefined) options[key] = value;
  }
  return { surface, options };
}

function withoutLens(options) {
  const next = { ...options };
  delete next.lens;
  if (next.mode === 'lens' || next.mode === 'fingertip' || next.mode === undefined) next.mode = 'solid';
  return next;
}

function manualReveal(reveal) {
  const { surface, options } = revealArgs(reveal);
  return applyFixtureReveal(surface, withoutLens(options));
}

function outcome(source, { lens = null, center = null, mapped = null, view = null, reveal = null } = {}) {
  return Object.freeze({ source, lens, center, mapped, view, reveal });
}

/**
 * Combine T19 fixture reveal with the existing fingertip selector only when the
 * Hand is the admitted same-capture T16 lease. Visual default-OFF / no lease
 * apply no lens. Mismatch falls back to manual reveal without throwing.
 */
export function applyFixtureFingertipLens(input = {}) {
  try {
    if (!isRecord(input)) return null;
    const lease = own(input, 'lease');
    const handObservation = own(input, 'handObservation');
    const reveal = own(input, 'reveal');
    const projection = own(input, 'projection');
    const options = own(input, 'options');
    if (own(options, 'visual') !== true || lease == null) return null;

    if (!sameCaptureLease(lease, handObservation)) {
      return outcome('manual', { reveal: manualReveal(reveal) });
    }

    const selector = isRecord(projection)
      ? { ...projection, ...(isRecord(options) ? options : {}) }
      : options;
    const selected = selectFingertipLens(handObservation, selector);
    const mapped = mapFingertipLens(handObservation, projection ?? selector);
    if (!selected) return outcome('manual', { mapped, reveal: manualReveal(reveal) });

    const { surface, options: revealOptions } = revealArgs(reveal);
    const applied = applyFixtureReveal(surface, {
      ...revealOptions,
      mode: 'lens',
      lens: selected.lens,
      view: selected.view,
    });
    return outcome(selected.source, {
      lens: selected.lens,
      center: selected.center,
      mapped,
      view: selected.view,
      reveal: applied,
    });
  } catch {
    return null;
  }
}
