/**
 * Per-session coordinator for the precision modules: one object the app asks, each frame,
 * "is this frame a measurement?" and, for the UI, "how is tracking going and why?".
 * It owns no pixels and no DOM; the app supplies landmarks, timing and image-quality samples.
 */
import { resolvePrecisionProfile, PRECISION_MODES } from './precision-modes.mjs';
import { LandmarkValidator, CORE_LANDMARKS, UPPER_CORE_LANDMARKS } from './landmark-validity.mjs';
import { MeasurementGate, GATE_REASON_TEXT } from './measurement-gate.mjs';
import { EnhancementTrial } from './image-enhance.mjs';

const RECENT_FRAMES = 90; // ~3 s at 30 fps: long enough to be stable, short enough to follow a fix
const RETRIAL_LUMA_CHANGE = 30; // 0-255; lighting changed enough that the earlier trial no longer applies
// Jitter measured over a second or so of movement varies by about ±20% between windows on
// identical input, so the trial uses longer windows than its default and only treats a large
// increase as "more jitter". Confidence and valid-landmark counts are the primary evidence.
const TRIAL_OPTIONS = Object.freeze({ framesPerArm: 45, maxJitterIncrease: 0.3 });

const LEVEL_TEXT = Object.freeze({
  waiting: 'Waiting for a person',
  good: 'Measuring',
  limited: 'Measuring with gaps',
  unreliable: 'Not measuring reliably',
});

export class PrecisionEngine {
  constructor(mode = 'adaptive') {
    this.validator = new LandmarkValidator();
    this.gate = new MeasurementGate(resolvePrecisionProfile(mode));
    this.setMode(mode);
  }

  setMode(mode) {
    this.mode = Object.hasOwn(PRECISION_MODES, mode) ? mode : 'adaptive';
    this.profile = resolvePrecisionProfile(this.mode);
    this.gate.setProfile(this.profile);
    this.reset();
    return this.profile;
  }

  /** Which joints a frame is judged on: arms and trunk for upper-body movements, else trunk and legs. */
  setMovement({ upperBody = false, free = false } = {}) {
    // Free tracking has no movement to judge on: seated or waist-up framing is as valid as full body.
    this.validator.setCore(upperBody ? UPPER_CORE_LANDMARKS : CORE_LANDMARKS, free ? UPPER_CORE_LANDMARKS : null);
  }

  /** New camera session, or anything else that makes earlier frames incomparable. */
  reset() {
    this.validator.reset();
    this.gate.reset();
    this.validity = null;
    this.imageQuality = null;
    this.recent = [];
    this.lastReasons = [];
    this.lost = true;
    this.#resetTrial();
  }

  #resetTrial() {
    this.trial = null;
    this.trialLuma = null;
    this.history = [];
  }

  /** The model or camera changed: an enhancement comparison made before no longer applies. */
  restartEnhancementTrial() {
    this.#resetTrial();
  }

  noteImageQuality(quality) {
    this.imageQuality = quality ?? null;
    const luma = quality?.meanLuma;
    if (this.trial?.done && Number.isFinite(luma) && Number.isFinite(this.trialLuma) &&
        Math.abs(luma - this.trialLuma) > RETRIAL_LUMA_CHANGE) {
      this.#resetTrial(); // the light changed: what helped (or did not) before proves nothing now
    }
  }

  /** Enhancement to apply to the NEXT inference frame. Always 'none' outside Low Light mode. */
  get enhancementArm() {
    return this.profile.enhancement && this.trial ? this.trial.currentArm : 'none';
  }

  /** 'off' | 'waiting' | 'testing' | 'on' | 'not-helpful' */
  get enhancementState() {
    if (!this.profile.enhancement) return 'off';
    if (!this.trial) return 'waiting';
    if (!this.trial.done) return 'testing';
    return this.trial.decision.arm === 'none' ? 'not-helpful' : 'on';
  }

  /**
   * Stage 1, on the RAW model output before any smoothing.
   * @param {number} [latencyMs] inference time of this frame (enhancement included)
   */
  validate(raw, timeMs, threshold, aspect, latencyMs = null) {
    const armUsed = this.enhancementArm;
    const validity = this.validator.update(raw, timeMs, threshold, aspect);
    this.validity = validity;
    if (this.profile.enhancement) this.#feedTrial(raw, validity, latencyMs, armUsed);
    return validity;
  }

  #feedTrial(raw, validity, latencyMs, armUsed) {
    if (!this.trial) {
      // An empty room says nothing about tracking; start once someone is in view.
      // Gamma is chosen from the unprocessed frame's brightness, so wait for a sample of it.
      if (validity.subjectLost || !Number.isFinite(this.imageQuality?.meanLuma)) return;
      this.trial = new EnhancementTrial(TRIAL_OPTIONS);
      this.history = [];
      return; // this frame was taken unprocessed before the trial existed
    }
    if (this.trial.done) return;
    // Acceleration of the core joints: unlike frame-to-frame displacement it is not inflated
    // by steady movement, so arms measured during different parts of a rep stay comparable.
    let jitter = null;
    const pts = validity.subjectLost ? null : this.validator.core.map(i => (validity.landmarks[i]?.valid ? raw[i] : null));
    if (pts && this.history.length === 2) {
      let sum = 0, n = 0;
      for (let k = 0; k < pts.length; k++) {
        const a = this.history[0][k], b = this.history[1][k], c = pts[k];
        if (!a || !b || !c) continue;
        sum += Math.hypot(c.x - 2 * b.x + a.x, c.y - 2 * b.y + a.y);
        n++;
      }
      if (n) jitter = 1000 * sum / n;
    }
    this.history = pts ? [...this.history.slice(-1), pts.map(p => (p ? { x: p.x, y: p.y } : null))] : [];
    this.trial.record(validity.subjectLost ? null : {
      meanConfidence: validity.coreMeanConfidence, validFraction: validity.coreValidFraction, jitterPx: jitter, latencyMs,
    });
    if (this.trial.currentArm !== armUsed) this.history = []; // next arm: do not difference across arms
    if (this.trial.done) this.trialLuma = this.imageQuality?.meanLuma ?? null;
  }

  /**
   * Stage 2, once this frame's angles exist.
   * @returns {{ usable: boolean, reasons: string[], excludeFromCounts: boolean, lost: boolean }}
   */
  judge({ timeMs, measurementAvailable = true }) {
    const verdict = this.gate.evaluate({ validity: this.validity, imageQuality: this.imageQuality, timeMs, measurementAvailable });
    this.recent.push(verdict.usable);
    if (this.recent.length > RECENT_FRAMES) this.recent.shift();
    this.lastReasons = verdict.reasons;
    this.lost = verdict.reasons[0] === 'subject-lost';
    return verdict;
  }

  /**
   * Plain-language state for the quality panel. Levels are categories of how many recent
   * frames passed the checks; none of this is an accuracy figure.
   */
  status() {
    const rejected = this.recent.length ? this.recent.filter(u => !u).length / this.recent.length : 0;
    const level = this.lost || !this.recent.length ? 'waiting'
      : rejected < 0.05 ? 'good' : rejected < 0.3 ? 'limited' : 'unreliable';
    const summary = this.gate.summary();
    const top = Object.entries(summary.reasons).filter(([r]) => r !== 'subject-lost').sort((a, b) => b[1] - a[1])[0];
    return {
      mode: this.mode,
      modeLabel: this.profile.label,
      level,
      levelText: LEVEL_TEXT[level],
      // Why the current frame is held back, else the most frequent cause this session.
      reason: this.lastReasons.length ? GATE_REASON_TEXT[this.lastReasons[0]]
        : level !== 'good' && top ? GATE_REASON_TEXT[top[0]] : null,
      framesMeasured: summary.availability,
      frames: summary.frames,
      lighting: this.imageQuality?.level ?? 'unknown',
      lightingGuidance: this.imageQuality?.issues?.[0]?.guidance ?? null,
      enhancement: this.enhancementState,
      enhancementArm: this.trial?.done ? this.trial.decision.arm : null,
    };
  }
}
