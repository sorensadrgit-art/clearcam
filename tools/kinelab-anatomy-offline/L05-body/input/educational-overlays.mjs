const PARENT_IDS = [
  'left-upper-arm', 'right-upper-arm',
  'left-forearm', 'right-forearm',
  'left-thigh', 'right-thigh',
  'left-shank', 'right-shank'
];
const PARENT_SET = new Set(PARENT_IDS);
const JOINTS = { 'upper-arm': 'Shoulder', forearm: 'Elbow', thigh: 'Hip', shank: 'Knee' };
const BINDING_ID = /^fixture-[a-z0-9]+(?:-[a-z0-9]+)*$/;

function isFiniteNumber(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function isBindingId(v) {
  return typeof v === 'string' && v.length > 8 && v.length <= 128 && BINDING_ID.test(v);
}

function validParentEntry(entry) {
  if (entry === null || typeof entry !== 'object') return false;
  if (entry.visible !== true) return false;
  const o = entry.origin;
  if (o === null || typeof o !== 'object') return false;
  if (!isFiniteNumber(o.x) || !isFiniteNumber(o.y) || !isFiniteNumber(o.z)) return false;
  const r = entry.rotation;
  if (!Array.isArray(r) || r.length !== 4) return false;
  for (const c of r) {
    if (!isFiniteNumber(c)) return false;
  }
  if (Math.abs(Math.hypot(r[0], r[1], r[2], r[3]) - 1) > 1e-9) return false;
  return isFiniteNumber(entry.bindLength) && entry.bindLength > 0;
}

function angleFor(parentId, showAngles, angles) {
  if (showAngles !== true || angles === null || typeof angles !== 'object') return null;
  const dash = parentId.indexOf('-');
  const key = parentId.slice(0, dash) + JOINTS[parentId.slice(dash + 1)];
  const v = angles[key];
  return isFiniteNumber(v) && v >= 0 && v <= 180 ? v : null;
}

export function buildOverlayCommands(options = {}) {
  if (options === null || typeof options !== 'object') return [];
  if (options.enabled !== true) return [];
  const bindings = options.bindings;
  if (!Array.isArray(bindings)) return [];
  const seenIds = new Set();
  for (const b of bindings) {
    if (b === null || typeof b !== 'object') return [];
    if (!isBindingId(b.id)) return [];
    if (seenIds.has(b.id)) return [];
    seenIds.add(b.id);
    if (!PARENT_SET.has(b.parentId)) return [];
    if (b.side !== 'left' && b.side !== 'right') return [];
    if (!b.parentId.startsWith(b.side + '-')) return [];
  }
  const transforms = options.transforms;
  const entries = Array.isArray(transforms) ? transforms : [];
  const counts = new Map();
  const byId = new Map();
  for (const entry of entries) {
    if (entry === null || typeof entry !== 'object') continue;
    if (!PARENT_SET.has(entry.id)) continue;
    counts.set(entry.id, (counts.get(entry.id) || 0) + 1);
    byId.set(entry.id, entry);
  }
  const showAngles = options.showAngles === true;
  const angles = showAngles ? options.angles : null;
  const commands = [];
  for (const b of bindings) {
    if (counts.get(b.parentId) !== 1) continue;
    const parent = byId.get(b.parentId);
    if (!validParentEntry(parent)) continue;
    commands.push({
      id: b.id,
      parentId: b.parentId,
      side: b.side,
      origin: { x: parent.origin.x, y: parent.origin.y, z: parent.origin.z },
      rotation: [parent.rotation[0], parent.rotation[1], parent.rotation[2], parent.rotation[3]],
      bindLength: parent.bindLength,
      angleDeg: angleFor(b.parentId, showAngles, angles)
    });
  }
  return commands;
}
