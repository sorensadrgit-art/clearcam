// T33 offline policy for optional Anatomy work. These engineering fixture values
// are not device benchmarks or production budgets. This module owns no media,
// scheduler frames, settings, renderer, timers, or app state.
const SLOW_MS = 12;
const SLOW_IN_A_ROW = 3;
const inactive = tier => Object.freeze({ tier, intervalMs:null, maxDpr:0, maxSceneItems:0, maxPending:0 });
const active = (tier, intervalMs, maxDpr, maxSceneItems) => Object.freeze({
  tier, intervalMs, maxDpr, maxSceneItems, maxPending:1,
});
const OFF = inactive('off');
const SUSPENDED = inactive('suspended');
const STANDARD = active('standard', 100, 1.5, 8);
const LOW = active('low', 200, 1, 4);
const validIndex = value => Number.isSafeInteger(value) && value >= 0;

export function createOptionalBudget() {
  let token = -1;
  let lastFrame = -1;
  let slow = 0;
  let policy = OFF;

  function begin(nextToken, preference) {
    if (!validIndex(nextToken) || nextToken <= token ||
        (preference !== 'auto' && preference !== 'standard' && preference !== 'low')) return policy;
    token = nextToken;
    lastFrame = -1;
    slow = 0;
    policy = preference === 'low' ? LOW : STANDARD;
    return policy;
  }

  function observe(sampleToken, frameId, elapsedMs) {
    if (!policy.maxPending || sampleToken !== token || !validIndex(frameId) || frameId <= lastFrame ||
        !Number.isFinite(elapsedMs) || elapsedMs < 0) return policy;
    lastFrame = frameId;
    slow = elapsedMs > SLOW_MS ? slow + 1 : 0;
    if (slow === SLOW_IN_A_ROW) {
      slow = 0;
      policy = policy === STANDARD ? LOW : SUSPENDED;
    }
    return policy;
  }

  function stop(stoppedToken) {
    if (stoppedToken === token) policy = OFF;
    return policy;
  }

  return Object.freeze({ begin, observe, stop, current: () => policy });
}
