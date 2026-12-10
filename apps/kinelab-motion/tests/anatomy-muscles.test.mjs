import assert from 'node:assert/strict';
import test from 'node:test';
import { generateSquatSequence } from '../bench/synthetic-pose.mjs';
import { buildDevelopmentMuscleScene as build } from '../src/anatomy/dev-educational-muscle-overlays.mjs';
import { createObservation } from '../src/anatomy/observation.mjs';
import { ANGLE_DEFINITIONS, getJointAngles } from '../src/biomechanics/angle-calculations.mjs';
import { formatAngle } from '../src/biomechanics/angle-convention.mjs';
import { analyzeReps } from '../src/exercises/rep-analysis.mjs';
import { SquatExercise } from '../src/exercises/squat-exercise.mjs';
import { PoseFilter } from '../src/filters/pose-filter.mjs';
import { exportRepsToCSV } from '../src/sessions/export-helpers.mjs';

const active = Object.freeze({ enabled: true, mode: 'anatomy', muscles: true });
const jointConfig = Object.freeze({ ...active, joints: true });
const view = Object.freeze({ viewportWidth: 320, viewportHeight: 320 });

function pose({ frameId = 1, timeMs = 100, quality = 'good', edit } = {}) {
  // Asymmetric synthetic points, not a recording. 640x480 contains into 320x320.
  const image = Array(33).fill(null), world = Array(33).fill(null);
  for (const [slot, x, y] of [
    [11, 8, 8], [12, 24, 8], [13, 5, 12], [14, 27, 14],
    [23, 12, 16], [24, 20, 16], [25, 11, 22], [26, 21, 23], [27, 10, 29], [28, 22, 30],
  ]) {
    image[slot] = { x: x / 32, y: y / 32, z: 0 };
    world[slot] = { x: x / 16 - 1, y: y / 16 - 1, z: 0 };
  }
  edit?.(image, world);
  const sample = createObservation({ sessionToken: 7, frameId, timeMs, width: 640, height: 480,
    source: 'body', quality, landmarks: { image, world } });
  assert.ok(sample);
  return sample;
}

function frame(sample, overrides = {}) {
  return build({ developmentFixture: true, config: active, observation: sample,
    sessionToken: 7, frameId: sample.frameId, nowMs: sample.timeMs, ...view, ...overrides });
}

function measurement(sample, labels) {
  const { sessionToken, frameId, timeMs } = sample;
  return Object.freeze({ sessionToken, frameId, timeMs, labels: Object.freeze(labels) });
}

const groups = scene => scene?.groups.map(({ id }) => id);

test('OFF and implicit opt-in return before reading frame, view or measurement inputs', () => {
  const unexpected = () => assert.fail('OFF must not inspect visual inputs');
  const input = { get observation() { return unexpected(); }, get viewportWidth() { return unexpected(); },
    get measurement() { return unexpected(); } };
  for (const flags of [
    {}, { developmentFixture: 'true', config: active }, { developmentFixture: true },
    { developmentFixture: true, config: { ...active, enabled: false } },
    { developmentFixture: true, config: { ...jointConfig, mode: 'motion' } },
    { developmentFixture: true, config: { ...active, muscles: 'true' } },
  ]) {
    Object.assign(input, { developmentFixture: undefined, config: undefined }, flags);
    assert.equal(build(input), null);
  }
});

test('muscle_visual_only: toggling T24 changes visual output but not measured angles, reps or rep CSV', () => {
  const sequence = generateSquatSequence({ seed: 1 });
  function run(enabled) {
    const filter = new PoseFilter(), squat = new SquatExercise();
    let state = squat.createState(), visualCount = 0, jointCount = 0;
    const rows = sequence.frames.map((input, i) => {
      const { timeMs, width, height, worldLandmarks } = input;
      const landmarks = filter.filter(input.landmarks.map(p => ({ ...p })), timeMs);
      const angles = Object.freeze(getJointAngles(landmarks, width, height, 0.3));
      const sample = createObservation({ sessionToken: 7, frameId: i, timeMs, width, height,
        source: 'body', quality: 'good', landmarks: { image: landmarks, world: worldLandmarks } });
      assert.ok(sample);
      const labels = Object.fromEntries(ANGLE_DEFINITIONS.map(({ key }) => [key, formatAngle(key, angles[key])]));
      const scene = frame(sample, { config: enabled ? jointConfig : { ...active, muscles: false },
        measurement: measurement(sample, labels) });
      visualCount += scene?.groups.length ?? 0;
      jointCount += scene?.joints.length ?? 0;
      state = squat.update(state, { angles, landmarks, timestampMs: timeMs, trackingQuality: 'good' });
      return { timeMs, angles, landmarks, reps: state.reps };
    });
    const reps = analyzeReps(rows, 'squat');
    return { visualCount, jointCount, data: JSON.stringify({ rows, reps, csv: exportRepsToCSV(reps) }), nReps: reps.length };
  }
  const off = run(false), on = run(true);
  assert.equal(off.visualCount, 0);
  assert.equal(off.jointCount, 0);
  assert.ok(on.visualCount > 0, 'explicit muscle opt-in must add visual groups only');
  assert.ok(on.jointCount > 0, 'measured labels should reach optional visuals');
  assert.equal(off.nReps, 6);
  assert.equal(on.data === off.data, true, 'same-frame metrics, reps and CSV must be byte-identical');
});

test('seven illustrative groups attach to their intended anatomical parents', () => {
  const sample = pose();
  const scene = frame(sample);
  assert.ok(scene, 'current, explicitly enabled fixture must have a scene');
  assert.match(scene.label, /illustrative/i);
  const actual = scene.groups.map(({ id, parentId, side, guide: { name } }) => [id, parentId, side, name]);
  assert.deepEqual(actual, [
    ['left-hip-region', 'pelvis', 'left', 'L gluteal group'],
    ['right-hip-region', 'pelvis', 'right', 'R gluteal group'],
    ['left-thigh', 'left-thigh', 'left', 'L quadriceps group'],
    ['right-thigh', 'right-thigh', 'right', 'R quadriceps group'],
    ['left-upper-arm', 'left-upper-arm', 'left', 'L deltoid group'],
    ['right-upper-arm', 'right-upper-arm', 'right', 'R deltoid group'],
    ['trunk-centerline', 'shoulder-girdle', 'midline', 'Trunk wall group'],
  ]);
  const trunk = scene.groups.at(-1).guide;
  assert.deepEqual(trunk.base, { x: 160, y: 110.8 });
  assert.deepEqual(trunk.tip, { x: 160, y: 152.2 });
  assert.deepEqual(scene.joints, []);
  assert.deepEqual(frame(sample), scene, 'repeat requests are deterministic');
});

test('missing image or world parents hide only dependent groups', () => {
  const initial = frame(pose());
  assert.equal(initial?.groups.length, 7, 'positive control must render every group before a parent is lost');
  const rows = [
    [(_image, world) => { world[24] = null; }, ['left-upper-arm', 'right-upper-arm']],
    [image => { image[12] = image[11]; }, ['left-hip-region', 'right-hip-region', 'left-thigh', 'right-thigh']],
    [image => { image[25] = { ...image[25], visibility: 0.49 }; },
      ['left-hip-region', 'right-hip-region', 'right-thigh', 'left-upper-arm', 'right-upper-arm', 'trunk-centerline']],
    [(_image, world) => { world[23] = { ...world[23], x: -0.5, y: -0.5 };
      world[24] = { ...world[24], x: 0.5, y: -0.5 }; },
    ['left-hip-region', 'right-hip-region', 'left-thigh', 'right-thigh', 'left-upper-arm', 'right-upper-arm']],
  ];
  for (const [edit, expected] of rows) assert.deepEqual(groups(frame(pose({ quality: 'partial', edit }))), expected);
});

test('current loss empties the scene and exact frame/session/freshness gates reject stale data', () => {
  const before = pose();
  assert.ok(frame(before), 'loss test requires a previously visible frame');
  const loss = pose({ frameId: 2, timeMs: 120, quality: 'lost' });
  const recovered = pose({ frameId: 3, timeMs: 130 });
  assert.equal(frame(loss), null);
  assert.equal(frame(before, { frameId: 2, nowMs: 120 }), null, 'no fallback to the pre-loss frame');
  assert.equal(frame(before, { sessionToken: 8 }), null);
  assert.equal(frame(before, { frameId: undefined }), null, 'an owned current frame ID is required');
  assert.equal(frame(before, { nowMs: 99 }), null);
  assert.equal(frame(before, { nowMs: 351 }), null);
  assert.equal(frame({ ...before }), null, 'unbranded packet rejected');
  assert.equal(frame(before, { viewportWidth: 0 }), null);
  assert.ok(frame(recovered, { nowMs: 380 }), 'recovery works and the 250 ms boundary is inclusive');
});

test('mirroring reflects the shape and joint anchors without exchanging anatomical sides', () => {
  const sample = pose();
  const options = { config: jointConfig, measurement: measurement(sample, { leftKnee: '97°', rightKnee: '121°' }) };
  const a = frame(sample, options), b = frame(sample, { ...options, mirrored: true });
  assert.ok(a && b);
  function reflected(point, mirror) {
    assert.ok(Math.abs(320 - point.x - mirror.x) < 1e-9);
    assert.ok(Math.abs(point.y - mirror.y) < 1e-9);
  }
  for (const [i, { guide, ...identity }] of a.groups.entries()) {
    const { guide: mirror, ...other } = b.groups[i];
    assert.deepEqual(identity, other);
    assert.equal(guide.name, mirror.name);
    for (const vertex of ['base', 'tip', 'sideA', 'sideB']) reflected(guide[vertex], mirror[vertex]);
  }
  assert.deepEqual(a.joints.map(({ label }) => label), ['L knee 97°', 'R knee 121°']);
  for (const [i, { anchor, ...identity }] of a.joints.entries()) {
    const { anchor: mirror, ...other } = b.joints[i];
    assert.deepEqual(identity, other);
    reflected(anchor, mirror);
  }
});

for (const mirrored of [false, true]) {
  test(`published controls and joint anchors are finite even at an extreme viewport (mirrored=${mirrored})`, () => {
    const sample = pose();
    const readings = measurement(sample, {
      leftShoulder: '19°', rightShoulder: '36°', leftHip: '15°', rightHip: '28°', leftKnee: '97°', rightKnee: '121°',
    });
    const extreme = Number.MAX_VALUE / 2;
    for (const [width, height, isExtreme] of [[320, 320, false], [1920, 1080, false], [extreme, extreme, true]]) {
      const scene = frame(sample, { config: jointConfig, measurement: readings, mirrored,
        viewportWidth: width, viewportHeight: height });
      assert.ok(scene, 'a finite projection with safe content should still yield a scene');
      for (const { id, guide } of scene.groups) {
        for (const key of ['base', 'tip', 'sideA', 'sideB']) {
          assert.ok(Number.isFinite(guide[key].x) && Number.isFinite(guide[key].y), `${id}.${key} must be finite`);
        }
      }
      assert.equal(scene.joints.length, 6);
      for (const { anchor, parentId } of scene.joints) {
        assert.ok(Number.isFinite(anchor.x) && Number.isFinite(anchor.y), `${parentId} joint anchor must be finite`);
      }
      if (isExtreme) {
        assert.ok(groups(scene).includes('left-hip-region'), 'keep independently valid shapes');
        assert.ok(!groups(scene).includes('trunk-centerline'), 'omit the entire overflowing guide');
      } else {
        assert.equal(scene.groups.length, 7);
      }
    }
  });
}

test('optional joints require same-frame formatted readings and valid chain anchors', () => {
  const sample = pose({ edit: image => { image[27] = null; } });
  const labels = { leftKnee: '97°', rightKnee: '121°', leftHip: 90, leftShoulder: '181°',
    get rightHip() { return assert.fail('measurement getter must not run'); } };
  const measured = measurement(sample, labels);
  const options = { config: jointConfig, measurement: measured };
  const scene = frame(sample, options);
  assert.ok(scene);
  assert.ok(groups(scene).includes('left-thigh'), 'the quadriceps group does not depend on the distal shank');
  assert.deepEqual(scene.joints, [{ parentId: 'right-shank', side: 'right', label: 'R knee 121°',
    anchor: { x: 210, y: 212.5 } }]);
  for (const mismatch of [{ frameId: 2 }, { sessionToken: 8 }, { timeMs: 99 }, { labels: null }]) {
    assert.deepEqual(frame(sample, { ...options, measurement: { ...measured, ...mismatch } }).joints, []);
  }
  const jointsOnly = frame(sample, { ...options, config: { ...jointConfig, muscles: false } });
  assert.deepEqual(jointsOnly.groups, []);
  assert.deepEqual(jointsOnly.joints, scene.joints);
  assert.deepEqual(frame(sample, { ...options, config: active }).joints, []);
  assert.equal(frame(sample, { config: { ...jointConfig, muscles: false } }), null);
});
