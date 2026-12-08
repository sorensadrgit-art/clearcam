import { searchStructures } from './catalog.mjs';

const ROUTE_KEYS = ['id', 'kind', 'pathIds', 'sourceRef'];
const MAX_ROUTES = 16;
const MAX_PATH_IDS = 8;
const MAX_ROUTE_ID_LENGTH = 64;
const ROUTE_ID = /^fixture-[a-z0-9]+(?:-[a-z0-9]+)*$/;

function enumerableData(obj, key) {
  const desc = Object.getOwnPropertyDescriptor(obj, key);
  return desc?.enumerable && Object.hasOwn(desc, 'value') ? desc : null;
}

function snapshotArray(value, min, max) {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) return null;
  // Read the own length descriptor before enumerating any keys.
  const length = Object.getOwnPropertyDescriptor(value, 'length')?.value;
  if (!Number.isInteger(length) || length < min || length > max) return null;
  if (Reflect.ownKeys(value).length !== length + 1) return null;
  const out = [];
  for (let i = 0; i < length; i += 1) {
    const desc = enumerableData(value, i);
    if (desc === null) return null;
    out.push(desc.value);
  }
  return out;
}

function snapshotRoute(value) {
  if (value === null || typeof value !== 'object') return null;
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return null;
  if (Reflect.ownKeys(value).length !== ROUTE_KEYS.length) return null;
  const out = {};
  for (const key of ROUTE_KEYS) {
    const desc = enumerableData(value, key);
    if (desc === null) return null;
    out[key] = desc.value;
  }
  return out;
}

export function validateNeuroSchematic(routes, catalog) {
  try {
    const entries = snapshotArray(routes, 1, MAX_ROUTES);
    if (entries === null) return null;
    // R3's public reader checks its private brand; an unbranded array yields no records.
    const records = searchStructures(catalog, '');
    if (records.length < 2) return null;
    const sourcesById = new Map(records.map(({ id, sourceRefs }) => [id, sourceRefs]));
    const routeIds = new Set();
    const out = [];

    for (const entry of entries) {
      const route = snapshotRoute(entry);
      if (route === null) return null;
      const { id, kind, sourceRef } = route;
      if (kind !== 'schematic' || typeof id !== 'string' || id.length > MAX_ROUTE_ID_LENGTH ||
          !ROUTE_ID.test(id) || routeIds.has(id) || typeof sourceRef !== 'string') return null;

      const pathIds = snapshotArray(route.pathIds, 2, MAX_PATH_IDS);
      if (pathIds === null || new Set(pathIds).size !== pathIds.length ||
          pathIds.some((nodeId) => !sourcesById.get(nodeId)?.includes(sourceRef))) return null;

      routeIds.add(id);
      out.push(Object.freeze({
        id, kind, pathIds: Object.freeze(pathIds), sourceRef,
        interpretation: 'Illustrative reference only'
      }));
    }
    return Object.freeze(out);
  } catch {
    // Reflection on malformed inputs (such as a revoked proxy) can throw.
    return null;
  }
}
