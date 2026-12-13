const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

// MediaPipe pose landmarks 11/12 (shoulders) and 23/24 (hips). Hoisted out of the loop:
// subjectBounds runs over all 33 landmarks every frame, so an inline array literal here
// allocated one throwaway array per accepted landmark.
const TORSO_INDICES = new Set([11, 12, 23, 24]);

// Framing tuning, in uncropped-video coordinates: grow the subject to this share of the
// view, never zoom out past 1 (the whole frame) and never past MAX_ZOOM, where a preview
// built from a low-resolution webcam stream goes soft.
const TARGET_FILL = 0.65;
const MIN_ZOOM = 1;
const MAX_ZOOM = 1.25;

export function subjectBounds(landmarks, threshold) {
  if (!landmarks) return null;
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
  let torsoPoints = 0;
  for (const [index, point] of landmarks.entries()) {
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y) ||
        Math.min(point.visibility ?? 1, point.presence ?? 1) < threshold) continue;
    left = Math.min(left, point.x);
    right = Math.max(right, point.x);
    top = Math.min(top, point.y);
    bottom = Math.max(bottom, point.y);
    if (TORSO_INDICES.has(index)) torsoPoints++;
  }
  return bottom > top ? { left, right, top, bottom, torsoPoints } : null;
}

// Coordinates refer to the uncropped video. Only the display layer follows the subject.
export function followTransform(bounds, videoAspect, stageAspect, mirrored) {
  if (!bounds || bounds.torsoPoints < 2 || !(videoAspect > 0 && stageAspect > 0)) return null;
  const { left, right, top, bottom } = bounds;
  const zoom = clamp(TARGET_FILL / Math.max(right - left, bottom - top), MIN_ZOOM, MAX_ZOOM);
  const halfTravel = (zoom - MIN_ZOOM) / 2;
  // object-fit: contain can letterbox on either axis.
  const width = Math.min(1, videoAspect / stageAspect);
  const height = Math.min(1, stageAspect / videoAspect);
  const x = (0.5 - (left + right) / 2) * (mirrored ? -1 : 1);
  const y = 0.5 - (top + bottom) / 2;
  const dx = 100 * width * clamp(x * zoom, -halfTravel, halfTravel);
  const dy = 100 * height * clamp(y * zoom, -halfTravel, halfTravel);
  return `translate(${dx.toFixed(2)}%, ${dy.toFixed(2)}%) scale(${zoom.toFixed(3)})`;
}
