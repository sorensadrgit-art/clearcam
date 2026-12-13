/**
 * Decides, per frame, whether the pose may be used as a measurement, and labels what kind
 * of measurement an angle is. A frame the gate refuses is kept out of repetition counting,
 * range of motion, balance timing and session summaries; it is still drawn.
 */

/** What an angle actually is. Monocular depth is an estimate, never a measurement of depth. */
export const MEASUREMENT_KINDS = Object.freeze({
  planar2d: Object.freeze({ id: 'planar-2d', label: 'Flat 2D (as the camera sees it)' }),
  monocular3d: Object.freeze({ id: 'monocular-3d-estimate', label: 'Estimated 3D (depth guessed from one camera)' }),
  blended: Object.freeze({ id: 'blended-estimate', label: 'Blend of flat 2D and estimated 3D' }),
});

/** @param {'2d'|'3d'|'blend'|null} source per-joint source from frame-angles.mjs */
export function measurementKind(source) {
  return source === '2d' ? MEASUREMENT_KINDS.planar2d
    : source === '3d' ? MEASUREMENT_KINDS.monocular3d
      : source === 'blend' ? MEASUREMENT_KINDS.blended
        : null;
}

export const GATE_REASON_TEXT = Object.freeze({
  'subject-lost': 'No person tracked',
  'left-right-swap': 'Left and right sides swapped',
  'position-jump': 'Joint position jumped',
  'limb-length': 'Limb length changed implausibly',
  'landmarks-missing': 'Key joints hidden',
  'low-confidence': 'Low tracking confidence',
  'measurement-missing': 'Joint angle unavailable',
  'image-quality': 'Image quality too poor to measure',
});

export class MeasurementGate {
  /** @param {{ gate: { minCoreConfidence:number, minCoreValidFraction:number, imageQuality:boolean, holdMs:number } }} profile */
  constructor(profile) {
    this.setProfile(profile);
    this.reset();
  }

  setProfile(profile) {
    this.rules = profile.gate;
  }

  reset() {
    this.badSinceMs = null;
    this.frames = 0;
    this.usableFrames = 0;
    this.reasonCounts = {};
  }

  /**
   * @param {Object} input
   * @param {Object} input.validity result of LandmarkValidator.update()
   * @param {Object|null} [input.imageQuality] result of assessImageQuality()
   * @param {number} input.timeMs
   * @param {boolean} [input.measurementAvailable] false when the movement's primary angle is not finite
   * @returns {{ usable: boolean, reasons: string[], excludeFromCounts: boolean, lost: boolean }}
   *   `lost` is true when the subject is gone or the problem has lasted longer than holdMs:
   *   a brief glitch is skipped, a sustained one ends the movement in progress.
   */
  evaluate({ validity, imageQuality = null, timeMs, measurementAvailable = true }) {
    const reasons = [];
    if (!validity || validity.subjectLost) {
      reasons.push('subject-lost');
    } else {
      if (validity.swapped) reasons.push('left-right-swap');
      if (validity.jumps.length) reasons.push('position-jump');
      if (validity.limbChanges.length) reasons.push('limb-length');
      if (validity.coreValidFraction < this.rules.minCoreValidFraction) reasons.push('landmarks-missing');
      else if (validity.coreMeanConfidence < this.rules.minCoreConfidence) reasons.push('low-confidence');
      if (this.rules.imageQuality && imageQuality?.level === 'poor') reasons.push('image-quality');
      // The angle the active movement is judged on could not be computed this frame. Holding
      // it out briefly keeps a one-frame dropout from being read as the end of a repetition.
      if (!reasons.length && measurementAvailable === false) reasons.push('measurement-missing');
    }

    const usable = reasons.length === 0;
    this.frames++;
    if (usable) {
      this.usableFrames++;
      this.badSinceMs = null;
    } else {
      for (const r of reasons) this.reasonCounts[r] = (this.reasonCounts[r] ?? 0) + 1;
      if (this.badSinceMs === null) this.badSinceMs = timeMs;
    }
    // `sustained`: the problem has outlasted the hold. `lost`: there is no person to measure:
    // at once when the model returns nobody, after the hold when only the torso dropped out
    // (a one-frame visibility dip must not end a repetition).
    const sustained = !usable && timeMs - this.badSinceMs >= this.rules.holdMs;
    const lost = !usable && reasons[0] === 'subject-lost' && (sustained || !validity || validity.noDetection === true);
    return { usable, reasons, excludeFromCounts: !usable, sustained, lost };
  }

  /** Measurement availability since the last reset. Rejected frames are counted, not hidden. */
  summary() {
    if (this.frames === 0) return { frames: 0, availability: null, rejectedRate: null, reasons: {} };
    return {
      frames: this.frames,
      availability: this.usableFrames / this.frames,
      rejectedRate: (this.frames - this.usableFrames) / this.frames,
      reasons: { ...this.reasonCounts },
    };
  }
}
