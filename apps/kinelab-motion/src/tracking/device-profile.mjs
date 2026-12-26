/**
 * Which model a session starts on.
 *
 * Auto starts on Full, on every device. It is the only model that passed the lab comparison for squats, so the only
 * one with a range to show (docs/detective/GATE-2.md). Heavy did not pass on the same clips, and runs at about half
 * the speed (BlazePose, MacBook Pro 2019: 92/81/38 FPS lite/full/heavy).
 */

/**
 * Resolves the model setting to a concrete model.
 * @param {'auto'|'heavy'|'full'|'lite'} choice
 */
export function resolveModelChoice(choice) {
  return choice === 'heavy' || choice === 'lite' ? choice : 'full';
}

/**
 * Saved model preference after a live fallback. 'auto' is a starting policy, so it
 * survives (the next session starts on Full again); an explicit
 * model is replaced by the faster one the fallback switched to.
 */
export function modelPreferenceAfterFallback(saved, activeModel) {
  return saved === 'auto' ? 'auto' : activeModel;
}
