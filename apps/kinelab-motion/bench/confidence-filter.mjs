/**
 * Confidence-aware landmark filters with the same interface and output shape as PoseFilter.
 *
 *  - 'oneEuro': the existing One Euro filter, with its minimum cutoff lowered for samples the
 *    model is unsure about (they are smoothed harder).
 *  - 'kalman':  constant-velocity Kalman filter per axis whose measurement noise grows as
 *    confidence falls.
 *
 * Input landmarks are never modified: raw observations stay available to the caller next to
 * the filtered output. Which filter the app uses is decided by bench/precision-validation.mjs.
 */
import { OneEuroPoint2D } from '../src/filters/one-euro-filter.mjs';
import { OutlierFilter } from '../src/filters/outlier-filter.mjs';
import { SMOOTHING_PRESETS } from '../src/filters/pose-filter.mjs';

const KINDS = ['oneEuro', 'kalman'];
const MIN_WEIGHT = 0.35;
const GAP_MS = 400;

/** 0..1 trust in a sample: MIN_WEIGHT at the visibility threshold, 1 at full confidence. */
function trust(conf, threshold) {
  // At a threshold of 1 only full confidence passes, and that is full trust.
  const c = threshold >= 1 ? 1 : Math.max(0, Math.min(1, (conf - threshold) / (1 - threshold)));
  return MIN_WEIGHT + (1 - MIN_WEIGHT) * c;
}

class KalmanAxis {
  constructor(sigmaAccel, sigmaMeas) {
    this.q = sigmaAccel * sigmaAccel;
    this.r0 = sigmaMeas * sigmaMeas;
    this.t = null;
  }

  filter(z, timeMs, weight) {
    if (this.t === null) {
      this.p = z; this.v = 0;
      this.P = [this.r0, 0, 0, 1];
      this.t = timeMs;
      return z;
    }
    const dt = Math.max(1e-4, (timeMs - this.t) / 1000);
    this.t = timeMs;
    // Predict (constant velocity, white-acceleration process noise).
    this.p += this.v * dt;
    const [a, b, c, d] = this.P;
    const dt2 = dt * dt;
    let p00 = a + dt * (b + c) + dt2 * d + this.q * dt2 * dt2 / 4;
    let p01 = b + dt * d + this.q * dt2 * dt / 2;
    let p10 = c + dt * d + this.q * dt2 * dt / 2;
    let p11 = d + this.q * dt2;
    // Update: an unsure sample carries more measurement noise.
    const r = this.r0 / (weight * weight);
    const s = p00 + r;
    const k0 = p00 / s, k1 = p10 / s;
    const innovation = z - this.p;
    this.p += k0 * innovation;
    this.v += k1 * innovation;
    this.P = [(1 - k0) * p00, (1 - k0) * p01, p10 - k1 * p00, p11 - k1 * p01];
    return this.p;
  }
}

export class ConfidencePoseFilter {
  /**
   * @param {Object} [o]
   * @param {'oneEuro'|'kalman'} [o.kind='oneEuro']
   * @param {string} [o.preset='medium'] One Euro preset (SMOOTHING_PRESETS)
   * @param {number} [o.minVisibility=0.55]
   * @param {number} [o.maxSpeed=4.5] outlier speed limit, normalized units per second
   * @param {number} [o.sigmaAccel=1.5] Kalman process noise, normalized units/s²
   * @param {number} [o.sigmaMeas=0.003] Kalman measurement noise at full confidence (~2 px at 720p)
   */
  constructor({ kind = 'oneEuro', preset = 'medium', minVisibility = 0.55, maxSpeed = 4.5, sigmaAccel = 1.5, sigmaMeas = 0.003 } = {}) {
    if (!KINDS.includes(kind)) throw new RangeError(`Unknown filter kind: ${kind}`);
    this.kind = kind;
    this.preset = Object.hasOwn(SMOOTHING_PRESETS, preset) ? preset : 'medium';
    this.config = SMOOTHING_PRESETS[this.preset];
    this.minVisibility = minVisibility;
    this.sigmaAccel = sigmaAccel;
    this.sigmaMeas = sigmaMeas;
    this.outlierFilter = new OutlierFilter({ maxSpeed });
    this.state = new Map(); // index -> { filter, lastSeen }
  }

  setVisibilityThreshold(threshold) {
    if (Number.isFinite(threshold) && threshold >= 0 && threshold <= 1) this.minVisibility = threshold;
  }

  filter(rawLandmarks, timestampMs) {
    if (!Array.isArray(rawLandmarks) || rawLandmarks.length === 0) {
      this.reset();
      return null;
    }
    return rawLandmarks.map((raw, i) => {
      if (!raw || !Number.isFinite(raw.x) || !Number.isFinite(raw.y)) {
        this.#drop(i);
        return raw;
      }
      const vis = raw.visibility ?? 1;
      const pres = raw.presence ?? 1;
      const conf = Math.min(vis, pres);
      // A confidence that is not a number is no evidence the joint was seen.
      if (!Number.isFinite(conf) || conf < this.minVisibility) {
        this.#drop(i);
        return { ...raw, isFiltered: false, isReliable: false };
      }
      let s = this.state.get(i);
      if (s && timestampMs - s.lastSeen > GAP_MS) { this.#drop(i); s = undefined; }
      const { point, wasRejected } = this.outlierFilter.evaluate(i, raw, timestampMs);
      const target = point || raw;
      if (this.preset === 'off') { // same contract as PoseFilter: outlier check only, no smoothing
        return { ...target, isFiltered: false, isReliable: true, wasOutlier: wasRejected };
      }
      if (!s) {
        s = {
          filter: this.kind === 'kalman'
            ? { x: new KalmanAxis(this.sigmaAccel, this.sigmaMeas), y: new KalmanAxis(this.sigmaAccel, this.sigmaMeas) }
            : new OneEuroPoint2D(this.config),
        };
        this.state.set(i, s);
      }
      s.lastSeen = timestampMs;
      const w = trust(conf, this.minVisibility);
      let x, y;
      if (this.kind === 'kalman') {
        x = s.filter.x.filter(target.x, timestampMs, w);
        y = s.filter.y.filter(target.y, timestampMs, w);
      } else {
        s.filter.fx.minCutoff = s.filter.fy.minCutoff = this.config.minCutoff * w;
        ({ x, y } = s.filter.filter(target.x, target.y, timestampMs));
      }
      return {
        x, y,
        z: Number.isFinite(raw.z) ? raw.z : null, // unavailable depth stays unavailable
        visibility: vis, presence: pres, isFiltered: true, isReliable: true, wasOutlier: wasRejected,
      };
    });
  }

  #drop(i) {
    this.state.delete(i);
    this.outlierFilter.reset(i);
  }

  reset() {
    this.state.clear();
    this.outlierFilter.reset();
  }
}
