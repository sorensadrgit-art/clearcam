import test from 'node:test';
import assert from 'node:assert/strict';
import { validateSettings, createDefaultSettings, SETTINGS_VERSION } from '../src/settings/settings-schema.mjs';
import { analyzeReps, summarizeSession } from '../src/exercises/rep-analysis.mjs';
import { SessionRecorder } from '../src/sessions/session-recorder.mjs';
import { MediaPipeRunner } from '../src/tracking/mediapipe-runner.mjs';
import { angle3DAt } from '../src/biomechanics/angle-calculations.mjs';

test('precision mode is a validated setting that needs no settings version bump', () => {
  assert.equal(createDefaultSettings().tracking.precisionMode, 'maximum');
  assert.equal(SETTINGS_VERSION, 5);
  const old = createDefaultSettings();
  delete old.tracking.precisionMode;
  assert.equal(validateSettings(old).tracking.precisionMode, 'maximum');
  for (const mode of ['maximum', 'adaptive', 'precision', 'lowLight']) {
    assert.equal(validateSettings({ ...old, tracking: { ...old.tracking, precisionMode: mode } }).tracking.precisionMode, mode);
  }
  assert.equal(validateSettings({ ...old, tracking: { ...old.tracking, precisionMode: 'clinical' } }).tracking.precisionMode, 'maximum');
});

// One squat: 170° → 90° → 170° over 2 s at 30 fps, counted when the knee is back past 155°.
function squatFrames({ rejectAround = null } = {}) {
  const lm = Array.from({ length: 33 }, () => [0.5, 0.5, 0, 0.95]);
  const frames = [];
  let reps = 0;
  for (let i = 0; i < 90; i++) {
    const t = i / 30;
    const knee = t < 0.5 || t > 2.5 ? 170 : 130 + 40 * Math.cos((t - 0.5) * Math.PI);
    if (t > 1.5 && knee > 155) reps = 1;
    frames.push({
      timeMs: Math.round(t * 1000), landmarks: lm, angles: { leftKnee: knee, rightKnee: knee }, reps, status: 'active',
      ...(rejectAround && Math.abs(t - rejectAround[0]) <= rejectAround[1] ? { rejected: 1 } : {}),
    });
  }
  return frames;
}

test('frames the gate rejected make a recorded repetition low-confidence and leave it out of the summary', () => {
  const clean = analyzeReps(squatFrames(), 'squat');
  assert.equal(clean.length, 1);
  assert.equal(clean[0].quality, 'ok');
  assert.equal(summarizeSession(clean).lowConfidence, 0);

  // Rejected at the bottom of the squat: the depth reading itself is not a measurement.
  const flagged = analyzeReps(squatFrames({ rejectAround: [1.5, 0.3] }), 'squat');
  assert.equal(flagged.length, 1, 'the repetition is still reported, not hidden');
  assert.equal(flagged[0].quality, 'low-confidence');
  const summary = summarizeSession(flagged);
  assert.equal(summary.lowConfidence, 1);
  assert.equal(summary.reliable, 0);
  assert.equal(summary.avgRomDeg, null);
  assert.equal(summary.avgPhase1Ms, null);
  assert.equal(summary.avgPhase2Ms, null);
});

test('the recorder stores a rejected flag and never writes zero for missing depth', () => {
  const rec = new SessionRecorder();
  rec.start({ exerciseId: 'squat' });
  const t0 = rec.startTimeMs;
  const lm = [{ x: 0.5, y: 0.5, z: 0.1234567, visibility: 0.9 }, { x: 0.4, y: 0.4, visibility: 0.9 }, { x: 0.3, y: 0.3, z: NaN, visibility: 0.9 }];
  rec.recordFrame({ landmarks: lm, angles: { leftKnee: 100 }, timestampMs: t0 + 10 });
  rec.recordFrame({ landmarks: lm, angles: { leftKnee: 100 }, timestampMs: t0 + 43, rejected: true });
  const [a, b] = rec.frames;
  assert.equal(a.landmarks[0][2], 0.1235);
  assert.equal(a.landmarks[1][2], null);
  assert.equal(a.landmarks[2][2], null);
  assert.equal('rejected' in a, false);
  assert.equal(b.rejected, 1);
  // Round-trips through JSON (session storage and export) unchanged.
  assert.deepEqual(JSON.parse(JSON.stringify(rec.frames)), rec.frames);
});

test('a 3D joint angle is unavailable, not computed with zero depth, when depth is missing', () => {
  const p = (x, y, z) => ({ x, y, z, visibility: 0.9, presence: 0.9 });
  const lm = [];
  lm[23] = p(0, 0, 0); lm[25] = p(0, 0.4, 0.1); lm[27] = p(0, 0.8, 0);
  assert.ok(Number.isFinite(angle3DAt(lm[23], lm[25], lm[27])));
  lm[25] = { x: 0, y: 0.4, visibility: 0.9, presence: 0.9 };
  assert.equal(angle3DAt(lm[23], lm[25], lm[27]), null);
});

function fakeDom() {
  const canvases = [];
  globalThis.document = {
    createElement() {
      const pixels = { data: new Uint8ClampedArray(4).fill(10), width: 1, height: 1 };
      const c = { width: 0, height: 0, draws: 0, puts: [], options: null,
        getContext(_, options) { c.options = options; return { drawImage() { c.draws++; }, getImageData: () => pixels, putImageData(img) { c.puts.push([...img.data]); } }; } };
      canvases.push(c);
      return c;
    },
  };
  return canvases;
}

test('the runner applies an enhancer to a separate inference copy and falls back to the video', () => {
  const canvases = fakeDom();
  try {
    const video = { videoWidth: 1280, videoHeight: 720 };
    const runner = new MediaPipeRunner({ loadVision: async () => ({}) });
    runner.setSubjectExtent(0.5);
    assert.equal(runner.adaptiveTargetHeight(720), 672);
    runner.setMinSubjectPx(400);
    assert.equal(runner.adaptiveTargetHeight(720), 720, 'precision mode keeps more source pixels');
    runner.setMinSubjectPx('x');
    assert.equal(runner.minSubjectPx, 320);

    const plain = runner._getScaledSource(video);
    assert.equal(canvases.length, 1);
    runner.setEnhancer((image) => { image.data.fill(200); });
    const enhanced = runner._getScaledSource(video);
    assert.equal(canvases.length, 2, 'enhancement uses its own canvas');
    assert.notEqual(enhanced, plain);
    assert.equal(enhanced.options.willReadFrequently, true);
    assert.deepEqual(enhanced.puts.at(-1), [200, 200, 200, 200]);
    // The whole frame is drawn into the copy, so normalized landmark coordinates stay aligned.
    assert.ok(Math.abs(enhanced.width / enhanced.height - 1280 / 720) < 0.01);

    runner.setEnhancer(() => { throw new Error('boom'); });
    assert.equal(runner._getScaledSource(video), video, 'a failing enhancer never blocks tracking');
    runner.setEnhancer(null);
    assert.equal(runner._getScaledSource(video), plain);
  } finally {
    delete globalThis.document;
  }
});
