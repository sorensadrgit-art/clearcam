import test from 'node:test'; import assert from 'node:assert/strict'; import { readFileSync } from 'node:fs';
import { STATUS, createCase, applyResult, nextTest, causeStatus, ending, readFinding, classifyChange, classifySetup, withoutFilmedResults } from '../src/detective/engine.mjs';
import { validateKnowledge, BANNED } from '../src/detective/validate-knowledge.mjs';

const K = JSON.parse(readFileSync(new URL('../src/detective/knowledge/squat.json', import.meta.url)));
const ALL = ['tape', 'heel_block', 'wall', 'tape_measure', 'dynamometer'];
const run = (answers, opts = { equipment: ALL }) => { let s = createCase(K, opts); const order = [];
  for (let t = nextTest(s); t; t = nextTest(s)) { order.push(t.testId); s = applyResult(s, t.testId, answers[t.testId]); } return { s, order }; };

test('the squat card passes its own check', () => assert.deepEqual(validateKnowledge(K), []));
test('a card without sources, sign-off or a can-not-judge outcome is refused', () => {
  const broken = structuredClone(K); broken.status = 'reviewed'; broken.causes[1].sources = []; delete broken.tests[1].outcomes.cannot_judge; broken.causes[3].label = 'Because of a weak hip';
  const problems = validateKnowledge(broken).join('\n');
  for (const part of ['cause ankle has no source', 'two faculty', 'heels_raised has no cannot_judge', 'blocked word', 'read in full']) assert.ok(problems.includes(part), part);
  assert.ok(BANNED.test('It is caused by tight ankles') && !BANNED.test('Stiff ankle is a possible contributor')); });
test('the usual case follows the PT order, and two clues are needed', () => {
  const { s, order } = run({ match_setup: 'finding_stays', heels_raised: 'better', knee_to_wall: 'short_or_uneven', one_cue: 'no_clear_change', hip_strength: 'even' });
  assert.deepEqual(order, ['match_setup', 'heels_raised', 'knee_to_wall', 'one_cue', 'hip_strength']);
  assert.equal(causeStatus(s, 'ankle'), STATUS.MORE); assert.equal(ending(s), 'best_supported'); });
test('when two clues disagree the cause stays open', () => {
  const { s } = run({ match_setup: 'finding_stays', heels_raised: 'better', knee_to_wall: 'typical_and_even', one_cue: 'better', hip_strength: 'even' });
  assert.equal(causeStatus(s, 'ankle'), STATUS.OPEN); assert.equal(ending(s), 'several_possible'); });
test('a weak hip alone is only one clue', () => {
  const { s } = run({ match_setup: 'finding_stays', heels_raised: 'no_clear_change', knee_to_wall: 'typical_and_even', one_cue: 'no_clear_change', hip_strength: 'weaker_same_side' });
  assert.equal(causeStatus(s, 'hip'), STATUS.ONE); assert.equal(ending(s), 'several_possible'); });
test('missing equipment and safety flags remove tests', () => {
  assert.equal(nextTest(createCase(K, { equipment: ALL, flags: ['cannot_squat', 'no_full_weight', 'no_resisted_testing'] })), null);
  assert.equal(nextTest(createCase(K, { equipment: [] })).testId, 'one_cue'); });
test('no fixed cut-off: a finding needs its whole range on one side of straight', () => {
  assert.equal(readFinding(16, 8), 'inward'); assert.equal(readFinding(5, 8), 'cannot_tell'); assert.equal(readFinding(-12, 8), 'outward'); assert.equal(readFinding(null, 8), 'cannot_judge'); });
test('a change inside the error is no clear change', () => {
  assert.equal(classifyChange(16, 5, 9), 'better'); assert.equal(classifyChange(16, 7, 9), 'no_clear_change'); assert.equal(classifyChange(5, 16, 9), 'worse'); assert.equal(classifyChange(16, NaN, 9), 'cannot_judge');
  assert.equal(classifySetup(16, 5, 8, 9), 'finding_gone'); assert.equal(classifySetup(30, 18, 8, 9), 'finding_stays'); assert.equal(classifySetup(16, 10, 8, 9), 'finding_stays'); });
test('if the return squat drifted, filmed results stop counting and typed ones stay', () => {
  const { s } = run({ match_setup: 'finding_stays', heels_raised: 'better', knee_to_wall: 'short_or_uneven', one_cue: 'better', hip_strength: 'even' });
  const t = withoutFilmedResults(s, ['match_setup', 'heels_raised', 'one_cue']);
  assert.equal(causeStatus(t, 'ankle'), STATUS.ONE); assert.equal(causeStatus(t, 'habit'), STATUS.OPEN); assert.equal(causeStatus(t, 'hip'), STATUS.LESS); });
test('every possible path ends, never repeats a test and never throws', () => {
  const ends = {}; let paths = 0, longest = 0;
  const walk = s => { const t = nextTest(s); if (!t) { const e = ending(s); assert.ok(e); ends[e] = (ends[e] ?? 0) + 1; paths++; longest = Math.max(longest, s.results.length); return; }
    assert.ok(!s.results.some(r => r.testId === t.testId)); for (const o of Object.keys(K.tests.find(x => x.id === t.testId).outcomes)) walk(applyResult(s, t.testId, o)); };
  walk(createCase(K, { equipment: ALL })); console.log(JSON.stringify({ paths, longest, ends })); assert.ok(longest <= K.tests.length); });
