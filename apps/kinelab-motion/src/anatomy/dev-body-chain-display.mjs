import { BODY_CHAIN, TORSO_REFERENCE, readBodyImageSegment, solveBodyChain } from './body-rig.mjs';
import { isCurrentObservation } from './observation.mjs';
import { createProjection } from './projection.mjs';

const MIN_SPAN_PX = 1;
const STROKES = Object.freeze({ core: '#b4e7de', left: '#8ee6ff', right: '#ffd1ab' });

function currentBody(observations, ownership) {
  if (!Array.isArray(observations) || observations.length > 3) return null;
  let body = null;
  for (const sample of observations) {
    if (sample?.source !== 'body') continue;
    if (body) return null; // Do not arbitrate between Body samples, even if one is stale.
    body = sample;
  }
  return isCurrentObservation(body, ownership) ? body : null;
}

function projectSegment(sample, segment, projection) {
  const image = readBodyImageSegment(sample, segment);
  if (!image) return null;
  const [from, to] = image.map(projection.imageToDisplay);
  return from && to && Math.hypot(to.x - from.x, to.y - from.y) >= MIN_SPAN_PX ? { from, to } : null;
}

function schematic(sample, ownership, projection) {
  const visible = new Set(solveBodyChain(sample, ownership).filter(node => node.visible).map(node => node.id));
  const drawn = new Set();
  const paths = { core: [], left: [], right: [] };
  for (const node of BODY_CHAIN) {
    if (!visible.has(node.id) || (node.parentId !== null && !drawn.has(node.parentId))) continue;
    // World eligibility alone is insufficient: a parent may collapse in image space.
    const segment = projectSegment(sample, node, projection);
    if (!segment) continue;
    const side = node.id.startsWith('left-') ? 'left' : node.id.startsWith('right-') ? 'right' : 'core';
    paths[side].push(segment);
    drawn.add(node.id);
  }
  // The midpoint connector is a schematic reference, not a measured spine.
  if (drawn.has('pelvis') && drawn.has('shoulder-girdle')) {
    const centerline = projectSegment(sample, TORSO_REFERENCE[2], projection);
    if (centerline) paths.core.push(centerline);
  }
  return paths;
}

/** Detached, synchronous fixture sink. The caller owns a dedicated transparent
 * canvas, its backing dimensions, visibility and ticks. Use one sink per source
 * session and dispose on retirement (or provide its AbortSignal). There is no
 * app registration, budget scheduling or replay output. */
export function createDevelopmentBodyChainDisplay({ canvas, sessionToken, developmentFixture, signal } = {}) {
  if (developmentFixture !== true || !Number.isSafeInteger(sessionToken) || sessionToken < 0 ||
      signal?.aborted || typeof canvas?.getContext !== 'function') return null;
  const context = canvas.getContext('2d', { alpha: true });
  if (!context || context.getContextAttributes?.()?.alpha === false || signal?.aborted) return null;

  let lastFrameId = -1, lastTimeMs = -1, lastTickMs = -1;
  let lastSample = new WeakSet(); // Bind an equal stamp without retaining landmarks.
  let painted = false, disposed = false;

  function clear() {
    if (!painted) return false;
    painted = false;
    if (context.isContextLost?.()) return false;
    context.save();
    try {
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.clearRect(0, 0, canvas.width, canvas.height);
    } finally {
      context.restore();
    }
    return false;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    signal?.removeEventListener('abort', dispose);
    clear();
  }

  function draw(packet) {
    if (disposed) return false;
    if (signal?.aborted) { dispose(); return false; }
    const { observations, nowMs, config, mirrored = false } = packet ?? {};
    if (!Number.isFinite(nowMs) || nowMs < 0 || nowMs < lastTickMs) return clear();
    lastTickMs = nowMs;
    const ownership = { sessionToken, nowMs };
    const sample = currentBody(observations, ownership);
    if (!sample || sample.frameId < lastFrameId || sample.timeMs < lastTimeMs ||
        (sample.frameId === lastFrameId) !== (sample.timeMs === lastTimeMs)) return clear();
    if (sample.frameId === lastFrameId) {
      if (!lastSample.has(sample)) return clear();
    } else {
      lastFrameId = sample.frameId;
      lastTimeMs = sample.timeMs;
      lastSample = new WeakSet([sample]);
    }
    if (sample.quality === 'lost' || config?.enabled !== true || config.mode !== 'anatomy' ||
        context.isContextLost?.()) return clear();
    const opacity = Number.isFinite(config.opacity) && config.opacity >= 0 && config.opacity <= 1 ? config.opacity : 0.5;
    if (opacity === 0) return clear();

    const { width, height } = canvas;
    const projection = createProjection({ sourceWidth: sample.width, sourceHeight: sample.height,
      viewportWidth: width, viewportHeight: height, mirrored });
    if (!projection) return clear();
    const paths = schematic(sample, ownership, projection);
    if (!Object.values(paths).some(lines => lines.length)) return clear();

    const a = projection.imageToDisplay({ x: mirrored ? 1 : 0, y: 0 });
    const b = projection.imageToDisplay({ x: mirrored ? 0 : 1, y: 1 });
    clear();
    context.save();
    painted = true;
    try {
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.globalCompositeOperation = 'source-over';
      context.globalAlpha = opacity;
      context.lineCap = 'round';
      context.beginPath();
      context.rect(a.x, a.y, b.x - a.x, b.y - a.y);
      context.clip();
      for (const [side, lines] of Object.entries(paths)) {
        if (!lines.length) continue;
        context.beginPath();
        context.strokeStyle = STROKES[side];
        context.lineWidth = side === 'core' ? 1.75 : 2.5;
        for (const { from, to } of lines) {
          context.moveTo(from.x, from.y);
          context.lineTo(to.x, to.y);
        }
        context.stroke();
      }
    } catch (error) {
      // Restore the unclipped context before clearing any partially painted frame.
      context.restore();
      context.beginPath();
      clear();
      throw error;
    }
    context.restore();
    context.beginPath();
    return true;
  }

  signal?.addEventListener('abort', dispose, { once: true });
  return Object.freeze({ draw, clear, dispose });
}
