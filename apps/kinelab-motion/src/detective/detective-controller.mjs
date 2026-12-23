// Phase 1 stand-in: proves the connection works and does nothing else.
export function createDetective() {
  let frames = 0;
  return { observe() { frames += 1; }, get frames() { return frames; }, dispose() {} };
}
