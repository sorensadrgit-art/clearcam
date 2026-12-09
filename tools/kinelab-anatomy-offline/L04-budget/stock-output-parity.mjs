import { isDeepStrictEqual } from 'node:util';
import { generateSquatSequence } from '../../../apps/kinelab-motion/bench/synthetic-pose.mjs';
import { createAnatomyAppBridge } from '../../../apps/kinelab-motion/src/anatomy/app-bridge.mjs';
import { solveBodyRig } from '../../../apps/kinelab-motion/src/anatomy/body-rig.mjs';
import { ANGLE_DEFINITIONS, selectBilateralAngle, trackingStatus } from '../../../apps/kinelab-motion/src/biomechanics/angle-calculations.mjs';
import { computeFrameAngles } from '../../../apps/kinelab-motion/src/biomechanics/frame-angles.mjs';
import { ViewOrientationEstimator } from '../../../apps/kinelab-motion/src/biomechanics/view-orientation.mjs';
import { SENSITIVITY_PRESETS } from '../../../apps/kinelab-motion/src/exercises/exercise-base.mjs';
import { advanceSquat, createSquatState, hipAnkleSpan, SquatExercise, updateDepthRatio } from '../../../apps/kinelab-motion/src/exercises/squat-exercise.mjs';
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
const { minPhaseDurationMs, requiredHoldFrames } = SENSITIVITY_PRESETS.normal;

function readStockRow(raw, timeMs) {
  const row = readExactRecord(raw, ['sourceFrameId', 'timeMs', ...OUTPUT_FIELDS]);
  const angles = readExactRecord(row?.angles, ANGLE_KEYS);
  if (!row || row.timeMs !== timeMs || !TRACKING.has(row.tracking) ||
      !Number.isSafeInteger(row.reps) || row.reps < 0 || typeof row.phase !== 'string' || typeof row.status !== 'string' ||
      !angles || !Object.values(angles).every(value => value === null ||
        (Number.isFinite(value) && value >= 0 && value <= 180))) return null;
  return { ...row, angles };
}

export function replayStockState(previous, cue, row, timeMs) {
  if ((row?.tracking ?? cue.tracking) === 'lost') return advanceSquat(previous, null, timeMs);
  // Only measurement availability can change the reference inputs. Numeric angle drift is
  // compared across arms, not used to turn a reference status prediction into unknown coverage.
  let knee = cue.selectedKnee;
  if (row?.angles.leftKnee === null) knee = row.angles.rightKnee === null ? null : cue.rightKnee;
  else if (row?.angles.rightKnee === null) knee = cue.leftKnee;
function agreesWithMeasurement(row, cue) {
  // Availability and tracking are fixture facts. In-range numeric drift is still pairwise evidence.
  return row.tracking === cue.tracking && ANGLE_KEYS.every((key, i) => (row.angles[key] !== null) === cue.available[i]);
}

function replayStockState(previous, cue, timeMs) {
  if (cue.tracking === 'lost') return advanceSquat(previous, null, timeMs);
  const depth = updateDepthRatio(previous, cue.span, timeMs, undefined, { frozen: previous.phase !== 'ready' });
  return {
    ...advanceSquat(previous, cue.selectedKnee, timeMs, {
      minDurationMs: minPhaseDurationMs, holdFrames: requiredHoldFrames, depthRatio: depth.depthRatio,
    }),
    ...depth,
  };
}

function coverageOf(row) {
  if (row.tracking === 'lost') return 'lost';
  return Object.values(row.angles).some(Number.isFinite) ? 'usable' : 'unusable';
}

function inspectArm(rows, cues) {
  const coverage = { usable: 0, lost: 0, unusable: 0, unknown: 0 };
  const invalidList = !Array.isArray(rows) || rows.length > 2 * EXPECTED_FRAMES;
  const issues = { missing: [], duplicate: [], invalid: [], unexpectedRows: 0, invalidList };
  const seen = new Map();
  const duplicate = new Set();
  const paired = new Map();
  for (const raw of invalidList ? [] : rows) {
    const id = Object.getOwnPropertyDescriptor(raw ?? {}, 'sourceFrameId')?.value;
    if (!sourceTimes.has(id)) issues.unexpectedRows++;
    else if (seen.has(id)) duplicate.add(id);
    else seen.set(id, raw);
  }
  let reference = createSquatState();
  let previous = null;
  for (const [id, timeMs] of sourceTimes) {
    const repeated = duplicate.has(id);
    const present = seen.has(id);
    const row = present && !repeated ? readStockRow(seen.get(id), timeMs) : null;
    const cue = cues.get(id);
    // A structurally valid row may still disagree with the independent fixture.
    // Keep it joinable for one-sided parity diagnostics, but never qualify
    // matched tracking or knee-availability drift as a comparable receipt.
    if (row && (row.tracking !== cue.tracking ||
        (row.angles.leftKnee === null) !== (cue.leftKnee === null) ||
        (row.angles.rightKnee === null) !== (cue.rightKnee === null))) {
      (issues.measurementDrift ??= []).push(id);
    }
    const next = row && replayStockState(reference, cue, row, timeMs);
    if (repeated) issues.duplicate.push(id);
    else if (!present) issues.missing.push(id);
    else if (next && row.phase === next.phase && row.status === next.status && row.reps === next.reps &&
        (row.status !== 'completed' || (previous?.phase === 'down' && row.reps === previous.reps + 1))) {
      known.set(id, row);
    // Independently advance even through a gap, but never credit a completion through it.
    reference = replayStockState(reference, cue, timeMs);
    const measurementConflict = row !== null && !agreesWithMeasurement(row, cue);
    const verified = row !== null && !measurementConflict && row.phase === reference.phase &&
      row.status === reference.status && row.reps === reference.reps &&
      (row.status !== 'completed' || (previous?.phase === 'down' && row.reps === previous.reps + 1));
    if (row) paired.set(id, { row, measurementConflict, verified });
    if (verified) {
      coverage[coverageOf(row)]++;
      previous = row;
      continue;
    }
    if (repeated) issues.duplicate.push(id);
    else if (!present) issues.missing.push(id);
    else issues.invalid.push(id);
    coverage.unknown++;
    previous = null;
  }
  return { coverage, issues, paired };
}

/** Compare only outputs for the fixed clip above; this is not a runtime timing comparator. */
export function compareStockOutputs(offRows, onRows) {
  const cues = stockCues();
  const off = inspectArm(offRows, cues);
  const on = inspectArm(onRows, cues);
  const mismatches = [];
  let commonFrames = 0;
  let commonUsableFrames = 0;
  let matchedRepCompletions = 0;
  for (const [sourceFrameId, before] of off.paired) {
    const after = on.paired.get(sourceFrameId);
    if (!after) continue;
    const verified = before.verified && after.verified;
    // Compare reported fields on a measurement conflict without granting trusted coverage or reps.
    if (!verified && !before.measurementConflict && !after.measurementConflict) continue;
    if (verified) {
      commonFrames++;
      if (coverageOf(before.row) === 'usable' && coverageOf(after.row) === 'usable') commonUsableFrames++;
    }
    const fields = OUTPUT_FIELDS.filter(key => !isDeepStrictEqual(before.row[key], after.row[key]));
    if (fields.length) mismatches.push({ sourceFrameId, fields });
    else if (verified && before.row.status === 'completed') matchedRepCompletions++;
  }
  const incomplete = [off, on].some(({ coverage, issues }) =>
    coverage.unknown || issues.unexpectedRows || issues.measurementDrift?.length);
  // With full parity these are exactly the completions in each arm, not just a minimum.
  const status = mismatches.length ? 'mismatch'
    : incomplete || !commonUsableFrames || matchedRepCompletions !== CLIP.reps ? 'insufficient' : 'comparable';
  return {
    status, expectedFrames: EXPECTED_FRAMES, commonFrames, commonUsableFrames, matchedRepCompletions, mismatches,
    coverage: { off: off.coverage, on: on.coverage }, issues: { off: off.issues, on: on.issues },
  };
}

function* measureSource(source) {
  const { confidenceThreshold: threshold, smoothing: preset, angleDimension: mode } = DEFAULT_SETTINGS.tracking;
  const imageFilter = new PoseFilter({ preset });
  const worldFilter = new WorldPoseFilter({ preset });
  const boneFilter = new KinematicBoneFilter();
  const viewEstimator = new ViewOrientationEstimator();
  imageFilter.setVisibilityThreshold(threshold);
  worldFilter.setVisibilityThreshold(threshold);
  for (const { sourceFrameId, timeMs, width, height, landmarks: image, worldLandmarks: world } of source) {
    const landmarks = imageFilter.filter(image, timeMs);
    const worldLandmarks = world ? boneFilter.filter(worldFilter.filter(world, timeMs), timeMs) : null;
    if (!world) worldFilter.reset();
    const view = viewEstimator.update(worldLandmarks, timeMs);
    const tracking = trackingStatus(landmarks, threshold, 'squat');
    const { angles } = computeFrameAngles({ landmarks, worldLandmarks, width, height, threshold, mode, view, includeSources: false });
    yield { sourceFrameId, timeMs, width, height, landmarks, worldLandmarks, tracking, angles };
  }
}

let referenceCues;
function stockCues(source) {
  if (referenceCues) return referenceCues;
  const cues = new Map();
  // A separate fixture pass captures only input cues. It never invokes the exercise
  // update wrapper, admits optional work, or derives reference state from a receipt.
  for (const { sourceFrameId: id, landmarks, tracking, angles } of measureSource(structuredClone(source ?? createSource()))) {
    const absent = ABSENT_POSE_IDS.has(id);
    cues.set(id, {
      tracking: absent ? 'lost' : tracking,
      available: ANGLE_KEYS.map(key => !absent && Number.isFinite(angles[key])),
      selectedKnee: selectBilateralAngle(angles, landmarks, 'Knee'),
      span: hipAnkleSpan(landmarks),
    });
  }
  referenceCues = cues;
  return cues;
}

async function runArm(source, enabled) {
  const exercise = new SquatExercise();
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
    for (const { sourceFrameId, timeMs, width, height, landmarks, worldLandmarks, tracking, angles } of measureSource(source)) {
      nowMs = timeMs;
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

function createSource() {
  const { frames } = generateSquatSequence(CLIP);
  if (frames.length !== EXPECTED_FRAMES) throw new Error('Synthetic clip no longer matches its pinned frame count');
  return frames.map(({ truth, ...frame }, index) => {
    const id = sourceFrameId(index);
    return {
      ...frame, sourceFrameId: id,
      // Preserve two explicit pose-loss attempts in the preroll, before the first squat.
      ...(ABSENT_POSE_IDS.has(id) ? { landmarks: null, worldLandmarks: null } : {}),
    };
  });
}

export async function runStockOutputWitness() {
  const source = createSource();
  stockCues(source);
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
