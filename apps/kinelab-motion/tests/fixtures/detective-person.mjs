// Stands in for the MediaPipe library in browser tests: a made-up person seen from the front.
// The right knee moves exactly 16 degrees inward at the bottom of each squat, the left knee 2.
const RIGHT = 16, LEFT = 2, PERIOD_MS = 4000;
globalThis.__truth = t => { const depth = (1 - Math.cos(2 * Math.PI * (t % PERIOD_MS) / PERIOD_MS)) / 2; return { depth, right: RIGHT * depth, left: LEFT * depth }; };

/** A knee halfway down the leg, pushed sideways until the leg bends by exactly `deg`. */
function knee(hip, ankle, deg, towardRight) {
  const dx = ankle[0] - hip[0], dy = ankle[1] - hip[1], len = Math.hypot(dx, dy);
  const push = len / 2 * Math.tan(deg / 2 * Math.PI / 180) * (towardRight ? 1 : -1);
  return [(hip[0] + ankle[0]) / 2 + push * dy / len, (hip[1] + ankle[1]) / 2 - push * dx / len];
}

function pose(t, aspect) {
  const { depth, right, left } = globalThis.__truth(t), c = aspect / 2, hip = .50 + .12 * depth, shoulder = hip - .26;
  const p = Array.from({ length: 33 }, (_, i) => [c + (i % 2 ? .015 : -.015), shoulder - .11]);           // face
  for (const [i, x, y] of [[11, .10, 0], [13, .13, .13], [15, .14, .25], [17, .145, .28], [19, .145, .28], [21, .145, .28]]) { p[i] = [c + x, shoulder + y]; p[i + 1] = [c - x, shoulder + y]; }
  for (const [i, x, y] of [[27, .08, .90], [29, .08, .92], [31, .10, .94]]) { p[i] = [c + x, y]; p[i + 1] = [c - x, y]; }
  p[23] = [c + .06, hip]; p[24] = [c - .06, hip];                                                          // facing the camera: right side on the image's left
  p[25] = knee(p[23], p[27], left, false); p[26] = knee(p[24], p[28], right, true);
  const seen = { visibility: .99, presence: .99 };
  return { landmarks: [p.map(([x, y]) => ({ x: x / aspect, y, z: 0, ...seen }))],
    worldLandmarks: [p.map(([x, y], i) => ({ x: (x - c) * 2, y: (y - hip) * 2, z: .001 * (i % 3), ...seen }))] };
}

export const FilesetResolver = { forVisionTasks: async () => ({}) };
export class PoseLandmarker {
  static async createFromOptions() { return new PoseLandmarker(); }
  detectForVideo(source, t) { return pose(t, (source.videoWidth || source.width) / (source.videoHeight || source.height)); }
  close() {}
}
