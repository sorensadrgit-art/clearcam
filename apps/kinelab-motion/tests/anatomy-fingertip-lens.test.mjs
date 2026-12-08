import assert from 'node:assert/strict';
import test from 'node:test';
import * as api from '../src/anatomy/fingertip-lens.mjs';
import { createObservation } from '../src/anatomy/observation.mjs';
import { associateHand } from '../src/anatomy/subject-association.mjs';
import { LANDMARKS } from '../src/biomechanics/landmark-indices.mjs';

const { mapFingertipLens, selectFingertipLens } = api;
const STAMP = Object.freeze({ sessionToken: 11, frameId: 20, timeMs: 1000, width: 800, height: 400, quality: 'good' });
const VIEW = Object.freeze({ sourceWidth: 800, sourceHeight: 400, viewportWidth: 600, viewportHeight: 400 });
const MIRROR = Object.freeze({ ...VIEW, mirrored: true });
const COVER = Object.freeze({ ...MIRROR, viewportWidth: 400, viewportHeight: 800, fit: 'cover' });
const LEFT_TIP = Object.freeze({ x: 0.25, y: 0.25 });
const MANUAL = Object.freeze({ x: 0.5625, y: 0.75 });
const RADIUS = 0.125;
const point = (x, y, confidence) => ({ x, y, z: -9, ...confidence });
const xy = (x, y) => ({ x, y });

function observe(source, frame, image, world = null) {
  const observation = createObservation({ ...STAMP, ...frame, source, landmarks: { image, world } });
  assert.ok(observation, 'fixture must be minted by T05');
  return observation;
}

function body(frame = {}) {
  const image = Array(33).fill(null);
  image[LANDMARKS.LEFT_WRIST] = point(0.25, 0.5, { visibility: 0.9 });
  image[LANDMARKS.RIGHT_WRIST] = point(0.75, 0.5, { visibility: 0.9 });
  return { observation: observe('body', frame, image), subjectCount: 1 };
}

function candidate({ side = 'left', wristX = side === 'left' ? 0.25 : 0.75, tip = point(0.25, 0.25),
  frame = {}, source = 'hand', score = 0.9 } = {}) {
  const image = Array(21).fill(point(0.875, 0.125));
  image[0] = point(wristX, 0.5);
  image[8] = tip;
  const world = Array(21).fill(point(0.125, 0.875));
  return Object.freeze({ observation: observe(source, frame, image, world), handedness: side, score });
}

function options(candidates, { side = 'left', nowMs = STAMP.timeMs, bodyFrame, ...overrides } = {}) {
  return { mode: 'fingertip', hand: { side, candidates, nowMs }, body: body(bodyFrame), view: VIEW, radius: RADIUS,
    ...overrides };
}

function expected(source, center, image, view = VIEW, radius = RADIUS) {
  return { source, center, lens: { ...image, radius }, view: { fit: 'contain', mirrored: false, ...view } };
}

function checkTip(chosen, opts, center, image, message) {
  assert.deepEqual(mapFingertipLens(chosen.observation, opts), center, `${message}: viewport center`);
  assert.deepEqual(selectFingertipLens(chosen.observation, opts),
    expected('fingertip', center, image, opts.view, opts.radius), `${message}: original image center for T19`);
}

function checkHidden(observation, opts, message) {
  assert.equal(mapFingertipLens(observation, opts), null, message);
  assert.equal(selectFingertipLens(observation, opts), null, message);
}

// Any attempt to consult an inactive branch is observable, even if it catches errors.
function monitored(record) {
  const inspected = [];
  return { inspected, value: new Proxy(record, {
    get(target, key, receiver) {
      inspected.push(key);
      return Reflect.get(target, key, receiver);
    },
    getOwnPropertyDescriptor(target, key) {
      inspected.push(key);
      return Reflect.getOwnPropertyDescriptor(target, key);
    },
  }) };
}

function poison(record, key, touched) {
  return Object.defineProperty(record, key, { get() { touched.push(key); throw new Error('unexpected getter'); } });
}

test('exports only the two isolated lens functions', () => {
  assert.deepEqual(Object.keys(api), ['mapFingertipLens', 'selectFingertipLens']);
});

test('T20-P01 contain uses only image index 8 and keeps the T19 point in image units', () => {
  const hand = candidate();
  checkTip(hand, options([hand]), xy(0.25, 0.3125), LEFT_TIP, 'T20-P01');
});

test('T20-P02 mirror changes only the projected horizontal position', () => {
  const hand = candidate();
  checkTip(hand, options([hand], { view: MIRROR }), xy(0.75, 0.3125), LEFT_TIP, 'T20-P02');
});

test('T20-P05/P07 mirrored cover admits the interior and exact viewport edge', () => {
  for (const [id, image, center] of [
    ['T20-P05', xy(0.4375, 0.625), xy(0.75, 0.625)],
    ['T20-P07', xy(0.375, 0), xy(1, 0)],
  ]) {
    const hand = candidate({ tip: point(image.x, image.y) });
    checkTip(hand, options([hand], { view: COVER }), center, image, id);
  }
});

test('T20-P06 a cropped tracked point is not clamped and may use an in-view manual point instead', () => {
  for (const imageX of [0.25, 0.3749999999999999]) {
    const hand = candidate({ tip: point(imageX, 0.25) });
    const opts = options([hand], { view: COVER });
    checkHidden(hand.observation, opts, 'cropped tip must not clamp to the edge');
    assert.deepEqual(selectFingertipLens(hand.observation, { ...opts, manualCenter: MANUAL }),
      expected('manual', xy(0.25, 0.75), MANUAL, COVER));
  }
});

test('T20-P08 resize uses the replacement CSS view, not a DPR multiplier or a retained view', () => {
  const hand = candidate();
  const first = selectFingertipLens(hand.observation, options([hand], { view: MIRROR }));
  const resized = { ...MIRROR, viewportWidth: 800, viewportHeight: 400 };
  const touched = [];
  const opts = options([hand], { view: poison(resized, 'devicePixelRatio', touched), devicePixelRatio: 3 });
  checkTip(hand, opts, xy(0.75, 0.25), LEFT_TIP, 'T20-P08');
  assert.deepEqual(first, expected('fingertip', xy(0.75, 0.3125), LEFT_TIP, MIRROR));
  assert.deepEqual(touched, []);
});

test('complete T16 election holds both anatomical sides with either detector order and either mirror setting', () => {
  const left = candidate();
  const right = candidate({ side: 'right', tip: point(0.6875, 0.625) });
  for (const hands of [[left, right], [right, left]]) {
    for (const [winner, other, image, regular, mirrored] of [
      [left, right, LEFT_TIP, xy(0.25, 0.3125), xy(0.75, 0.3125)],
      [right, left, xy(0.6875, 0.625), xy(0.6875, 0.59375), xy(0.3125, 0.59375)],
    ]) {
      checkTip(winner, options(hands, { side: winner.handedness }), regular, image, 'unmirrored election');
      const opts = options(hands, { side: winner.handedness, view: MIRROR });
      checkTip(winner, opts, mirrored, image, 'mirrored election');
      checkHidden(other.observation, opts, 'a genuinely branded observation different from T16’s elected hand');
    }
  }
});

test('both orders of same-label and different-label rivals veto a nearby wrist match', () => {
  const hand = candidate();
  for (const side of ['left', 'right']) {
    const rival = candidate({ side, wristX: 0.28125, score: 0.99 });
    for (const batch of [[hand, rival], [rival, hand]]) {
      const opts = options(batch, { view: MIRROR });
      checkHidden(hand.observation, opts, 'full batch ambiguity');
      assert.deepEqual(selectFingertipLens(hand.observation, { ...opts, manualCenter: MANUAL }),
        expected('manual', xy(0.4375, 0.6875), MANUAL, MIRROR));
    }
  }
});

test('T16 must elect the exact supplied T05 observation, not a clone or a separately minted lookalike', () => {
  const hand = candidate();
  const clone = Object.freeze({ ...hand.observation });
  const lookalike = candidate().observation;
  assert.deepEqual(lookalike, hand.observation);
  assert.notEqual(lookalike, hand.observation);
  const opts = options([hand]);
  checkHidden(clone, opts, 'a structural clone cannot stand in for the elected identity');
  checkHidden(lookalike, opts, 'a separately branded identity not in the batch does not win');
  checkHidden(clone, options([Object.freeze({ ...hand, observation: clone })]), 'cloned carrier is not branded');
  checkTip(hand, opts, xy(0.25, 0.3125), LEFT_TIP, 'exact identity');
});

test('T16 rejects wrong generation, source, frame, time, dimensions, subject count, or wrist margin', () => {
  const hand = candidate();
  for (const bad of [
    candidate({ frame: { sessionToken: 12 } }), candidate({ source: 'face' }),
    candidate({ frame: { frameId: 21 } }), candidate({ frame: { timeMs: 999 } }),
    candidate({ frame: { width: 801 } }), candidate({ frame: { height: 401 } }),
  ]) {
    checkHidden(bad.observation, options([bad]), 'T16 does not accept a different frame carrier');
    checkHidden(hand.observation, options([hand, bad]), 'a malformed rival must not be filtered out');
  }
  checkHidden(hand.observation, options([hand], { body: { ...body(), subjectCount: 2 } }), 'not a single subject');
  const close = Array(33).fill(null);
  close[LANDMARKS.LEFT_WRIST] = point(0.25, 0.5, { visibility: 0.9 });
  close[LANDMARKS.RIGHT_WRIST] = point(0.265625, 0.5, { visibility: 0.9 });
  checkHidden(hand.observation, options([hand], { body: { observation: observe('body', {}, close), subjectCount: 1 } }),
    'opposite wrist lacks the T16 separation margin');
  checkTip(hand, options([hand]), xy(0.25, 0.3125), LEFT_TIP, 'single matched body');
});

test('the T16 source clock admits 250 ms exactly, but not 251 ms, future frames, or a missing clock', () => {
  const hand = candidate();
  checkTip(hand, options([hand], { nowMs: 1250 }), xy(0.25, 0.3125), LEFT_TIP, 'inclusive source-clock boundary');
  for (const nowMs of [1251, 999, '1250', NaN, Infinity]) {
    checkHidden(hand.observation, options([hand], { nowMs }), 'invalid source age');
  }
  checkHidden(hand.observation, options([hand], { hand: { side: 'left', candidates: [hand] } }), 'missing source clock');
});

test('T16 authenticated previous matches permit progress but reject duplicate or regressive frame/time', () => {
  const hand = candidate();
  function match(frame) {
    const prior = candidate({ frame });
    const opts = options([prior], { bodyFrame: frame, nowMs: frame.timeMs });
    const result = associateHand(opts.hand, opts.body);
    assert.equal(result?.observation, prior.observation, 'previous must be issued by T16');
    return result;
  }
  const prior = match({ frameId: 19, timeMs: 980 });
  checkTip(hand, options([hand], { previous: prior }), xy(0.25, 0.3125), LEFT_TIP, 'forward progress');
  for (const previous of [match({ frameId: 20, timeMs: 1000 }), match({ frameId: 21, timeMs: 990 }),
    match({ frameId: 19, timeMs: 1010 }), { ...prior }]) {
    checkHidden(hand.observation, options([hand], { previous }), 'nonforward or forged previous match');
  }
});

test('present tip confidence is inclusive at 0.5 and omitted confidence is not fabricated', () => {
  for (const confidence of [{ visibility: 0.5, presence: 0.5 }, { visibility: 0.5 }, { presence: 0.5 }, {}]) {
    const hand = candidate({ tip: point(0.25, 0.25, confidence) });
    checkTip(hand, options([hand]), xy(0.25, 0.3125), LEFT_TIP, 'tip confidence at boundary or absent');
    for (const key of ['visibility', 'presence']) {
      assert.equal(Object.hasOwn(hand.observation.landmarks.image[8], key), Object.hasOwn(confidence, key));
    }
  }
});

test('missing carrier and present-but-unusable index tip take separate loss paths', () => {
  const opts = options([], { view: MIRROR, manualCenter: MANUAL });
  const manual = expected('manual', xy(0.4375, 0.6875), MANUAL, MIRROR);
  assert.deepEqual(selectFingertipLens(null, opts), manual);
  const missing = candidate({ tip: null });
  const missingOpts = { ...opts, hand: { ...opts.hand, candidates: [missing] } };
  assert.equal(associateHand(missingOpts.hand, missingOpts.body), null, 'a null point does not qualify under T16');
  assert.equal(mapFingertipLens(missing.observation, missingOpts), null);
  assert.deepEqual(selectFingertipLens(missing.observation, missingOpts), manual);
  for (const tip of [point(0.25, 0.25, { visibility: 0.4999 }), point(0.25, 0.25, { presence: 0.4999 }),
    point(-0.01, 0.25), point(0.25, 1.01)]) {
    const hand = candidate({ tip });
    const handOpts = { ...opts, hand: { ...opts.hand, candidates: [hand] } };
    assert.equal(associateHand(handOpts.hand, handOpts.body)?.observation, hand.observation, 'wrist still associates');
    assert.equal(mapFingertipLens(hand.observation, handOpts), null);
    assert.deepEqual(selectFingertipLens(hand.observation, handOpts), manual);
  }
});

test('lens_lost_falls_back T20-P03/P04: repeated loss keeps the explicit manual point or hides; new frames reacquire', () => {
  const first = candidate();
  checkTip(first, options([first], { view: MIRROR, manualCenter: MANUAL }), xy(0.75, 0.3125), LEFT_TIP, 'before loss');
  const atLoss = { frameId: 21, timeMs: 1020 };
  const loss = candidate({ frame: { ...atLoss, quality: 'lost' } });
  const dropped = options([loss], { bodyFrame: atLoss, nowMs: 1020, view: MIRROR });
  const stale = options([first], { nowMs: 1251, view: MIRROR });
  for (const [observation, inputs] of [[loss.observation, dropped], [first.observation, stale],
    [loss.observation, dropped], [first.observation, stale]]) {
    checkHidden(observation, inputs, 'loss must not retain a prior center');
    assert.deepEqual(selectFingertipLens(observation, { ...inputs, manualCenter: MANUAL }),
      expected('manual', xy(0.4375, 0.6875), MANUAL, MIRROR), 'T20-P03');
  }
  const nextFrame = { frameId: 22, timeMs: 1040 };
  const next = candidate({ frame: nextFrame, tip: point(0.625, 0.5) });
  const opts = options([next], { bodyFrame: nextFrame, nowMs: 1040, view: MIRROR, manualCenter: MANUAL });
  checkTip(next, opts, xy(0.375, 0.5), xy(0.625, 0.5), 'T20-P04');
});

test('a source/view dimension mismatch cannot move the fingertip lens, but a valid view can still map manual', () => {
  const hand = candidate();
  for (const view of [{ ...MIRROR, sourceWidth: 1600, sourceHeight: 800 }, { ...VIEW, sourceHeight: 401 }]) {
    checkHidden(hand.observation, options([hand], { view }), 'view source must match the hand exactly');
  }
  const view = { ...MIRROR, sourceWidth: 1600, sourceHeight: 800 };
  assert.deepEqual(selectFingertipLens(hand.observation, options([hand], { view, manualCenter: MANUAL })),
    expected('manual', xy(0.4375, 0.6875), MANUAL, view));
});

test('absent, inherited, accessor, off, or nonliteral mode never inspects hand, view, or fallback', () => {
  const hand = candidate();
  const touched = [];
  const coercible = { [Symbol.toPrimitive]() { touched.push('coercion'); return 'fingertip'; } };
  for (const raw of [{}, { mode: 'off' }, { mode: 'Fingertip' }, { mode: null }, { mode: true },
    { mode: coercible }, Object.create({ mode: 'fingertip' }), poison({}, 'mode', touched)]) {
    for (const key of ['hand', 'body', 'previous', 'view', 'radius', 'manualCenter']) poison(raw, key, touched);
    const observed = monitored(raw);
    checkHidden(hand.observation, observed.value, 'only an own literal mode may activate the lens');
    assert.ok(observed.inspected.every(key => key === 'mode'));
  }
  const qualified = options([hand], { mode: 'off', manualCenter: MANUAL });
  checkHidden(hand.observation, qualified, 'off with both qualified inputs');
  const omitted = options([hand], { manualCenter: MANUAL });
  delete omitted.mode;
  checkHidden(hand.observation, omitted, 'omitted mode with both qualified inputs');
  assert.deepEqual(touched, []);
});

test('explicit manual mode always projects the manual point without consulting valid or poisoned hand evidence', () => {
  const hand = candidate();
  const opts = options([hand], { mode: 'manual', view: MIRROR, manualCenter: MANUAL });
  const manual = expected('manual', xy(0.4375, 0.6875), MANUAL, MIRROR);
  assert.deepEqual(selectFingertipLens(hand.observation, opts), manual);
  const mapperInputs = monitored(opts);
  assert.equal(mapFingertipLens(hand.observation, mapperInputs.value), null);
  assert.ok(mapperInputs.inspected.every(key => key === 'mode'));
  const touched = [];
  for (const key of ['hand', 'body', 'previous']) poison(opts, key, touched);
  const observed = monitored(opts);
  const observedHand = monitored(hand.observation);
  assert.deepEqual(selectFingertipLens(observedHand.value, observed.value), manual);
  assert.ok(!observed.inspected.some(key => ['hand', 'body', 'previous'].includes(key)));
  assert.deepEqual(observedHand.inspected, []);
  assert.deepEqual(touched, []);
});

test('tracking wins without even inspecting the manual fallback option when it is not needed', () => {
  const hand = candidate();
  const touched = [];
  const observed = monitored(poison(options([hand]), 'manualCenter', touched));
  assert.deepEqual(selectFingertipLens(hand.observation, observed.value),
    expected('fingertip', xy(0.25, 0.3125), LEFT_TIP));
  assert.ok(!observed.inspected.includes('manualCenter'));
  assert.deepEqual(touched, []);
});

test('invalid, missing, or cropped manual input hides instead of substituting a default', () => {
  const hand = candidate();
  const touched = [];
  for (const manualCenter of [null, undefined, {}, xy('0.5', 0.5), xy(0.5, Infinity),
    xy(0.5, -0.1), xy(1.01, 0.5), Object.create(MANUAL), poison({ y: 0.75 }, 'x', touched)]) {
    assert.equal(selectFingertipLens(hand.observation, options([hand], { mode: 'manual', manualCenter })), null);
  }
  assert.equal(selectFingertipLens(null, { mode: 'manual', view: COVER, radius: RADIUS, manualCenter: LEFT_TIP }), null);
  assert.deepEqual(selectFingertipLens(null, { mode: 'manual', view: COVER, radius: RADIUS, manualCenter: xy(0.375, 0) }),
    expected('manual', xy(1, 0), xy(0.375, 0), COVER));
  assert.deepEqual(touched, []);
});

test('radius must be own finite numeric data in (0, 0.5]; the mapper does not require a radius', () => {
  const hand = candidate();
  const touched = [];
  const coerced = { valueOf() { touched.push('coercion'); return 0.25; } };
  for (const radius of [undefined, null, 0, -0.1, 0.5000001, NaN, Infinity, '0.125', coerced]) {
    const opts = options([hand], { radius, manualCenter: MANUAL });
    assert.equal(selectFingertipLens(hand.observation, opts), null);
    assert.equal(selectFingertipLens(hand.observation, { ...opts, mode: 'manual' }), null);
  }
  const accessor = poison(options([hand]), 'radius', touched);
  assert.equal(selectFingertipLens(hand.observation, accessor), null);
  assert.deepEqual(mapFingertipLens(hand.observation, accessor), xy(0.25, 0.3125));
  for (const radius of [0.5, Number.MIN_VALUE]) {
    assert.deepEqual(selectFingertipLens(hand.observation, options([hand], { radius })),
      expected('fingertip', xy(0.25, 0.3125), LEFT_TIP, VIEW, radius));
  }
  assert.deepEqual(touched, []);
});

test('malformed views hide regardless of mode, including inherited required dimensions', () => {
  const hand = candidate();
  const touched = [];
  for (const view of [undefined, null, [], {}, Object.create(VIEW), ...[
    ['sourceWidth', 800.5], ['sourceWidth', '800'], ['sourceWidth', Number.MAX_SAFE_INTEGER + 1],
    ['sourceHeight', 0], ['sourceHeight', -400], ['sourceHeight', Infinity],
    ['viewportWidth', 0], ['viewportWidth', 4096.01], ['viewportWidth', NaN],
    ['viewportHeight', '400'], ['viewportHeight', Infinity], ['viewportHeight', 4097],
    ['fit', 'stretch'], ['fit', null], ['mirrored', 'true'], ['mirrored', null],
  ].map(([key, value]) => ({ ...VIEW, [key]: value })),
    poison({ ...VIEW }, 'sourceWidth', touched), poison({ ...VIEW }, 'fit', touched), poison({ ...VIEW }, 'mirrored', touched)]) {
    const opts = options([hand], { view, manualCenter: MANUAL });
    checkHidden(hand.observation, opts, 'invalid view');
    assert.equal(selectFingertipLens(hand.observation, { ...opts, mode: 'manual' }), null);
  }
  const bigger = { ...VIEW, viewportWidth: 4096, viewportHeight: 4096 };
  checkTip(hand, options([hand], { view: bigger }), xy(0.25, 0.375), LEFT_TIP, 'inclusive CSS cap');
  const fractional = { ...VIEW, viewportWidth: 600.5, viewportHeight: 300.25 };
  checkTip(hand, options([hand], { view: fractional }), xy(0.25, 0.25), LEFT_TIP, 'fractional CSS dimensions');
  assert.deepEqual(touched, []);
});

test('any own or inherited follow field is rejected without evaluating it', () => {
  const hand = candidate();
  const touched = [];
  const inherited = Object.assign(Object.create(poison({}, 'follow', touched)), VIEW);
  for (const view of [{ ...VIEW, follow: undefined }, { ...VIEW, follow: null }, { ...VIEW, follow: false },
    poison({ ...VIEW }, 'follow', touched), inherited]) {
    const opts = options([hand], { view, manualCenter: MANUAL });
    checkHidden(hand.observation, opts, 'follow belongs to a separate CSS stage');
    assert.equal(selectFingertipLens(hand.observation, { ...opts, mode: 'manual' }), null);
  }
  assert.deepEqual(touched, []);
});

test('own data defaults ignore inherited mirror/fit and do not execute active option accessors', () => {
  const hand = candidate();
  const touched = [];
  const defaults = { ...VIEW, fit: undefined, mirrored: undefined };
  const inheritedView = Object.assign(Object.create({ fit: 'cover', mirrored: true }), VIEW);
  const normal = expected('fingertip', xy(0.25, 0.3125), LEFT_TIP);
  for (const view of [defaults, inheritedView, Object.assign(Object.create(null), VIEW)]) {
    assert.deepEqual(selectFingertipLens(hand.observation, options([hand], { view, previous: undefined })), normal);
  }
  for (const key of ['hand', 'body', 'previous']) {
    const opts = poison(options([hand], { manualCenter: MANUAL }), key, touched);
    assert.equal(mapFingertipLens(hand.observation, opts), null);
    assert.deepEqual(selectFingertipLens(hand.observation, opts), expected('manual', xy(0.5625, 0.6875), MANUAL));
  }
  checkHidden(hand.observation, poison(options([hand]), 'view', touched));
  assert.equal(selectFingertipLens(null, poison({ mode: 'manual', view: VIEW, radius: RADIUS }, 'manualCenter', touched)), null);
  assert.deepEqual(touched, []);
});

test('the same option and view snapshots are used for projection and the T19 handoff', () => {
  const hand = candidate();
  const firstView = monitored({ ...MIRROR });
  let viewReads = 0;
  const opts = new Proxy(options([hand]), {
    getOwnPropertyDescriptor(target, key) {
      if (key === 'view') return { configurable: true, enumerable: true, value: viewReads++ === 0 ? firstView.value : COVER };
      return Reflect.getOwnPropertyDescriptor(target, key);
    },
  });
  assert.deepEqual(selectFingertipLens(hand.observation, opts),
    expected('fingertip', xy(0.75, 0.3125), LEFT_TIP, MIRROR));
  assert.equal(viewReads, 1);
  for (const axis of ['sourceWidth', 'sourceHeight', 'viewportWidth', 'viewportHeight', 'fit', 'mirrored']) {
    assert.equal(firstView.inspected.filter(key => key === axis).length, 1, `capture ${axis} once`);
  }
});

test('center and lens/view handoff are deeply frozen snapshots, independent of mutable caller data', () => {
  const view = { ...MIRROR };
  const manualCenter = { ...MANUAL };
  const opts = { mode: 'manual', view, radius: RADIUS, manualCenter };
  const result = selectFingertipLens(null, opts);
  const want = expected('manual', xy(0.4375, 0.6875), MANUAL, MIRROR);
  assert.deepEqual(result, want);
  assert.ok([result, result.center, result.lens, result.view].every(Object.isFrozen));
  manualCenter.x = 0.25;
  view.mirrored = false;
  opts.radius = 0.5;
  assert.deepEqual(result, want, 'prior handoff did not mutate with caller options');
  assert.deepEqual(selectFingertipLens(null, opts), expected('manual', xy(0.25, 0.6875), xy(0.25, 0.75), VIEW, 0.5));
  const hand = candidate();
  assert.ok(Object.isFrozen(mapFingertipLens(hand.observation, options([hand]))));
});

function viewportCase(view, image, extra = {}) {
  const frame = { width: view.sourceWidth, height: view.sourceHeight };
  const hand = candidate({ frame, tip: point(image.x, image.y) });
  const opts = options([hand], { view, bodyFrame: frame, ...extra });
  assert.equal(associateHand(opts.hand, opts.body)?.observation, hand.observation, 'fixture must be elected by T16');
  return [hand, opts];
}

function checkManualEdge(view, image, center, label) {
  const opts = { mode: 'manual', view, radius: RADIUS, manualCenter: image };
  assert.deepEqual(selectFingertipLens(null, opts), expected('manual', center, image, view), label);
}

function checkInterior(hand, opts, image, axis, near, across) {
  const other = axis === 'x' ? 'y' : 'x';
  const center = mapFingertipLens(hand.observation, opts);
  assert.ok(center, 'the strict interior point must be eligible despite CSS rounding');
  assert.ok(center[axis] >= 0 && center[axis] <= 1, 'normalized interior output stays in range');
  // This tolerance is for the rounded output only; eligibility above is exact.
  assert.ok(Math.abs(center[axis] - near) <= Number.EPSILON, 'the ordinary projection stays near the seam');
  assert.equal(center[other], across);
  assert.deepEqual(selectFingertipLens(hand.observation, opts), expected('fingertip', center, image, opts.view));
  checkManualEdge(opts.view, image, center, 'explicit manual uses the same interior and unmodified image point');
}

for (const [viewportWidth, viewportHeight] of [[411, 400], [805, 480]]) {
  test(`T20-R2 contain ${viewportWidth}: true width edges win over fallback and stay valid in manual`, () => {
    for (const mirrored of [false, true]) {
      const view = { ...VIEW, viewportWidth, viewportHeight, mirrored };
      // Width-limited contain fills width exactly, independently of CSS rounding.
      for (const edge of [0, 1]) {
        const image = xy(mirrored ? 1 - edge : edge, 0.5);
        const center = xy(edge, 0.5);
        const [hand, opts] = viewportCase(view, image, { manualCenter: MANUAL });
        checkTip(hand, opts, center, image, 'true edge must select fingertip, not fallback');
        checkManualEdge(view, image, center, 'true edge must select manual');
        assert.deepEqual(selectFingertipLens(null, { ...opts, manualCenter: image }),
          expected('manual', center, image, view), 'a valid manual fallback can itself lie on the true edge');
      }
    }
  });
}

test('T20-R2 contain: the first strict interior point survives negative rounded CSS', () => {
  const view = { ...VIEW, viewportWidth: 411 };
  const image = xy(Number.MIN_VALUE, 0.5); // Inside the image, and width is exactly filled.
  const [hand, opts] = viewportCase(view, image, { manualCenter: MANUAL });
  checkInterior(hand, opts, image, 'x', 0, 0.5);
});

const CENTER = xy(0.5, 0.5);
const LOW_SEAM = 2 ** -10;
const HIGH_SEAM = 1 - LOW_SEAM;
for (const axis of ['x', 'y']) {
  for (const mirrored of [false, true]) {
    test(`T20-R2 cover ${axis} mirror=${mirrored}: exact and interior neighbors enter, outside neighbors hide`, () => {
      // At scale one, both transposed cases crop one CSS pixel on either side.
      const horizontal = axis === 'x';
      const view = { sourceWidth: horizontal ? 1024 : 512, sourceHeight: horizontal ? 512 : 1024,
        viewportWidth: horizontal ? 1022 : 512, viewportHeight: horizontal ? 512 : 1022, fit: 'cover', mirrored };
      const across = !horizontal && mirrored ? 0.375 : 0.625;
      const at = u => horizontal ? xy(u, 0.625) : xy(0.625, u);
      const outsideResults = [];
      for (const [edge, seam, inside, outside] of [
        [0, LOW_SEAM, LOW_SEAM + 2 ** -62, LOW_SEAM - 2 ** -63],
        [1, HIGH_SEAM, HIGH_SEAM - 2 ** -53, HIGH_SEAM + 2 ** -53],
      ]) {
        const endpoint = horizontal && mirrored ? 1 - edge : edge;
        const expectEdge = horizontal ? xy(endpoint, across) : xy(across, endpoint);
        const boundary = at(seam);
        const [edgeHand, edgeOpts] = viewportCase(view, boundary);
        checkTip(edgeHand, edgeOpts, expectEdge, boundary, 'exact crop seam is in view');
        checkManualEdge(view, boundary, expectEdge, 'manual exact crop seam is in view');
        const interior = at(inside);
        checkInterior(...viewportCase(view, interior), interior, axis, endpoint, across);
        const cropped = at(outside);
        const [hand, opts] = viewportCase(view, cropped);
        outsideResults.push([
          mapFingertipLens(hand.observation, opts), selectFingertipLens(hand.observation, opts),
          selectFingertipLens(hand.observation, { ...opts, manualCenter: CENTER }),
          selectFingertipLens(null, { ...opts, mode: 'manual', manualCenter: cropped }),
        ]);
      }
      const fallback = [null, null, expected('manual', CENTER, CENTER, view), null];
      assert.deepEqual(outsideResults, [fallback, fallback], 'true outside neighbors may only use an in-view fallback');
    });
  }
}

test('T20-R2 exact-aspect and fractional cover edges normalize on both axes without a second projection', () => {
  const aspect = { ...VIEW, viewportWidth: 805, viewportHeight: 402.5 };
  const fractional = { ...VIEW, viewportWidth: 600.375, viewportHeight: 400.25, fit: 'cover' };
  // The fractional cover has 800.5 CSS px of content width; 600.375 is 3/4 of it.
  for (const fit of ['contain', 'cover']) {
    for (const mirrored of [false, true]) {
      const view = { ...aspect, fit, mirrored };
      for (const y of [0, 1]) {
        const image = xy(y, y);
        checkTip(...viewportCase(view, image), xy(mirrored ? 1 - y : y, y), image, 'both exact-aspect axes touch');
      }
      const cover = { ...fractional, mirrored };
      const image = xy(0.125, 0.625);
      checkTip(...viewportCase(cover, image), xy(mirrored ? 1 : 0, 0.625), image, 'fractional cover seam');
    }
  }
  const collapsed = { sourceWidth: 800, sourceHeight: 400, viewportWidth: Number.MIN_VALUE, viewportHeight: Number.MIN_VALUE };
  assert.equal(selectFingertipLens(null, { mode: 'manual', radius: RADIUS, view: collapsed, manualCenter: CENTER }),
    null, 'exact membership cannot rescue a view which T06 cannot project');
});

test('T20-R2 cover: unequal exact scale ratios that round to a tie do not admit an image endpoint', () => {
  // The height is one ULP above 411/2, so exact cover overhangs horizontally.
  const view = { ...VIEW, viewportWidth: 411, viewportHeight: 205.5 + 2 ** -45, fit: 'cover' };
  const [hand, opts] = viewportCase(view, xy(1, 0.5));
  checkHidden(hand.observation, opts, 'unequal ratios crop this right image endpoint');
  assert.equal(selectFingertipLens(null, { ...opts, mode: 'manual', manualCenter: xy(1, 0.5) }), null);
});

function viewOutputs(view) {
  const hand = candidate();
  const opts = options([hand], { view, manualCenter: MANUAL });
  return [mapFingertipLens(hand.observation, opts), selectFingertipLens(hand.observation, opts),
    selectFingertipLens(null, { ...opts, mode: 'manual' })];
}

const HIDDEN_VIEW = [null, null, null];
for (const inherited of [false, true]) {
  test(`T20-R2 view: ${inherited ? 'inherited' : 'own'} follow descriptor vetoes a false has trap without getter reads`, () => {
    const touched = [];
    const holder = inherited ? {} : { ...VIEW };
    Object.defineProperty(holder, 'follow', { configurable: true, get() { touched.push('follow'); throw Error('getter'); } });
    const raw = inherited ? Object.assign(Object.create(Object.create(holder)), VIEW) : holder;
    const wrapped = new Proxy(raw, { has: (target, key) => key === 'follow' ? false : Reflect.has(target, key) });
    const actual = viewOutputs(wrapped);
    assert.deepEqual(touched, [], 'follow must not be read as a value');
    assert.deepEqual(actual, HIDDEN_VIEW, 'an observable follow descriptor vetoes all active lens paths');
  });
}

test('T20-R2 view: positive has and throwing reflection fail closed; off never reflects the view', () => {
  const fail = () => { throw Error('view reflection unavailable'); };
  const broken = [
    new Proxy(VIEW, { has: (_target, key) => key === 'follow' }),
    new Proxy(VIEW, { has: fail }),
    new Proxy(VIEW, { getOwnPropertyDescriptor(target, key) {
      if (key === 'follow') return fail();
      return Reflect.getOwnPropertyDescriptor(target, key);
    } }),
    new Proxy(VIEW, { getPrototypeOf: fail }),
  ];
  const offViewReads = [];
  const trap = () => { offViewReads.push('reflection'); return fail(); };
  checkHidden(null, { mode: 'off', view: new Proxy(VIEW, {
    has: trap, getPrototypeOf: trap, getOwnPropertyDescriptor: trap, get: trap,
  }) }, 'off does not inspect the view');
  assert.deepEqual(offViewReads, []);
  const clean = Object.assign(Object.create(null), VIEW);
  checkManualEdge(new Proxy(clean, {}), LEFT_TIP, xy(0.25, 0.3125), 'clean own-data wrapper is usable');
  assert.deepEqual(broken.map(viewOutputs), broken.map(() => HIDDEN_VIEW), 'throwing reflection cannot certify an untransformed view');
});

test('T20-R2 view: cyclic reported prototype chains cannot certify absence of follow', () => {
  const first = new Proxy({ ...VIEW }, { getPrototypeOf: () => second });
  const second = new Proxy({}, { getPrototypeOf: () => first });
  assert.deepEqual(viewOutputs(first), HIDDEN_VIEW, 'reject when prototype reflection revisits a node');
});

test('T20-R2 view: an endlessly changing reported prototype chain is bounded and rejected', () => {
  let visits = 0;
  function wrap(raw) {
    return new Proxy(raw, { getPrototypeOf() {
      if (++visits >= 1024) throw Error('test guard: reflection was not bounded');
      return wrap({});
    } });
  }
  const actual = viewOutputs(wrap({ ...VIEW }));
  assert.ok(visits < 1024, 'guard should be unreachable even when reported identities never repeat');
  assert.deepEqual(actual, HIDDEN_VIEW, 'never assume absence on an unterminated prototype chain');
});

function allActiveViewPaths(view) {
  const onLoss = selectFingertipLens(null, { mode: 'fingertip', view, radius: RADIUS, manualCenter: MANUAL });
  return [...viewOutputs(view), onLoss];
}

for (const inherited of [false, true]) {
  test(`T20-R3 view: ${inherited ? 'inherited' : 'own'} follow visible only in the key list vetoes every active path`, () => {
    const touched = [];
    const target = Object.defineProperty(inherited ? Object.create(null) : { ...VIEW }, 'follow', {
      configurable: true,
      get() { touched.push('follow'); throw Error('the follow getter must not run'); },
    });
    const holder = new Proxy(target, {
      has: (object, key) => key !== 'follow' && Reflect.has(object, key),
      getOwnPropertyDescriptor: (object, key) => key === 'follow' ? undefined : Reflect.getOwnPropertyDescriptor(object, key),
    });
    const view = inherited ? Object.assign(Object.create(Object.create(holder)), VIEW) : holder;
    assert.equal('follow' in view, false);
    assert.equal(Reflect.getOwnPropertyDescriptor(holder, 'follow'), undefined);
    const keys = Reflect.ownKeys(holder);
    assert.ok(keys.includes('follow'));
    const actual = allActiveViewPaths(view);
    assert.deepEqual(touched, [], 'the follow getter must stay untouched');
    assert.deepEqual(Reflect.ownKeys(holder), keys, 'the listed property is stable across calls');
    assert.deepEqual(actual, [null, null, null, null], 'listed follow must veto mapping, tracking, manual and fallback');
  });
}

test('T20-R3 view: throwing own-key reflection rejects every active path', () => {
  const ownKeys = () => { throw Error('cannot enumerate this view'); };
  const own = new Proxy({ ...VIEW }, { ownKeys });
  const inherited = Object.assign(Object.create(new Proxy(Object.create(null), { ownKeys })), VIEW);
  assert.deepEqual([own, inherited].map(allActiveViewPaths), [[null, null, null, null], [null, null, null, null]],
    'throwing own-key reflection cannot certify an untransformed view');
});

test('T20-R3 view: clean own data still maps under a prototype with unrelated keys', () => {
  const proto = { mirrored: true, [Symbol('follow')]: null };
  const view = Object.assign(Object.create(proto), { ...VIEW, followed: false });
  const tip = expected('fingertip', xy(0.25, 0.3125), LEFT_TIP, VIEW);
  const manual = expected('manual', xy(0.5625, 0.6875), MANUAL, VIEW);
  assert.deepEqual(allActiveViewPaths(view), [xy(0.25, 0.3125), tip, manual, manual]);
});

test('T20-R3 view: off and invalid modes never request the view or enumerate its keys', () => {
  const touched = [];
  const view = new Proxy({ ...VIEW }, { ownKeys() { touched.push('ownKeys'); throw Error('inactive'); } });
  const hand = candidate();
  for (const mode of [undefined, 'off', 'Fingertip']) {
    const opts = monitored(options([hand], { mode, view, manualCenter: MANUAL }));
    checkHidden(hand.observation, opts.value, 'inactive mode must ignore the view');
    assert.ok(opts.inspected.every(key => key === 'mode'));
  }
  assert.deepEqual(touched, []);
});
