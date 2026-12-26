import { upperArmTilt } from '../tracking/camera-zoom.mjs';
/**
 * Angle Arc and Degree Label renderer for live joints.
 */

import { formatAngle } from '../biomechanics/angle-convention.mjs';
import { isKnee } from '../ui/knee-range.mjs';
import { ANGLE_DEFINITIONS, reliable } from '../biomechanics/angle-calculations.mjs';

// A held skeleton point is display-only. Check the entire triplet for each reading.
function measuredTriplet(landmarks, def, threshold) {
  return [def.from, def.joint, def.to].every(index => {
    const p = landmarks[index];
    return reliable(p, threshold) && !p.isStale && !p.displayOnly && p.isReliable !== false;
  });
}

/**
 * The part of the canvas that stays on screen. Auto framing and preview zoom enlarge .follow-layer
 * inside a stage that crops it. While a zoom is still moving, only the part that is on screen both
 * now and at the end counts, so a label is not cut on the way.
 */
export function visibleArea(canvas, width, height) {
  const area = { left: 0, top: 0, right: width, bottom: height };
  const layer = canvas?.closest?.('.follow-layer');
  const w = layer?.clientWidth, h = layer?.clientHeight;
  if (!(w > 0 && h > 0)) return area;
  const now = new DOMMatrix(getComputedStyle(layer).transform);
  const end = layer.style.transform; // '', 'scale(z)' or 'translate(x%, y%) scale(z)'
  const [x = 0, y = 0] = (end.match(/-?[\d.]+(?=%)/g) ?? []).map(Number);
  const fit = Math.min(w / width, h / height); // object-fit: contain
  for (const [zoom, dx, dy] of [[now.a, now.e, now.f], [Number(/scale\(([\d.]+)/.exec(end)?.[1] ?? 1), x * w / 100, y * h / 100]]) {
    if (!(zoom > 0)) continue;
    area.left = Math.max(area.left, width / 2 - (w / 2 + dx) / zoom / fit);
    area.right = Math.min(area.right, width / 2 + (w / 2 - dx) / zoom / fit);
    area.top = Math.max(area.top, height / 2 - (h / 2 + dy) / zoom / fit);
    area.bottom = Math.min(area.bottom, height / 2 + (h / 2 - dy) / zoom / fit);
  }
  return area;
}

export class AngleArcRenderer {
  /**
   * Draws circular angle sweep arcs at joints with measured angles.
   */
  static drawArcs(ctx, landmarks, angles, project, {
    scale = 1.0, highContrast = false,
    minVisibility = 0.55,
  } = {}) {
    if (!landmarks || !angles) return;

    ctx.save();
    const maxRadius = Math.max(16, 26 * scale);

    for (const def of ANGLE_DEFINITIONS) {
      const angle = angles[def.key];
      if (!Number.isFinite(angle)) continue;

      const pFrom = landmarks[def.from];
      const pJoint = landmarks[def.joint];
      const pTo = landmarks[def.to];

      if (!measuredTriplet(landmarks, def, minVisibility)) continue;

      const pj = project(pJoint);
      const pf = project(pFrom);
      const pt = project(pTo);

      const arcRadius = Math.min(maxRadius, .48 * Math.hypot(pf.x - pj.x, pf.y - pj.y),
        .48 * Math.hypot(pt.x - pj.x, pt.y - pj.y));
      if (arcRadius < 1) continue;
      const angleFrom = Math.atan2(pf.y - pj.y, pf.x - pj.x);
      const angleTo = Math.atan2(pt.y - pj.y, pt.x - pj.x);

      // Determine shortest sweep direction
      let diff = angleTo - angleFrom;
      while (diff < -Math.PI) diff += 2 * Math.PI;
      while (diff > Math.PI) diff -= 2 * Math.PI;

      const counterClockwise = diff < 0;

      // Draw sector wedge
      ctx.beginPath();
      ctx.moveTo(pj.x, pj.y);
      ctx.arc(pj.x, pj.y, arcRadius, angleFrom, angleFrom + diff, counterClockwise);
      ctx.closePath();
      ctx.fillStyle = 'rgba(128, 246, 221, 0.18)';
      ctx.fill();

      // Draw outer arc line
      ctx.beginPath();
      ctx.arc(pj.x, pj.y, arcRadius, angleFrom, angleFrom + diff, counterClockwise);
      ctx.lineWidth = Math.min(arcRadius * .32, Math.max(1.5, 2.2 * scale));
      if (highContrast) {
        ctx.strokeStyle = '#031018';
        ctx.lineWidth += 3 * scale;
        ctx.stroke();
        ctx.lineWidth -= 3 * scale;
      }
      ctx.strokeStyle = highContrast ? '#ffed65' : '#8efbe4';
      ctx.stroke();
    }

    ctx.restore();
  }

  /**
   * Draws readable degree labels beside tracked joints.
   */
  static drawLabels(ctx, landmarks, angles, project, canvasWidth, canvasHeight, {
    freeTracking = false, armObservation = landmarks,
    highContrast = false,
    scale = 1.0,
    minVisibility = 0.55,
    kneeRange = null, // the range that belongs beside a knee angle
    focusJoint = null, // the joint being practised; the other labels are drawn smaller and later
  } = {}) {
    if (!landmarks || !angles) return;

    ctx.save();
    const placed = [];
    const area = visibleArea(ctx.canvas, canvasWidth, canvasHeight);
    const baseScale = scale;
    const inFocus = def => !focusJoint || def.key.endsWith(focusJoint);
    // The practised joint picks its place first, so other labels move out of its way.
    const order = [...ANGLE_DEFINITIONS].sort((a, b) => Number(inFocus(b)) - Number(inFocus(a)));

    for (const def of order) {
      const focused = inFocus(def);
      const scale = focused ? baseScale : baseScale * 0.75;
      const fontSize = Math.max(11, 14 * scale);
      ctx.font = `700 ${fontSize}px ui-monospace, SFMono-Regular, Menlo, monospace`;
      const angle = angles[def.key];
      const tilt = freeTracking && def.key.endsWith('Shoulder') &&
        measuredTriplet(landmarks,{...def,to:def.joint},minVisibility)
        ? upperArmTilt(armObservation,def.joint,canvasWidth,canvasHeight) : null;
      if (tilt === null && (!Number.isFinite(angle) || !measuredTriplet(landmarks, def, minVisibility))) continue;

      const pJoint = landmarks[def.joint];
      const pj = project(pJoint);
      const range = kneeRange && isKnee(def.key) ? ` ${kneeRange.short}` : '';
      const text = tilt === null ? formatAngle(def.key, angle) + range : 'Tilt '+tilt+'°';
      const textMetrics = ctx.measureText(text);
      const padX = 6 * scale;
      const padY = 4 * scale;
      const boxWidth = textMetrics.width + padX * 2;
      const boxHeight = fontSize + padY * 2;

      // Position to side of joint based on left/right limb
      const isLeft = def.key.startsWith('left');
      const offsetX = isLeft ? -boxWidth - 10 * scale : 10 * scale;
      const offsetY = -boxHeight / 2;

      let x = Math.max(6, Math.min(canvasWidth - boxWidth - 6, pj.x + offsetX));
      let start = Math.max(6, Math.min(canvasHeight - boxHeight - 6, pj.y + offsetY));
      // A joint and label that are both zoomed out of view stay out of view.
      if (Math.max(pj.x, x + boxWidth) < area.left || Math.min(pj.x, x) > area.right ||
        Math.max(pj.y, start + boxHeight) < area.top || Math.min(pj.y, start) > area.bottom) continue;
      x = Math.max(area.left + 6, Math.min(area.right - boxWidth - 6, x));
      start = Math.max(area.top + 6, Math.min(area.bottom - boxHeight - 6, start));
      const y = [0, 1, -1, 2, -2].map(step => start + step * (boxHeight + 2 * scale))
        .find(top => top >= area.top + 6 && top + boxHeight <= area.bottom - 5.99 &&
          placed.every(b => x + boxWidth <= b.x || b.x + b.width <= x || top + boxHeight <= b.y || b.y + b.height <= top));
      if (y === undefined || boxWidth > area.right - area.left - 12) continue;
      placed.push({ x, y, width: boxWidth, height: boxHeight });

      // Dark translucent pill badge
      ctx.fillStyle = highContrast ? '#000' : 'rgba(7, 18, 32, 0.88)';
      ctx.strokeStyle = highContrast ? '#ffed65' : focused ? 'rgba(120, 245, 222, 0.65)' : 'rgba(160, 180, 200, 0.35)';
      ctx.lineWidth = Math.max(1, scale);

      ctx.beginPath();
      ctx.roundRect(x, y, boxWidth, boxHeight, 4 * scale);
      ctx.fill();
      ctx.stroke();

      // Text label
      ctx.fillStyle = highContrast ? '#ffed65' : focused ? '#a6ffe9' : '#c5d2e0';
      ctx.fillText(text, x + padX, y + boxHeight - padY - 1);
    }

    ctx.restore();
  }
}
