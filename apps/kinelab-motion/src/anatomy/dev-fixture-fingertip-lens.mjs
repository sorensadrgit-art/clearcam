import { applyFixtureReveal } from './dev-fixture-reveal.mjs';
import { isHandPoseLeaseWinner } from './dev-hand-pose-lease.mjs';
import { selectFingertipLens } from './fingertip-lens.mjs';

const SELECTOR_FIELDS = ['mode', 'radius', 'view', 'hand', 'body', 'previous', 'manualCenter'];
const HAND_FIELDS = ['side', 'candidates', 'nowMs'];
const INVALID_FIELD = { value: Symbol('invalid selector field') };

function descriptor(object, key) {
  try {
    return isRecord(object) ? Object.getOwnPropertyDescriptor(object, key) : undefined;
  } catch {
    return INVALID_FIELD;
  }
}

function own(object, key) {
  const field = descriptor(object, key);
  return field && field !== INVALID_FIELD && Object.hasOwn(field, 'value') ? field.value : undefined;
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function snapshot(preferred, defaults, fields) {
  const result = Object.create(null);
  for (const key of fields) {
    let field = descriptor(preferred, key) ?? descriptor(defaults, key);
    if (!field) continue;
    // Both the lease check and selector use this side. Read it from the caller once.
    if (key === 'hand' && Object.hasOwn(field, 'value')) {
      field = { ...field, value: snapshot(field.value, null, HAND_FIELDS) };
    }
    // Preserve accessors as invalid descriptors for the selector, never as values.
    // Pass nested views through so its transform/prototype checks still apply.
    Object.defineProperty(result, key, field);
  }
  return result;
}

function revealArgs(reveal) {
  if (!isRecord(reveal)) return { surface: reveal, options: {} };
  const surface = own(reveal, 'surface');
  const options = Object.create(null);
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

function outcome(source, { lens = null, center = null, mapped = null, view = null, reveal = null } = {}) {
  return Object.freeze({ source, lens, center, mapped, view, reveal });
}

/**
 * With visuals enabled, apply the current T16 winner's lens, a validated
 * explicit manual lens, or the non-lens T19 reveal. Default-OFF is a no-op.
 */
export function applyFixtureFingertipLens(input = {}) {
  try {
    if (!isRecord(input)) return null;
    const options = own(input, 'options');
    if (own(options, 'visual') !== true) return null;

    const selector = snapshot(options, own(input, 'projection'), SELECTOR_FIELDS);
    const handObservation = own(input, 'handObservation');
    const side = own(own(selector, 'hand'), 'side');
    const admitted = isHandPoseLeaseWinner(own(input, 'lease'), side, handObservation);
    const selected = selectFingertipLens(admitted ? handObservation : null, selector);

    const { surface, options: revealOptions } = revealArgs(own(input, 'reveal'));
    const applied = applyFixtureReveal(surface, selected ? {
      ...revealOptions,
      mode: 'lens',
      lens: selected.lens,
      view: selected.view,
    } : withoutLens(revealOptions));
    if (!selected) return outcome('manual', { reveal: applied });
    return outcome(selected.source, {
      lens: selected.lens,
      center: selected.center,
      mapped: selected.source === 'fingertip' ? selected.center : null,
      view: selected.view,
      reveal: applied,
    });
  } catch {
    return null;
  }
}
