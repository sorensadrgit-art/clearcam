/**
 * Live frame joint-angle selection.
 *
 * Picks the measurement source per joint — 2D image angles, 3D world angles,
 * or a view-aware blend — mirroring the live processFrame selection exactly:
 * '2d' forces image angles, '3d' overrides with finite world angles (falling
 * back to 2D), and 'auto' blends movement-plane joints by view while keeping other
 * joints on the 3D measurement. Null world landmarks fall back to 2D in
 * every mode. Zero-valued angles are real measurements, never "missing".
 */

import { ANGLE_DEFINITIONS, angleAt, angle3DAt, reliable, getJointAngles, getJointAngles3D } from './angle-calculations.mjs';
import { blendAnglesByView, imageAngleWeight } from './view-orientation.mjs';

const finite = v => Number.isFinite(v);

// Diagnostic only. Image and world coordinates come from the same model.
// Never promote this estimate into angles, rep analysis or the hold timer.
function estimateKnee(def, angles, image, world, width, height) {
  if (finite(angles[def.key])) return null;
  const ids = [def.from, def.joint, def.to];
  const pixels = ids.map(i => image?.[i]);
  const metric = ids.map(i => world?.[i]);
  if (![...pixels, ...metric].every(p => finite(p?.presence) && p.presence >= .9 &&
      finite(p?.visibility) && p.visibility >= .3)) return null;
  if (pixels[0].visibility < .55 || metric[0].visibility < .55) return null;
  if (pixels.some(p => !(p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1))) return null;
  const projected = angleAt(...pixels, width, height, .3);
  const spatial = angle3DAt(...metric, .3);
  if (!finite(projected) || !finite(spatial) || Math.abs(projected - spatial) > 10) return null;
  return { degrees: projected, confidence: 'low', source: '2d' };
}

/** Source of the measurement actually selected for one joint: '2d' | '3d' | 'blend' | null. */
function sourceFor(key, a2, a3, mode, view, exerciseId) {
  if (mode === 'auto') {
    const w = imageAngleWeight(key, view, exerciseId, a2, a3);
    if (finite(a2) && finite(a3)) {
      // A weight of exactly 0 or 1 selects a single measurement; only in-between weights blend.
      if (w === 1) return '2d';
      if (w === 0) return '3d';
      return 'blend';
    }
    return finite(a3) ? '3d' : (finite(a2) ? '2d' : null);
  }
  // Forced 3D (and any other non-2d mode): 3D overrides where finite, 2D otherwise.
  return finite(a3) ? '3d' : (finite(a2) ? '2d' : null);
}

// Rectified, equal-intrinsic pinhole pair. Both arrays use normalized
// coordinates on the same canvas. Invalid pairs must leave the knee
// unavailable rather than mixing projections within one repetition.
function stereoKnee(def, left, stereo, width, height, threshold) {
  const { right, focalPx, baselineM, cx, cy, leftMs, rightMs } = stereo;
  if (![width, height, focalPx, baselineM].every(v => finite(v) && v > 0) ||
      ![cx, cy, leftMs, rightMs].every(finite) || Math.abs(leftMs - rightMs) > 10) return null;
  const reconstruct = i => {
    const a = left?.[i];
    const b = right?.[i];
    for (const point of [a, b]) {
      if (!reliable(point, threshold) || point.isReliable === false || point.observed === false ||
          point.held || point.isHeld || point.predicted || point.isPredicted || point.isStale ||
          point.isInterpolated || point.wasOutlier || point.displayOnly) return null;
    }
    // The pose model can extrapolate points beyond the image boundary.
    // Triangulate only directly observable rays from both cameras.
    if (a.x < 0 || a.x > 1 || a.y < 0 || a.y > 1 ||
        b.x < 0 || b.x > 1 || b.y < 0 || b.y > 1) return null;
    const disparity = (a.x - b.x) * width;
    // Reject near-parallel rays and inconsistent epipolar matches.
    if (disparity < 2 || Math.abs(a.y - b.y) * height > 2) return null;
    const scale = baselineM / disparity;
    return {
      x: (a.x * width - cx) * scale,
      y: ((a.y + b.y) * height / 2 - cy) * scale,
      z: focalPx * scale,
    };
  };
  return angle3DAt(reconstruct(def.from), reconstruct(def.joint), reconstruct(def.to), threshold);
}

/**
 * Computes the live frame's joint angles and the measurement source behind each one.
 *
 * @param {Object} options
 * @param {Array|null} options.landmarks filtered 2D image landmarks
 * @param {Array|null} options.worldLandmarks filtered 3D world landmarks (null when unavailable)
 * @param {number} options.width video width in pixels
 * @param {number} options.height video height in pixels
 * @param {number} [options.threshold] landmark confidence threshold
 * @param {'auto'|'3d'|'2d'} [options.mode] angle dimension mode
 * @param {Object|null} [options.view] view estimate ({ sagittal2DWeight, ... }), used in 'auto'
 * @param {string} [options.exerciseId] selects the shoulder movement plane
 * @param {Object} [options.stereo] rectified lunge pair in auto mode (right landmarks,
 *   focalPx, baselineM, cx, cy, leftMs, rightMs). The primary landmarks are the left image.
 * @param {boolean} [options.includeSources] build the per-joint source map (hot path can skip it)
 * @returns {{ angles: Object, kneeEstimates?: Object, sources: Object<'2d'|'3d'|'blend'|null>|null }}
 */
export function computeFrameAngles({ landmarks, worldLandmarks, width, height, threshold, mode = 'auto', view = null, exerciseId = null, includeSources = true, stereo = null }) {
  if (stereo && exerciseId === 'lunge' && mode === 'auto') {
    const result = computeFrameAngles({ landmarks, worldLandmarks, width, height, threshold,
      mode, view, exerciseId, includeSources });
    for (const def of ANGLE_DEFINITIONS) {
      if (!def.key.endsWith('Knee')) continue;
      const angle = stereoKnee(def, landmarks, stereo, width, height, threshold);
      result.angles[def.key] = angle;
      if (result.sources) result.sources[def.key] = finite(angle) ? 'stereo' : null;
    }
    return result;
  }
  const angles2D = getJointAngles(landmarks, width, height, threshold, mode === 'auto' && worldLandmarks ? view : null);

  if (mode === '2d' || !worldLandmarks) {
    return {
      angles: angles2D,
      sources: includeSources
        ? Object.fromEntries(ANGLE_DEFINITIONS.map(def => [
            def.key,
            finite(angles2D[def.key]) ? '2d' : null,
          ]))
        : null,
    };
  }

  const angles3D = getJointAngles3D(worldLandmarks, threshold);
  let angles;
  if (mode === 'auto') {
    angles = blendAnglesByView(angles2D, angles3D, view, exerciseId);
  } else {
    angles = { ...angles2D };
    for (const [k, v] of Object.entries(angles3D)) {
      if (finite(v)) angles[k] = v;
    }
  }

  const balance = exerciseId === 'single_leg_balance' || exerciseId === 'single-leg-balance';
  const estimates = balance && mode === 'auto' && view?.sagittal2DWeight === 1 && (threshold ?? .55) <= .55
    ? Object.fromEntries(ANGLE_DEFINITIONS.filter(d => d.key.endsWith('Knee')).map(d =>
        [d.key, estimateKnee(d, angles, landmarks, worldLandmarks, width, height)]))
    : null;

  return {
    angles,
    ...(estimates ? { kneeEstimates: estimates } : {}),
    sources: includeSources
      ? Object.fromEntries(ANGLE_DEFINITIONS.map(def => [
          def.key,
          sourceFor(def.key, angles2D[def.key], angles3D[def.key], mode, view, exerciseId),
        ]))
      : null,
  };
}
