// Served in place of the controller in browser tests. It notes what the app hands over.
import { kneePathDeg } from '/src/detective/measures.mjs';
export function createDetective({ video }) {
  const seen = globalThis.__seen = { frames: 0, worst: 0, max: 0, types: null, video: Boolean(video) };
  return { dispose() {}, observe(f) {
    seen.frames += 1;
    seen.types = Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v === null ? 'null' : Array.isArray(v) ? `array ${v.length}` : typeof v]));
    const at = i => ({ x: f.landmarks[i].x * f.width, y: f.landmarks[i].y * f.height }), truth = globalThis.__truth(f.nowMs);
    const right = kneePathDeg(at(24), at(26), at(28), 'right'), left = kneePathDeg(at(23), at(25), at(27), 'left');
    seen.worst = Math.max(seen.worst, Math.abs(right - truth.right), Math.abs(left - truth.left)); seen.max = Math.max(seen.max, right);
  } };
}
