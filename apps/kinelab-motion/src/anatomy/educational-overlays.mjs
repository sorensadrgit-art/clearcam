export const EDUCATIONAL_GUIDE_LABEL = 'Illustrative muscle & joint guides';

/**
 * A procedural teaching mark, not muscle anatomy, activation, force, or an angle.
 * As in L05, a group vanishes without its own valid parent limb. Place it on the
 * observed image axis, not by treating detector-world metres as display pixels.
 */
export function buildEducationalOverlay({ id, from, to }, parent) {
  if (parent?.id !== id || parent.visible !== true) return null;
  const dx = to.x - from.x, dy = to.y - from.y;
  const span = Math.hypot(dx, dy);
  if (!Number.isFinite(span) || span < 1) return null;

  const halfWidth = Math.min(12, span * 0.16);
  const pointAt = (t, offset = 0) => ({
    x: from.x + t * dx - offset * dy / span,
    y: from.y + t * dy + offset * dx / span,
  });
  return {
    base: pointAt(0.18), tip: pointAt(0.87),
    sideA: pointAt(0.45, halfWidth), sideB: pointAt(0.45, -halfWidth),
    joint: { x: from.x, y: from.y, radius: Math.min(6, span * 0.12) },
  };
}
