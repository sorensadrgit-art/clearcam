// Phase 1 part of a capture: keep the frames, and throw the capture away if the tracker changes under it.
// Reps, depth and the standing baseline arrive in phase 3.
const IMAGE = ['x', 'y', 'z', 'visibility'], WORLD = ['x', 'y', 'z'], POINTS = 33;

/** Feed it every frame the app hands over. `add` returns null, or the code that spoiled the capture. */
export function createFrameRecorder() {
  const t = [], image = [], world = [];
  let model = null, spoiled = null;

  return {
    add(frame) {
      if (spoiled) return spoiled;
      if (frame.model) {
        // KineLab can move between Heavy, Full and Lite by itself. Two models are not a comparison.
        if (model && frame.model !== model) { t.length = image.length = world.length = 0; return (spoiled = 'model_changed'); }
        model = frame.model;
      }
      if (!frame.landmarks) return null;   // nobody seen, or sides swapped: leave the frame out, never fill it
      t.push(frame.nowMs);
      for (let i = 0; i < POINTS; i++) {
        for (const key of IMAGE) image.push(frame.landmarks[i]?.[key] ?? NaN);
        for (const key of WORLD) world.push(frame.worldLandmarks?.[i]?.[key] ?? NaN);   // NaN means missing; 0 would be a made-up point
      }
      return null;
    },
    finish() {
      if (spoiled) return { code: spoiled };
      return { model, frames: { t: Float64Array.from(t), image: Float32Array.from(image), world: Float32Array.from(world) } };
    },
  };
}
