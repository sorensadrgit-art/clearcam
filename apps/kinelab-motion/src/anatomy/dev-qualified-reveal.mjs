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
  next.shaderProof = field(input, 'shaderProof');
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
      slots.push({ node, before, count, installed: count ? Array(count).fill(material) : material });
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

// The read-only renderer does not export its GL context. Capture the objects
// at construction through a private opt-in namespace, not a second getContext
// or a change to the caller's Three namespace, canvas or renderer methods.
export function bindRevealShader(three) {
  let gl, renderer, scene, camera;
  const facade = Object.create(three);
  for (const [key, capture] of [
    ['WebGLRenderer', (value, [options]) => { renderer = value; gl = options.context; }],
    ['Scene', value => { scene = value; }],
    ['OrthographicCamera', value => { camera = value; }],
  ]) {
    const constructor = three[key];
    if (typeof constructor !== 'function') continue;
    Object.defineProperty(facade, key, { value: function (...args) {
      const value = Reflect.construct(constructor, args);
      capture(value, args);
      return value;
    } });
  }
  function linked(material) {
    try {
      const programs = renderer.properties.get(material)?.programs;
      if (!programs?.size) return false;
      for (const { program } of programs.values()) {
        if (!gl.isProgram(program) || gl.getProgramParameter(program, gl.LINK_STATUS) !== true) return false;
      }
      return !gl.isContextLost();
    } catch { return false; }
  }
  function compile(material, nodes) {
    try {
      // r160 compile reads object/geometry program attributes synchronously.
      // Local traversal views avoid borrowing any live slots during preflight
      // or compiling unrelated materials. Lights/scene settings are the real ones.
      renderer.compile({
        traverse(visit) {
          for (const node of nodes) visit(Object.create(node, { material: { value: material } }));
        },
        traverseVisible() {},
      }, camera, scene);
      return linked(material);
    } catch { return false; }
  }
  return {
    facade, compile, linked,
    accepts(mode, context) {
      return (mode === 'split' || mode === 'lens') && context != null && context === gl &&
        renderer.getContext?.() === gl && (mode !== 'lens' || renderer.capabilities?.isWebGL2 === true);
    },
  };
}

function intact(slots, material) {
  return slots.every(({ node, installed, count }) => node.material === installed &&
    (!count || installed.length === count && [...installed].every(entry => entry === material)));
}

/** One writer, private to an opted-in qualified scene. No material or pack identities escape. */
export function createQualifiedReveal(three, paintReady, shader, guardProof) {
  let request = BORROWED;
  let turn = Symbol();
  let view = null;
  let owned = null;
  let presentation = null;
  let active = false;
  let closed = false;
  let generation = Symbol();
  const proofs = new Map();

  function revoke() {
    generation = Symbol();
    proofs.clear();
  }

  function proveShader(mode, context) {
    const issuedIn = generation;
    const ready = () => generation === issuedIn && paintReady() && !closed && generation === issuedIn;
    let sample, geometry, linked = false;
    try {
      if (!ready() || !shader.accepts(mode, context) || !ready()) return null;
      if (proofs.has(mode)) return proofs.get(mode);
      sample = createRevealMaterial({ three, mode, shaderSupported: true,
        view: { sourceWidth: 16, sourceHeight: 16, viewportWidth: 16, viewportHeight: 16 },
        lens: { x: 0.5, y: 0.5, radius: 0.25 } });
      if (sample?.mode !== mode || !ready()) return null;
      geometry = new three.BufferGeometry();
      linked = ready() && shader.compile(sample.material, [new three.Mesh(geometry, sample.material)]);
    } catch { return null; }
    finally {
      release(sample);
      try { geometry?.dispose(); } catch { /* Compile-only geometry never enters the pack. */ }
    }
    if (!linked || !ready()) return null;
    const receipt = Object.freeze({});
    proofs.set(mode, receipt);
    return receipt;
  }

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
    get presentation() { return !closed && paintReady() ? presentation : null; },
    // Caller explicitly presents its borrowed context. Only a linked program
    // on this attachment and restore generation can issue an opaque receipt.
    proveShader: (mode, context) => guardProof(() => proveShader(mode, context)),
    // Changes are consumed by the next explicit draw, not by an event or RAF.
    update(input) {
      if (closed || !paintReady()) return false;
      const revision = stage(null);
      let next;
      try { if (turn === revision) next = requestData(input); } catch { return false; }
      if (closed || turn !== revision || !paintReady() || !next) return false;
      if (next.shaderProof !== proofs.get(next.mode)) delete next.shaderProof;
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
    const current = () => paintReady() && !closed && turn === revision && view === viewport;
    if (!options || !current()) return false;
    active = true;
    const journal = [];
    let applied = false;
    let restored = true;
    try {
      if (options === BORROWED) return submit() && current();
      const { shaderProof, ...settings } = options;
      const materialOptions = { ...settings, three, view: viewport && {
        ...viewport, viewportWidth: viewport.width, viewportHeight: viewport.height,
      } };
      if (!owned) {
        const shaderSupported = !!shaderProof && proofs.get(options.mode) === shaderProof;
        const result = createRevealMaterial({ ...materialOptions, shaderSupported });
        if (!result || !current()) { release(result); return false; }
        owned = result;
      }
      // Verify every real program specialization before installing a mask.
      // A supported canonical variant may still fail to link on these meshes.
      let slots = materialSlots(roots, three, owned.material);
      if (!slots?.length || !current()) return false;
      if (owned.mask && !shader.compile(owned.material, slots.map(slot => slot.node))) {
        retire();
        if (!current()) return false;
        const solid = createRevealMaterial(materialOptions);
        if (!solid || !current()) { release(solid); return false; }
        owned = solid;
        slots = materialSlots(roots, three, owned.material);
        if (!slots?.length || !current()) return false;
      }
      // Preserve the material-array shape so groups keep the draw ranges.
      for (const slot of slots) {
        if (!current() || slot.node.material !== slot.before) return false;
        journal.push(slot); // Include setters that throw after changing identity.
        slot.node.material = slot.installed;
        if (slot.node.material !== slot.installed) return false;
      }
      // A later setter can supersede an earlier write. Recheck the entire
      // journal, not just the last slot, before letting Three see it.
      if (!current() || !intact(journal, owned.material) || !current()) return false;
      applied = submit() && current() && intact(journal, owned.material) &&
        (!owned.mask || shader.linked(owned.material));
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
    lose() { if (!closed) { revoke(); stage(BORROWED); } },
    dispose() {
      if (closed) return;
      closed = true;
      revoke();
      view = null;
      stage(BORROWED);
    },
  };
}
