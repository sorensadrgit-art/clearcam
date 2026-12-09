import { isDeepStrictEqual } from 'node:util';
import { generateSquatSequence } from '../../../apps/kinelab-motion/bench/synthetic-pose.mjs';
import { createAnatomyAppBridge } from '../../../apps/kinelab-motion/src/anatomy/app-bridge.mjs';
import { solveBodyRig } from '../../../apps/kinelab-motion/src/anatomy/body-rig.mjs';
import { ANGLE_DEFINITIONS, trackingStatus } from '../../../apps/kinelab-motion/src/biomechanics/angle-calculations.mjs';
import { computeFrameAngles } from '../../../apps/kinelab-motion/src/biomechanics/frame-angles.mjs';
import { ViewOrientationEstimator } from '../../../apps/kinelab-motion/src/biomechanics/view-orientation.mjs';
import { SquatExercise } from '../../../apps/kinelab-motion/src/exercises/squat-exercise.mjs';
import { KinematicBoneFilter } from '../../../apps/kinelab-motion/src/filters/kinematic-filter.mjs';
import { PoseFilter } from '../../../apps/kinelab-motion/src/filters/pose-filter.mjs';
import { WorldPoseFilter } from '../../../apps/kinelab-motion/src/filters/world-pose-filter.mjs';
import { DEFAULT_SETTINGS } from '../../../apps/kinelab-motion/src/settings/settings-schema.mjs';
import { readExactRecord } from './paired-metrics/paired-collector.mjs';

// Checked-in synthetic clip recipe. Stamp identities on source frames before either arm runs.
const CLIP_ID = 't22-synthetic-squat-v1';
const CLIP = { reps: 2, cycleMs: 2800, fps: 20, yawDeg: 0, maxFlexDeg: 98, seed: 22, holdMs: 1500 };
const EXPECTED_FRAMES = 173;
const sourceFrameId = index => `${CLIP_ID}:${index}`;
// Explicit image/world absence is a source property, not inferred from reported tracking.
const ABSENT_POSE_IDS = new Set([4, 5].map(sourceFrameId));
const sourceTimes = new Map(Array.from({ length: EXPECTED_FRAMES }, (_, index) =>
  [sourceFrameId(index), index * (1000 / CLIP.fps)]));
const OUTPUT_FIELDS = ['tracking', 'angles', 'reps', 'phase', 'status'];
const ANGLE_KEYS = ANGLE_DEFINITIONS.map(({ key }) => key);
const TRACKING = new Set(['good', 'partial', 'lost']);
const STATUS_PHASE = new Map([
  ['tracking-lost', 'ready'], ['ready', 'ready'], ['lowering', 'ready'], ['completed', 'ready'],
  ['rise', 'down'], ['finishing', 'down'],
]);

function readStockRow(raw, id, timeMs) {
  const row = readExactRecord(raw, ['sourceFrameId', 'timeMs', ...OUTPUT_FIELDS]);
  const angles = readExactRecord(row?.angles, ANGLE_KEYS);
  if (!row || row.timeMs !== timeMs || !TRACKING.has(row.tracking) ||
      !angles || !Object.values(angles).every(value => value === null ||
        (Number.isFinite(value) && value >= 0 && value <= 180)) ||
      !Number.isSafeInteger(row.reps) || row.reps < 0 ||
      !STATUS_PHASE.has(row.status) || row.phase !== STATUS_PHASE.get(row.status)) return null;
  // Stock squat never advances on lost tracking or without a finite bilateral knee selection.
  const squatLost = row.tracking === 'lost' || (angles.leftKnee === null && angles.rightKnee === null);
  if (squatLost !== (row.status === 'tracking-lost')) return null;
  if (ABSENT_POSE_IDS.has(id) && (row.tracking !== 'lost' || Object.values(angles).some(Number.isFinite))) return null;
  return { ...row, angles };
}

function validTransition(previous, row, unknownRun) {
  const delta = row.reps - previous.reps;
  if (row.status === 'completed') return unknownRun === 0 && previous.phase === 'down' && delta === 1;
  // A gap breaks phase continuity. Resume comparing locally valid rows without crediting
  // hidden completions. Each would need a down frame as well as a completion frame.
  if (unknownRun) {
    const maxHiddenCompletions = Math.floor((unknownRun + (previous.phase === 'down' ? 1 : 0)) / 2);
    return delta >= 0 && delta <= maxHiddenCompletions;
  }
  if (delta !== 0 || (row.status === 'finishing' && previous.phase !== 'down')) return false;
  return previous.phase !== 'down' || row.phase !== 'ready' || row.status === 'tracking-lost';
}

function coverageOf(row) {
  if (row.tracking === 'lost') return 'lost';
  return Object.values(row.angles).some(Number.isFinite) ? 'usable' : 'unusable';
}

function inspectArm(rows) {
  const coverage = { usable: 0, lost: 0, unusable: 0, unknown: 0 };
  const invalidList = !Array.isArray(rows) || rows.length > 2 * EXPECTED_FRAMES;
  const issues = { missing: [], duplicate: [], invalid: [], unexpectedRows: 0, invalidList };
  const seen = new Map();
  const duplicate = new Set();
  const known = new Map();
  for (const raw of invalidList ? [] : rows) {
    const id = Object.getOwnPropertyDescriptor(raw ?? {}, 'sourceFrameId')?.value;
    if (!sourceTimes.has(id)) issues.unexpectedRows++;
    else if (seen.has(id)) duplicate.add(id);
    else seen.set(id, raw);
  }
  let previous = { reps: 0, phase: 'ready' };
  let unknownRun = 0;
  for (const [id, timeMs] of sourceTimes) {
    if (duplicate.has(id)) issues.duplicate.push(id);
    else if (!seen.has(id)) issues.missing.push(id);
    else {
      const row = readStockRow(seen.get(id), id, timeMs);
      if (row && validTransition(previous, row, unknownRun)) {
        known.set(id, row);
        coverage[coverageOf(row)]++;
        previous = row;
        unknownRun = 0;
        continue;
      }
      issues.invalid.push(id);
    }
    coverage.unknown++;
    unknownRun++;
  }
  return { coverage, issues, known };
}

/** Compare only outputs for the fixed clip above; this is not a runtime timing comparator. */
export function compareStockOutputs(offRows, onRows) {
  const off = inspectArm(offRows);
  const on = inspectArm(onRows);
  const mismatches = [];
  let commonFrames = 0;
  let commonUsableFrames = 0;
  let matchedRepCompletions = 0;
  for (const [sourceFrameId, before] of off.known) {
    const after = on.known.get(sourceFrameId);
    if (!after) continue;
    commonFrames++;
    if (coverageOf(before) === 'usable' && coverageOf(after) === 'usable') commonUsableFrames++;
    const fields = OUTPUT_FIELDS.filter(key => !isDeepStrictEqual(before[key], after[key]));
    if (fields.length) mismatches.push({ sourceFrameId, fields });
    else if (before.status === 'completed') matchedRepCompletions++;
  }
  const incomplete = [off, on].some(({ coverage, issues }) => coverage.unknown || issues.unexpectedRows);
  // With full parity these are exactly the completions in each arm, not just a minimum.
  const status = mismatches.length ? 'mismatch'
    : incomplete || !commonUsableFrames || matchedRepCompletions !== CLIP.reps ? 'insufficient' : 'comparable';
  return {
    status, expectedFrames: EXPECTED_FRAMES, commonFrames, commonUsableFrames, matchedRepCompletions, mismatches,
    coverage: { off: off.coverage, on: on.coverage }, issues: { off: off.issues, on: on.issues },
  };
}

async function runArm(source, enabled) {
  const { confidenceThreshold: threshold, smoothing: preset, angleDimension: mode } = DEFAULT_SETTINGS.tracking;
  const imageFilter = new PoseFilter({ preset });
  const worldFilter = new WorldPoseFilter({ preset });
  const boneFilter = new KinematicBoneFilter();
  const viewEstimator = new ViewOrientationEstimator();
  const exercise = new SquatExercise();
  imageFilter.setVisibilityThreshold(threshold);
  worldFilter.setVisibilityThreshold(threshold);
  let state = exercise.createState();
  let nowMs = 0;
  const sessionToken = 1;
  const optional = { factories: 0, visibleRigFrames: 0, disposals: 0, errors: 0 };
  const bridge = createAnatomyAppBridge({
    canvas: {}, video: {}, clock: () => nowMs,
    onError() { optional.errors++; },
    createRenderer() {
      optional.factories++;
      return {
        // Sink: execute real body geometry on the bridge's admitted observation; paint nothing.
        draw({ observations, nowMs }) {
          if (solveBodyRig(observations[0], { sessionToken, nowMs }).some(segment => segment.visible)) {
            optional.visibleRigFrames++;
          }
        },
        clear() {},
        dispose() { optional.disposals++; },
      };
    },
  });
  const rows = [];
  try {
    await bridge.sync({ active: true, sessionToken, config: { enabled, mode: 'anatomy' } });
    for (const { sourceFrameId, timeMs, width, height, landmarks: image, worldLandmarks: world } of source) {
      nowMs = timeMs;
      const landmarks = imageFilter.filter(image, timeMs);
      const worldLandmarks = world ? boneFilter.filter(worldFilter.filter(world, timeMs), timeMs) : null;
      if (!world) worldFilter.reset();
      const view = viewEstimator.update(worldLandmarks, timeMs);
      const tracking = trackingStatus(landmarks, threshold, exercise.id);
      const { angles } = computeFrameAngles({ landmarks, worldLandmarks, width, height, threshold, mode, view, includeSources: false });
      state = exercise.update(state, { landmarks, angles, width, height, timestampMs: timeMs, trackingQuality: tracking });
      rows.push({ sourceFrameId, timeMs, tracking, angles, reps: state.reps, phase: state.phase, status: state.status });
      // As in Motion, offer the current filtered sample only after stock measurement and counting.
      if (bridge.ready) {
        bridge.offerBody({ sessionToken, timeMs, width, height, image: landmarks, world: worldLandmarks, quality: tracking });
        bridge.render(timeMs);
      }
    }
  } finally {
    bridge.dispose();
  }
  return { rows, optional };
}

export async function runStockOutputWitness() {
  const { frames } = generateSquatSequence(CLIP);
  if (frames.length !== EXPECTED_FRAMES) throw new Error('Synthetic clip no longer matches its pinned frame count');
  const source = frames.map(({ truth, ...frame }, index) => {
    const id = sourceFrameId(index);
    return {
      ...frame, sourceFrameId: id,
      // Preserve two explicit pose-loss attempts in the preroll, before the first squat.
      ...(ABSENT_POSE_IDS.has(id) ? { landmarks: null, worldLandmarks: null } : {}),
    };
  });
  const off = await runArm(structuredClone(source), false);
  const on = await runArm(structuredClone(source), true);
  const comparison = compareStockOutputs(off.rows, on.rows);
  const controlsVerified = Object.values(off.optional).every(count => count === 0) &&
    on.optional.factories === 1 && on.optional.visibleRigFrames > 0 && on.optional.disposals === 1 && on.optional.errors === 0;
  if (comparison.status === 'comparable' && !controlsVerified) comparison.status = 'insufficient';
  return { clip: CLIP_ID, formalAcceptance: false, comparison, controlsVerified, off, on };
}

function summarizeArm({ rows, optional }, { invalid, duplicate }) {
  const knees = rows.map(row => row.angles.leftKnee).filter(Number.isFinite);
  const unknownIds = new Set([...invalid, ...duplicate]);
  return {
    optional, finalReps: rows.at(-1)?.reps ?? null,
    leftKneeRangeDeg: knees.length ? [Math.min(...knees), Math.max(...knees)] : null,
    repCompletionFrames: rows.filter(row => row.status === 'completed' && !unknownIds.has(row.sourceFrameId))
      .map(row => row.sourceFrameId),
  };
}

if (import.meta.main) {
  const { off, on, ...report } = await runStockOutputWitness();
  const { issues } = report.comparison;
  console.log(JSON.stringify({ ...report, off: summarizeArm(off, issues.off), on: summarizeArm(on, issues.on) }, null, 2));
  process.exitCode = report.comparison.status === 'comparable' ? 0 : 1;
}
