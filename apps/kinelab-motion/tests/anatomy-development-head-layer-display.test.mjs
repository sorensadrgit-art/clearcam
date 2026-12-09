import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { createObservation } from '../src/anatomy/observation.mjs';
import { createProjection } from '../src/anatomy/projection.mjs';
import { createDevHeadLayerDisplay, createDevHeadLayerCanvasSink } from '../src/anatomy/dev-head-layer-display.mjs';

const IDENTITY = [1, 0, 0, 8, 0, 1, 0, 9, 0, 0, 1, 10, 0, 0, 0, 1];
const ROTATED = [0.8, -0.48, 0.36, 8, 0.6, 0.64, -0.48, 9, 0, 0.6, 0.8, 10, 0, 0, 0, 1];
const BRAIN = { brain: true };
const MUSCLE = { facialMuscles: true };
const BOTH = { ...BRAIN, ...MUSCLE };
const B = 'brain';
const M = 'facial_muscles';

function frame(layers, { matrix = IDENTITY, quality = 'good', nowMs = 40, sessionToken = 4,
  mirrored = false, follow = null, calibration, poseFor = () => ({ matrix }) } = {}) {
  const observation = createObservation({ source: 'face', quality, sessionToken: 4, frameId: 6,
    timeMs: 40, width: 320, height: 240, landmarks: { image: [
      { x: 0.375, y: 0.625, z: 0 }, { x: 0.375, y: 0.5, z: 0 }, { x: 0.625, y: 0.5, z: 0 },
    ] } });
  return {
    anatomy: { enabled: true, mode: 'motion', layers },
    face: { observation, nowMs, sessionToken, poseFor },
    projection: createProjection({ sourceWidth: 320, sourceHeight: 240, viewportWidth: 320,
      viewportHeight: 240, mirrored, follow }),
    calibration,
  };
}

function traceSurface() {
  const events = [], painted = [], live = new Set();
  let serial = 0;
  const sink = {
    acquire(mark) {
      const { id } = mark;
      const lease = ++serial;
      events.push(['acquire', id, lease]);
      live.add(lease);
      return {
        draw(matrix, center) {
          assert.ok(live.has(lease), 'must not draw a retired mark');
          painted.push({ id, lease, mark, matrix, center });
        },
        release() {
          assert.ok(live.delete(lease), 'each acquired generation releases exactly once');
          events.push(['release', id, lease]);
        },
      };
    },
    clear() { painted.length = 0; events.push(['clear']); },
  };
  return { sink, events, painted, live, lifecycle: () => events.filter(([kind]) => kind !== 'clear') };
}

function fixture() {
  assert.equal(typeof createDevHeadLayerDisplay, 'function', 'detached Head layer display is not implemented');
  const trace = traceSurface();
  return { ...trace, display: createDevHeadLayerDisplay({ enabled: true, sink: trace.sink }) };
}

test('requires literal fixture opt-in and creates no resource or drawing work at construction', () => {
  assert.equal(typeof createDevHeadLayerDisplay, 'function', 'detached Head layer display is not implemented');
  let reads = 0;
  const invalid = [{}, { enabled: false }, { enabled: 1 }, Object.create({ enabled: true }),
    { get enabled() { reads++; return true; } }];
  for (const config of invalid) {
    Object.defineProperty(config, 'sink', { get() { reads++; return null; } });
    assert.equal(createDevHeadLayerDisplay(config), null);
  }
  assert.equal(reads, 0);
  const { display, events, live } = fixture();
  assert.deepEqual(events, []);
  display.draw(frame({}));
  display.dispose();
  assert.deepEqual(events, []);
  assert.equal(live.size, 0);
});

test('independent synthetic layers acquire only their selected slots and clear retired visuals synchronously', async () => {
  const { display, painted, lifecycle, live } = fixture();
  assert.equal(display.draw(frame({ ...BRAIN, skull: true, jaw: true, eyes: true })), false);
  assert.deepEqual(lifecycle(), [['acquire', B, 1]]);
  await nextTurn();
  assert.deepEqual(painted, [], 'completion cannot paint outside a caller tick');
  assert.equal(display.draw(frame(BRAIN)), true);
  assert.deepEqual(painted.map(({ id }) => id), [B]);
  assert.equal(display.draw(frame(MUSCLE)), false);
  assert.deepEqual(painted, [], 'retiring the last visible layer must erase it immediately');
  assert.deepEqual(lifecycle(), [['acquire', B, 1], ['release', B, 1], ['acquire', M, 2]]);
  await nextTurn();
  assert.equal(display.draw(frame(MUSCLE)), true);
  assert.deepEqual(painted.map(({ id }) => id), [M]);
  display.draw(frame(BOTH));
  assert.deepEqual(painted.map(({ id }) => id), [M], 'loading a sibling must not hide the ready layer');
  await nextTurn();
  display.draw(frame(BOTH));
  assert.deepEqual(painted.map(({ id }) => id), [B, M]);
  display.draw(frame(BRAIN));
  assert.deepEqual(painted.map(({ id }) => id), [B], 'a retired layer may not leave a mark behind its sibling');
  assert.deepEqual(lifecycle(), [['acquire', B, 1], ['release', B, 1], ['acquire', M, 2],
    ['acquire', B, 3], ['release', M, 2]]);
  display.dispose();
  assert.deepEqual(painted, []);
  assert.equal(live.size, 0);
});

test('draws both distinct authored marks in exactly the same current fitted, rotated and mirrored Head frame', async () => {
  const { display, painted, lifecycle } = fixture();
  display.draw(frame(BOTH));
  await nextTurn();
  display.draw(frame(BOTH));
  assert.deepEqual(painted.map(({ id }) => id), [B, M]);
  assert.strictEqual(painted[0].matrix, painted[1].matrix);
  assert.deepEqual(painted[0].matrix, [320, 0, 0, -40, 0, 320, 0, -30, 0, 0, 320, 0, 0, 0, 0, 1]);
  const original = painted[0].matrix;
  const changed = frame(BOTH, { matrix: ROTATED, mirrored: true,
    follow: { scale: 1, translateX: 8, translateY: -10 },
    calibration: { scale: 1.25, offsetXCssPx: 12, offsetYCssPx: -8 } });
  display.draw(changed);
  const [brain, muscle] = painted;
  assert.strictEqual(brain.matrix, muscle.matrix);
  assert.notStrictEqual(brain.matrix, original);
  assert.ok(Object.isFrozen(brain.matrix) && brain.matrix.every(Number.isFinite));
  assert.deepEqual(brain.matrix, [-320, 192, -144, 52, 240, 256, -192, -22, 0, 240, 320, 0, 0, 0, 0, 1]);
  assert.deepEqual(brain.center, { x: 168, y: 110 });
  assert.deepEqual(muscle.center, brain.center);
  assert.notEqual(brain.mark.color, muscle.mark.color);
  assert.notEqual(brain.mark.z, muscle.mark.z);
  assert.notDeepEqual(brain.mark.paths, muscle.mark.paths);
  assert.deepEqual(lifecycle(), [['acquire', B, 1], ['acquire', M, 2]]);
  display.dispose();
});

test('rapid deselect/reselect cannot attach an earlier asynchronous completion', async () => {
  const { display, painted, events, lifecycle, live } = fixture();
  display.draw(frame(BRAIN));
  const oldSettled = Promise.resolve().then(() => {
    // The first attempt settled; the replacement's await is still pending.
    assert.equal(display.draw(frame(BRAIN)), false);
    assert.deepEqual(painted, []);
  });
  display.draw(frame({}));
  display.draw(frame(BRAIN));
  assert.deepEqual(lifecycle(), [['acquire', B, 1], ['release', B, 1], ['acquire', B, 2]]);
  await oldSettled;
  const before = events.slice();
  await nextTurn();
  assert.deepEqual(events, before);
  assert.equal(display.draw(frame(BRAIN)), true);
  assert.deepEqual(painted.map(({ lease }) => lease), [2]);
  display.dispose();
  assert.equal(live.size, 0);
});

test('loss and invalid current input retire ready and pending marks, without completion redraw', async () => {
  const cases = [
    frame(BOTH, { quality: 'lost' }), frame(BOTH, { quality: 'partial' }),
    frame(BOTH, { nowMs: 291 }), frame(BOTH, { nowMs: 39 }), frame(BOTH, { sessionToken: 5 }),
    frame(BOTH, { matrix: IDENTITY.with(0, Infinity) }), frame(BOTH, { calibration: { scale: 3 } }),
    { ...frame(BOTH), projection: { imageToDisplay: () => ({ x: 0, y: Infinity }) } },
    { ...frame(BOTH), face: null }, { ...frame(BOTH), face: frame(BOTH).face.observation }, null,
  ];
  for (const invalid of cases) {
    const { display, painted, events, lifecycle, live } = fixture();
    display.draw(frame(BRAIN));
    await nextTurn();
    display.draw(frame(BOTH));
    assert.deepEqual(painted.map(({ id }) => id), [B]);
    assert.equal(display.draw(invalid), false);
    assert.deepEqual(painted, []);
    assert.equal(live.size, 0);
    const before = events.slice();
    await nextTurn();
    assert.deepEqual(events, before);
    assert.equal(display.draw(frame(MUSCLE)), false, 'recovery must request a new generation');
    await nextTurn();
    assert.equal(display.draw(frame(MUSCLE)), true);
    assert.deepEqual(painted.map(({ id, lease }) => [id, lease]), [[M, 3]]);
    assert.deepEqual(lifecycle(), [['acquire', B, 1], ['acquire', M, 2], ['release', B, 1],
      ['release', M, 2], ['acquire', M, 3]]);
    display.dispose();
  }
});

test('malformed, inherited and accessor preferences cannot select synthetic slots', () => {
  const { display, events } = fixture();
  let reads = 0;
  const bad = { brain: 'true', facial_muscles: true };
  const accessor = Object.create({ brain: true });
  Object.defineProperty(accessor, 'facialMuscles', { get() { reads++; return true; } });
  for (const anatomy of [frame(bad).anatomy, frame(accessor).anatomy,
    { enabled: true, mode: 'study', layers: BOTH }, { enabled: false, mode: 'motion', layers: BOTH },
    Object.assign([], frame(BOTH).anatomy), Object.assign(Object.create({}), frame(BOTH).anatomy),
    new Proxy({}, { getOwnPropertyDescriptor() { throw Error('trap'); } })]) {
    assert.equal(display.draw({ ...frame(BOTH), anatomy }), false);
  }
  assert.deepEqual(events, []);
  assert.equal(reads, 0);
  display.dispose();
});

test('dispose clears ready marks, releases pending work, and prevents later draws or acquisition', async () => {
  const { display, painted, events, lifecycle, live } = fixture();
  display.draw(frame(BRAIN));
  await nextTurn();
  display.draw(frame(BOTH));
  assert.deepEqual(painted.map(({ id }) => id), [B]);
  display.dispose();
  assert.deepEqual(painted, []);
  assert.deepEqual(lifecycle(), [['acquire', B, 1], ['acquire', M, 2], ['release', B, 1], ['release', M, 2]]);
  assert.equal(live.size, 0);
  const before = events.slice();
  await nextTurn();
  assert.equal(display.draw(frame(BOTH)), false);
  display.dispose();
  assert.deepEqual(events, before);
});

test('reentrant loss or disposal from fixture pose resolution cannot paint the outer tick', async () => {
  for (const action of [display => display.draw(null), display => display.dispose()]) {
    const { display, painted, lifecycle } = fixture();
    display.draw(frame(BRAIN));
    await nextTurn();
    display.draw(frame(BRAIN));
    assert.equal(display.draw(frame(BOTH, { poseFor() { action(display); return { matrix: IDENTITY }; } })), false);
    assert.deepEqual(painted, []);
    assert.deepEqual(lifecycle(), [['acquire', B, 1], ['release', B, 1]]);
    display.dispose();
  }
});

test('a failed partial draw retires its resources and clears the surface again', async () => {
  const { sink, painted, lifecycle, live } = traceSurface();
  const acquire = sink.acquire;
  sink.acquire = mark => {
    const lease = acquire(mark);
    return mark.id === M ? { ...lease, draw() { throw Error('surface unavailable'); } } : lease;
  };
  const display = createDevHeadLayerDisplay({ enabled: true, sink });
  display.draw(frame(BOTH));
  await nextTurn();
  assert.equal(display.draw(frame(BOTH)), false);
  assert.deepEqual(painted, []);
  assert.equal(live.size, 0);
  assert.deepEqual(lifecycle(), [['acquire', B, 1], ['acquire', M, 2], ['release', B, 1], ['release', M, 2]]);
  display.dispose();
});

test('a failed clear retires all resources before a later clear retry', async () => {
  const { sink, painted, lifecycle, live } = traceSurface();
  const clear = sink.clear;
  const display = createDevHeadLayerDisplay({ enabled: true, sink });
  display.draw(frame(BRAIN));
  await nextTurn();
  display.draw(frame(BRAIN));
  sink.clear = () => { throw Error('surface unavailable'); };
  assert.equal(display.draw(null), false);
  assert.equal(live.size, 0);
  assert.deepEqual(lifecycle(), [['acquire', B, 1], ['release', B, 1]]);
  sink.clear = clear;
  assert.equal(display.draw(null), false);
  assert.deepEqual(painted, []);
  display.dispose();
});

test('Canvas2D sink draws transformed strokes and clears in backing pixels without changing context state', async () => {
  assert.equal(typeof createDevHeadLayerCanvasSink, 'function', 'Canvas2D sink is not implemented');
  const stacks = [], operations = [];
  const context = {
    canvas: { width: 320, height: 240 },
    matrix: [2, 0, 0, 2, 14, 20], strokeStyle: '#000000', globalAlpha: 0.2,
    save() { stacks.push([this.matrix, this.strokeStyle, this.globalAlpha]); },
    restore() { [this.matrix, this.strokeStyle, this.globalAlpha] = stacks.pop(); },
    setTransform(...matrix) { this.matrix = matrix; },
    clearRect(...rect) { operations.push(['clear', this.matrix, rect]); },
    beginPath() { this.path = []; },
    moveTo(x, y) { this.path.push(['M', x, y]); },
    lineTo(x, y) { this.path.push(['L', x, y]); },
    setLineDash() {},
    stroke() { operations.push(['stroke', this.matrix, this.strokeStyle, this.path, this.globalAlpha]); },
  };
  const display = createDevHeadLayerDisplay({ enabled: true, sink: createDevHeadLayerCanvasSink(context) });
  const input = frame(BOTH, { matrix: ROTATED, mirrored: true });
  display.draw(input);
  await nextTurn();
  assert.deepEqual(operations, []);
  assert.equal(display.draw(input), true);
  const [first, second] = operations.filter(([kind]) => kind === 'stroke');
  assert.deepEqual(first[1].slice(0, 4), [-256, -192, 153.6, -204.8]);
  assert.deepEqual(second[1].slice(0, 4), first[1].slice(0, 4));
  assert.notDeepEqual(first[1].slice(4), second[1].slice(4), 'authored depth must move projected marks under rotation');
  assert.notEqual(first[2], second[2]);
  assert.notDeepEqual(first[3], second[3]);
  assert.ok(first[3].length > 6 && second[3].filter(([op]) => op === 'M').length >= 4);
  assert.equal(first[4], 1);
  display.dispose();
  assert.deepEqual(operations.at(-1), ['clear', [1, 0, 0, 1, 0, 0], [0, 0, 320, 240]]);
  assert.deepEqual(context.matrix, [2, 0, 0, 2, 14, 20]);
  assert.equal(context.strokeStyle, '#000000');
  assert.equal(context.globalAlpha, 0.2);
  assert.equal(stacks.length, 0);
});

// Canvas operations may invoke synchronous hooks before or after touching the backing pixels.
// Keep the mock's current path separate from the saved drawing state, as in Canvas2D.
function hookedCanvas() {
  const pixels = [], stack = [], hooks = {}, lifecycle = [];
  let path = [];
  let state = { matrix: [1, 0, 0, 1, 0, 0], color: '#000', alpha: 0.4 };
  const fire = name => { const hook = hooks[name]; delete hooks[name]; hook?.(); };
  const ctx = {
    canvas: { width: 320, height: 240 },
    get globalAlpha() { return state.alpha; }, set globalAlpha(value) { state.alpha = value; },
    set strokeStyle(value) { state.color = value; },
    save() { stack.push({ ...state }); }, restore() { state = stack.pop(); },
    setTransform(...matrix) { state.matrix = matrix; }, setLineDash() {},
    clearRect() { fire('beforeClear'); pixels.length = 0; fire('afterClear'); },
    beginPath() { fire('beforeBegin'); path = []; },
    moveTo(...point) { path.push(point); }, lineTo(...point) { path.push(point); },
    stroke() {
      fire('beforeStroke');
      if (path.length) pixels.push({ color: state.color, matrix: state.matrix });
      fire('afterStroke');
    },
  };
  const color = id => id === B ? '#1688aa' : '#ca5331';
  function create(owner = 'old') {
    const canvas = createDevHeadLayerCanvasSink(ctx);
    return createDevHeadLayerDisplay({ enabled: true, sink: {
      clear: canvas.clear,
      acquire(mark) {
        lifecycle.push([owner, 'acquire', mark.id]);
        const lease = canvas.acquire(mark);
        return { draw: lease.draw, release() { lifecycle.push([owner, 'release', mark.id]); lease.release(); } };
      },
    } });
  }
  return { ctx, hooks, stack, lifecycle, create, snapshot: () => pixels.slice(),
    marks: () => pixels.map(({ color: value }) => value === color(B) ? B : value === color(M) ? M : value) };
}

async function warmCanvas(rig, selection) {
  const display = rig.create();
  assert.equal(display.draw(frame(selection)), false);
  await nextTurn();
  assert.deepEqual(rig.marks(), []);
  assert.equal(display.draw(frame(selection)), true);
  return display;
}

for (const prewarmed of [false, true]) {
  test(`reentrant native clear preserves newest ${prewarmed ? 'ready frame' : 'pending selection'}`, async () => {
    const rig = hookedCanvas();
    const display = await warmCanvas(rig, prewarmed ? BOTH : BRAIN);
    const current = frame(MUSCLE, { follow: { translateX: 84 } });
    let nested;
    rig.hooks[prewarmed ? 'beforeClear' : 'afterClear'] = () => { nested = display.draw(current); };
    const outer = display.draw(frame(BRAIN));
    const initial = rig.marks();
    const events = rig.lifecycle.slice();
    await nextTurn();
    const settled = rig.marks();
    const next = display.draw(current);
    assert.deepEqual({ outer, nested, initial, settled, events, next, final: rig.marks() }, {
      outer: false, nested: prewarmed, initial: prewarmed ? [M] : [], settled: prewarmed ? [M] : [],
      events: prewarmed ? [['old', 'acquire', B], ['old', 'acquire', M], ['old', 'release', B]]
        : [['old', 'acquire', B], ['old', 'release', B], ['old', 'acquire', M]],
      next: true, final: [M],
    });
    display.dispose();
  });
}

for (const terminate of ['loss', 'dispose']) {
  test(`an in-flight Canvas stroke cannot repaint after ${terminate}`, async () => {
    const rig = hookedCanvas();
    const display = await warmCanvas(rig, BRAIN);
    rig.hooks.beforeStroke = () => terminate === 'loss' ? display.draw(null) : display.dispose();
    const outer = display.draw(frame(BRAIN));
    const immediate = rig.marks();
    await nextTurn();
    assert.deepEqual({ outer, immediate, settled: rig.marks(), events: rig.lifecycle }, {
      outer: false, immediate: [], settled: [], events: [['old', 'acquire', B], ['old', 'release', B]],
    });
    display.dispose();
  });
}

test('an old Canvas stroke cannot append its sibling after a newer pose paints', async () => {
  const rig = hookedCanvas();
  const display = await warmCanvas(rig, BOTH);
  const old = rig.snapshot();
  let fresh;
  rig.hooks.afterStroke = () => {
    assert.equal(display.draw(frame(BOTH, { follow: { translateX: 100 } })), true);
    fresh = rig.snapshot();
  };
  const outer = display.draw(frame(BOTH));
  assert.equal(outer, false);
  assert.notDeepEqual(fresh, old);
  assert.deepEqual(rig.marks(), [B, M]);
  assert.deepEqual(rig.snapshot(), fresh);
  display.dispose();
});

for (const prewarmed of [false, true]) {
  test(`disposed stroke cannot contaminate a ${prewarmed ? 'ready' : 'loading'} same-Canvas replacement`, async () => {
    const rig = hookedCanvas();
    const old = await warmCanvas(rig, BRAIN);
    const replacement = rig.create('new');
    if (prewarmed) {
      assert.equal(replacement.draw(frame(MUSCLE)), false);
      await nextTurn();
    }
    let nested;
    rig.hooks.beforeStroke = () => { old.dispose(); nested = replacement.draw(frame(MUSCLE)); };
    const outer = old.draw(frame(BRAIN));
    const immediate = rig.marks();
    await nextTurn();
    const settled = rig.marks();
    old.dispose();
    const next = replacement.draw(frame(MUSCLE));
    assert.deepEqual({ outer, nested, immediate, settled, next, final: rig.marks() }, {
      outer: false, nested: prewarmed, immediate: prewarmed ? [M] : [], settled: prewarmed ? [M] : [],
      next: true, final: [M],
    });
    replacement.dispose();
    assert.deepEqual(rig.marks(), []);
  });
}

test('post-stroke path failure still restores Canvas state and clears the incomplete frame', async () => {
  const rig = hookedCanvas();
  const display = await warmCanvas(rig, BRAIN);
  rig.hooks.afterStroke = () => { rig.hooks.beforeBegin = () => { throw Error('final beginPath failed'); }; };
  const outer = display.draw(frame(BRAIN));
  assert.deepEqual({ outer, marks: rig.marks(), depth: rig.stack.length, alpha: rig.ctx.globalAlpha, events: rig.lifecycle }, {
    outer: false, marks: [], depth: 0, alpha: 0.4, events: [['old', 'acquire', B], ['old', 'release', B]],
  });
  display.dispose();
});

for (const end of ['loss', 'dispose']) {
  test(`an erase fault during reconciliation cannot strand pixels after ${end}`, async () => {
    const rig = hookedCanvas();
    const display = await warmCanvas(rig, BRAIN);
    let faults = 0;
    rig.hooks.beforeStroke = () => {
      if (end === 'dispose') display.dispose();
      else display.draw(null);
      rig.hooks.beforeClear = () => { faults++; throw Error('one-shot unwind clear'); };
    };
    const returned = display.draw(frame(BRAIN));
    const immediate = rig.marks();
    await nextTurn();
    assert.equal(display.draw(null), false);
    display.dispose();
    assert.deepEqual({ returned, faults, immediate, settled: rig.marks(), lifecycle: rig.lifecycle }, {
      returned: false, faults: 1, immediate: [], settled: [], lifecycle: [['old', 'acquire', B], ['old', 'release', B]],
    });
  });
}

for (const fault of ['erase', 'path']) {
  test(`one-shot ${fault} failure during reconciliation preserves all of the accepted replacement`, async () => {
    const rig = hookedCanvas();
    const old = await warmCanvas(rig, BRAIN);
    const replacement = rig.create('new');
    const input = frame(BOTH, { follow: { translateX: 78 } });
    replacement.draw(input);
    await nextTurn();
    let nested, expected, faults = 0;
    const fail = () => { faults++; throw Error(`one-shot unwind ${fault}`); };
    rig.hooks.beforeClear = () => {
      nested = replacement.draw(input);
      expected = rig.snapshot();
      if (fault === 'erase') rig.hooks.beforeClear = fail;
      else rig.hooks.afterStroke = () => { rig.hooks.beforeBegin = fail; };
    };
    const outer = old.draw(frame(BRAIN));
    const pixels = rig.snapshot();
    old.dispose();
    await nextTurn();
    assert.deepEqual({ outer, nested, faults, pixels, settled: rig.snapshot(), alpha: rig.ctx.globalAlpha,
      saves: rig.stack.length, marks: rig.marks(), lifecycle: rig.lifecycle }, {
      outer: false, nested: true, faults: 1, pixels: expected, settled: expected, alpha: 0.4, saves: 0, marks: [B, M],
      lifecycle: [['old', 'acquire', B], ['new', 'acquire', B], ['new', 'acquire', M], ['old', 'release', B]],
    });
    assert.equal(replacement.draw(input), true, 'reconciliation may not retire the replacement leases');
    replacement.dispose();
  });
}

test('recurring pass-through clears have a fixed caller budget and safely blank without retiring leases', async () => {
  const rig = hookedCanvas();
  const display = await warmCanvas(rig, BOTH);
  const erase = rig.ctx.clearRect;
  const watchdog = 48; // Only prevents the known RED from hanging; GREEN must finish far earlier.
  let requests = 0, calls = 0, inside = false;
  rig.ctx.clearRect = function (...args) {
    calls++;
    if (!inside && requests < watchdog) {
      inside = true;
      try { display.draw(frame(BOTH, { follow: { translateX: ++requests } })); }
      finally { inside = false; }
    }
    return erase.apply(this, args);
  };
  assert.equal(display.draw(frame(BOTH)), false);
  rig.ctx.clearRect = erase;
  assert.ok(requests <= 5 && calls <= 9, `renderer exceeded its own budget: ${requests} hooks, ${calls} clears`);
  assert.deepEqual(rig.marks(), []);
  await nextTurn();
  assert.deepEqual(rig.marks(), []);
  assert.deepEqual(rig.lifecycle, [['old', 'acquire', B], ['old', 'acquire', M]]);
  assert.equal(display.draw(frame(BOTH)), true, 'next explicit tick uses the prewarmed leases');
  assert.deepEqual(rig.marks(), [B, M]);
  display.dispose();
});

for (const recovery of ['loss', 'dispose', 'replacement']) {
  test(`an unknown bitmap after repeated erase faults requires a proven clean before ${recovery}`, async () => {
    const rig = hookedCanvas();
    const display = await warmCanvas(rig, BRAIN);
    const erase = rig.ctx.clearRect;
    rig.hooks.beforeStroke = () => {
      display.draw(null);
      rig.ctx.clearRect = () => { throw Error('clear unavailable'); };
    };
    assert.equal(display.draw(frame(BRAIN)), false);
    assert.equal(display.draw(null), false);
    if (recovery === 'replacement') {
      const replacement = rig.create('new');
      const input = frame(MUSCLE);
      assert.equal(replacement.draw(input), false);
      await nextTurn();
      assert.equal(replacement.draw(input), false, 'a new owner cannot report success on an unknown bitmap');
      assert.ok(!rig.marks().includes(M));
      rig.ctx.clearRect = erase;
      replacement.draw(input);
      await nextTurn();
      assert.equal(replacement.draw(input), true);
      assert.deepEqual(rig.marks(), [M]);
      display.dispose();
      assert.deepEqual(rig.marks(), [M], 'old teardown cannot erase a healthy new owner');
      replacement.dispose();
    } else {
      rig.ctx.clearRect = erase;
      if (recovery === 'loss') assert.equal(display.draw(null), false);
      else display.dispose();
      assert.deepEqual(rig.lifecycle, [['old', 'acquire', B], ['old', 'release', B]]);
    }
    assert.deepEqual(rig.marks(), []);
  });
}
