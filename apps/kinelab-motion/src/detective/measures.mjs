// Image-plane geometry in pixels. Unmirrored frames only: the person's right leg is on the image left when they face the camera.
const DEG = 180 / Math.PI;
const ok = (...p) => p.every(q => q && Number.isFinite(q.x) && Number.isFinite(q.y));

/** 2D knee projection angle. Positive = the knee sits toward the midline of the hip-ankle line. Never call it valgus. */
export function kneePathDeg(hip, knee, ankle, side) {
  if (!ok(hip, knee, ankle) || (side !== 'left' && side !== 'right')) return null;
  const ax = knee.x - hip.x, ay = knee.y - hip.y, bx = ankle.x - knee.x, by = ankle.y - knee.y;
  if (Math.hypot(ax, ay) < 1 || Math.hypot(bx, by) < 1) return null;
  const turn = Math.atan2(ax * by - ay * bx, ax * bx + ay * by) * DEG;
  return side === 'right' ? turn : -turn;
}

/** Knee gap divided by ankle gap. Hardly moves when the camera is a little off square, but cannot tell left from right. */
export function kneeGapRatio(leftKnee, rightKnee, leftAnkle, rightAnkle) {
  if (!ok(leftKnee, rightKnee, leftAnkle, rightAnkle)) return null;
  const gap = Math.abs(leftAnkle.x - rightAnkle.x);
  return gap < 1 ? null : Math.abs(leftKnee.x - rightKnee.x) / gap;
}

/** Tilt of a line from horizontal. Positive = the second point is lower in the image. */
export function lineDropDeg(a, b) {
  if (!ok(a, b) || Math.abs(a.x - b.x) < 1) return null;
  return Math.atan2(b.y - a.y, Math.abs(b.x - a.x)) * DEG;
}

/** Tilt of a segment from vertical, bottom to top. Positive = leans toward image right. */
export function leanDeg(bottom, top) {
  if (!ok(bottom, top) || Math.hypot(top.x - bottom.x, top.y - bottom.y) < 1) return null;
  return Math.atan2(top.x - bottom.x, bottom.y - top.y) * DEG;
}
