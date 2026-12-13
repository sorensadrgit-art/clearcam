/**
 * Precision validation suite (separate from the frozen accuracy-bench.mjs, which is unchanged).
 *
 * Runs synthetic squats with known ground-truth joint angles through the live angle pipeline
 * under degraded capture conditions, and compares landmark filters with and without the
 * measurement gate. Reports, per condition x pipeline x joint: MAE, RMSE, static jitter,
 * measurement availability, rejected-frame rate, repetition-count error and tracking
 * recovery time.
 *
 * What this is and is not:
 *  - Conditions are MODELS of how capture problems show up in landmarks (noise, lower
 *    confidence, dropouts, swaps, jumps). They are not rendered images and MediaPipe is not
 *    run here, so this measures the pipeline after the pose model, not the pose model.
 *  - Errors are always reported over ALL frames with a measurement as well as over the frames
 *    the gate accepted, next to the availability, so rejected frames cannot hide error.
 *  - The only movement with a ground-truth generator is the squat (knee and hip).
 *
 * Usage: node bench/precision-validation.mjs [--json] [--latency]
 */
import { pathToFileURL } from 'node:url';
import { generateSquatSequence, mulberry32 } from './synthetic-pose.mjs';
import { PoseFilter } from '../src/filters/pose-filter.mjs';
import { KinematicBoneFilter } from '../src/filters/kinematic-filter.mjs';
import { WorldPoseFilter } from '../src/filters/world-pose-filter.mjs';
import { selectBilateralAngle } from '../src/biomechanics/angle-calculations.mjs';
import { ViewOrientationEstimator } from '../src/biomechanics/view-orientation.mjs';
import { computeFrameAngles } from '../src/biomechanics/frame-angles.mjs';
import { SquatExercise } from '../src/exercises/squat-exercise.mjs';
import { ConfidencePoseFilter } from './confidence-filter.mjs';
import { LandmarkValidator } from '../src/precision/landmark-validity.mjs';
import { MeasurementGate } from '../src/precision/measurement-gate.mjs';
import { resolvePrecisionProfile } from '../src/precision/precision-modes.mjs';

const LEFT = [11, 13, 15, 23, 25, 27, 29, 31];
const RIGHT = [12, 14, 16, 24, 26, 28, 30, 32];
const LIMBS = [...LEFT, ...RIGHT];
const PAIRS = LEFT.map((l, k) => [l, RIGHT[k]]);

function gaussian(rand) {
  return Math.sqrt(-2 * Math.log(Math.max(1e-12, rand()))) * Math.cos(2 * Math.PI * rand());
}

/**
 * Degrades a sequence in place-free fashion (frames are copied).
 * @param {Object} o
 * @param {number} [o.noise=0] extra image noise, normalized units (0.0028 ~ 2 px at 720p)
 * @param {number} [o.depthNoise=0] extra world-z noise, metres
 * @param {number|null} [o.confidence=null] mean landmark confidence (null keeps the generator's)
 * @param {number} [o.confidenceSpread=0]
 * @param {boolean} [o.confidenceTracksNoise=false] noisier samples report lower confidence
 * @param {number[]} [o.only=LIMBS] landmarks the degradation applies to
 * @param {number} [o.dropout=0] per-landmark per-frame probability of a low-visibility dropout
 * @param {Array<[number, number]>} [o.occlude=[]] [landmark, everyMs] hidden for 300 ms windows
 * @param {number} [o.swapEveryMs=0] swap left/right for two frames at this interval
 * @param {number} [o.jumpEveryMs=0] teleport the near ankle for one frame at this interval
 * @param {[number, number]|null} [o.lost=null] [fromMs, toMs] with no pose at all
 */
export function degrade(seq, o = {}, seed = 99) {
  const {
    noise = 0, depthNoise = 0, confidence = null, confidenceSpread = 0, confidenceTracksNoise = false,
    only = LIMBS, dropout = 0, occlude = [], swapEveryMs = 0, jumpEveryMs = 0, lost = null,
  } = o;
  const rand = mulberry32(seed);
  const targets = new Set(only);
  const nearAnkle = seq.nearSide === 'left' ? 27 : 28;
  let nextSwap = swapEveryMs || Infinity, swapLeft = 0;
  let nextJump = jumpEveryMs || Infinity;
  const frames = seq.frames.map((f) => {
    if (lost && f.timeMs >= lost[0] && f.timeMs < lost[1]) return { ...f, landmarks: null, worldLandmarks: null };
    const landmarks = f.landmarks.map(p => ({ ...p }));
    const worldLandmarks = f.worldLandmarks.map(p => ({ ...p }));
    for (const i of targets) {
      const gx = gaussian(rand), gy = gaussian(rand);
      landmarks[i].x += noise * gx;
      landmarks[i].y += noise * gy;
      worldLandmarks[i].z += depthNoise * gaussian(rand);
      if (confidence !== null) {
        // With confidenceTracksNoise the model "knows" when a sample is poor (the favourable
        // case for confidence-aware filtering); without it confidence is uninformative.
        const penalty = confidenceTracksNoise ? 0.12 * (Math.hypot(gx, gy) - 1.25) : 0;
        const c = Math.max(0.05, Math.min(0.99, confidence + confidenceSpread * gaussian(rand) - penalty));
        landmarks[i].visibility = Math.min(landmarks[i].visibility, c);
        worldLandmarks[i].visibility = Math.min(worldLandmarks[i].visibility, c);
      }
      if (dropout && rand() < dropout) { landmarks[i].visibility = 0.2; worldLandmarks[i].visibility = 0.2; }
    }
    for (const [i, everyMs] of occlude) {
      if (f.timeMs % everyMs < 300) { landmarks[i].visibility = 0.15; worldLandmarks[i].visibility = 0.15; }
    }
    if (f.timeMs >= nextSwap) { swapLeft = 2; nextSwap += swapEveryMs; }
    if (swapLeft > 0) {
      swapLeft--;
      for (const arr of [landmarks, worldLandmarks]) for (const [l, r] of PAIRS) [arr[l], arr[r]] = [arr[r], arr[l]];
    }
    if (f.timeMs >= nextJump) {
      nextJump += jumpEveryMs;
      landmarks[nearAnkle].y -= 0.18;
      landmarks[nearAnkle].x += 0.05;
    }
    return { ...f, landmarks, worldLandmarks };
  });
  return { ...seq, frames };
}

export const CONDITIONS = Object.freeze({
  // Lighting, modelled as landmark noise plus lower, noise-related confidence.
  'light: bright': { yawDeg: 0, degrade: {} },
  'light: indoor': { yawDeg: 0, degrade: { noise: 0.002, confidence: 0.88, confidenceSpread: 0.04, confidenceTracksNoise: true } },
  'light: dim': { yawDeg: 0, degrade: { noise: 0.007, depthNoise: 0.03, confidence: 0.72, confidenceSpread: 0.08, confidenceTracksNoise: true, dropout: 0.03 } },
  'light: backlit': { yawDeg: 0, degrade: { noise: 0.006, depthNoise: 0.03, confidence: 0.66, confidenceSpread: 0.1, confidenceTracksNoise: true, dropout: 0.08 } },
  'light: uneven shadow': { yawDeg: 0, degrade: { noise: 0.008, confidence: 0.68, confidenceSpread: 0.08, confidenceTracksNoise: true, only: LEFT } },
  'light: dim, confidence uninformative': { yawDeg: 0, degrade: { noise: 0.007, depthNoise: 0.03, confidence: 0.72, confidenceSpread: 0.08, dropout: 0.03 } },
  // Camera angle relative to side-on.
  'angle: 30°': { yawDeg: 30, degrade: {} },
  'angle: 45°': { yawDeg: 45, degrade: {} },
  'angle: 60°': { yawDeg: 60, degrade: {} },
  'angle: frontal': { yawDeg: 90, degrade: {} },
  // Distance: a far subject has proportionally larger pixel noise.
  // Added to the generator's own noise of the same size, so the total is about 1.4 times it.
  'distance: far (1.4x noise)': { yawDeg: 0, degrade: { noise: 0.0028 } },
  // Movement speed.
  'speed: slow (4 s/rep)': { yawDeg: 0, sequence: { cycleMs: 4000 }, degrade: {} },
  'speed: fast (1.2 s/rep)': { yawDeg: 0, sequence: { cycleMs: 1200 }, degrade: {} },
  // Tracking failures.
  'occlusion: near ankle hidden periodically': { yawDeg: 0, degrade: { occlude: [[27, 1700]] } },
  'failure: left/right swaps': { yawDeg: 90, degrade: { swapEveryMs: 2900 } },
  'failure: ankle jumps': { yawDeg: 0, degrade: { jumpEveryMs: 1300 } },
  'failure: subject lost 600 ms': { yawDeg: 0, degrade: { lost: [6000, 6600] } },
});

export const PIPELINES = Object.freeze({
  'existing One Euro (baseline)': { filter: () => new PoseFilter(), gate: false },
  'existing One Euro + gate': { filter: () => new PoseFilter(), gate: true },
  'confidence One Euro + gate': { filter: () => new ConfidencePoseFilter({ kind: 'oneEuro' }), gate: true },
  'confidence Kalman + gate': { filter: () => new ConfidencePoseFilter({ kind: 'kalman' }), gate: true },
});

const JOINT_KEYS = Object.freeze({ knee: 'Knee', hip: 'Hip' });

function stats(errs) {
  if (!errs.length) return { mae: null, rmse: null };
  return {
    mae: errs.reduce((s, e) => s + Math.abs(e), 0) / errs.length,
    rmse: Math.sqrt(errs.reduce((s, e) => s + e * e, 0) / errs.length),
  };
}

/** One sequence through one pipeline. Mirrors the live processFrame order. */
export function runPipeline(seq, pipeline, { mode = 'adaptive', timing = null } = {}) {
  const profile = resolvePrecisionProfile(mode);
  const pf = pipeline.filter();
  const wf = new WorldPoseFilter();
  const bone = new KinematicBoneFilter();
  const view = new ViewOrientationEstimator();
  const validator = new LandmarkValidator();
  const gate = new MeasurementGate(profile);
  const squat = new SquatExercise();
  let state = squat.createState();
  const acc = Object.fromEntries(Object.keys(JOINT_KEYS).map(j => [j, { all: [], accepted: [], still: [], prev: null }]));
  let recoveries = [];

  for (const f of seq.frames) {
    const t0 = timing ? performance.now() : 0;
    // Validity is judged on raw observations; filtering comes after and never feeds back.
    const validity = validator.update(f.landmarks, f.timeMs, 0.55, f.width / f.height);
    if (Number.isFinite(validity.recoveredAfterMs)) recoveries.push(validity.recoveredAfterMs);
    const lm = pf.filter(f.landmarks, f.timeMs);
    let world = f.worldLandmarks;
    if (world) world = bone.filter(wf.filter(world, f.timeMs), f.timeMs); else wf.reset();
    const v = view.update(world, f.timeMs);
    const { angles } = computeFrameAngles({ landmarks: lm, worldLandmarks: world, width: f.width, height: f.height, mode: 'auto', view: v, includeSources: false });
    const knee = lm ? selectBilateralAngle(angles, lm, 'Knee') : null;
    const verdict = gate.evaluate({ validity, timeMs: f.timeMs, measurementAvailable: Number.isFinite(knee) });
    if (timing) timing.push(performance.now() - t0);

    const usable = !pipeline.gate || verdict.usable;
    for (const [joint, key] of Object.entries(JOINT_KEYS)) {
      const a = acc[joint];
      const est = lm ? selectBilateralAngle(angles, lm, key) : null;
      const truth = f.truth[`${seq.nearSide}${key}`];
      if (!Number.isFinite(est)) { a.prev = null; continue; }
      a.all.push(est - truth);
      if (usable) a.accepted.push(est - truth);
      // Standing jitter, defined exactly as in the frozen benchmark (truth within 1° of
      // straight) so the two suites' figures stay comparable; the frames entering and leaving
      // a repetition are included and carry under 1° of real motion.
      if (a.prev !== null && f.truth.leftKnee > 179) a.still.push(est - a.prev);
      a.prev = est;
    }

    // Same dispatch as the app: a brief failure is skipped; one that outlasts the hold goes to
    // the exercise as it would without the gate; only a missing person is tracking loss.
    if (!pipeline.gate || verdict.usable || (verdict.sustained && !verdict.lost)) {
      state = squat.update(state, { angles: { leftKnee: knee, rightKnee: knee }, landmarks: lm, timestampMs: f.timeMs, trackingQuality: lm ? 'good' : 'lost' });
    } else if (verdict.lost) {
      state = squat.update(state, { angles: { leftKnee: null, rightKnee: null }, landmarks: null, timestampMs: f.timeMs, trackingQuality: 'lost' });
    } // a brief rejected frame is skipped: it neither counts nor ends the repetition
  }

  const summary = gate.summary();
  const joints = {};
  for (const [joint, a] of Object.entries(acc)) {
    const all = stats(a.all), accepted = stats(a.accepted);
    joints[joint] = {
      maeAllFrames: all.mae, rmseAllFrames: all.rmse,
      maeAccepted: accepted.mae, rmseAccepted: accepted.rmse,
      jitter: a.still.length ? Math.sqrt(a.still.reduce((s, d) => s + d * d, 0) / a.still.length) : null,
      // Share of ALL frames that produced a measurement that was used.
      availability: (pipeline.gate ? a.accepted.length : a.all.length) / seq.frames.length,
    };
  }
  return {
    joints,
    rejectedRate: pipeline.gate ? summary.rejectedRate : 0,
    rejectReasons: pipeline.gate ? summary.reasons : {},
    repError: Math.abs(state.reps - seq.reps),
    recoveryMs: recoveries.length ? Math.max(...recoveries) : null,
  };
}

const avg = (xs) => {
  const f = xs.filter(Number.isFinite);
  return f.length ? f.reduce((s, v) => s + v, 0) / f.length : null;
};

/**
 * `mode` selects the gate thresholds only. The suite degrades landmarks, not images, so the
 * Low Light image-quality rule (which needs an image assessment) is never exercised here; it
 * is covered by tests/precision-measurement.test.mjs.
 */
export function runSuite({ seeds = [1, 2, 3, 4, 5], conditions = CONDITIONS, pipelines = PIPELINES, mode = 'adaptive' } = {}) {
  const out = {};
  for (const [cName, c] of Object.entries(conditions)) {
    out[cName] = {};
    for (const [pName, p] of Object.entries(pipelines)) {
      const runs = seeds.map(seed => runPipeline(
        degrade(generateSquatSequence({ yawDeg: c.yawDeg, seed, ...c.sequence }), c.degrade, seed + 1000), p, { mode }));
      const joints = {};
      for (const joint of Object.keys(JOINT_KEYS)) {
        joints[joint] = Object.fromEntries(Object.keys(runs[0].joints[joint]).map(k => [k, avg(runs.map(r => r.joints[joint][k]))]));
      }
      const reasons = {};
      for (const r of runs) for (const [k, n] of Object.entries(r.rejectReasons)) reasons[k] = (reasons[k] ?? 0) + n;
      out[cName][pName] = {
        joints,
        rejectedRate: avg(runs.map(r => r.rejectedRate)),
        rejectReasons: reasons,
        repErrorTotal: runs.reduce((s, r) => s + r.repError, 0),
        repsExpected: runs.length * (c.sequence?.reps ?? 6), // the generator's default is 6
        recoveryMs: avg(runs.map(r => r.recoveryMs)),
      };
    }
  }
  return out;
}

/** Per-frame cost of the JavaScript pipeline after the pose model (not inference latency). */
export function measureLatency(frames = 3) {
  const out = {};
  for (const [name, p] of Object.entries(PIPELINES)) {
    const timing = [];
    for (let i = 0; i < frames; i++) runPipeline(generateSquatSequence({ seed: i + 1 }), p, { timing });
    timing.sort((a, b) => a - b);
    out[name] = { p50Ms: timing[timing.length >> 1], p95Ms: timing[Math.floor(timing.length * 0.95)] };
  }
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const res = runSuite();
  // No process.exit(): it can cut off output that is still being written to a pipe.
  if (process.argv.includes('--json')) console.log(JSON.stringify(res, null, 1));
  else printReport(res);
}

function printReport(res) {
  const f = (v, d = 1) => (Number.isFinite(v) ? v.toFixed(d) : '—');
  for (const joint of Object.keys(JOINT_KEYS)) {
    console.log(`\n== ${joint}: MAE all frames / MAE accepted / RMSE all / jitter / availability % / rejected % / rep errors ==`);
    for (const [cName, byP] of Object.entries(res)) {
      console.log(cName);
      for (const [pName, r] of Object.entries(byP)) {
        const j = r.joints[joint];
        console.log(`  ${pName.padEnd(30)} ${f(j.maeAllFrames).padStart(5)} / ${f(j.maeAccepted).padStart(5)} / ${f(j.rmseAllFrames).padStart(5)} / ${f(j.jitter, 2).padStart(5)} / ${f(j.availability * 100).padStart(5)} / ${f(r.rejectedRate * 100).padStart(5)} / ${r.repErrorTotal}/${r.repsExpected}${r.recoveryMs !== null ? ` · recovery ${f(r.recoveryMs, 0)} ms` : ''}`);
      }
    }
  }
  if (process.argv.includes('--latency')) {
    console.log('\n== JS pipeline cost per frame (ms, this machine; excludes pose inference) ==');
    for (const [name, t] of Object.entries(measureLatency())) console.log(`  ${name.padEnd(30)} p50 ${t.p50Ms.toFixed(3)} · p95 ${t.p95Ms.toFixed(3)}`);
  }
}
