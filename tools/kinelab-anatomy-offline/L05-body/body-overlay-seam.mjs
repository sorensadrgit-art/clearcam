import { solveBodyRig } from './input/body-rig.mjs';
import { buildOverlayCommands } from './input/educational-overlays.mjs';

// Scratch-only composition. The pinned array is already the overlay's input
// shape; there is no ID remapping, geometry rewrite, or measurement work here.
export function joinFixtureFrame(
  { observation, rigConfig, bindings, readouts },
  { enabled = false, showAngles = false } = {}
) {
  const transforms = solveBodyRig(observation, rigConfig);
  const commands = buildOverlayCommands({
    transforms, bindings, enabled, showAngles,
    angles: enabled === true && showAngles === true ? readouts?.angles : undefined
  });
  return { transforms, readouts, commands };
}
