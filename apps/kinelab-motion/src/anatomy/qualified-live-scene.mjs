import { createAssetLoader } from './asset-loader.mjs';
import { createAnatomyRenderer } from './renderer.mjs';
import { createQualifiedTransport, dataList, dataRecord, ignoreFailure, ownData } from './qualified-resources.mjs';

const MAX_SLOTS = 64;
const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const THREE_API = ['WebGLRenderer', 'Scene', 'Group', 'OrthographicCamera', 'Object3D'];

// The existing loader admits the entire manifest but only exposes loadPack.
// Hold transport until every requested ID has reached its admitted dispatch;
// hold Three until all those GLBs pass the loader's integrity/format checks.
function gate(expected) {
  let settle;
  const open = new Promise(resolve => { settle = resolve; });
  return {
    arrive() { if (--expected === 0) settle(true); return open; },
    close() { settle(false); },
  };
}

function readPlacements(placements, slots) {
  const rows = dataList(placements, slots.size);
  if (!rows?.length) return null;
  const byId = new Map();
  for (const row of rows) {
    const entry = dataRecord(row, ['id', 'matrix']);
    if (!entry || !slots.has(entry.id) || byId.has(entry.id)) return null;
    const matrix = dataList(entry.matrix, 16);
    if (matrix?.length !== 16 || !matrix.every((value, index) => Number.isFinite(value) &&
        Number.isFinite(Math.fround(value)) && (index < 12 || value === (index === 15 ? 1 : 0)))) return null;
    byId.set(entry.id, matrix);
  }
  return byId;
}

/**
 * Licensed, caller-ticked scene. The trusted caller supplies exact admitted IDs
 * and authored row-major placements in the rig's centered lease coordinates.
 * No inference-to-mesh mapping, video/DOM ownership, or decoder URL is inferred.
 * The authorized Three r160 binding decodes only the verified self-contained GLB
 * bytes and returns an exclusive { root: Object3D, dispose() } for each pack.
 */
export async function createQualifiedLiveScene(options) {
  let manifest, reviewedAssets, assetIds, createThree, canvas, cancellation, transport;
  try {
    if (!options || ownData(options, 'enabled') !== true) return null;
    ({ manifest, reviewedAssets, assetIds, createThree, canvas, cancellation } = options);
    assetIds = dataList(assetIds, MAX_SLOTS);
    if (!assetIds?.length || new Set(assetIds).size !== assetIds.length ||
        assetIds.some(id => typeof id !== 'string' || id.trim() !== id || !ID.test(id)) ||
        typeof createThree !== 'function' ||
        ['getContext', 'addEventListener', 'removeEventListener'].some(key => typeof canvas?.[key] !== 'function') ||
        (cancellation != null && (cancellation.aborted !== false || typeof cancellation.onAbort !== 'function'))) return null;
    transport = createQualifiedTransport(options.origin, options.fetch);
    if (!transport) return null;
  } catch { return null; }

  const abort = new AbortController();
  const { signal } = abort;
  const admission = gate(assetIds.length);
  const verification = gate(assetIds.length);
  const units = new Map();
  const slots = new Map();
  let loader, renderer, detachAbort, binding;
  let stopped = false;
  let leased = false;
  let handedOff = false;
  let drawing = false;
  let hasViewport = false;

  function unregister() {
    const detach = detachAbort;
    detachAbort = null;
    if (typeof detach === 'function') void ignoreFailure(detach);
  }

  function dispose() {
    if (stopped) return;
    stopped = true;
    admission.close();
    verification.close();
    unregister();
    abort.abort();
    renderer?.dispose();
    if (!leased) loader?.dispose();
    // If already leased, the renderer retires the loader after any in-progress draw.
    slots.clear();
  }

  async function loadThree() {
    if (stopped) return null;
    const cancel = Object.freeze({ get aborted() { return stopped; } });
    const { three, decodeGlb } = await createThree(cancel) ?? {};
    if (stopped) return null;
    if (three?.REVISION !== '160' || THREE_API.some(key => typeof three[key] !== 'function') ||
        typeof decodeGlb !== 'function') throw new Error('Qualified Three decoder unavailable');
    return { three, decodeGlb };
  }

  try {
    if (cancellation) detachAbort = cancellation.onAbort(dispose);
    if (stopped || cancellation?.aborted) return null;
    loader = createAssetLoader({
      manifest, reviewedAssets,
      async fetchAsset(path) {
        if (!await admission.arrive() || stopped) return null;
        return transport.read(path, signal);
      },
      async decode(bytes, entry) {
        const unit = Math.fround(entry.metersPerUnit);
        if (!Number.isFinite(unit) || unit <= 0) throw new Error('Unrepresentable reviewed asset units');
        units.set(entry.id, entry.metersPerUnit);
        if (!await verification.arrive() || stopped) return null;
        const qualified = await (binding ??= Promise.resolve().then(loadThree));
        if (stopped) return null;
        return qualified.decodeGlb(bytes, entry);
      },
      dispose: asset => asset?.dispose?.(),
    });
    if (stopped) return null;
    const assets = await Promise.all(assetIds.map(id => loader.loadPack(id).then(asset => {
      if (asset === null) dispose();
      return asset;
    })));
    if (stopped) return null;
    const { three } = await binding;
    if (stopped) return null;
    const root = new three.Group();
    for (const [index, id] of assetIds.entries()) {
      if (stopped) return null;
      const asset = assets[index];
      const mesh = asset.root;
      if (!(mesh instanceof three.Object3D) || mesh.parent !== null || typeof asset.dispose !== 'function') return null;
      const slot = new three.Group();
      const scale = new three.Group();
      slot.visible = false;
      slot.matrixAutoUpdate = false;
      scale.scale.setScalar(units.get(id));
      scale.add(mesh);
      slot.add(scale);
      root.add(slot);
      slots.set(id, slot);
    }
    if (stopped) return null;
    const acquired = createAnatomyRenderer({ canvas, three });
    if (stopped) { acquired?.dispose(); return null; }
    renderer = acquired;
    // Only the loader owns decoded packs. The renderer owns its release, not
    // the individual meshes/materials, so even reentrant disposal is safe.
    if (!renderer?.setScene({ root, ownedResources: [{ dispose: () => loader.dispose() }] })) return null;
    leased = true;
    unregister();
    if (stopped || cancellation?.aborted) return null;
    handedOff = true;
    return Object.freeze({
      get status() { return stopped ? 'disposed' : renderer.status; },
      resize,
      clear: () => invoke(() => renderer.clear()),
      draw, dispose,
    });
  } catch { return null; }
  finally {
    if (!handedOff) dispose();
    unregister();
  }

  function invoke(operation) {
    if (stopped || drawing) return false;
    try { return operation() && !stopped; } catch { dispose(); return false; }
  }

  function resize(viewport) {
    return invoke(() => {
      hasViewport = renderer.resize(viewport);
      if (!hasViewport && !stopped) renderer.clear();
      return hasViewport;
    });
  }

  function draw(placements) {
    if (stopped || drawing || !hasViewport) return false;
    drawing = true;
    try {
      const byId = readPlacements(placements, slots);
      if (stopped) return false;
      for (const [id, slot] of slots) {
        const matrix = byId?.get(id);
        slot.visible = matrix !== undefined;
        if (matrix) {
          slot.matrix.set(...matrix);
          slot.matrixWorldNeedsUpdate = true;
        }
      }
      if (stopped) return false;
      if (byId && renderer.draw()) return !stopped;
      if (!stopped) renderer.clear();
      return false;
    } catch { dispose(); return false; }
    finally { drawing = false; }
  }
}
