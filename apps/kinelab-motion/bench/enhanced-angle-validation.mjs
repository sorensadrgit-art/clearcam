/**
 * Reproducible post-estimator angle-guard experiment with known synthetic truth.
 *
 * Compares the unchanged computeFrameAngles output with the same output passed
 * through JointAngleStabilizer. The guard rejects observations; it does not
 * improve the numerical value of an accepted angle. Availability, common-frame
 * error and false rejection are reported next to error so removing bad samples
 * cannot be mistaken for a more accurate estimator.
 *
 * No camera, MediaPipe inference, real people or clinical validation is involved.
 * Run: node bench/enhanced-angle-validation.mjs [--json]
 */
import { pathToFileURL } from 'node:url';
import { computeFrameAngles } from '../src/biomechanics/frame-angles.mjs';
import { JointAngleStabilizer } from '../src/precision/joint-angle-stabilizer.mjs';

const FRAME_MS = 1000 / 30;
const round = value => Number.isFinite(value) ? Math.round(value * 1e4) / 1e4 : null;

/** Exact pixel-space elbow geometry, represented as normalized image landmarks. */
export function elbowGeometry(angleDeg, width = 1280, height = 720) {
  const landmarks = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 0.98, presence: 0.98 }));
  const radius = Math.min(width, height) * 0.16;
  const x = width * 0.45, y = height * 0.35;
  landmarks[12] = { ...landmarks[12], x: (x + radius) / width, y: y / height };
  landmarks[14] = { ...landmarks[14], x: x / width, y: y / height };
  landmarks[16] = { ...landmarks[16], x: (x + radius * Math.cos(angleDeg * Math.PI / 180)) / width,
    y: (y + radius * Math.sin(angleDeg * Math.PI / 180)) / height };
  return landmarks;
}

export function generateAngleScenario(name) {
  const fixed = name.startsWith('stationary');
  const ramp = name === 'clean_slow_ramp';
  const frames = fixed ? 300 : 360;
  return Array.from({ length: frames }, (_, i) => {
    const timeMs = i * FRAME_MS, t = timeMs / 1000;
    const truth = fixed ? 120 : ramp ? 155 - 120 * (1 - Math.abs((t % 8) / 4 - 1)) : 95 + 60 * Math.cos(2 * Math.PI * t / 6);
    const noisy = name.includes('jitter') || name.includes('spikes');
    const noise = noisy ? 1.3 * Math.sin(i * 2.399) + 0.65 * Math.sin(i * 0.317) : 0;
    const spike = name.includes('spikes') && i % 60 === 30;
    const observed = spike ? (truth > 95 ? truth - 90 : truth + 80) : truth + noise;
    const width = 1280, height = 720;
    const landmarks = elbowGeometry(observed, width, height);
    const occluded = name === 'brief_dropout' && i >= 70 && i <= 75;
    const outside = name === 'brief_dropout' && i >= 105 && i <= 108;
    if (occluded) landmarks[16].visibility = 0.1;
    if (outside) landmarks[16].x = 1.1;
    return { timeMs, truth, landmarks, width, height, spike, unavailable: occluded || outside };
  });
}

function estimateLag(values, frames) {
  if (frames.every(f => f.truth === frames[0].truth)) return null;
  let best = Infinity, lag = 0;
  for (let shift = -8; shift <= 8; shift++) {
    let squared = 0, count = 0;
    for (let i = 8; i < frames.length - 8; i++) {
      if (!Number.isFinite(values[i])) continue;
      squared += (values[i] - frames[i - shift].truth) ** 2;
      count++;
    }
    if (count && squared / count < best) { best = squared / count; lag = shift * FRAME_MS; }
  }
  return round(lag);
}

function metrics(values, frames) {
  const errors = values.flatMap((value, i) => Number.isFinite(value) ? [value - frames[i].truth] : []);
  const observed = values.filter(Number.isFinite);
  const mean = errors.length ? errors.reduce((s, e) => s + e, 0) / errors.length : NaN;
  const stationary = frames.every(f => f.truth === frames[0].truth);
  const truth = frames.map(f => f.truth);
  return {
    totalFrames: frames.length, observedFrames: observed.length, missingFrames: frames.length - observed.length,
    availability: round(observed.length / frames.length),
    rmseDeg: round(Math.sqrt(errors.reduce((s, e) => s + e * e, 0) / errors.length)),
    maeDeg: round(errors.reduce((s, e) => s + Math.abs(e), 0) / errors.length),
    staticJitterSdDeg: stationary ? round(Math.sqrt(errors.reduce((s, e) => s + (e - mean) ** 2, 0) / errors.length)) : null,
    estimatedLagMs: estimateLag(values, frames),
    observedRomDeg: observed.length ? round(Math.max(...observed) - Math.min(...observed)) : null,
    truthRomDeg: round(Math.max(...truth) - Math.min(...truth)),
  };
}

export function runEnhancedAngleValidation() {
  const scenarios = ['clean_slow_ramp', 'clean_slow_sine', 'stationary_jitter',
    'stationary_with_spikes', 'slow_sine_with_spikes', 'brief_dropout'];
  const cases = {};
  for (const name of scenarios) {
    const frames = generateAngleScenario(name), guard = new JointAngleStabilizer();
    const before = [], after = [];
    let rejectedSpikes = 0, cleanFalseRejections = 0, expectedSpikes = 0;
    const reasons = {};
    for (const frame of frames) {
      const computed = computeFrameAngles({ ...frame, worldLandmarks: null, mode: '2d', threshold: 0.55 });
      const input = { rightElbow: computed.angles.rightElbow };
      const result = guard.update({ angles: input, landmarks: frame.landmarks, timeMs: frame.timeMs, sources: computed.sources });
      before.push(input.rightElbow); after.push(result.angles.rightElbow);
      if (frame.spike) expectedSpikes++;
      const missing = !Number.isFinite(result.angles.rightElbow);
      if (frame.spike && missing) rejectedSpikes++;
      if (!frame.spike && !frame.unavailable && missing) cleanFalseRejections++;
      if (missing) {
        const reason = result.reasons.rightElbow ?? 'missing';
        reasons[reason] = (reasons[reason] ?? 0) + 1;
      }
    }
    const commonBefore = before.map((v, i) => Number.isFinite(after[i]) ? v : null);
    cases[name] = {
      before: metrics(before, frames), after: metrics(after, frames),
      baselineRmseOnEnhancedAcceptedFramesDeg: metrics(commonBefore, frames).rmseDeg,
      expectedSpikes, rejectedSpikes, cleanFalseRejections, reasons,
    };
  }
  return {
    scope: 'Synthetic post-estimator observation rejection, not MediaPipe/camera or clinical accuracy.',
    comparison: 'Unchanged computeFrameAngles output versus the same values with the per-joint guard. Accepted angles are numerically unchanged.',
    frameRate: 30, cases,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = runEnhancedAngleValidation();
  if (process.argv.includes('--json')) console.log(JSON.stringify(result, null, 2));
  else {
    console.log(result.scope);
    for (const [name, r] of Object.entries(result.cases)) {
      console.log(`${name}: RMSE ${r.before.rmseDeg} -> ${r.after.rmseDeg} deg; availability ${r.before.availability} -> ${r.after.availability}; lag ${r.after.estimatedLagMs ?? 'n/a'} ms; spikes ${r.rejectedSpikes}/${r.expectedSpikes}; clean false rejects ${r.cleanFalseRejections}`);
    }
  }
}
