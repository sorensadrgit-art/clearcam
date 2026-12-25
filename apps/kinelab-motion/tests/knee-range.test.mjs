import test from 'node:test'; import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { UNKNOWN_RANGE, changeMark, isKnee, kneeRange, loadTrustData } from '../src/ui/knee-range.mjs';
import { GuidedRomController } from '../src/ui/guided-rom.mjs';
import { AngleArcRenderer } from '../src/overlays/angle-arc-renderer.mjs';
import { measuredJointGuide } from '../src/anatomy/educational-overlays.mjs';

const TRUST = JSON.parse(readFileSync(new URL('../src/detective/knowledge/trust-data.json', import.meta.url), 'utf8'));
const TESTED = { exerciseId: 'squat', model: 'full', angleDimension: 'auto', yawDeg: 20 };

test('a squat on the tested settings shows the worst tested range', () => {
  const live = TRUST.measures.find(m => m.tracker === 'live' && m.movement === 'squat' && m.viewDeg === 70);
  const range = kneeRange(TRUST, TESTED);
  assert.equal(range.deg, Math.round(Math.max(...live.rows.map(r => r.rangeDeg))));
  assert.equal(range.short, `±${range.deg}°`); assert.equal(range.long, range.short);
  assert.match(range.note, /9 people/); assert.match(range.note, new RegExp(`${range.deg}°`));
});

test('anything that was not tested says so and never borrows the number', () => {
  const cases = [[{ exerciseId: 'lunge' }, /squats/], [{ exerciseId: 'sit-to-stand' }, /squats/], [{ exerciseId: 'free' }, /squats/],
    [{ model: 'heavy' }, /Heavy/], [{ model: 'lite' }, /Lite/], [{ model: null }, /Full/], [{ angleDimension: '3d' }, /Auto/],
    [{ yawDeg: 45 }, /side-on/], [{ yawDeg: 90 }, /side-on/], [{ yawDeg: null }, /side-on/]];
  for (const [change, why] of cases) {
    const range = kneeRange(TRUST, { ...TESTED, ...change });
    assert.deepEqual([range.deg, range.short, range.long], [null, '±?', 'Range unknown'], JSON.stringify(change));
    assert.match(range.note, why); assert.doesNotMatch(range.note, /\d+°/);
  }
});

test('a change or a range of motion at the knee is marked as untested, at other joints it is not', () => {
  for (const joint of ['Knee', 'knee', 'leftKnee']) assert.equal(changeMark(joint), ' ±?');
  for (const joint of ['Hip', 'Shoulder', '', null]) assert.equal(changeMark(joint), '');
  assert.match(kneeRange(TRUST, TESTED).note, /±\?/);
});

test('missing data, a hidden measure or a missing range gives no number', () => {
  const edit = fn => { const copy = structuredClone(TRUST); fn(copy.measures.find(m => m.tracker === 'live' && m.movement === 'squat' && m.viewDeg === 70), copy); return copy; };
  for (const data of [null, undefined, {}, edit(m => { m.show = 'hidden'; }), edit(m => { m.rows[2].rangeDeg = null; }), edit(m => { m.rows = []; }), edit((m, d) => { d.format = 'other'; })])
    assert.equal(kneeRange(data, TESTED).deg, null);
});

test('the data file loads once from the app itself, and a failed load is not an error', async () => {
  let asked;
  assert.deepEqual(await loadTrustData(async url => { asked = String(url); return { ok: true, json: async () => TRUST }; }), TRUST);
  assert.match(asked, /src\/detective\/knowledge\/trust-data\.json$/);
  assert.equal(await loadTrustData(async () => ({ ok: false })), null);
  assert.equal(await loadTrustData(async () => { throw new Error('offline'); }), null);
});

function panel(frame) {
  const nodes = new Map();
  const document = { getElementById(id) {
    if (!nodes.has(id)) nodes.set(id, { textContent: '', hidden: false, value: { 'guided-side': 'auto', 'guided-joint': 'Knee', 'analysis-mode': 'squat' }[id] ?? '', dataset: {}, attributes: {}, classList: { toggle() {} },
      setAttribute(k, v) { this.attributes[k] = v; }, removeAttribute(k) { delete this.attributes[k]; }, addEventListener() {}, removeEventListener() {} });
    return nodes.get(id);
  } };
  new GuidedRomController({ document }).update({ live: true, usable: true, exerciseId: 'squat', angles: { leftKnee: 120, leftShoulder: 90 },
    landmarks: Array.from({ length: 33 }, () => ({ x: .5, y: .5, visibility: .95, presence: .95 })), framing: { status: 'optimal' }, ...frame });
  return id => nodes.get(id);
}

test('the main reading, the phone strip and the best angle all carry the range', () => {
  const at = panel({ kneeRange: kneeRange(TRUST, TESTED) });
  assert.equal(at('guided-current').textContent, '60'); assert.equal(at('guided-camera-angle').textContent, '60°');
  for (const id of ['guided-range', 'guided-camera-range']) assert.equal(at(id).textContent, '±35°');
  assert.equal(at('guided-best-label').textContent, 'Best observed angle (±35°)');
  assert.match(at('guided-progress').attributes['aria-valuetext'], /60 degrees, plus or minus 35\./);
  assert.equal(at('guided-range-note').hidden, false); assert.match(at('guided-range-note').textContent, /35°/);
});

test('a knee angle handed over without a range is marked, never bare', () => {
  const at = panel({});
  assert.equal(at('guided-current').textContent, '60'); assert.equal(at('guided-range').textContent, 'Range unknown');
  assert.equal(at('guided-best-label').textContent, 'Best observed angle (±?)');
  assert.match(at('guided-progress').attributes['aria-valuetext'], /60 degrees, range unknown\./);
});

test('the best angle keeps the range it was measured with', () => {
  const nodes = new Map();
  const document = { getElementById(id) {
    if (!nodes.has(id)) nodes.set(id, { textContent: '', value: { 'guided-side': 'auto', 'guided-joint': 'Knee', 'analysis-mode': 'squat' }[id] ?? '', dataset: {}, classList: { toggle() {} }, setAttribute() {}, removeAttribute() {}, addEventListener() {} });
    return nodes.get(id);
  } };
  const controller = new GuidedRomController({ document }), label = () => nodes.get('guided-best-label').textContent;
  const frame = (knee, range) => controller.update({ live: true, usable: true, exerciseId: 'squat', angles: { leftKnee: knee }, kneeRange: range,
    landmarks: Array.from({ length: 33 }, () => ({ x: .5, y: .5, visibility: .95, presence: .95 })), framing: { status: 'optimal' } });
  frame(70, kneeRange(TRUST, { ...TESTED, model: 'heavy' })); assert.equal(label(), 'Best observed angle (±?)');
  frame(120, kneeRange(TRUST, TESTED));
  assert.equal(nodes.get('guided-range').textContent, '±35°'); assert.equal(nodes.get('guided-best').textContent, '110°');
  assert.equal(label(), 'Best observed angle (±?)', 'the deeper bend came from the untested model');
  frame(60, kneeRange(TRUST, TESTED)); assert.equal(label(), 'Best observed angle (±35°)');
});

test('no range without a knee angle', () => {
  const range = kneeRange(TRUST, TESTED);
  const paused = panel({ kneeRange: range, held: true });
  assert.equal(paused('guided-range').textContent, ''); assert.equal(paused('guided-camera-range').textContent, '');
  const arm = panel({ kneeRange: range, exerciseId: 'shoulder_abduction' });
  assert.equal(arm('guided-range').textContent, ''); assert.equal(arm('guided-best-label').textContent, 'Best observed angle'); assert.equal(arm('guided-range-note').hidden, true);
});

test('labels on the body: knees carry the range, other joints and replays do not', () => {
  const draw = options => {
    const labels = []; const ctx = new Proxy({ measureText: () => ({ width: 40 }), fillText: t => labels.push(t) }, { get: (o, k) => o[k] ?? (() => {}), set: () => true });
    const points = Array.from({ length: 33 }, (_, i) => ({ x: .1 + (i % 5) * .2, y: i / 34, visibility: 1 }));
    AngleArcRenderer.drawLabels(ctx, points, { leftKnee: 120, leftElbow: 90 }, p => ({ x: p.x * 800, y: p.y * 800 }), 800, 800, options);
    return labels.sort();
  };
  assert.deepEqual(draw({ kneeRange: kneeRange(TRUST, TESTED) }), ['60° ±35°', '90°']);
  assert.deepEqual(draw({ kneeRange: UNKNOWN_RANGE }), ['60° ±?', '90°']);
  assert.deepEqual(draw({}), ['60°', '90°']);
});

test('the anatomy joint label accepts a range and still refuses anything else', () => {
  const label = text => measuredJointGuide('left-shank', { leftKnee: text });
  assert.equal(label('60° ±35°'), 'L knee 60° ±35°'); assert.equal(label('60° ±?'), 'L knee 60° ±?'); assert.equal(label('60°'), 'L knee 60°');
  for (const bad of ['181° ±35°', '60° ±', '60° ±350°', '60° 35°', '60° ±35° x', '—']) assert.equal(label(bad), null, bad);
  assert.ok(isKnee('leftKnee') && isKnee('Knee') && isKnee('knee') && !isKnee('leftHip') && !isKnee(null));
});
