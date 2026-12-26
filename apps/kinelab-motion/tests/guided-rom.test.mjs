import test from 'node:test';
import assert from 'node:assert/strict';
import { deriveGuidedRom, practiceTarget, scalePositions, GuidedRomController } from '../src/ui/guided-rom.mjs';

function landmarks() {
  return Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, visibility: 0.95, presence: 0.95 }));
}
function observed(overrides = {}) {
  return { live: true, usable: true, exerciseId: 'squat', angles: { leftKnee: 120 },
    landmarks: landmarks(), targetDeg: 70, ...overrides };
}

test('guided ROM explicitly converts interior knee angle to flexion and leaves original data unchanged', () => {
  const frame = observed();
  const model = deriveGuidedRom(frame);
  assert.equal(model.value, 60);
  assert.equal(model.title, 'Left knee bend');
  assert.equal(model.progress, 60 / 70 * 100);
  assert.equal(model.reached, false);
  assert.equal(frame.angles.leftKnee, 120);
});

test('arm elevation is not reversed and a chosen target has an explicit reached state', () => {
  const model = deriveGuidedRom(observed({ exerciseId: 'shoulder_abduction', angles: { leftShoulder: 85 }, targetDeg: 80 }));
  assert.equal(model.value, 85);
  assert.equal(model.progress, 100);
  assert.equal(model.reached, true);
  assert.match(model.cue, /No need to move farther/);
});

test('new sessions have no invented target and keep live angle available', () => {
  const model = deriveGuidedRom(observed({ targetDeg: '' }));
  assert.equal(model.value, 60);
  assert.equal(model.target, null);
  assert.equal(model.progress, null);
  assert.equal(model.reached, false);
});

test('target validation rejects blank, nonfinite, out-of-range and nonnumeric values', () => {
  for (const target of ['', null, undefined, 'bad', NaN, Infinity, -10, 0, 4, 181]) assert.equal(practiceTarget(target), null);
  assert.equal(practiceTarget('60'), 60);
  assert.equal(practiceTarget(180), 180);
  assert.equal(practiceTarget(5), 5);
});

test('held, rejected, unavailable, camera-off and starting frames never advance target progress', () => {
  for (const overrides of [{ held: true }, { rejected: true }, { usable: false }, { live: false }, { starting: true }]) {
    const model = deriveGuidedRom(observed({ targetDeg: 30, ...overrides }));
    assert.equal(model.value, null, JSON.stringify(overrides));
    assert.equal(model.progress, null);
    assert.equal(model.reached, false);
  }
});

test('one hidden endpoint rejects that angle even when the other two are strong', () => {
  const points = landmarks();
  points[27].visibility = 0.2;
  const model = deriveGuidedRom(observed({ landmarks: points, targetDeg: 30 }));
  assert.equal(model.value, null);
  assert.equal(model.reached, false);
});

test('out-of-frame, held and predicted points cannot appear as a live current angle', () => {
  for (const patch of [{ x: -0.01 }, { y: 1.02 }, { x: NaN }, { held: true }, { predicted: true },
    { isStale: true }, { displayOnly: true }, { isHeld: true }, { isPredicted: true }, { observed: false }]) {
    const points = landmarks();
    Object.assign(points[27], patch);
    assert.equal(deriveGuidedRom(observed({ landmarks: points })).value, null, JSON.stringify(patch));
  }
});

test('landmarks with visibility but no presence are supported; absent confidence is not manufactured', () => {
  const points = landmarks().map(({ presence, ...point }) => point);
  assert.equal(deriveGuidedRom(observed({ landmarks: points })).value, 60);
  delete points[27].visibility;
  assert.equal(deriveGuidedRom(observed({ landmarks: points })).value, null);
});

test('one valid limb stays measurable while the opposite chain drops out', () => {
  const points = landmarks();
  points[27].visibility = 0.1;
  const model = deriveGuidedRom(observed({ landmarks: points, angles: { leftKnee: 120, rightKnee: 140 } }));
  assert.equal(model.key, 'rightKnee');
  assert.equal(model.value, 40);
  assert.equal(deriveGuidedRom(observed({ landmarks: points, angles: { leftKnee: 120, rightKnee: 140 }, side: 'left' })).value, null);
});

test('near ties keep the selected side without averaging left and right', () => {
  const model = deriveGuidedRom(observed({ angles: { leftKnee: 100, rightKnee: 150 }, previousKey: 'rightKnee' }));
  assert.equal(model.key, 'rightKnee');
  assert.equal(model.value, 30);
});

test('positioning cue takes priority over target achievement', () => {
  const model = deriveGuidedRom(observed({ targetDeg: 20, framing: { status: 'partial', guidance: 'Turn side-on.' } }));
  assert.equal(model.cue, 'Turn side-on.');
});

test('free movement can choose elbow or trunk-thigh while hip label stays explicit', () => {
  assert.equal(deriveGuidedRom(observed({ exerciseId: 'free', joint: 'Elbow', angles: { leftElbow: 90 } })).value, 90);
  const model = deriveGuidedRom(observed({ exerciseId: 'free', joint: 'Hip', angles: { leftHip: 110 } }));
  assert.equal(model.value, 70);
  assert.match(model.title, /trunk–thigh/);
});

test('balance displays observed seconds, no invented angular target or target completion', () => {
  const model = deriveGuidedRom(observed({ exerciseId: 'single_leg_balance', holdSeconds: 4.2, feedback: 'Both feet down before a new hold.' }));
  assert.equal(model.kind, 'balance');
  assert.equal(model.value, 4.2);
  assert.equal(model.target, null);
  assert.equal(model.progress, null);
  assert.equal(model.reached, false);
  assert.equal(deriveGuidedRom(observed({ exerciseId: 'single_leg_balance', holdSeconds: 10, held: true })).value, null);
});

function fakeDocument() {
  const nodes = new Map();
  const timers = new Map();
  let serial = 0;
  const doc = {
    getElementById(id) {
      if (!nodes.has(id)) nodes.set(id, { textContent: '', value: id === 'analysis-mode' ? 'squat' : id === 'guided-side' ? 'auto' : id === 'guided-joint' ? 'Knee' : '',
        dataset: {}, hidden: false, attributes: {}, listeners: {}, classList: { toggle() {} },
        setAttribute(name, value) { this.attributes[name] = value; }, removeAttribute(name) { delete this.attributes[name]; },
        addEventListener(name, fn) { this.listeners[name] = fn; }, removeEventListener(name) { delete this.listeners[name]; } });
      return nodes.get(id);
    },
    defaultView: { clearTimeout(id) { timers.delete(id); }, setTimeout(fn) { timers.set(++serial, fn); return serial; } },
  };
  return { doc, nodes, timers };
}

test('controller keeps peaks only for accepted observations and clears them on reset', () => {
  const { doc, nodes } = fakeDocument();
  const controller = new GuidedRomController({ document: doc });
  controller.update(observed());
  assert.equal(nodes.get('guided-current').textContent, '60');
  assert.equal(nodes.get('guided-best').textContent, '60°');
  controller.update(observed({ held: true, angles: { leftKnee: 30 } }));
  assert.equal(nodes.get('guided-current').textContent, '—');
  assert.equal(nodes.get('guided-best').textContent, '60°');
  assert.equal(nodes.get('guided-progress').attributes['aria-valuenow'], undefined);
  controller.reset();
  assert.equal(nodes.get('guided-best').textContent, '—');
});

test('controller clears stale readings and cancels expiry on disposal', () => {
  const { doc, nodes, timers } = fakeDocument();
  const controller = new GuidedRomController({ document: doc });
  controller.update(observed());
  assert.equal(timers.size, 1);
  [...timers.values()][0]();
  assert.equal(nodes.get('guided-current').textContent, '—');
  assert.equal(controller.model.reached, false);
  controller.dispose();
  assert.equal(timers.size, 0);
});

test('controller exercise switch cannot reuse the previous exercise peak', () => {
  const { doc, nodes } = fakeDocument();
  const controller = new GuidedRomController({ document: doc });
  controller.update(observed());
  nodes.get('guided-target').value = '60';
  controller.update({ exerciseId: 'shoulder_abduction', angles: {}, usable: false });
  assert.equal(nodes.get('guided-target').value, '');
  assert.equal(nodes.get('guided-best').textContent, '—');
  assert.equal(nodes.get('guided-current').textContent, '—');
});

test('the dial and range bar place the angle, its range and the target on one 0 to 180 degree scale', () => {
  assert.deepEqual(scalePositions({ value: 90, rangeDeg: 45, target: 135 }), { value: .5, band: [.25, .75], target: .75 });
  assert.deepEqual(scalePositions({ value: 18, rangeDeg: 36 }).band, [0, .3]); // cut at the end of the scale
  assert.deepEqual(scalePositions({ value: 90, rangeDeg: null }), { value: .5, band: null, target: null }); // an unknown range draws no band
  assert.deepEqual(scalePositions(), { value: null, band: null, target: null });
});
