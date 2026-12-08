import assert from 'node:assert/strict';
import test from 'node:test';
import { createObservation } from '../src/anatomy/observation.mjs';
import { createProjection } from '../src/anatomy/projection.mjs';
import * as association from '../src/anatomy/subject-association.mjs';
import { LANDMARKS } from '../src/biomechanics/landmark-indices.mjs';

const { associateHand } = association;
const stamp = Object.freeze({
  sessionToken: 11, frameId: 20, timeMs: 1000, width: 512, height: 512, quality: 'good',
});
const previousStamp = Object.freeze({ frameId: 19, timeMs: 980 });
const point = (x, y = 0.5, confidence = {}) => ({ x, y, z: 0, ...confidence });
const visible = (x, y = 0.5, confidence = {}) => point(x, y, { visibility: 0.9, ...confidence });

function observe(source, image, overrides) {
  const observation = createObservation({
    ...stamp, ...overrides, source, landmarks: { image, world: null },
  });
  assert.ok(observation, 'fixture must be a genuine T05 observation');
  return observation;
}

function bodyFrame({ left = visible(0.25), right = visible(0.75), source = 'body', frame = {} } = {}) {
  const image = Array(33).fill(null);
  image[LANDMARKS.NOSE] = visible(0.5, 0.2);
  image[LANDMARKS.LEFT_WRIST] = left;
  image[LANDMARKS.RIGHT_WRIST] = right;
  return { observation: observe(source, image, frame), subjectCount: 1 };
}

function candidate(handedness, wrist, { score = 0.9, frame = {}, source = 'hand', image } = {}) {
  const points = image ?? [wrist, ...Array(20).fill(point(0.5, 0.25))];
  return Object.freeze({ observation: observe(source, points, frame), handedness, score });
}

const batch = (candidates, side = 'left', nowMs = stamp.timeMs) => ({ candidates, side, nowMs });

function assertMatch(result, hand, side) {
  assert.ok(result, `expected a ${side} association`);
  assert.deepEqual(result, { side, observation: hand.observation });
  assert.equal(result.observation, hand.observation, 'keep the exact branded T05 identity');
  assert.ok(Object.isFrozen(result));
  return result;
}

function earlier(frame = {}, { side = 'left', wrist = point(0.25), left, right } = {}) {
  const at = { ...previousStamp, ...frame };
  const hand = candidate(side, wrist, { frame: at });
  const body = bodyFrame({ frame: at, left, right });
  return assertMatch(associateHand(batch([hand], side, at.timeMs), body), hand, side);
}

test('exports only the association function', () => {
  assert.deepEqual(Object.keys(association), ['associateHand']);
  assert.equal(typeof associateHand, 'function');
});

test('each of two separated hands binds its own body wrist in either detector order', () => {
  const body = bodyFrame({ frame: { quality: 'partial' } });
  const left = candidate('left', point(0.27), { frame: { quality: 'partial' } });
  const right = candidate('right', point(0.72));
  for (const hands of [[left, right], [right, left]]) {
    assertMatch(associateHand(batch(hands, 'left'), body), left, 'left');
    assertMatch(associateHand(batch(hands, 'right'), body), right, 'right');
  }
});

test('two eligible candidates of the same label near one wrist are ambiguous in either order', () => {
  const body = bodyFrame();
  for (const [side, x, alternateX] of [['left', 0.25, 0.32], ['right', 0.75, 0.68]]) {
    const a = candidate(side, point(x));
    const b = candidate(side, point(alternateX), { score: 0.99 });
    assert.equal(associateHand(batch([a, b], side), body), null);
    assert.equal(associateHand(batch([b, a], side), body), null);
    assert.equal(associateHand(batch([a, a], side), body), null);
  }
});

test('an eligible differently labeled candidate near the same wrist also vetoes both orders', () => {
  for (const [side, other, x, alternateX] of [
    ['left', 'right', 0.25, 0.32], ['right', 'left', 0.75, 0.68],
  ]) {
    const body = bodyFrame();
    const a = candidate(side, point(x));
    const b = candidate(other, point(alternateX));
    assert.equal(associateHand(batch([a, b], side), body), null);
    assert.equal(associateHand(batch([b, a], side), body), null);
  }
});

test('a duplicate label far from the requested wrist does not veto a unique match', () => {
  const near = candidate('left', point(0.25));
  const far = candidate('left', point(0.75));
  assertMatch(associateHand(batch([far, near]), bodyFrame()), near, 'left');
});

test('swapped detector labels cannot be repaired by spatial proximity', () => {
  const body = bodyFrame();
  const left = candidate('left', point(0.75));
  const right = candidate('right', point(0.25));
  assert.equal(associateHand(batch([left, right], 'left'), body), null);
  assert.equal(associateHand(batch([right, left], 'right'), body), null);
});

test('crossed x-order still uses the named body wrist, not image-left or image-right', () => {
  const body = bodyFrame({ left: visible(0.75), right: visible(0.25) });
  const left = candidate('left', point(0.75));
  const right = candidate('right', point(0.25));
  assertMatch(associateHand(batch([left, right], 'left'), body), left, 'left');
  assertMatch(associateHand(batch([left, right], 'right'), body), right, 'right');
});

test('near-crossed wrists with insufficient separation never bind', () => {
  const body = bodyFrame({ left: visible(0.3125), right: visible(0.25) });
  assert.equal(associateHand(batch([candidate('left', point(0.28125))]), body), null);
  assert.equal(associateHand(batch([candidate('left', point(0.2875))]), body), null);
  const coincident = bodyFrame({ left: visible(0.25), right: visible(0.25) });
  assert.equal(associateHand(batch([candidate('left', point(0.25))]), coincident), null);
});

test('both body wrists are required, in bounds, visible and present when presence is supplied', () => {
  const left = candidate('left', point(0.25));
  const right = candidate('right', point(0.75));
  const invalid = [
    null, point(0.5), visible(0.5, 0.5, { visibility: 0.4999 }),
    visible(0.5, 0.5, { presence: 0.4999 }), visible(-0.0001), visible(1.0001),
    visible(0.5, -0.0001), visible(0.5, 1.0001),
  ];
  for (const badWrist of invalid) {
    assert.equal(associateHand(batch([left]), bodyFrame({ right: badWrist })), null);
    assert.equal(associateHand(batch([right], 'right'), bodyFrame({ left: badWrist })), null);
  }
});

test('handedness and wrist confidence floors include their exact boundary', () => {
  const atFloor = { visibility: 0.5, presence: 0.5 };
  const body = bodyFrame({ left: point(0, 0, atFloor), right: point(1, 1, atFloor) });
  const left = candidate('left', point(0, 0, atFloor), { score: 0.7 });
  const right = candidate('right', point(1, 1), { score: 1 });
  assertMatch(associateHand(batch([left, right]), body), left, 'left');
  assertMatch(associateHand(batch([right, left], 'right'), body), right, 'right');
});

test('well-formed candidates below confidence or outside the image neither bind nor veto', () => {
  const body = bodyFrame({ left: visible(0, 0) });
  const left = candidate('left', point(0, 0));
  const ineligible = [
    candidate('left', point(0, 0), { score: 0.6999 }),
    candidate('left', point(0, 0, { visibility: 0.4999 })),
    candidate('left', point(0, 0, { presence: 0.4999 })),
    candidate('left', point(-0.01, 0)), candidate('left', point(0, -0.01)),
  ];
  for (const hand of ineligible) {
    assert.equal(associateHand(batch([hand]), body), null);
    assertMatch(associateHand(batch([hand, left]), body), left, 'left');
    assertMatch(associateHand(batch([left, hand]), body), left, 'left');
  }
});

test('candidate and competitor wrist radii include exactly 0.12 short-axis units', () => {
  const body = bodyFrame({ left: visible(0) });
  const edge = candidate('left', point(0.12));
  const outside = candidate('left', point(0.12000000000000001));
  assertMatch(associateHand(batch([edge]), body), edge, 'left');
  assert.equal(associateHand(batch([outside]), body), null);
  const atWrist = candidate('left', point(0));
  const competitor = candidate('right', point(0.12));
  assert.equal(associateHand(batch([atWrist, competitor]), body), null);
  assertMatch(associateHand(batch([outside, atWrist]), body), atWrist, 'left');
});

test('the opposite-wrist margin includes exactly 0.04 short-axis units', () => {
  const left = candidate('left', point(0));
  const atMargin = bodyFrame({ left: visible(0), right: visible(0.04) });
  const below = bodyFrame({ left: visible(0), right: visible(0.039999999999999994) });
  assertMatch(associateHand(batch([left]), atMargin), left, 'left');
  assert.equal(associateHand(batch([left]), below), null);
});

test('wrist radius is Euclidean in source pixels divided by the shorter source axis', () => {
  for (const [width, height, pass, fail] of [
    [1024, 512, point(0.25, 0.35), point(0.35, 0.25)],
    [512, 1024, point(0.35, 0.25), point(0.25, 0.35)],
    [512, 512, point(0.32, 0.32), point(0.34, 0.34)],
  ]) {
    const frame = { width, height };
    const body = bodyFrame({ left: visible(0.25, 0.25), right: visible(0.75, 0.75), frame });
    const inside = candidate('left', pass, { frame });
    assertMatch(associateHand(batch([inside]), body), inside, 'left');
    assert.equal(associateHand(batch([candidate('left', fail, { frame })]), body), null);
  }
});

test('the actual T06 display mirror reverses projected x-order without changing anatomical labels', () => {
  const body = bodyFrame();
  const left = candidate('left', point(0.25));
  const right = candidate('right', point(0.75));
  const authored = [right, left];
  for (const mirrored of [false, true]) {
    const projection = createProjection({
      sourceWidth: stamp.width, sourceHeight: stamp.height,
      viewportWidth: 960, viewportHeight: 540, mirrored,
    });
    const x = hand => projection.imageToDisplay(hand.observation.landmarks.image[0]).x;
    assert.equal(x(left) > x(right), mirrored, 'only the display reverses x-order');
    assertMatch(associateHand(batch(authored, 'left'), body), left, 'left');
    assertMatch(associateHand(batch(authored, 'right'), body), right, 'right');
  }
});

test('unknown, zero, or multiple subjects cannot be inferred from a valid body pose', () => {
  const body = bodyFrame();
  const left = candidate('left', point(0.25));
  for (const subjectCount of [undefined, null, 0, 2, '1', true]) {
    assert.equal(associateHand(batch([left]), { ...body, subjectCount }), null);
  }
  assert.equal(associateHand(batch([left]), { observation: body.observation }), null);
});

test('body must be a fresh non-lost T05 body observation, not a clone or another source', () => {
  const left = candidate('left', point(0.25));
  const body = bodyFrame();
  for (const invalidBody of [
    { ...body, observation: Object.freeze({ ...body.observation }) },
    bodyFrame({ source: 'face' }), bodyFrame({ frame: { quality: 'lost' } }),
    bodyFrame({ frame: { timeMs: 749.5 } }), bodyFrame({ frame: { timeMs: 1000.5 } }),
  ]) {
    assert.equal(associateHand(batch([left]), invalidBody), null);
  }
});

test('a mismatched batch member invalidates the whole batch even if it would not compete', () => {
  const body = bodyFrame();
  const left = candidate('left', point(0.25));
  for (const frame of [{ sessionToken: 12 }, { frameId: 19 }, { timeMs: 999.5 },
    { timeMs: 749.5 }, { timeMs: 1000.5 }, { width: 513 }, { height: 513 }, { quality: 'lost' }]) {
    const bad = candidate('right', point(0.75), { frame });
    assert.equal(associateHand(batch([left, bad]), body), null);
    assert.equal(associateHand(batch([bad, left]), body), null);
  }
});

test('current observations accept inclusive age on the supplied monotonic clock only', () => {
  const left = candidate('left', point(0.25));
  const body = bodyFrame();
  for (const nowMs of [1000, 1250]) {
    assertMatch(associateHand(batch([left], 'left', nowMs), body), left, 'left');
  }
  for (const nowMs of [999.999, 1250.001, '1000', -1, NaN, Infinity, null]) {
    assert.equal(associateHand(batch([left], 'left', nowMs), body), null);
  }
  const frame = { sessionToken: 0, frameId: 0, timeMs: 0 };
  const first = candidate('left', point(0.25), { frame });
  assertMatch(associateHand(batch([first], 'left', 0), bodyFrame({ frame })), first, 'left');
});

test('requires a dense bounded candidate array and an exact requested side', () => {
  const left = candidate('left', point(0.25));
  const body = bodyFrame();
  const sparse = Array(2);
  sparse[0] = left;
  Object.setPrototypeOf(sparse, Object.assign(Object.create(Array.prototype), { 1: left }));
  for (const candidates of [[], sparse, [left, left, left], { 0: left, length: 1 }, null]) {
    assert.equal(associateHand(batch(candidates), body), null);
  }
  for (const side of ['Left', 'RIGHT', ' left', '', null, 0]) {
    assert.equal(associateHand(batch([left], side), body), null);
  }
  assert.equal(associateHand(batch([left]), null), null);
  assert.equal(associateHand(null, body), null);
});

test('a malformed candidate never disappears from an otherwise matchable batch', () => {
  const body = bodyFrame();
  const left = candidate('left', point(0.25));
  const far = candidate('right', point(0.75));
  const missingFinger = [...far.observation.landmarks.image];
  missingFinger[17] = null;
  const malformed = [
    null, { ...far }, Object.freeze(Object.create(far)),
    Object.freeze({ ...far, observation: Object.freeze({ ...far.observation }) }),
    candidate('Right', point(0.75)), candidate('right', point(0.75), { source: 'face' }),
    candidate('right', point(0.75), { image: missingFinger }),
    candidate('right', point(0.75), { image: Array(20).fill(point(0.75)) }),
    candidate('right', point(0.75), { image: Array(42).fill(point(0.75)) }),
    ...[-0.01, 1.01, '0.9', NaN, Infinity, null].map(score => candidate('right', point(0.75), { score })),
  ];
  for (const bad of malformed) {
    assert.equal(associateHand(batch([left, bad]), body), null);
    assert.equal(associateHand(batch([bad, left]), body), null);
  }
});

test('an accessor cannot masquerade as data in an otherwise plausible batch', () => {
  const left = candidate('left', point(0.25));
  const right = candidate('right', point(0.75));
  const body = bodyFrame();
  let reads = 0;
  const accessor = Object.freeze({ ...right, get score() { reads++; return 0.9; } });
  const slot = [left, right];
  Object.defineProperty(slot, '1', { get() { reads++; return right; } });
  const candidateGetter = { get candidates() { reads++; return [left]; }, side: 'left', nowMs: 1000 };
  const bodyGetter = { get observation() { reads++; return body.observation; }, subjectCount: 1 };
  for (const hands of [batch([left, accessor]), batch(slot), candidateGetter]) {
    assert.equal(associateHand(hands, body), null);
  }
  assert.equal(associateHand(batch([left]), bodyGetter), null);
  assert.equal(reads, 0);
});

test('previous must be the exact match identity, not any copy or the underlying observation', () => {
  const prior = earlier();
  const left = candidate('left', point(0.25));
  const body = bodyFrame();
  for (const bad of [Object.freeze({ ...prior }), prior.observation, Object.create(prior), {}, false, 0]) {
    assert.equal(associateHand(batch([left]), body, bad), null);
  }
  assertMatch(associateHand(batch([left]), body, prior), left, 'left');
});

test('previous frame ID and previous time must each be strictly earlier', () => {
  const left = candidate('left', point(0.25));
  const body = bodyFrame();
  for (const frame of [
    { frameId: 20, timeMs: 999 }, { frameId: 19, timeMs: 1000 },
    { frameId: 21, timeMs: 999 }, { frameId: 19, timeMs: 1001 },
    { frameId: 20, timeMs: 1000 },
  ]) {
    assert.equal(associateHand(batch([left]), body, earlier(frame)), null);
  }
  assertMatch(associateHand(batch([left]), body, earlier()), left, 'left');
});

test('previous must retain the elected side, session and both source dimensions', () => {
  const left = candidate('left', point(0.25));
  const body = bodyFrame();
  const prior = [
    earlier({}, { side: 'right', wrist: point(0.75) }), earlier({ sessionToken: 10 }),
    earlier({ width: 513 }), earlier({ height: 513 }),
  ];
  for (const mismatch of prior) {
    assert.equal(associateHand(batch([left]), body, mismatch), null);
  }
});

test('previous age includes exactly 250 ms on nowMs, not the gap between observations', () => {
  const nowMs = 1100;
  const left = candidate('left', point(0.25));
  const body = bodyFrame();
  const inputs = batch([left], 'left', nowMs);
  assertMatch(associateHand(inputs, body, earlier({ timeMs: 850 })), left, 'left');
  assert.equal(associateHand(inputs, body, earlier({ timeMs: 849.999 })), null);
});

test('previous compares to the elected hand wrist, with an inclusive movement radius', () => {
  const prior = earlier({}, { left: visible(0), wrist: point(0) });
  const body = bodyFrame({ left: visible(0.23) });
  const edge = candidate('left', point(0.12));
  assertMatch(associateHand(batch([edge]), body, prior), edge, 'left');
  const beyond = candidate('left', point(0.12000000000000001));
  assert.equal(associateHand(batch([beyond]), body, prior), null);
  const nearBody = candidate('left', point(0.34));
  const priorNearBody = earlier({}, { left: visible(0.2), wrist: point(0.2) });
  assert.equal(associateHand(batch([nearBody]), body, priorNearBody), null);
});

test('previous movement is aspect aware even if the current wrist exactly fits the body', () => {
  const frame = { width: 1024, height: 512 };
  const prior = earlier(frame);
  const body = bodyFrame({ left: visible(0.325), frame });
  const left = candidate('left', point(0.325), { frame });
  assert.equal(associateHand(batch([left]), body, prior), null);
  assertMatch(associateHand(batch([left]), body), left, 'left');
});

test('loss, occlusion and ambiguity yield null without preserving a pose; reset permits reacquisition', () => {
  const prior = earlier();
  const left = candidate('left', point(0.25));
  const simultaneous = candidate('right', point(0.26));
  const lost = candidate('left', point(0.25), { frame: { quality: 'lost' } });
  const body = bodyFrame();
  for (const hands of [[], [lost], [left, simultaneous], [simultaneous, left]]) {
    assert.equal(associateHand(batch(hands), body, prior), null);
  }
  assert.equal(associateHand(batch([left]), bodyFrame({ right: null }), prior), null);
  assert.equal(associateHand(batch([left]), { ...body, subjectCount: 2 }, prior), null);

  const frame = { sessionToken: 12, frameId: 21, timeMs: 1010 };
  const newBody = bodyFrame({ frame });
  const next = candidate('left', point(0.25), { frame });
  const input = batch([next], 'left', frame.timeMs);
  assert.equal(associateHand(input, newBody, prior), null);
  assertMatch(associateHand(input, newBody, null), next, 'left');
});

// Author positions as (long axis, short axis) and transpose without changing geometry.
function orientations(long, short) {
  return [
    { frame: { width: long, height: short }, xy: (u, v) => [u, v] },
    { frame: { width: short, height: long }, xy: (u, v) => [v, u] },
  ];
}

const shortAxisRadiusFrames = [...orientations(768, 576), ...orientations(800, 600)];

// These adjacent binary64 values straddle exact 3/25, with no long-axis delta.
const insideRadius = 0.12;
const outsideRadius = 0.12000000000000001;

test('non-square short-axis rounding cannot move a sole candidate across the radius', () => {
  for (const { frame, xy } of shortAxisRadiusFrames) {
    const body = bodyFrame({ left: visible(...xy(0, 0)), right: visible(...xy(0, 0.75)), frame });
    const inside = candidate('left', point(...xy(0, insideRadius)), { frame });
    const outside = candidate('left', point(...xy(0, outsideRadius)), { frame });
    assertMatch(associateHand(batch([inside]), body), inside, 'left');
    assert.equal(associateHand(batch([outside]), body), null, 'outside-radius wrist matched');
  }
});

test('non-square short-axis rounding cannot alter a competitor veto in either order', () => {
  for (const { frame, xy } of shortAxisRadiusFrames) {
    const body = bodyFrame({ left: visible(...xy(0, 0)), right: visible(...xy(0, 0.75)), frame });
    const primary = candidate('left', point(...xy(0, 0)), { frame });
    for (const label of ['left', 'right']) {
      const inside = candidate(label, point(...xy(0, insideRadius)), { frame });
      const outside = candidate(label, point(...xy(0, outsideRadius)), { frame });
      for (const hands of [[primary, inside], [inside, primary]]) {
        assert.equal(associateHand(batch(hands), body), null, 'in-range competitor was dropped');
      }
      for (const hands of [[primary, outside], [outside, primary]]) {
        assertMatch(associateHand(batch(hands), body), primary, 'left');
      }
    }
  }
});

test('non-square short-axis rounding cannot move a prior hand across the continuity radius', () => {
  for (const { frame, xy } of shortAxisRadiusFrames) {
    const right = visible(...xy(0, 0.75));
    const prior = earlier(frame, { wrist: point(...xy(0, 0)), left: visible(...xy(0, 0)), right });
    for (const [y, allowed] of [[insideRadius, true], [outsideRadius, false]]) {
      const hand = candidate('left', point(...xy(0, y)), { frame });
      const body = bodyFrame({ left: visible(...xy(0, y)), right, frame });
      const match = associateHand(batch([hand]), body, prior);
      if (allowed) assertMatch(match, hand, 'left');
      else assert.equal(match, null, 'outside-radius prior hand continued');
    }
  }
});

test('exact long-axis radius is inclusive but any nonzero perpendicular delta puts it outside', () => {
  for (const { frame, xy } of orientations(512, 400)) {
    const body = bodyFrame({ left: visible(...xy(0, 0)), right: visible(...xy(0.75, 0)), frame });
    // 3/32 of 512 px is exactly 48 px, the radius for a 400 px short axis.
    const edge = candidate('left', point(...xy(0.09375, 0)), { frame });
    assertMatch(associateHand(batch([edge]), body), edge, 'left');
    for (const [u, v] of [[0.09375000000000001, 0], [0.09375, Number.MIN_VALUE]]) {
      const outside = candidate('left', point(...xy(u, v)), { frame });
      assert.equal(associateHand(batch([outside]), body), null, 'nonzero outside distance was rounded away');
    }
  }
});

test('the exact nonzero 1/25 margin between two wrists is inclusive', () => {
  for (const { frame, xy } of orientations(512, 400)) {
    const hand = candidate('left', point(...xy(0.5625, 0.5)), { frame });
    const left = visible(...xy(0.5, 0.5));
    // Requested: 32 px. Opposite at 21/32: 48 px. The 16 px advantage is 400/25.
    for (const [u, allowed] of [[0.6562499999999999, false], [0.65625, true], [0.6562500000000001, true]]) {
      const match = associateHand(batch([hand]), bodyFrame({ left, right: visible(...xy(u, 0.5)), frame }));
      if (allowed) assertMatch(match, hand, 'left');
      else assert.equal(match, null, 'below-margin wrist matched');
    }
  }
});

test('non-square short-axis rounding cannot move a nonzero margin across 1/25', () => {
  for (const { frame, xy } of [...orientations(768, 576), ...orientations(1280, 720)]) {
    const hand = candidate('left', point(...xy(0.25, 0)), { frame });
    const left = visible(...xy(0.25, 0.015625));
    // Subtracting the exact dyadic 1/64 from these two adjacent values straddles 1/25.
    for (const [v, allowed] of [[0.055624999999999994, false], [0.055625, true]]) {
      const match = associateHand(batch([hand]), bodyFrame({ left, right: visible(...xy(0.25, v)), frame }));
      if (allowed) assertMatch(match, hand, 'left');
      else assert.equal(match, null, 'below-margin wrist matched');
    }
  }
});

test('non-square diagonal wrist radius uses both scaled source axes', () => {
  for (const { frame, xy } of orientations(512, 400)) {
    const body = bodyFrame({ left: visible(...xy(0, 0)), right: visible(...xy(0.75, 0)), frame });
    // Squared pixel distances 32² + 25² and 32² + 50² straddle 48².
    const inside = candidate('left', point(...xy(0.0625, 0.0625)), { frame });
    const outside = candidate('left', point(...xy(0.0625, 0.125)), { frame });
    assertMatch(associateHand(batch([inside]), body), inside, 'left');
    assert.equal(associateHand(batch([outside]), body), null);
  }
});

test('an opposite wrist that is closer cannot qualify as a positive advantage', () => {
  const frame = { width: 512, height: 400 };
  const hand = candidate('left', point(0.0625, 0), { frame });
  const body = bodyFrame({ left: visible(0, 0), right: visible(0.0625, 0), frame });
  // Requested wrist is 32 px away, opposite wrist is 0 px: wrong sign, not +32 px.
  assert.equal(associateHand(batch([hand]), body), null);
});
