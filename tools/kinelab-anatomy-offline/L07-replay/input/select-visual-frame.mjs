/**
 * Select the original frame at or before the supplied playback time.
 *
 * Frames must be a dense array of decoded records with strictly increasing,
 * finite `timeMs` values and `quality` of "good" or "lost". The playback time
 * must be finite and the gap must be finite and nonnegative.
 *
 * Return null for invalid or absent data, no past/current frame, a frame
 * older than the inclusive gap, or a latest frame marked "lost". A lost
 * marker hides older good frames until a newer good frame becomes current.
 * This function does not mutate inputs or retain state between calls.
 */
export function selectVisualFrame(frames, timeMs, maxGapMs = 250) {
  if (!Array.isArray(frames) || !Number.isFinite(timeMs) ||
      !Number.isFinite(maxGapMs) || maxGapMs < 0) {
    return null;
  }

  let previousTimeMs = -Infinity;
  let latest = null;
  // Validate the full list; a malformed future entry also invalidates it.
  for (const frame of frames) {
    if (frame === null || typeof frame !== "object") return null;
    const { timeMs: frameTimeMs, quality } = frame;
    if (!Number.isFinite(frameTimeMs) || frameTimeMs <= previousTimeMs ||
        (quality !== "good" && quality !== "lost")) {
      return null;
    }

    previousTimeMs = frameTimeMs;
    if (frameTimeMs <= timeMs) latest = frame;
  }

  if (latest === null || latest.quality === "lost" || timeMs - latest.timeMs > maxGapMs) {
    return null;
  }
  return latest;
}
