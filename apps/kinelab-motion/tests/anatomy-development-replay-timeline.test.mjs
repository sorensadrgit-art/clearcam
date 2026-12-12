import assert from 'node:assert/strict';
import test from 'node:test';
import { createReplayTimeline } from '../src/anatomy/dev-replay-timeline.mjs';
import { selectVisualFrame } from '../src/anatomy/select-visual-frame.mjs';
import { MAX_VISUAL_GAP_MS } from '../src/anatomy/visual-frame.mjs';
import { exportToCSV, exportToJSON } from '../src/sessions/export-helpers.mjs';

const grant = Object.freeze({ consent: true, manualRecording: true });
const A = Object.freeze({ baseId: 'session_1893456000123', captureId: 'cap-a' });
const B = Object.freeze({ baseId: 'session_1893456000124', captureId: 'cap-b' });
const frame = (timeMs, quality = 'good') => ({
  version: 1, timeMs, quality,
  rigTransforms: quality === 'lost' ? [] : [
    { id: 'left-thigh', translation: [0, 1, -1], rotation: [0, 0, 0, 1] },
  ],
});
const stock = Object.freeze({
  id: A.baseId, recordedAt: '2026-01-01T00:00:00.000Z', exerciseId: 'squat',
  frameCount: 1, durationMs: 100, finalReps: 1, hasVideo: false, videoMimeType: null,
  frames: [{ timeMs: 100, landmarks: null, angles: { leftKnee: 93.2 }, phase: 'up', status: 'active', reps: 1 }],
});

function surface() {
  const painted = [];
  let cameras = 0;
  return {
    painted,
    cameras: () => cameras,
    clear() { painted.push(null); },
    draw(packet) { painted.push(packet.timeMs); },
    dispose() {},
    getUserMedia() { cameras++; throw new Error('no camera on replay'); },
  };
}

test('open without a grant is skipped and never draws or opens a camera', () => {
  const display = surface();
  const timeline = createReplayTimeline({ surface: display });
  timeline.remember({ ...A, frames: [frame(100)], visualConsent: true });
  assert.equal(timeline.open({ ...A, consent: 'true', manualRecording: true }), 'skipped');
  timeline.seek({ timeMs: 100 });
  assert.equal(timeline.open({ ...grant, ...A, getUserMedia: display.getUserMedia.bind(display) }), 'loaded');
  assert.equal(display.cameras(), 0);
  timeline.dispose();
  assert.ok(!display.painted.includes(100));
});

test('visual replay stays default-off until that capture is consented', () => {
  const display = surface();
  const timeline = createReplayTimeline({ surface: display });
  timeline.remember({ ...A, frames: [frame(100)] });
  assert.equal(timeline.open({ ...grant, ...A }), 'skipped');
  timeline.seek({ timeMs: 100 });
  assert.ok(!display.painted.includes(100));
  timeline.remember({ ...A, frames: [frame(100)], visualConsent: true });
  assert.equal(timeline.open({ ...grant, ...A }), 'loaded');
  timeline.seek({ timeMs: 100 });
  assert.equal(display.painted.at(-1), 100);
});

test('seek uses selectVisualFrame on the sidecar clock, not wall time', () => {
  const display = surface();
  const frames = [frame(100), frame(420)];
  const timeline = createReplayTimeline({ surface: display });
  timeline.remember({ ...A, frames, visualConsent: true });
  assert.equal(timeline.open({ ...grant, ...A }), 'loaded');
  const wall = 1_700_000_000_000;
  timeline.seek({ timeMs: 350, wallClockMs: wall, playbackTimeMs: wall });
  assert.equal(selectVisualFrame(frames, 350).timeMs, 100);
  assert.equal(display.painted.at(-1), 100);
  timeline.seek({ timeMs: 420, wallClockMs: 0, playbackTimeMs: 0 });
  assert.equal(display.painted.at(-1), 420);
});

test('mixed identity is mismatch and does not draw the other concurrent capture', () => {
  const display = surface();
  const timeline = createReplayTimeline({ surface: display });
  timeline.remember({ ...A, frames: [frame(100)], visualConsent: true });
  timeline.remember({ ...B, frames: [frame(200)], visualConsent: true });
  assert.equal(timeline.open({ ...grant, baseId: A.baseId, captureId: B.captureId }), 'mismatch');
  timeline.seek({ timeMs: 100 });
  timeline.seek({ timeMs: 200 });
  assert.ok(!display.painted.includes(100));
  assert.ok(!display.painted.includes(200));
  assert.equal(timeline.open({ ...grant, ...A }), 'loaded');
  timeline.seek({ timeMs: 100 });
  assert.equal(display.painted.at(-1), 100);
  timeline.seek({ timeMs: 200, ...B });
  assert.equal(display.painted.at(-1), null);
  assert.ok(!display.painted.includes(200));
});

test('a gap beyond MAX_VISUAL_GAP_MS clears the surface', () => {
  const display = surface();
  const timeline = createReplayTimeline({ surface: display });
  timeline.remember({ ...A, frames: [frame(100), frame(420, 'lost')], visualConsent: true });
  assert.equal(timeline.open({ ...grant, ...A }), 'loaded');
  timeline.seek({ timeMs: 100 + MAX_VISUAL_GAP_MS });
  assert.equal(display.painted.at(-1), 100);
  timeline.seek({ timeMs: 100 + MAX_VISUAL_GAP_MS + 1 });
  assert.equal(display.painted.at(-1), null);
  timeline.seek({ timeMs: 420 });
  assert.equal(display.painted.at(-1), null);
});

test('stock JSON and CSV stay telemetry-only across timeline seek', () => {
  const display = surface();
  const timeline = createReplayTimeline({ surface: display });
  const json = exportToJSON(stock);
  const csv = exportToCSV(stock);
  timeline.remember({ ...A, frames: [frame(100)], visualConsent: true });
  assert.equal(timeline.open({ ...grant, ...A }), 'loaded');
  timeline.seek({ timeMs: 100 });
  assert.equal(exportToJSON(stock), json);
  assert.equal(exportToCSV(stock), csv);
  assert.doesNotMatch(json, /captureId|rigTransforms|visualConsent/);
  assert.doesNotMatch(csv, /captureId|rigTransforms/);
});
