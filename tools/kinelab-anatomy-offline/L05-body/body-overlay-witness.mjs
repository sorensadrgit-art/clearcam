import { isDeepStrictEqual } from 'node:util';
import { createObservation } from './input/observation.mjs';
import { joinFixtureFrame } from './body-overlay-seam.mjs';

const STANDING = {
  11: [0.25, 1.5, 0], 13: [0.75, 1.5, 0], 15: [0.75, 1.5, 0.25],
  12: [-0.25, 1.5, 0], 14: [-0.75, 1.5, 0], 16: [-0.75, 1.25, 0],
  23: [0.125, 1, 0], 25: [0.125, 0.5, 0], 27: [0.125, 0, 0],
  24: [-0.125, 1, 0], 26: [-0.125, 0.5, 0.25], 28: [-0.125, 0, 0.25]
};
const SEATED = {
  ...STANDING,
  23: [0.125, 0.75, 0], 25: [0.125, 0.75, 0.5], 27: [0.125, 0.25, 0.5],
  24: [-0.125, 0.75, 0], 26: [-0.125, 0.75, 0.5], 28: [-0.125, 0.25, 0.5]
};

// Rotate the synthetic world pose, not the landmark identities. The side view
// overlaps shoulder X and the rear-oblique view reverses shoulder X ordering.
const POSES = {
  'front-standing': { points: STANDING },
  'side-seated': { points: SEATED, orient: ([x, y, z]) => [z, y, -x] },
  'oblique-standing': {
    points: STANDING,
    orient: ([x, y, z]) => [(-3 * x + 4 * z) / 5, y, (-4 * x - 3 * z) / 5]
  },
  'missing-left-knee': { points: { ...STANDING, 25: null }, quality: 'partial' },
  'degenerate-right-shank': { points: { ...STANDING, 28: STANDING[26] } }
};
const RIG_CONFIG = Object.freeze({
  sessionToken: 42,
  lengths: Object.freeze({
    'left-upper-arm': 0.31, 'right-upper-arm': 0.32,
    'left-forearm': 0.27, 'right-forearm': 0.28,
    'left-thigh': 0.42, 'right-thigh': 0.43,
    'left-shank': 0.41, 'right-shank': 0.44
  })
});
const BINDINGS = Object.freeze([
  ['shoulder', 'upper-arm'], ['elbow', 'forearm'], ['hip', 'thigh'], ['knee', 'shank']
].flatMap(([joint, segment]) => ['left', 'right'].map(side => Object.freeze({
  id: `fixture-${side}-${joint}`, parentId: `${side}-${segment}`, side
}))));

// Synthetic stand-ins for precomputed caller outputs, not measurements of these poses.
const READOUTS = Object.freeze({
  angles: Object.freeze({
    leftShoulder: 23, rightShoulder: 71, leftElbow: 101, rightElbow: 143,
    leftHip: 44, rightHip: 56, leftKnee: 78, rightKnee: 97
  }),
  reps: Object.freeze({ completed: 7, phase: 'lowering' })
});

export function makeFixture(name) {
  if (!Object.hasOwn(POSES, name)) throw new RangeError(`unknown synthetic pose: ${name}`);
  const { points, orient = point => point, quality = 'good' } = POSES[name];
  const world = Array(33).fill(null);
  for (const [index, point] of Object.entries(points)) {
    if (point === null) continue;
    const [x, y, z] = orient(point);
    world[index] = { x, y, z };
  }
  // The pinned observation factory requires an image point; the rig uses world only.
  const image = Array(33).fill(null);
  image[11] = { x: 0.5, y: 0.4, z: 0 };
  const observation = createObservation({
    sessionToken: RIG_CONFIG.sessionToken, frameId: 1, timeMs: 100,
    source: 'body', width: 640, height: 480, quality, landmarks: { image, world }
  });
  if (observation === null) throw new Error(`invalid synthetic observation: ${name}`);
  return Object.freeze({ observation, rigConfig: RIG_CONFIG, bindings: BINDINGS, readouts: READOUTS });
}

if (import.meta.main) {
  const labels = { enabled: true, showAngles: true };
  for (const name of Object.keys(POSES)) {
    const { transforms, commands } = joinFixtureFrame(makeFixture(name), labels);
    console.log(JSON.stringify({
      case: name, hiddenParents: transforms.filter(t => !t.visible).map(t => t.id), commands
    }));
  }

  const fixture = makeFixture('front-standing');
  const off = joinFixtureFrame(fixture, { enabled: false, showAngles: true });
  const groups = joinFixtureFrame(fixture, { enabled: true, showAngles: false });
  const labeled = joinFixtureFrame(fixture, labels);
  console.log(JSON.stringify({
    case: 'toggle', groupCounts: [off.commands.length, groups.commands.length, labeled.commands.length],
    labelsOff: groups.commands.map(c => c.angleDeg), labelsOn: labeled.commands.map(c => c.angleDeg),
    sameVisualGeometry: isDeepStrictEqual(groups.commands, labeled.commands.map(c => ({ ...c, angleDeg: null }))),
    unchangedRig: [groups, labeled].every(f => isDeepStrictEqual(f.transforms, off.transforms)),
    sameReadoutObject: [off, groups, labeled].every(f => f.readouts === fixture.readouts),
    syntheticReadouts: fixture.readouts
  }));

  const bindings = fixture.bindings.map(b => b.id === 'fixture-left-knee' ? { ...b, side: 'right' } : b);
  const bad = joinFixtureFrame({ ...fixture, bindings }, labels);
  console.log(JSON.stringify({
    case: 'wrong-declared-side', visibleParents: bad.transforms.filter(t => t.visible).length, commands: bad.commands
  }));
}
