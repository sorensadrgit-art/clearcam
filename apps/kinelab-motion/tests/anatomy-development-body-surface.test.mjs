import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import test from 'node:test';
import { AnatomyController } from '../src/anatomy/controller.mjs';
import { createDevelopmentBodySurface } from '../src/anatomy/dev-body-surface.mjs';
import { createDevelopmentLiveBridge } from '../src/anatomy/dev-live-bridge.mjs';
import { createObservation } from '../src/anatomy/observation.mjs';
import { encodeVisualFrame } from '../../../tools/kinelab-anatomy-offline/L07-replay/input/visual-frame.mjs';

const active = Object.freeze({ enabled: true, mode: 'anatomy', opacity: 0.7 });
const imagePose = {
  11: [0.25, 0.25], 12: [0.75, 0.22], 13: [0.125, 0.5], 14: [0.875, 0.47], 15: [0.08, 0.6], 16: [0.92, 0.57],
  23: [0.37, 0.5], 24: [0.63, 0.53], 25: [0.33, 0.66], 26: [0.67, 0.68], 27: [0.3, 0.86], 28: [0.71, 0.88],
};
const worldPose = {
  11: [-0.25, -1.5, 0], 12: [0.265791, -1.52115, 0.05499],
  13: [-0.75, -1.5, 0], 14: [0.717892, -1.65094, 0.17543],
  15: [-0.86, -1.72, -0.17], 16: [0.943893, -1.42401, 0.13415],
  23: [-0.18, -0.95, 0.1], 24: [0.165789, -0.861345, -0.142929],
  25: [-0.22, -0.5, -0.16], 26: [0.215422, -0.48543, -0.27767],
  27: [-0.34, -0.04, -0.21], 28: [0.35501, 0.04125, -0.30874],
};

function makePose({ id = 1, time = 100, sessionToken = 7, source = 'body', quality = 'good',
  width = 1600, height = 900, image = imagePose, world = worldPose } = {}) {
  function toPoints(entries) {
    const points = Array(33).fill(null);
    for (const [index, [x, y, z = 0, visibility, presence]] of Object.entries(entries)) {
      points[index] = { x, y, z, visibility, presence };
    }
    return points;
  }
  const pose = createObservation({
    sessionToken, frameId: id, timeMs: time, source, quality, width, height,
    landmarks: { image: toPoints(image), world: world === null ? null : toPoints(world) },
  });
  assert.ok(pose);
  return pose;
}

// Record the CSS-coordinate commands sent to a borrowed CanvasRenderingContext2D.
function fixture({ readOptions, onVisualFrame, allowVisualFrame = () => true, cancellation, clock = () => 0, contextLost } = {}) {
  const operations = [];
  const annotationOperations = [];
  const recordingContext = log => ({
    isContextLost: () => contextLost?.() === true,
    ...Object.fromEntries([
      'save', 'restore', 'setTransform', 'clearRect', 'beginPath', 'rect', 'clip', 'moveTo', 'lineTo',
      'closePath', 'arc', 'quadraticCurveTo', 'fill', 'stroke', 'fillText',
    ].map(name => [name, (...args) => log.push([name, ...args])])),
  });
  const ctx = recordingContext(operations);
  let annotationCanvas;
  const canvas = { width: 300, height: 150, clientWidth: 0, clientHeight: 0,
    ownerDocument: { defaultView: { devicePixelRatio: 3 }, createElement(tag) {
      assert.equal(tag, 'canvas');
      return { setAttribute() {}, getContext: () => recordingContext(annotationOperations), remove() { annotationCanvas = null; } };
    } },
    after(node) { annotationCanvas = node; }, getContext: type => type === '2d' ? ctx : null };
  // Video supplies layout while the overlaid canvas is display:none.
  const video = Object.assign(new EventTarget(), {
    videoWidth: 1600, videoHeight: 900, clientWidth: 300, clientHeight: 300, style: {},
  });
  const frames = [];
  const input = { canvas, video, sessionToken: 7, cancellation, readOptions, clock, allowVisualFrame,
    onVisualFrame: onVisualFrame === false ? undefined : onVisualFrame ?? (frame => frames.push(frame)) };
  const surface = createDevelopmentBodySurface(input);
  return { canvas, video, surface, frames, operations,
    get annotationCanvas() { return annotationCanvas; },
    jointText: () => (annotationCanvas ? annotationOperations : operations).filter(([key]) => key === 'fillText').at(-1)?.[1],
    commands: name => operations.filter(([key]) => key === name),
    draw(observations = [makePose()], nowMs = 100, config = active) {
      return surface.draw({ nowMs, observations, config });
    },
  };
}

function cancellationToken() {
  const subscribers = new Set();
  let aborted = false;
  return {
    get aborted() { return aborted; },
    onAbort(callback) { subscribers.add(callback); return () => subscribers.delete(callback); },
    abort() { aborted = true; for (const callback of subscribers) callback(); },
    get subscribed() { return subscribers.size > 0; },
  };
}

test('production AnatomyController can attach, publish painted Body, and retire the dedicated surface', async () => {
  const f = fixture();
  f.surface.dispose();
  const errors = [];
  const controller = new AnatomyController({
    clock: () => 100, onError: error => errors.push(error),
    createRenderer: input => createDevelopmentBodySurface({ ...input, clock: () => 0,
      allowVisualFrame: () => true,
      onVisualFrame: frame => f.frames.push(frame) }),
  });
  controller.setConfig(active);
  assert.equal(await controller.attach({ canvas: f.canvas, video: f.video, sessionToken: 7 }), true);
  controller.offerFrame(makePose());
  controller.render(100);
  assert.equal(f.commands('stroke').length > 0, true);
  assert.equal(f.frames.length, 1);
  const count = f.commands('clearRect').length;
  controller.setConfig(null);
  assert.equal(f.commands('clearRect').length, count + 1);
  controller.render(110);
  assert.deepEqual(errors, []);
  assert.equal(f.frames.length, 1);
});

test('contain projection uses live video aspect, stage dimensions, and a single x mirror', () => {
  let opts = {};
  const f = fixture({ readOptions: () => opts });
  const pose = makePose();
  Object.defineProperty(f.canvas, 'clientWidth', { get() { assert.fail('the bridge starts with the canvas hidden'); } });
  assert.equal(f.draw([pose], 100), true);
  assert.deepEqual(f.commands('rect').at(-1), ['rect', 0, 65.625, 300, 168.75]);
  assert.ok(f.commands('moveTo').some(command => command[1] === 75 && command[2] === 107.8125));
  assert.ok(f.commands('lineTo').some(command => command[1] === 37.5 && command[2] === 150));
  assert.deepEqual([f.canvas.width, f.canvas.height], [450, 450]);
  // Layout-only reprojection may reuse this still-fresh frame at the next slot.
  f.video.style.transform = 'scaleX(-1)';
  f.operations.length = 0;
  assert.equal(f.draw([pose], 200), true);
  assert.ok(f.commands('moveTo').some(command => command[1] === 225 && command[2] === 107.8125));
  assert.ok(f.commands('lineTo').some(command => command[1] === 262.5 && command[2] === 150));
  opts = { mirrored: false };
  f.video.clientWidth = 400;
  f.video.clientHeight = 225;
  f.operations.length = 0;
  assert.equal(f.draw([pose], 300), true);
  assert.deepEqual(f.commands('rect').at(-1), ['rect', 0, 0, 400, 225]);
  assert.ok(f.commands('moveTo').some(command => command[1] === 100 && command[2] === 56.25));
  assert.equal(f.frames.length, 1); // Reprojection does not republish a source frame.
});

async function attachLiveFixture(t) {
  const f = fixture();
  f.surface.dispose();
  const { canvas, video } = f;
  const errors = [];
  let now = 100;
  const bridge = createDevelopmentLiveBridge({ canvas, video, clock: () => now,
    onError: error => errors.push(error), loadSurface: async () => createDevelopmentBodySurface });
  t.after(() => { bridge.dispose(); assert.deepEqual(errors, []); });
  assert.equal(await bridge.sync({ active: true, sessionToken: 7, config: active }), true);
  function offer(time, width, height) {
    now = time;
    const { sessionToken, timeMs, quality, landmarks: { image, world } } = makePose({ time, width, height });
    bridge.offerBody({ sessionToken, timeMs, width, height, quality, image, world });
  }
  return { ...f, offer, render: time => bridge.render(time) };
}

function intrinsicResize(video, timeStamp) {
  const event = new Event('resize');
  Object.defineProperty(event, 'timeStamp', { value: timeStamp });
  video.dispatchEvent(event);
}

test('live bridge clears a 640×480 sample at 480×640 and cannot revive it on return', async t => {
  const f = await attachLiveFixture(t);
  Object.assign(f.video, { videoWidth: 640, videoHeight: 480 });
  f.offer(100, 640, 480);
  f.render(100);
  assert.equal(f.canvas.hidden, false);
  assert.deepEqual(f.commands('rect').at(-1), ['rect', 0, 37.5, 300, 225]);
  const strokes = f.commands('stroke').length;

  Object.assign(f.video, { videoWidth: 480, videoHeight: 640 });
  f.render(110); // No new sample or resize event has arrived yet.
  assert.equal(f.canvas.hidden, true);
  assert.equal(f.commands('clearRect').length, 1);
  assert.equal(f.commands('stroke').length, strokes);
  Object.assign(f.video, { videoWidth: 640, videoHeight: 480 });
  f.render(120);
  assert.equal(f.canvas.hidden, true);
  assert.equal(f.commands('stroke').length, strokes);

  Object.assign(f.video, { videoWidth: 480, videoHeight: 640 });
  f.offer(130, 480, 640);
  f.render(130);
  assert.equal(f.canvas.hidden, false);
  assert.deepEqual(f.commands('rect').at(-1), ['rect', 37.5, 0, 225, 300]);
});

test('an intrinsic resize event retires even an admitted pre-event sample not yet drawn', async t => {
  const f = await attachLiveFixture(t);
  f.offer(100, 1600, 900);
  f.render(100);
  assert.equal(f.canvas.hidden, false);
  f.offer(105, 1600, 900);
  const strokes = f.commands('stroke').length;

  // A→B→A happened before the event ran; the current size alone is not evidence of continuity.
  intrinsicResize(f.video, 110);
  assert.equal(f.commands('clearRect').length, 1, 'pixels retire without waiting for another display tick');
  f.render(111);
  assert.equal(f.canvas.hidden, true);
  assert.equal(f.commands('stroke').length, strokes);
  f.offer(110, 1600, 900); // Not provably later than the event.
  f.render(112);
  assert.equal(f.canvas.hidden, true);
  f.offer(120, 1600, 900);
  f.render(120);
  assert.equal(f.canvas.hidden, false);
  assert.equal(f.commands('stroke').length, strokes + 1);
});

test('a first sample with a different same-aspect size cannot paint or wait for its size to return', () => {
  const f = fixture();
  const earlierFormat = makePose({ width: 800, height: 450 });
  assert.equal(f.draw([earlierFormat]), false);
  assert.deepEqual(f.commands('stroke'), []);
  Object.assign(f.video, { videoWidth: 800, videoHeight: 450 });
  assert.equal(f.draw([earlierFormat], 110), false);
  assert.deepEqual(f.frames, []);
  assert.equal(f.draw([makePose({ id: 2, time: 120, width: 800, height: 450 })], 120), true);
  assert.deepEqual(f.frames.map(frame => frame.timeMs), [120]);
});

test('unavailable intrinsic size retires previously painted pixels even when no sample is selected', () => {
  const f = fixture();
  const pose = makePose();
  assert.equal(f.draw([pose]), true);
  f.video.videoHeight = 0;
  assert.equal(f.draw([], 110), false);
  f.video.videoHeight = 900;
  assert.equal(f.draw([pose], 220), false);
  assert.equal(f.draw([makePose({ id: 2, time: 230 })], 230), true);
});

test('a resize during the capture grant cannot paint or publish the retired observation', () => {
  const f = fixture({ allowVisualFrame: () => { intrinsicResize(f.video, 101); return true; } });
  assert.equal(f.draw(), false);
  assert.deepEqual(f.commands('stroke'), []);
  assert.deepEqual(f.frames, []);
});

test('a format change before resize delivery, during the capture grant, vetoes a draw', () => {
  const f = fixture({ allowVisualFrame: () => { f.video.videoWidth = 1280; return true; } });
  assert.equal(f.draw(), false);
  assert.deepEqual(f.commands('stroke'), []);
  assert.deepEqual(f.frames, []);
});

test('an intrinsic resize with no usable event time fails closed', () => {
  const f = fixture();
  assert.equal(f.draw(), true);
  intrinsicResize(f.video, NaN);
  assert.equal(f.draw([makePose({ id: 2, time: 120 })], 120), false);
  assert.equal(f.commands('clearRect').length, 1);
  assert.equal(f.frames.length, 1);
});

test('the shared follow box supplies layout when the video has no client box', () => {
  const f = fixture();
  f.video.clientWidth = f.video.clientHeight = 0;
  assert.equal(f.draw(), false);
  f.video.parentElement = { clientWidth: 400, clientHeight: 225 };
  assert.equal(f.draw(), true);
  assert.deepEqual(f.commands('rect').at(-1), ['rect', 0, 0, 400, 225]);
});

test('educational visuals are separately selected and need a visible world parent', () => {
  let opts = {};
  const f = fixture({ readOptions: () => opts });
  const pose = makePose({ image: { 11: [0.25, 0.25], 13: [0.125, 0.5] },
    world: { 11: [-0.25, -1.5, 0], 13: [-0.75, -1.5, 0] } });
  assert.equal(f.draw([pose]), true);
  assert.equal(f.commands('quadraticCurveTo').length, 0);
  assert.equal(f.frames.length, 1);
  opts = { body: false, muscles: true };
  f.operations.length = 0;
  assert.equal(f.draw([makePose({ id: 2, time: 101, image: { 11: [0.25, 0.25], 13: [0.125, 0.5] },
    world: { 11: [-0.25, -1.5, 0], 13: [-0.75, -1.5, 0] } })], 101), true);
  assert.equal(f.commands('lineTo').length, 0);
  assert.equal(f.commands('quadraticCurveTo').length, 2);
  assert.ok(f.commands('arc').some(command => command[1] === 75 && command[2] === 107.8125));
  assert.match(f.commands('fillText').at(-1)[1], /illustrative/i);
  assert.equal(f.frames.length, 1);
  const clears = f.commands('clearRect').length;
  assert.equal(f.draw([makePose({ id: 3, time: 102, world: null })], 102), false);
  assert.equal(f.commands('clearRect').length, clears + 1);
  opts = { body: false, muscles: false };
  assert.equal(f.draw([makePose({ id: 4, time: 300 })], 300), false);
  assert.equal(f.frames.length, 1);
});

test('visual frame is detached, transform-only, in source order and accepted by the v1 encoder', () => {
  const f = fixture();
  const sample = makePose();
  assert.equal(f.draw([sample], 110), true);
  assert.equal(f.draw([sample], 230), true);
  const [event] = f.frames;
  assert.equal(f.frames.length, 1);
  assert.deepEqual(Object.keys(event).sort(), ['quality', 'rigTransforms', 'timeMs']);
  assert.equal(event.timeMs, 100);
  assert.equal(event.quality, 'good');
  assert.equal(event.rigTransforms.length, 8);
  const left = event.rigTransforms.find(row => row.id === 'left-upper-arm');
  assert.deepEqual(left, { id: 'left-upper-arm', translation: [-0.25, -1.5, 0], rotation: [0, 0, 1, 0] });
  assert.equal(Object.isFrozen(left.translation), true);
  assert.equal(Object.isFrozen(event.rigTransforms), true);
  assert.ok(encodeVisualFrame({ ...event, consent: true }, 110));
  assert.equal(f.draw([makePose({ id: 2, time: 240, world: null })], 240), true);
  assert.equal(f.frames.length, 1); // Image-only drawing is not an exportable world pose.
});

test('a changed measured label retires without clearing or repainting eligible Body and torso between Low slots', () => {
  const f = fixture({ readOptions: () => ({ joints: true, torso: true, quality: 'low' }) });
  const draw = (id, time, degrees) => f.surface.draw({ config: active, nowMs: time,
    observations: [makePose({ id, time })], measuredLabels: Object.freeze({ leftShoulder: degrees }) });
  assert.equal(draw(1, 100, '64°'), true);
  assert.equal(f.jointText(), 'L shoulder 64°');
  assert.equal(f.commands('lineTo').length, 5, 'four Low limbs and the torso centerline');
  const geometry = f.operations.slice();
  for (const [id, time, text] of [[2, 133, '66°'], [3, 166, '70°'], [4, 199, '76°'], [5, 232, '83°'], [6, 265, '92°']]) {
    assert.equal(draw(id, time, text), true, `eligible reference remains visible at ${time}ms`);
    assert.equal(f.annotationCanvas?.hidden, true, 'the earlier reading cannot remain visible');
    assert.deepEqual(f.operations, geometry, 'no geometry clear, repaint or LOD bypass');
  }
  assert.equal(draw(7, 300, '92°'), true);
  assert.equal(f.jointText(), 'L shoulder 92°');
  assert.equal(f.annotationCanvas?.hidden, false);
  assert.deepEqual(f.frames.map(({ timeMs }) => timeMs), [100, 300]);
  assert.equal(Object.hasOwn(f.frames.at(-1), 'measuredLabels'), false);
});

test('body draws with only reliable, in-frame image pairs and suppresses unbounded transform translations', () => {
  const f = fixture();
  const image = { 11: [0.25, 0.25], 13: [0.125, 0.5], 15: [-0.25, 0.5],
    12: [0.75, 0.24, 0, 0.1], 14: [0.87, 0.5, 0, 0.9, 0.15], 16: [0.95, 0.6] };
  const world = { ...worldPose, 11: [-500, -1.5, 0] };
  assert.equal(f.draw([makePose({ image, world, quality: 'partial' })]), true);
  assert.equal(f.commands('lineTo').length, 1);
  assert.deepEqual(f.frames, []);
});

test('lost, absent, stale, future, wrong-token and lookalike observations clear the last paint', () => {
  const pose = makePose();
  for (const [observations, now] of [
    [[], 110], [[makePose({ id: 2, time: 110, quality: 'lost' })], 110], [[pose], 351],
    [[makePose({ id: 2, time: 150 })], 110], [[makePose({ sessionToken: 8 })], 110],
    [[{ ...pose }], 110], [[makePose({ source: 'hand' })], 110],
  ]) {
    const f = fixture();
    assert.equal(f.draw([pose]), true);
    const count = f.commands('clearRect').length;
    assert.equal(f.draw(observations, now), false);
    assert.equal(f.commands('clearRect').length, count + 1);
    assert.equal(f.frames.length, 1);
  }
});

test('a loss marker prevents an earlier paint from reappearing', () => {
  const f = fixture();
  const first = makePose();
  assert.equal(f.draw([first]), true);
  assert.equal(f.draw([makePose({ id: 2, time: 110, quality: 'lost' })], 110), false);
  assert.equal(f.draw([first], 220), false);
  assert.equal(f.frames.length, 1);
});

test('no visible paint is reported for zero opacity, idle video, or a degenerate pair', () => {
  const f = fixture();
  assert.equal(f.surface.draw(null), false);
  assert.equal(f.draw([makePose()], 100, { ...active, opacity: 0 }), false);
  assert.equal(f.draw([makePose()], 100, { ...active, mode: 'motion' }), false);
  f.video.videoWidth = 0;
  assert.equal(f.draw(), false);
  f.video.videoWidth = 1600;
  assert.equal(f.draw([makePose({ id: 2, time: 101, image: { 11: [0.5, 0.5], 13: [0.5, 0.5] } })], 101), false);
  assert.equal(f.commands('stroke').length, 0);
  assert.deepEqual(f.frames, []);
});

test('abort clears painted pixels synchronously and disposal is idempotent', () => {
  const cancellation = cancellationToken();
  const f = fixture({ cancellation });
  assert.equal(f.draw(), true);
  const count = f.commands('clearRect').length;
  assert.equal(cancellation.subscribed, true);
  assert.equal(getEventListeners(f.video, 'resize').length, 1);
  cancellation.abort();
  assert.equal(cancellation.subscribed, false);
  assert.deepEqual(getEventListeners(f.video, 'resize'), []);
  assert.equal(f.commands('clearRect').length, count + 1);
  f.surface.dispose();
  assert.equal(f.draw([makePose({ id: 2, time: 200 })], 200), false);
  assert.equal(f.commands('clearRect').length, count + 1);
  assert.equal(f.frames.length, 1);
});

test('withdrawal during an injected option read cannot paint or publish the stale draw', () => {
  const cancellation = cancellationToken();
  const f = fixture({ cancellation, readOptions: () => { cancellation.abort(); return {}; } });
  assert.equal(f.draw(), false);
  assert.deepEqual(f.commands('stroke'), []);
  assert.deepEqual(f.frames, []);
});

test('a lost canvas context cannot be reported as a successful draw', () => {
  let lost = false;
  const f = fixture({ contextLost: () => lost });
  assert.equal(f.draw(), true);
  lost = true;
  assert.equal(f.draw([makePose({ id: 2, time: 200 })], 200), false);
  assert.equal(f.frames.length, 1);
});

test('budget caps draw cadence, backing DPR and detail before suspending optional output', () => {
  let costClock = 0;
  let quality = 'auto';
  const f = fixture({ readOptions: () => ({ quality }), clock: () => (costClock += 13) });
  let id = 0;
  const tick = time => f.draw([makePose({ id: ++id, time })], time);
  assert.equal(tick(100), true);
  assert.equal(f.commands('lineTo').length, 8);
  assert.equal(tick(150), true); // Earlier eligible pixels stay visible without a new stroke.
  assert.equal(f.commands('lineTo').length, 8);
  assert.equal(tick(200), true);
  assert.equal(tick(300), true);
  assert.equal(tick(400), true);
  f.operations.length = 0;
  assert.equal(tick(500), true);
  assert.deepEqual([f.canvas.width, f.canvas.height], [300, 300]);
  assert.equal(f.commands('lineTo').length, 4);
  assert.equal(f.frames.at(-1).quality, 'partial');
  assert.deepEqual(f.frames.at(-1).rigTransforms.map(row => row.id).sort(),
    ['left-thigh', 'left-upper-arm', 'right-thigh', 'right-upper-arm']);
  assert.equal(tick(700), true);
  assert.equal(tick(900), false); // The overrun that suspends does not publish.
  const clears = f.commands('clearRect').length;
  assert.equal(tick(1200), false);
  assert.equal(f.commands('clearRect').length, clears);
  assert.deepEqual(f.frames.map(row => row.timeMs), [100, 200, 300, 500, 700]);
  quality = 'standard';
  assert.equal(tick(1201), true);
});

for (const [quality, interval] of [['auto', 100], ['low', 200]]) {
  test(`layout churn shares the ${quality} paint cadence and uses the latest size, mirror and pose`, () => {
    let mirrored;
    let cost = 0;
    const f = fixture({ readOptions: () => ({ quality, mirrored }), clock: () => (cost += 13) });
    const first = makePose();
    assert.equal(f.draw([first], 100), true, 'first paint is immediate');
    const before = f.canvas.width;

    const results = [];
    f.video.clientWidth = 320;
    results.push(f.draw([first], 110));
    // Exercise both the explicit mirror value supplied by the preview and the CSS fallback.
    if (quality === 'low') mirrored = true;
    else f.video.style.transform = 'scaleX(-1)';
    results.push(f.draw([first], 130));
    Object.assign(f.video, { clientWidth: 400, clientHeight: 225 });
    results.push(f.draw([first], 150));
    assert.equal(f.commands('stroke').length, 1, `${quality}: only one paint within a slot`);
    assert.equal(cost, 26, 'intermediate layouts do not start measured Body work');
    assert.deepEqual(results, [false, false, false], 'misaligned pixels are not kept visible');
    assert.equal(f.commands('clearRect').length, 1, 'retire the picture only once while waiting');
    assert.equal(f.canvas.width, before, 'no intermediate backing resize');

    const latest = makePose({ id: 2, time: 160, image: { ...imagePose, 11: [0.375, 0.25] } });
    assert.equal(f.draw([latest], 160), false, 'a newer pose does not bypass cadence either');
    const beforeSlot = f.operations.length;
    assert.equal(f.draw([first, latest], 100 + interval), true);
    assert.equal(f.commands('stroke').length, 2);
    assert.deepEqual(f.commands('rect').at(-1), ['rect', 0, 0, 400, 225]);
    assert.ok(f.operations.slice(beforeSlot).some(([command, x, y]) => command === 'moveTo' && x === 250 && y === 56.25));
    assert.deepEqual(f.frames.map(frame => frame.timeMs), [100, latest.timeMs]);
  });
}

test('a pending layout does not revive a stale pose at the next slot', () => {
  const f = fixture({ readOptions: () => ({ quality: 'low' }) });
  const pose = makePose();
  assert.equal(f.draw([pose], 295), true);
  f.video.clientWidth = 400;
  assert.equal(f.draw([pose], 300), false);
  assert.equal(f.draw([pose], 495), false);
  assert.equal(f.commands('stroke').length, 1);
  assert.equal(f.commands('clearRect').length, 1);
  assert.equal(f.draw([makePose({ id: 2, time: 496 })], 496), true);
  assert.deepEqual(f.commands('rect').at(-1), ['rect', 0, 37.5, 400, 225]);
});

test('an explicit appearance change can paint a pending layout and disable still clears immediately', () => {
  let torso = false;
  const f = fixture({ readOptions: () => ({ torso }) });
  const pose = makePose();
  assert.equal(f.draw([pose], 100), true);
  f.video.clientWidth = 400;
  assert.equal(f.draw([pose], 105), false);
  torso = true;
  assert.equal(f.draw([pose], 110), true);
  assert.equal(f.commands('lineTo').length, 19, 'eight limbs, then eight limbs and three torso guides');
  const clears = f.commands('clearRect').length;
  f.video.clientWidth = 420;
  assert.equal(f.draw([pose], 111, { ...active, enabled: false }), false);
  assert.equal(f.commands('clearRect').length, clears + 1);
  assert.equal(f.draw([pose], 112), true, 'explicit reactivation has an immediate first paint');
  assert.equal(f.frames.length, 1);
});

test('budget does not leave a newly missing or stale image painted while holding a slot', () => {
  const f = fixture({ readOptions: () => ({ quality: 'low' }) });
  assert.equal(f.draw(), true);
  const clears = f.commands('clearRect').length;
  assert.equal(f.draw([makePose({ id: 2, time: 150, image: { 0: [0.5, 0.5] } })], 150), false);
  assert.equal(f.commands('clearRect').length, clears + 1);
  assert.equal(f.frames.length, 1);
});

test('a newer sample cannot extend the freshness of pixels painted for an older sample', () => {
  const f = fixture({ readOptions: () => ({ quality: 'low' }) });
  assert.equal(f.draw([makePose()], 295), true);
  const clears = f.commands('clearRect').length;
  assert.equal(f.draw([makePose({ id: 2, time: 350 })], 351), false);
  assert.equal(f.commands('clearRect').length, clears + 1);
  assert.equal(f.frames.length, 1);
});

test('optional trunk reference joins observed shoulders and pelvis without inventing hidden landmarks', () => {
  const f = fixture({ readOptions: () => ({ torso: true }) });
  const torso = { 11: [.25, .25], 12: [.75, .25], 23: [.375, .75], 24: [.625, .75] };
  assert.equal(f.draw([makePose({ image: torso, world: null })]), true);
  assert.deepEqual(f.commands('lineTo'), [
    ['lineTo', 225, 107.8125], ['lineTo', 187.5, 192.1875], ['lineTo', 150, 192.1875],
  ]);
  assert.equal(f.frames.length, 0);
  const hidden = { ...torso, 23: [.375, .75, 0, .15] };
  assert.equal(f.draw([makePose({ image: hidden, world: null, id: 2, time: 160 })], 160), false);
  f.operations.length = 0;
  assert.equal(f.draw([makePose({ image: hidden, world: null, id: 3, time: 200 })], 200), true);
  assert.deepEqual(f.commands('lineTo'), [['lineTo', 225, 107.8125]]);
});

test('the trunk reference is not a stored v1 limb and does not displace stored limbs', () => {
  const ordinary = fixture(), detailed = fixture({ readOptions: () => ({ torso: true }) });
  assert.equal(ordinary.draw(), true);
  assert.equal(detailed.draw(), true);
  assert.equal(detailed.commands('lineTo').length - ordinary.commands('lineTo').length, 3);
  assert.deepEqual(detailed.frames, ordinary.frames);
});

test('visual frame publication requires a separate literal manual capture grant at draw and publish', () => {
  let consent = 'true';
  const f = fixture({ allowVisualFrame: () => consent });
  assert.equal(f.draw(), true);
  assert.deepEqual(f.frames, []);
  consent = true;
  assert.equal(f.draw([makePose({ id: 2, time: 201 })], 201), true);
  assert.deepEqual(f.frames.map(event => event.timeMs), [201]);
  consent = false;
  assert.equal(f.draw([makePose({ id: 3, time: 302 })], 302), true);
  assert.deepEqual(f.frames.map(event => event.timeMs), [201]);
  const none = fixture({ allowVisualFrame: null });
  assert.equal(none.draw(), true);
  assert.deepEqual(none.frames, []);

  let checks = 0;
  const revoked = fixture({ allowVisualFrame: () => ++checks === 1 });
  assert.equal(revoked.draw(), true);
  assert.equal(checks, 2);
  assert.deepEqual(revoked.frames, []);
});

test('onVisualFrame is optional and observer failures do not change successful drawing', async () => {
  const headless = fixture({ onVisualFrame: false });
  assert.equal(headless.draw(), true);
  const f = fixture({ onVisualFrame: () => Promise.reject(new Error('observer failed')) });
  assert.equal(f.draw(), true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.draw([makePose({ id: 2, time: 201 })], 201), true);
});

test('X-ray follows visible feet, retires on loss and keeps replay geometry unchanged', () => {
  const view = fixture({ readOptions: () => ({ body: true, torso: true, style: 'xray' }) });
  const image = { ...imagePose, 29: [.28,.89], 31: [.39,.9] };
  assert.equal(view.draw([makePose({ image })]), true);
  assert.ok(view.commands('quadraticCurveTo').length >= 16);
  assert.ok(view.commands('lineTo').some(([, x]) => Math.abs(x - 117) < .001));
  assert.equal(view.frames[0].rigTransforms.length, 8);
  assert.equal(view.draw([makePose({ id: 2, time: 110, quality: 'lost' })], 110), false);
  assert.ok(view.commands('clearRect').length);
});
