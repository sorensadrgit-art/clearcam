import { projectedLungeSpan } from '../src/biomechanics/frame-angles.mjs';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// node bench/projected-lunge.mjs <labels.json> <directory of clip.native.json files> [still directory]
// Labels supply side and frame numbers only to the estimator. Reference pixel
// coordinates are read separately, after inference, to compute discrepancies.
const read = name => JSON.parse(readFileSync(name, 'utf8').replace(/^\uFEFF/, ''));
const labels = read(process.argv[2]);
function reference([a,b,c]) {
  const direction = p => Math.atan2(p[1]-b[1], p[0]-b[0]);
  return Math.acos(Math.cos(direction(a)-direction(c))) * 180 / Math.PI;
}
console.log('clip,side,reference_deg,projected_deg,absolute_difference_deg,quality,foreshortened');
for (const label of labels.filter(row => row.id === 'lunge')) {
  if (!/^[a-zA-Z0-9_-]+$/.test(label.clip)) throw Error('Invalid clip name');
  const data = read(join(process.argv[3], label.clip + '.native.json'));
  if (!label.sha256 || data.sha256 !== label.sha256) throw Error('Clip mismatch');
  const still = process.argv[4] && read(join(process.argv[4], label.clip + '.still.json'));
  if (still && (still.sha256 !== data.sha256 || still.width !== data.width ||
      still.height !== data.height || still.fps !== data.fps)) throw Error('Still pass mismatch');
  const windows = label.anchors.map(({frame}) => [-2,-1,0,1,2].map(offset => {
    const r = data.rows[frame + offset];
    if (r?.i !== frame + offset) return null;
    const match = s => s?.i === r.i ? { camera: label.clip, width: still.width, height: still.height,
      timeMs: s.t, landmarks: s.image, rejected: s.rejected, subjectId: s.subjectId } : null;
    return { still: match(still?.rows[r.i]), backward: match(still?.backward?.[r.i]),
      subjectId: r.subjectId, camera: label.clip, width: data.width, height: data.height,
      timeMs: r.t, landmarks: r.image, rejected: r.rejected };
  }));
  const result = projectedLungeSpan(windows[0], windows[1], label.side);
  const [rest, depth] = label.anchors.map(a => reference(a.points));
  const ref = Math.abs(rest-depth);
  console.log([label.clip,label.side,ref.toFixed(2),result?.projectedSpanDeg,
    result && Math.abs(result.projectedSpanDeg-ref).toFixed(2),
    result?.quality ?? 'unavailable',result?.foreshortened].join(','));
}
