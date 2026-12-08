const SEGMENTS = [
  { id: 'left-upper-arm', from: 11, to: 13 },
  { id: 'right-upper-arm', from: 12, to: 14 },
  { id: 'left-forearm', from: 13, to: 15 },
  { id: 'right-forearm', from: 14, to: 16 },
  { id: 'left-thigh', from: 23, to: 25 },
  { id: 'right-thigh', from: 24, to: 26 },
  { id: 'left-shank', from: 25, to: 27 },
  { id: 'right-shank', from: 26, to: 28 }
];

function hiddenRig() {
  return SEGMENTS.map((seg) => ({ id: seg.id, visible: false }));
}

function isFinitePoint(p) {
  return p !== null && typeof p === 'object' &&
    Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z);
}

function swingFromX(ux, uy, uz) {
  if (uy === 0 && uz === 0) {
    return ux < 0 ? [0, 0, 1, 0] : [0, 0, 0, 1];
  }
  const t = Math.hypot(uy, uz);
  let s;
  let w;
  // derive the small half-angle component from t so cancellation in 1+/-ux cannot amplify
  if (ux < 0) {
    s = Math.sqrt((1 - ux) / 2);
    w = t / (2 * s);
  } else {
    w = Math.sqrt((1 + ux) / 2);
    s = t / (2 * w);
  }
  return [0, (-uz / t) * s, (uy / t) * s, w];
}

export function solveBodyRig(observation, options) {
  if (options === null || typeof options !== 'object') {
    throw new TypeError('options must be an object');
  }
  const sessionToken = options.sessionToken;
  const lengths = options.lengths;
  if (!Number.isSafeInteger(sessionToken) || sessionToken < 0) {
    throw new TypeError('options.sessionToken must be a nonnegative safe integer');
  }
  if (lengths === null || typeof lengths !== 'object') {
    throw new TypeError('options.lengths must be an object');
  }
  for (const seg of SEGMENTS) {
    const bind = lengths[seg.id];
    if (!Number.isFinite(bind) || bind <= 0) {
      throw new RangeError('lengths.' + seg.id + ' must be a positive finite number');
    }
  }
  if (observation === null || typeof observation !== 'object') return hiddenRig();
  if (observation.source !== 'body') return hiddenRig();
  if (observation.quality !== 'good' && observation.quality !== 'partial') return hiddenRig();
  if (observation.sessionToken !== sessionToken) return hiddenRig();
  const world = observation.landmarks?.world;
  if (!Array.isArray(world) || world.length !== 33) return hiddenRig();
  return SEGMENTS.map((seg) => {
    const a = world[seg.from];
    const b = world[seg.to];
    if (!isFinitePoint(a) || !isFinitePoint(b)) return { id: seg.id, visible: false };
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dz = b.z - a.z;
    const span = Math.hypot(dx, dy, dz);
    if (!Number.isFinite(span) || span === 0) return { id: seg.id, visible: false };
    return {
      id: seg.id,
      visible: true,
      origin: { x: a.x, y: a.y, z: a.z },
      rotation: swingFromX(dx / span, dy / span, dz / span),
      bindLength: lengths[seg.id]
    };
  });
}
