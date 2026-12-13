import test from 'node:test';
import assert from 'node:assert/strict';
import { assessImageQuality } from '../src/precision/image-quality.mjs';
import {
  gammaFor, applyGamma, equalizeLocalContrast, denoise3x3, enhanceFrame, EnhancementTrial, ENHANCEMENT_ARMS,
} from '../src/precision/image-enhance.mjs';
import { mulberry32 } from '../bench/synthetic-pose.mjs';

const W = 96, H = 54;

/** Textured scene: luminance pattern scaled/offset, optional gaussian-ish noise. */
function scene({ gain = 1, offset = 0, noise = 0, blur = false, seed = 7, backlit = false } = {}) {
  const rand = mulberry32(seed);
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let v = blur
        ? 128 + 60 * Math.sin(x / 30) * Math.cos(y / 25)
        : 128 + 70 * (((x >> 3) + (y >> 3)) % 2 ? 1 : -1) * (0.6 + 0.4 * Math.sin(x * 0.9));
      if (backlit) {
        const centre = x > W * 0.3 && x < W * 0.7 && y > H * 0.15;
        v = centre ? 28 + (v - 128) * 0.1 : 235 + (v - 128) * 0.1;
      }
      v = v * gain + offset + noise * ((rand() + rand() + rand() - 1.5) * 2);
      const i = (y * W + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = v;
      data[i + 3] = 255;
    }
  }
  return data;
}
const codes = q => q.issues.map(i => i.code);

test('a well-lit textured frame is good with no issues', () => {
  const q = assessImageQuality(scene(), W, H);
  assert.equal(q.level, 'good');
  assert.deepEqual(q.issues, []);
  assert.ok(q.meanLuma > 100 && q.meanLuma < 160);
});

test('underexposure is detected with specific guidance', () => {
  const q = assessImageQuality(scene({ gain: 0.12 }), W, H);
  assert.ok(codes(q).includes('underexposed'));
  assert.notEqual(q.level, 'good');
  assert.match(q.issues.find(i => i.code === 'underexposed').guidance, /light/i);
});

test('overexposure is detected', () => {
  const q = assessImageQuality(scene({ gain: 1, offset: 150 }), W, H);
  assert.ok(codes(q).includes('overexposed'));
});

test('backlighting is detected from a dark subject region against a bright surround', () => {
  const q = assessImageQuality(scene({ backlit: true }), W, H, { subjectBox: { left: 0.3, right: 0.7, top: 0.15, bottom: 1 } });
  assert.ok(codes(q).includes('backlit'));
  assert.match(q.issues.find(i => i.code === 'backlit').guidance, /behind/i);
});

test('low contrast, blur and noise are each reported', () => {
  assert.ok(codes(assessImageQuality(scene({ gain: 0.05, offset: 120 }), W, H)).includes('lowContrast'));
  assert.ok(codes(assessImageQuality(scene({ blur: true }), W, H)).includes('blurred'));
  const noisy = assessImageQuality(scene({ noise: 40 }), W, H);
  assert.ok(codes(noisy).includes('noisy'));
  assert.ok(noisy.noiseSigma > assessImageQuality(scene(), W, H).noiseSigma);
});

test('invalid input yields an unknown assessment, not a guess', () => {
  for (const q of [assessImageQuality(null, W, H), assessImageQuality(new Uint8ClampedArray(8), W, H), assessImageQuality(scene(), 0, 0)]) {
    assert.equal(q.level, 'unknown');
    assert.equal(q.meanLuma, null);
  }
});

test('gamma only ever brightens and is clamped', () => {
  assert.equal(gammaFor(128), 1);
  assert.equal(gammaFor(200), 1);
  assert.ok(gammaFor(40) < 1 && gammaFor(40) >= 0.4);
  assert.equal(gammaFor(1), 0.4);
  assert.equal(gammaFor(NaN), 1);
});

test('enhancements keep the buffer geometry and alpha, and move luminance the right way', () => {
  const dark = scene({ gain: 0.2 });
  const before = assessImageQuality(dark, W, H);
  const out = dark.slice();
  applyGamma(out, gammaFor(before.meanLuma));
  assert.equal(out.length, dark.length);
  assert.ok(assessImageQuality(out, W, H).meanLuma > before.meanLuma);
  assert.ok(out.every((v, i) => i % 4 !== 3 || v === 255));

  const flat = scene({ gain: 0.25, offset: 90 });
  const eq = flat.slice();
  equalizeLocalContrast(eq, W, H);
  assert.ok(assessImageQuality(eq, W, H).contrast > assessImageQuality(flat, W, H).contrast);

  const noisy = scene({ noise: 40 });
  const dn = noisy.slice();
  denoise3x3(dn, W, H);
  assert.ok(assessImageQuality(dn, W, H).noiseSigma < assessImageQuality(noisy, W, H).noiseSigma);
});

test('enhanceFrame with the none arm leaves pixels untouched', () => {
  const src = scene({ gain: 0.2 });
  const out = src.slice();
  enhanceFrame(out, W, H, 'none', 30);
  assert.deepEqual(out, src);
  assert.throws(() => enhanceFrame(out, W, H, 'bogus', 30), /Unknown enhancement/);
});

const frame = (conf, valid, jitterPx, latencyMs) => ({ meanConfidence: conf, validFraction: valid, jitterPx, latencyMs });
function runTrial(trial, perArm) {
  while (!trial.done) {
    const arm = trial.currentArm;
    trial.record(perArm[arm] ?? perArm.none);
  }
  return trial.decision;
}

test('trial keeps unprocessed input when nothing measurably improves', () => {
  const trial = new EnhancementTrial({ framesPerArm: 10 });
  const d = runTrial(trial, { none: frame(0.6, 0.9, 2, 30), gamma: frame(0.61, 0.9, 2, 31), 'gamma+clahe': frame(0.6, 0.9, 2.1, 38), 'gamma+denoise': frame(0.6, 0.9, 2, 36) });
  assert.equal(d.arm, 'none');
  assert.equal(d.adopted, false);
});

test('a brighter-but-worse arm is rejected: confidence up, landmarks lost', () => {
  const trial = new EnhancementTrial({ framesPerArm: 10 });
  const d = runTrial(trial, { none: frame(0.6, 0.9, 2, 30), gamma: frame(0.8, 0.7, 2, 31), 'gamma+clahe': frame(0.8, 0.9, 4, 38), 'gamma+denoise': frame(0.6, 0.9, 2, 36) });
  assert.equal(d.arm, 'none');
  assert.ok(d.evidence.gamma.rejectedBecause.includes('fewer valid landmarks'));
  assert.ok(d.evidence['gamma+clahe'].rejectedBecause.includes('more jitter'));
});

test('an arm that improves confidence without costing validity, jitter or latency is adopted', () => {
  const trial = new EnhancementTrial({ framesPerArm: 10 });
  const d = runTrial(trial, { none: frame(0.55, 0.8, 3, 30), gamma: frame(0.7, 0.9, 2.5, 32), 'gamma+clahe': frame(0.75, 0.92, 2.4, 80), 'gamma+denoise': frame(0.6, 0.8, 3, 36) });
  assert.equal(d.arm, 'gamma');
  assert.equal(d.adopted, true);
  assert.ok(d.evidence['gamma+clahe'].rejectedBecause.includes('latency cost'));
  assert.deepEqual(Object.keys(d.evidence).sort(), [...ENHANCEMENT_ARMS].sort());
});

test('frames without a pose count against the arm, and an empty baseline never adopts', () => {
  const trial = new EnhancementTrial({ framesPerArm: 4 });
  while (!trial.done) trial.record(null);
  assert.equal(trial.decision.arm, 'none');
  assert.equal(trial.decision.adopted, false);
});
