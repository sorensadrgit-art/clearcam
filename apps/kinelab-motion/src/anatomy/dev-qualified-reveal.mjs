import { createRevealMaterial } from './reveal-material.mjs';

const BORROWED = Symbol('decoded pack materials');
const MAX_NODES = 4096;
const MAX_MATERIALS = 64;
const VIEW_FIELDS = ['width', 'height', 'sourceWidth', 'sourceHeight', 'fit', 'mirrored'];

function record(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function field(value, name) {
  const descriptor = Object.getOwnPropertyDescriptor(value, name);
  if (!descriptor) return undefined;
  if (!Object.hasOwn(descriptor, 'value')) throw new TypeError('Reveal accepts data properties only');
  return descriptor.value;
}

// The very same snapshot goes to the qualified renderer and the reveal projection.
export function snapshotRevealViewport(input) {
  try {
    if (!record(input)) return null;
    const { width, height, sourceWidth = width, sourceHeight = height, dpr = 1,
      fit = 'contain', mirrored = false } = input;
    return { width, height, sourceWidth, sourceHeight, dpr, fit, mirrored };
  } catch { return null; }
}

function requestData(input) {
  if (!record(input)) return null;
  const token = field(input, 'mode');
  const mode = token === undefined || ['solid', 'xray', 'whole', 'split', 'lens'].includes(token) ? token : null;
  const number = (object, key) => {
    const value = field(object, key);
    return value === undefined || typeof value === 'number' ? value : null;
  };
  const next = { mode, opacity: number(input, 'opacity') };
  if (mode !== 'split' && mode !== 'lens') return next;
  next.shaderSupported = field(input, 'shaderSupported') === true;
  if (mode === 'split') next.split = number(input, 'split');
  else {
    const lens = field(input, 'lens');
    if (record(lens)) next.lens = { x: number(lens, 'x'), y: number(lens, 'y'), radius: number(lens, 'radius') };
  }
  return next;
}

function materialSlots(roots, three, material) {
  const stack = [...roots];
  const seen = new Set();
  const slots = [];
  while (stack.length) {
    const node = stack.pop();
    if (seen.has(node) || seen.size === MAX_NODES) return null;
    seen.add(node);
    if (!node.visible) continue;
    if (node.isLine || node.isPoints || node.isSprite) return null;
    if (typeof three.Mesh === 'function' && node instanceof three.Mesh) {
      // The shared mask vertex shader uses rigid, non-instanced positions.
      if (node.isSkinnedMesh || node.isInstancedMesh || node.isBatchedMesh || node.morphTargetInfluences?.length) return null;
      const descriptor = Object.getOwnPropertyDescriptor(node, 'material');
      const before = descriptor?.value;
      if (!descriptor?.writable || !before) return null;
      const count = Array.isArray(before) ? before.length : 0;
      if (Array.isArray(before) && (!count || count > MAX_MATERIALS)) return null;
      slots.push({ node, before, installed: count ? Array(count).fill(material) : material });
    }
    if (node.children.length > MAX_NODES - seen.size - stack.length) return null;
    for (const child of node.children) stack.push(child);
  }
  return slots;
}

function restore({ node, before, installed }) {
  try {
    if (node.material === installed) node.material = before;
  } catch { /* A setter may throw after completing restoration. */ }
  return node.material !== installed;
}

/** One writer, private to an opted-in qualified scene. No material or pack identities escape. */
export function createQualifiedReveal(three, paintReady) {
  let request = BORROWED;
  let turn = Symbol();
  let view = null;
  let owned = null;
  let presentation = null;
  let active = false;
  let closed = false;

  function release(candidate) {
    try { candidate?.material.dispose(); } catch { /* r160 disposal is synchronous; isolate listener faults. */ }
  }

  function retire() {
    const previous = owned;
    owned = null; // Before r160's disposal event can reenter.
    release(previous);
  }

  function stage(next) {
    const revision = turn = Symbol();
    request = next;
    presentation = null;
    if (!active) retire();
    return revision;
  }

  const api = Object.freeze({
    get presentation() { return presentation; },
    // Only the current binding can make materials. A true shaderSupported is
    // the fixture caller's proof for this variant on the *current* context.
    // Changes are consumed by the next explicit draw, not by an event or RAF.
    update(input) {
      if (closed || !paintReady()) return false;
      const revision = stage(null);
      let next;
      try { if (turn === revision) next = requestData(input); } catch { return false; }
      if (closed || turn !== revision || !paintReady() || !next) return false;
      request = next;
      return true;
    },
    reset() {
      if (closed || !paintReady()) return false;
      const revision = stage(BORROWED);
      return turn === revision && !closed;
    },
  });

  function setViewport(next) {
    if (next && view && VIEW_FIELDS.every(key => next[key] === view[key])) return;
    view = next;
    presentation = null;
    if (!active) retire();
  }

  function draw(roots, submit) {
    const revision = turn, viewport = view, options = request;
    const current = () => !closed && turn === revision && view === viewport && paintReady();
    if (!options || !current()) return false;
    active = true;
    const journal = [];
    let applied = false;
    let restored = true;
    try {
      if (options === BORROWED) return submit() && current();
      if (!owned) {
        const result = createRevealMaterial({ ...options, three, view: viewport && {
          ...viewport, viewportWidth: viewport.width, viewportHeight: viewport.height,
        } });
        if (!result || !current()) { release(result); return false; }
        owned = result;
      }
      // Preflight all selected meshes before the first write; preserve the
      // material-array shape so groups keep the original geometry draw ranges.
      const slots = materialSlots(roots, three, owned.material);
      if (!slots?.length || !current()) return false;
      for (const slot of slots) {
        if (!current() || slot.node.material !== slot.before) return false;
        journal.push(slot); // Include setters that throw after changing identity.
        slot.node.material = slot.installed;
        if (slot.node.material !== slot.installed) return false;
      }
      applied = current() && submit();
    } catch { /* Fail closed; no previous reveal or partial slot set is rendered. */ }
    finally {
      for (let index = journal.length - 1; index >= 0; index--) {
        try { if (!restore(journal[index])) restored = false; } catch { restored = false; }
      }
      const committed = applied && restored && current();
      if (committed) {
        const { mode, opacity, alpha, fallback, mask, projection, metadata } = owned;
        presentation = Object.freeze({ mode, opacity, alpha, fallback, mask, projection, metadata });
      } else if (options !== BORROWED) {
        // Never retry a failing candidate or remove a newer request.
        if (turn === revision && view === viewport) request = null;
        retire();
      }
      active = false;
      if (!restored) throw new Error('Qualified reveal lost its material borrow');
    }
    return applied && current();
  }

  return {
    api, setViewport, draw,
    clear() { presentation = null; },
    lose() { if (!closed) stage(BORROWED); },
    dispose() {
      if (closed) return;
      closed = true;
      view = null;
      stage(BORROWED);
    },
  };
}
