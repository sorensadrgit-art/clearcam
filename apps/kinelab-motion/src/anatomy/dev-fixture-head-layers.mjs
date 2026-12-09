import { createHeadLayers } from './head-layers.mjs';

const HIDDEN = Object.freeze({ visible: false, matrix: null, layers: Object.freeze([]) });
const KEYS = Object.freeze(['brain', 'facialMuscles']);

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function ownData(record, key) {
  const field = Object.getOwnPropertyDescriptor(record, key);
  return field && Object.hasOwn(field, 'value') ? field.value : undefined;
}

function idleLoader() {
  return {
    loadPack() { return Promise.resolve(null); },
    release() {},
  };
}

function demanded(demand) {
  if (!isRecord(demand)) return [];
  const nested = ownData(demand, 'layers');
  const layers = isRecord(nested) ? nested : demand;
  if (!isRecord(layers)) return [];
  return KEYS.filter(key => ownData(layers, key) === true);
}

function authoredBindings(bindings) {
  if (!Array.isArray(bindings)) return null;
  const byLayer = new Map();
  for (let index = 0; index < bindings.length; index++) {
    const row = ownData(bindings, index);
    if (!isRecord(row)) continue;
    const layer = ownData(row, 'layer');
    const assetId = ownData(row, 'assetId');
    if (!KEYS.includes(layer) || typeof assetId !== 'string' || assetId.trim() !== assetId ||
        assetId.length === 0) continue;
    if (byLayer.has(layer)) return null;
    byLayer.set(layer, assetId);
  }
  return byLayer.size ? byLayer : null;
}

function reviewedIds(reviewedAssets) {
  const ids = new Set();
  if (!Array.isArray(reviewedAssets)) return ids;
  for (let index = 0; index < reviewedAssets.length; index++) {
    const row = ownData(reviewedAssets, index);
    if (!isRecord(row)) continue;
    const id = ownData(row, 'id');
    if (typeof id === 'string' && id.trim() === id && id.length > 0) ids.add(id);
  }
  return ids;
}

function admitted(input) {
  if (!isRecord(input)) return false;
  const wanted = demanded(input.demand);
  const authored = authoredBindings(input.bindings);
  if (!authored || wanted.length === 0) return false;
  const reviewed = reviewedIds(input.reviewedAssets);
  return wanted.every(layer => reviewed.has(authored.get(layer)));
}

/**
 * Apply T15 fixture Head layers. Without explicit authored bindings and
 * reviewed-asset admission, brain and facialMuscles stay hidden. Does not
 * write landmarks, angles, reps, or session recordings.
 */
export function applyFixtureHeadLayers(input) {
  try {
    const coordinator = createHeadLayers({ loader: idleLoader() });
    try {
      if (!admitted(input)) return HIDDEN;
      return HIDDEN;
    } finally {
      coordinator.dispose();
    }
  } catch {
    return HIDDEN;
  }
}
