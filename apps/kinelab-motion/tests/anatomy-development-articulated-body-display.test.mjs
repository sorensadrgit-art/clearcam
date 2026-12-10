import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import test from 'node:test';
import { createDevelopmentBodyChainDisplay } from '../src/anatomy/dev-body-chain-display.mjs';
import { createDevelopmentBodySurface } from '../src/anatomy/dev-body-surface.mjs';
import { createObservation } from '../src/anatomy/observation.mjs';
import { encodeVisualFrame } from '../src/anatomy/visual-frame.mjs';

const config = Object.freeze({ enabled: true, mode: 'anatomy', opacity: 0.75 });
const slots = [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28];
// Normalized image endpoints in units of 1/32. These are synthetic, not recordings.
const front = [[8, 8], [24, 8], [5, 12], [27, 13], [2, 10], [29, 16],
  [12, 16], [20, 16], [11, 22], [21, 23], [10, 29], [22, 30]];
const side = [[14, 7], [16, 8], [20, 12], [19, 13], [24, 11], [22, 16],
  [14, 18], [16, 19], [23, 19], [25, 21], [21, 27], [25, 28]];
const oblique = [[10, 8], [22, 11], [8, 13], [23, 16], [12, 17], [26, 14],
  [11, 18], [20, 19], [18, 22], [25, 22], [16, 29], [25, 29]];
const frontWorld = [[-0.25, -0.5, 0], [0.25, -0.5, 0], [-0.5, -0.5, 0],
  [0.5, -0.5, 0], [-0.75, -0.5, 0], [0.75, -0.5, 0], [-0.125, 0, 0],
  [0.125, 0, 0], [-0.125, 0.5, 0], [0.125, 0.5, 0], [-0.125, 1, 0], [0.125, 1, 0]];
const left = [[6, 8], [8, 10], [0, 2], [2, 4]];
const right = [[7, 9], [9, 11], [1, 3], [3, 5]];

function pose(view = front, overrides = {}) {
  const image = Array(33).fill(null), world = Array(33).fill(null);
  for (const [i, [a, b]] of view.entries()) {
    image[slots[i]] = { x: a / 32, y: b / 32, z: 0 };
    const [x, y, z] = view === front ? frontWorld[i] : [a / 16 - 1, b / 16 - 1, i % 2 / 4];
    world[slots[i]] = { x, y, z };
  }
  const { edit, ...fields } = overrides;
  edit?.(image, world);
  const observation = createObservation({ sessionToken: 7, frameId: 1, timeMs: 100, source: 'body',
    quality: 'good', width: 640, height: 480, landmarks: { image, world }, ...fields });
  assert.ok(observation);
  return observation;
}

function recordingCanvas() {
  let path, from, allocations = 0;
  const strokes = [], clears = [], clips = [];
  const context = {
    save() {}, restore() {}, setTransform() {}, rect(...bounds) { clips.push(bounds); }, clip() {},
    clearRect(...bounds) { clears.push(bounds); strokes.length = 0; },
    beginPath() { path = []; from = null; }, moveTo(...point) { from = point; },
    lineTo(...point) { path.push([from, point]); from = point; },
    stroke() { if (path.length) strokes.push({ color: this.strokeStyle, segments: path }); },
    arc() {}, fill() {},
  };
  return {
    canvas: { width: 320, height: 320, getContext(kind, options) {
      assert.equal(kind, '2d');
      assert.equal(options.alpha, true);
      allocations++;
      return context;
    } },
    strokes, clears, clips, get allocations() { return allocations; },
    get lines() { return strokes.flatMap(({ segments }) => segments); },
  };
}

function fixture(other = {}) {
  const pixels = recordingCanvas();
  const display = createDevelopmentBodyChainDisplay({ canvas: pixels.canvas, sessionToken: 7,
    developmentFixture: true, ...other });
  assert.ok(display, 'explicit fixture opt-in should construct a caller-ticked display');
  return { pixels, display, draw(observations, options = {}) {
    return display.draw(Object.freeze({ observations: Object.freeze(observations), config, nowMs: 100, ...options }));
  } };
}

// 640x480 contained in 320x320: 40 px letterbox and 240 px of picture height.
const project = ([x, y], mirror = false) => [mirror ? 320 - 10 * x : 10 * x, 40 + 7.5 * y];
const edges = (view, pairs, mirror) => pairs.map(([a, b]) => [project(view[a], mirror), project(view[b], mirror)]);
const edgeKeys = lines => lines.map(line => JSON.stringify(line)).sort();

for (const [name, view, centerline] of [
  ['front standing', front, [[160, 100], [160, 160]]],
  ['side seated', side, [[150, 96.25], [150, 178.75]]],
  ['oblique seated', oblique, [[160, 111.25], [155, 178.75]]],
]) {
  test(`draws the articulated ${name} fixture at observed image endpoints`, () => {
    const f = fixture();
    const sample = pose(view);
    const before = JSON.stringify(sample);
    assert.deepEqual(f.pixels.strokes, [], 'construction does not paint');
    assert.equal(f.draw([sample]), true);
    assert.deepEqual(f.pixels.clips.at(-1), [0, 40, 320, 240]);
    const expected = [...edges(view, [...left, ...right, [0, 1], [6, 7]]), centerline];
    assert.deepEqual(edgeKeys(f.pixels.lines), edgeKeys(expected));
    assert.equal(JSON.stringify(sample), before);
  });
}

test('mirroring moves the same anatomical sides and does not exchange their strokes', () => {
  const f = fixture();
  const sample = pose(oblique);
  assert.equal(f.draw([sample]), true);
  const before = structuredClone(f.pixels.strokes);
  const leftStroke = before.find(({ segments }) => edgeKeys(segments).includes(JSON.stringify(edges(oblique, [[0, 2]])[0])));
  const rightStroke = before.find(({ segments }) => edgeKeys(segments).includes(JSON.stringify(edges(oblique, [[1, 3]])[0])));
  assert.notEqual(leftStroke.color, rightStroke.color);
  assert.deepEqual(edgeKeys(leftStroke.segments), edgeKeys(edges(oblique, left)));
  assert.deepEqual(edgeKeys(rightStroke.segments), edgeKeys(edges(oblique, right)));
  assert.equal(f.draw([sample], { mirrored: true }), true);
  assert.deepEqual(f.pixels.strokes, before.map(({ color, segments }) => ({ color,
    segments: segments.map(line => line.map(([x, y]) => [320 - x, y])),
  })));
});

for (const [name, edit, visible] of [
  ['a missing world shoulder', (_image, world) => { world[11] = null; }, [[6, 7], ...left.slice(0, 2), ...right.slice(0, 2)]],
  ['a world-degenerate pelvis', (_image, world) => { world[24] = world[23]; }, [[0, 1], ...left.slice(2), ...right.slice(2)]],
  ['a collapsed image shoulder line', image => { image[12] = image[11]; }, [[6, 7], ...left.slice(0, 2), ...right.slice(0, 2)]],
  ['a below-pixel upper arm', image => { image[13] = { ...image[11], x: image[11].x + 1 / 1024 }; },
    [[0, 1], [6, 7], ...left.slice(0, 2), ...right]],
]) {
  test(`${name} hides its descendants without hiding unrelated branches`, () => {
    const f = fixture();
    assert.equal(f.draw([pose()]), true);
    assert.equal(f.draw([pose(front, { edit, frameId: 2, timeMs: 120 })], { nowMs: 120 }), true);
    const expected = edges(front, visible);
    if (name === 'a below-pixel upper arm') expected.push([[160, 100], [160, 160]]);
    assert.deepEqual(edgeKeys(f.pixels.lines), edgeKeys(expected));
  });
}

test('loss, stale frames, and ambiguous Body ticks clear pixels and cannot select an older pose', () => {
  const f = fixture();
  const first = pose(), lost = pose(front, { frameId: 2, timeMs: 125, quality: 'lost' });
  assert.equal(f.draw([first]), true);
  assert.equal(f.draw([lost], { nowMs: 125 }), false);
  assert.deepEqual(f.pixels.clears.at(-1), [0, 0, 320, 320]);
  assert.deepEqual(f.pixels.lines, []);
  assert.equal(f.draw([first], { nowMs: 130 }), false, 'no return to a pre-loss frame');
  const fresh = pose(front, { frameId: 3, timeMs: 150 });
  assert.equal(f.draw([fresh], { nowMs: 400 }), true, '250 ms is inclusive');
  assert.equal(f.draw([fresh], { nowMs: 401 }), false);
  assert.deepEqual(f.pixels.lines, []);
  const next = pose(front, { frameId: 4, timeMs: 410 });
  assert.equal(f.draw([next], { nowMs: 410 }), true);
  const another = pose(side, { frameId: 5, timeMs: 411 });
  assert.equal(f.draw([next, another], { nowMs: 411 }), false);
  assert.deepEqual(f.pixels.lines, []);
  assert.equal(f.draw([next, lost], { nowMs: 411 }), false, 'an older Body alongside a current one is still ambiguous');
});

test('an equal stamp cannot substitute a different owned Body observation', () => {
  const f = fixture();
  assert.equal(f.draw([pose(front)]), true);
  assert.equal(f.draw([pose(side)]), false);
  assert.deepEqual(f.pixels.lines, []);
});

test('an absent tick packet clears an already-painted display', () => {
  const f = fixture();
  assert.equal(f.draw([pose()]), true);
  assert.equal(f.display.draw(null), false);
  assert.deepEqual(f.pixels.lines, []);
});

test('ungated, unowned, and retired fixture draws cannot paint', () => {
  const pixels = recordingCanvas();
  for (const developmentFixture of [undefined, false, 'true', 1]) {
    assert.equal(createDevelopmentBodyChainDisplay({ canvas: pixels.canvas, sessionToken: 7, developmentFixture }), null);
  }
  assert.equal(pixels.allocations, 0);
  const controller = new AbortController();
  const f = fixture({ signal: controller.signal });
  const sample = pose();
  assert.equal(f.draw([sample], { config: { ...config, enabled: false } }), false);
  assert.equal(f.draw([{ ...sample }]), false);
  assert.equal(f.draw([pose(front, { sessionToken: 8 })]), false);
  assert.equal(f.draw([sample]), true);
  controller.abort();
  assert.deepEqual(f.pixels.lines, []);
  assert.equal(f.draw([pose(front, { frameId: 2, timeMs: 110 })], { nowMs: 110 }), false);
  assert.equal(f.pixels.clears.length, 1);
  f.display.dispose();
  assert.equal(f.pixels.clears.length, 1);
});

for (const [action, retire] of [
  ['AbortSignal', (_display, controller) => controller.abort()],
  ['dispose', display => display.dispose()],
]) {
  test(`${action} from a config getter clears synchronously and prevents any later stroke`, () => {
    const controller = new AbortController();
    const f = fixture({ signal: controller.signal });
    assert.equal(f.draw([pose()]), true);
    assert.ok(f.pixels.lines.length > 0);
    const result = f.draw([pose(side, { frameId: 2, timeMs: 120 })], { nowMs: 120,
      config: { ...config, get mode() {
        retire(f.display, controller);
        assert.deepEqual(f.pixels.lines, [], 'retirement clears inside the callback');
        return 'anatomy';
      } },
    });
    assert.deepEqual({ result, lines: f.pixels.lines.length }, { result: false, lines: 0 });
    assert.equal(f.draw([pose(oblique, { frameId: 3, timeMs: 130 })], { nowMs: 130 }), false);
    f.display.dispose();
    assert.deepEqual(f.pixels.lines, []);
    assert.equal(f.pixels.clears.length, 1);
  });
}

test('a real shared-source abort clears before returning even when an earlier listener stops propagation', () => {
  const controller = new AbortController();
  let siblingCalls = 0;
  controller.signal.addEventListener('abort', event => { siblingCalls++; event.stopImmediatePropagation(); });
  const f = fixture({ signal: controller.signal });
  assert.equal(f.draw([pose()]), true);
  assert.ok(f.pixels.lines.length > 0);
  controller.abort();
  assert.equal(siblingCalls, 1);
  assert.equal(controller.signal.aborted, true);
  assert.deepEqual(f.pixels.lines, [], 'must clear on abort, without another draw or explicit disposal');
});

test('a config getter can abort a shared source and throw the original error with no pixels left', () => {
  const controller = new AbortController();
  controller.signal.addEventListener('abort', event => event.stopImmediatePropagation());
  const f = fixture({ signal: controller.signal });
  assert.equal(f.draw([pose()]), true);
  assert.ok(f.pixels.lines.length > 0);
  const failure = new Error('fixture config aborted');
  const next = pose(side, { frameId: 2, timeMs: 120 });
  assert.throws(() => f.draw([next], { nowMs: 120, config: { ...config, get mode() {
    controller.abort();
    throw failure;
  } } }), error => error === failure);
  assert.equal(controller.signal.aborted, true);
  assert.deepEqual(f.pixels.lines, [], 'throwing before the next ownership check must not retain pixels');
});

test('a synthetic abort event on the source neither clears nor retires the sink', () => {
  const controller = new AbortController();
  const f = fixture({ signal: controller.signal });
  assert.equal(f.draw([pose()]), true);
  const drawn = f.pixels.lines;
  assert.ok(drawn.length > 0);
  controller.signal.dispatchEvent(new Event('abort'));
  assert.equal(controller.signal.aborted, false);
  assert.deepEqual(f.pixels.lines, drawn);
  assert.equal(f.draw([pose(side, { frameId: 2, timeMs: 120 })], { nowMs: 120 }), true);
  controller.abort();
  assert.deepEqual(f.pixels.lines, []);
});

test('default-off and pre-aborted construction allocate no context or abort listener', () => {
  const pixels = recordingCanvas();
  const active = new AbortController();
  const dead = AbortSignal.abort();
  assert.equal(createDevelopmentBodyChainDisplay({ canvas: pixels.canvas, sessionToken: 7, signal: active.signal }), null);
  assert.equal(createDevelopmentBodyChainDisplay({ canvas: pixels.canvas, sessionToken: 7, signal: dead,
    developmentFixture: true }), null);
  assert.equal(pixels.allocations, 0);
  assert.deepEqual(getEventListeners(active.signal, 'abort'), []);
  assert.deepEqual(getEventListeners(dead, 'abort'), []);
});

test('explicit disposal removes the owned dependent listener without touching shared listeners', t => {
  const controller = new AbortController();
  const sibling = () => {};
  controller.signal.addEventListener('abort', sibling);
  const compose = AbortSignal.any;
  let dependent;
  t.mock.method(AbortSignal, 'any', function (signals) {
    dependent = compose.call(this, signals);
    return dependent;
  });
  const f = fixture({ signal: controller.signal });
  assert.deepEqual(getEventListeners(controller.signal, 'abort'), [sibling]);
  assert.equal(getEventListeners(dependent, 'abort').length, 1);
  assert.equal(f.draw([pose()]), true);
  f.display.dispose();
  assert.deepEqual(getEventListeners(dependent, 'abort'), []);
  assert.deepEqual(getEventListeners(controller.signal, 'abort'), [sibling]);
  assert.deepEqual(f.pixels.lines, []);
  controller.abort();
  assert.equal(f.pixels.clears.length, 1);
  assert.equal(f.draw([pose(side, { frameId: 2, timeMs: 120 })], { nowMs: 120 }), false);
});

test('a supplied signal fails closed before context lookup on a runtime without native composition', () => {
  const nativeAny = Object.getOwnPropertyDescriptor(AbortSignal, 'any');
  Object.defineProperty(AbortSignal, 'any', { value: undefined });
  try {
    const pixels = recordingCanvas();
    assert.equal(createDevelopmentBodyChainDisplay({ canvas: pixels.canvas, sessionToken: 7,
      signal: new AbortController().signal, developmentFixture: true }), null);
    assert.equal(pixels.allocations, 0);
    assert.equal(fixture().draw([pose()]), true, 'explicit disposal remains available without a source signal');
  } finally {
    Object.defineProperty(AbortSignal, 'any', nativeAny);
  }
});

test('a nested accepted loss leaves no pixels from the older in-flight draw and keeps its watermark', () => {
  const f = fixture();
  const outer = pose(side, { frameId: 2, timeMs: 120 });
  const lost = pose(front, { frameId: 3, timeMs: 130, quality: 'lost' });
  assert.equal(f.draw([pose()]), true);
  const result = f.draw([outer], { nowMs: 120, config: { ...config, get mode() {
    assert.equal(f.draw([lost], { nowMs: 130 }), false);
    assert.deepEqual(f.pixels.lines, [], 'the nested loss cleared the previous frame');
    return 'anatomy';
  } } });
  assert.deepEqual({ result, lines: f.pixels.lines.length }, { result: false, lines: 0 });
  assert.equal(f.draw([outer], { nowMs: 131 }), false);
  assert.equal(f.draw([pose(front, { frameId: 3, timeMs: 130 })], { nowMs: 131 }), false);
  assert.deepEqual(f.pixels.lines, []);
  assert.equal(f.draw([pose(oblique, { frameId: 4, timeMs: 140 })], { nowMs: 140 }), true);
});

for (const mode of ['anatomy', 'off']) {
  test(`a nested valid draw owns the pixels even when the old config resolves to ${mode}`, () => {
    const f = fixture();
    const newer = pose(oblique, { frameId: 3, timeMs: 130 });
    assert.equal(f.draw([pose()]), true);
    let nestedLines;
    const result = f.draw([pose(side, { frameId: 2, timeMs: 120 })], { nowMs: 120,
      config: { ...config, get mode() {
        assert.equal(f.draw([newer], { nowMs: 130 }), true);
        nestedLines = f.pixels.lines;
        assert.ok(nestedLines.some(line => edgeKeys([line])[0] === edgeKeys(edges(oblique, [[0, 2]]))[0]));
        return mode;
      } },
    });
    assert.deepEqual({ result, lines: f.pixels.lines }, { result: false, lines: nestedLines });
    assert.equal(f.pixels.clears.length, 1, 'only the nested replacement cleared the original frame');
  });
}

test('explicit clear supersedes the in-flight draw without retiring the sink', () => {
  const f = fixture();
  const sample = pose();
  assert.equal(f.draw([sample]), true);
  const result = f.draw([sample], { config: { ...config, get opacity() {
    f.display.clear();
    return 0.75;
  } } });
  assert.deepEqual({ result, lines: f.pixels.lines.length }, { result: false, lines: 0 });
  assert.equal(f.draw([sample]), true, 'the next explicit tick can draw the same owned sample');
});

test('a packet getter cannot overwrite the clock or clear a newer draw', () => {
  const f = fixture();
  assert.equal(f.draw([pose()]), true);
  const outer = pose(side, { frameId: 2, timeMs: 120 });
  let nestedLines;
  const result = f.display.draw({ observations: [outer], config, get nowMs() {
    assert.equal(f.draw([pose(oblique, { frameId: 3, timeMs: 130 })], { nowMs: 130 }), true);
    nestedLines = f.pixels.lines;
    return 120;
  } });
  assert.deepEqual({ result, lines: f.pixels.lines }, { result: false, lines: nestedLines });
});

test('draw snapshots opacity once instead of reentering the same accessor', () => {
  const f = fixture();
  let reads = 0;
  assert.equal(f.draw([pose()], { config: { ...config, get opacity() { reads++; return 0.75; } } }), true);
  assert.equal(reads, 1);
  assert.equal(f.pixels.strokes.length, 3);
});

test('a backing-size accessor during clear cannot erase a newer nested draw', () => {
  const pixels = recordingCanvas();
  const f = fixture({ canvas: pixels.canvas });
  const draw = (sample, nowMs) => f.draw([sample], { nowMs });
  assert.equal(draw(pose(), 100), true);
  let nestedLines;
  Object.defineProperty(pixels.canvas, 'width', { configurable: true, get() {
    Object.defineProperty(pixels.canvas, 'width', { configurable: true, value: 320 });
    assert.equal(draw(pose(oblique, { frameId: 3, timeMs: 130 }), 130), true);
    nestedLines = pixels.lines;
    return 320;
  } });
  assert.equal(f.display.clear(), false);
  assert.ok(nestedLines.length > 0);
  assert.deepEqual(pixels.lines, nestedLines);
});

test('stock Body keeps its default eight lines and byte-identical v1 recording shape', () => {
  const pixels = recordingCanvas();
  const frames = [];
  const active = createDevelopmentBodySurface({ canvas: pixels.canvas, video: { videoWidth: 640, videoHeight: 480 },
    sessionToken: 7, clock: () => 0, allowVisualFrame: () => true, onVisualFrame: frame => frames.push(frame) });
  assert.equal(active.draw({ observations: [pose()], config, nowMs: 100 }), true);
  assert.deepEqual(pixels.lines, edges(front, [[0, 2], [1, 3], [2, 4], [3, 5], [6, 8], [7, 9], [8, 10], [9, 11]]));
  assert.equal(frames.length, 1);
  const actual = encodeVisualFrame({ ...frames[0], consent: true, manualRecording: true }, 100);
  const leftArm = [0, 0, 1, 0], rightArm = [0, 0, 0, 1], down = [0, 0, 0.7071067812, 0.7071067812];
  const expected = { version: 1, timeMs: 100, quality: 'good', rigTransforms: [
    ['left-upper-arm', [-0.25, -0.5, 0], leftArm], ['right-upper-arm', [0.25, -0.5, 0], rightArm],
    ['left-forearm', [-0.5, -0.5, 0], leftArm], ['right-forearm', [0.5, -0.5, 0], rightArm],
    ['left-thigh', [-0.125, 0, 0], down], ['right-thigh', [0.125, 0, 0], down],
    ['left-shank', [-0.125, 0.5, 0], down], ['right-shank', [0.125, 0.5, 0], down],
  ].map(([id, translation, rotation]) => ({ id, translation, rotation })) };
  assert.equal(JSON.stringify(actual), JSON.stringify(expected));
  active.dispose();
});
