// Setup checks, one code per failure. Phase 1 holds the lens check; the rest of the plan's state table arrives in phase 3.
import { zoomRange, zoomRequest } from '../tracking/camera-zoom.mjs';

const MAIN = 1, NEAR = 0.01;   // camera drivers may answer 1.000071 to an exact 1 request

/**
 * Asks the camera for its main 1x lens and reads back what it really did.
 * { zoom: 1 } is a pass. wrong_lens keeps Film off. unknown_lens lets filming go on with the capture marked.
 */
export async function lockMainLens(track) {
  const range = zoomRange(track);
  if (!range) return { zoom: null, code: 'unknown_lens' };   // the phone reports no zoom: no number is made up
  const reading = () => track.getSettings().zoom;
  const atMain = () => Math.abs(reading() - MAIN) <= NEAR;
  if (!atMain() && range.min <= MAIN && range.max >= MAIN) {
    try { await track.applyConstraints(zoomRequest(track, MAIN)); } catch { /* refused: the reading below decides */ }
  }
  return atMain() ? { zoom: MAIN } : { zoom: reading(), code: 'wrong_lens' };
}
