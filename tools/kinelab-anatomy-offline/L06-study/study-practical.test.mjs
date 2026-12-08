import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { setImmediate as settle } from 'node:timers/promises';
import { createStudyPractical } from './study-practical.mjs';

const PACK = 'fixture-study-pack';
const FAKE_VISUAL = Object.freeze({ sentinel: 'not an asset' });
const EMPTY_SCORE = { correct: 0, answered: 0, total: 2 };

const record = (id, name, system, meshId) => ({
  id, name, aliases: [], system, region: 'Fictional zone', side: 'none', meshId,
  description: 'Invented practice geometry.', function: 'None outside this exercise.',
  clinicalNote: '', sourceRefs: ['fixture-original-fiction'], license: 'fixture-license-local-fiction',
});
const records = [
  record('fixture-ripple', '  Ripple Gate  ', '  Outer  ', 'fixture-mesh-ripple'),
  record('fixture-bridge', 'Square Bridge', 'Inner', 'fixture-mesh-bridge'),
];
const catalogOptions = {
  sourceIds: ['fixture-original-fiction'], meshIds: ['fixture-mesh-ripple', 'fixture-mesh-bridge'],
};
const questions = [
  {
    id: 'q-ripple', structureId: 'fixture-ripple',
    prompt: 'Which fictional shape is highlighted?',
    textPrompt: 'A fictional shape has one curved edge and two straight tabs. Which name matches?',
    choices: [{ id: 'ripple', text: 'Ripple Gate' }, { id: 'bridge', text: 'Square Bridge' }],
    correctChoiceId: 'ripple', feedback: 'The Ripple Gate has the curved edge and two tabs.',
  },
  {
    id: 'q-bridge', structureId: 'fixture-bridge',
    prompt: 'What does the highlighted fictional frame do?',
    textPrompt: 'A square frame clips onto two separate rods. What function does the frame serve?',
    choices: [{ id: 'join', text: 'Join the rods' }, { id: 'cover', text: 'Cover the gate' }],
    correctChoiceId: 'join', feedback: 'In this exercise, the frame joins two rods.',
  },
];

function harness({ load = () => FAKE_VISUAL, failAttach = false, events = [], ...overrides } = {}) {
  const app = createStudyPractical({
    records, catalogOptions, questions, seed: 1024, ...overrides,
    assets: {
      loadPack(packId) { events.push(['load', packId]); return load(packId); },
      release(packId) { events.push(['release', packId]); },
    },
    renderer: {
      attach(asset, { packId }) {
        events.push(['attach', asset, packId]);
        if (failAttach) throw new Error('fictional renderer unavailable');
      },
      update({ selected }) { events.push(['update', selected]); },
      dispose() { events.push(['dispose']); },
    },
  });
  return { app, events };
}

// Same calls and independently specified results for both presentation modes.
function completeAttempt(app, expectedMode) {
  const expected = [
    { id: 'q-ripple', choices: ['ripple', 'bridge'], pick: 'ripple', key: 'ripple', correct: true },
    { id: 'q-bridge', choices: ['join', 'cover'], pick: 'cover', key: 'join', correct: false },
  ];
  let question = app.startPractical();
  assert.deepEqual(app.score(), EMPTY_SCORE);
  for (const [i, card] of expected.entries()) {
    const presentation = app.present();
    assert.equal(presentation.mode, expectedMode);
    assert.equal(presentation.cue, questions[i][expectedMode === 'text' ? 'textPrompt' : 'prompt']);
    assert.strictEqual(presentation.question, question);
    assert.equal(question.id, card.id);
    assert.deepEqual(question.choices.map(({ id }) => id), card.choices);
    assert.equal(Object.hasOwn(question, 'correctChoiceId'), false);
    assert.equal(Object.hasOwn(question, 'feedback'), false);
    assert.equal(app.reveal(), null);
    assert.equal(app.answer(presentation.question, card.pick), true);
    assert.deepEqual(app.reveal(), {
      choiceId: card.pick, correctChoiceId: card.key, correct: card.correct, feedback: questions[i].feedback,
    });
    assert.equal(app.answer(presentation.question, card.key), false);
    question = app.nextQuestion();
  }
  assert.equal(question, null);
  assert.equal(app.present(), null);
  assert.equal(app.reveal(), null);
  assert.deepEqual(app.score(), { correct: 1, answered: 2, total: 2 });
}

test('SHA-256 pins the original evidence and scope bytes', () => {
  const pins = readFileSync(new URL('./input.sha256', import.meta.url), 'utf8').trim().split(/\r?\n/);
  assert.equal(pins.length, 3);
  for (const line of pins) {
    const [expected, relative] = line.split(' *');
    const bytes = readFileSync(new URL(relative, import.meta.url));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), expected, relative);
  }
});

test('unallowlisted catalog rows are rejected before Study can load', () => {
  const events = [];
  assert.throws(() => harness({ events, records: [
    { ...records[0], sourceRefs: ['fixture-not-allowed'] }, records[1],
  ] }), { name: 'TypeError', message: /invalid fictional catalog/ });
  assert.deepEqual(events, []);
});

test('the practical requires a validated structure ID and a non-blank text cue', () => {
  const events = [];
  assert.throws(() => harness({ events, questions: [{ ...questions[0], structureId: 'fixture-unknown' }] }),
    /missing or unknown structure ID/);
  assert.throws(() => harness({ events, questions: [{ ...questions[0], textPrompt: ' ' }] }), /textPrompt/);
  assert.deepEqual(events, []);
});

test('validated Study metadata reaches the real practical and scores visual choices', async () => {
  const { app, events } = harness();
  assert.equal(globalThis.document, undefined);
  assert.equal(globalThis.navigator?.mediaDevices, undefined);
  assert.equal(app.startPractical(), null);
  assert.equal(app.nextQuestion(), null);
  assert.deepEqual(events, []);
  assert.equal(await app.enterStudy(), true);
  assert.equal(app.studyState.phase, 'ready');
  const expectedStructure = { id: 'fixture-ripple', label: 'Ripple Gate', layer: 'Outer' };
  assert.deepEqual(app.searchStudy('ripple'), [expectedStructure]);
  assert.equal(app.selectStructure('fixture-ripple'), true);
  assert.deepEqual(app.studyState.selected, expectedStructure);
  completeAttempt(app, 'visual');
  app.exit();
  app.exit();
  assert.deepEqual(events, [
    ['load', PACK], ['attach', FAKE_VISUAL, PACK], ['update', expectedStructure], ['dispose'], ['release', PACK],
  ]);
});

test('an unavailable pack uses the equivalent text cues and the same score path', async () => {
  const { app, events } = harness({ load: () => Promise.reject(new Error('fixture pack unavailable')) });
  assert.equal(await app.enterStudy(), false);
  assert.equal(app.studyState.reason, 'pack-unavailable');
  completeAttempt(app, 'text');
  app.exit();
  assert.deepEqual(events, [['load', PACK], ['release', PACK]]);
});

test('a renderer attach failure also allows text completion after releasing the borrow', async () => {
  const { app, events } = harness({ failAttach: true });
  assert.equal(await app.enterStudy(), false);
  assert.equal(app.studyState.reason, 'renderer');
  assert.deepEqual(events, [['load', PACK], ['attach', FAKE_VISUAL, PACK], ['dispose'], ['release', PACK]]);
  completeAttempt(app, 'text');
  app.exit();
});

test('text completion does not wait for a pending pack', async () => {
  const pending = Promise.withResolvers();
  const { app } = harness({ load: () => pending.promise });
  const opening = app.enterStudy();
  await settle();
  assert.equal(app.studyState.phase, 'opening');
  completeAttempt(app, 'text');
  pending.resolve(FAKE_VISUAL);
  assert.equal(await opening, true);
  app.exit();
});

test('a voluntary switch to text retains the exact active handle and scores only once', async () => {
  const { app } = harness();
  assert.equal(await app.enterStudy(), true);
  const first = app.startPractical();
  assert.equal(app.startPractical(), null);
  const visual = app.present();
  const text = app.present({ textOnly: true });
  assert.equal(visual.mode, 'visual');
  assert.equal(text.mode, 'text');
  assert.equal(text.cue, questions[0].textPrompt);
  assert.strictEqual(visual.question, first);
  assert.strictEqual(text.question, first);
  assert.equal(app.reveal(), null);
  assert.equal(app.answer(text.question, 'ripple'), true);
  assert.equal(app.answer(visual.question, 'bridge'), false);
  assert.deepEqual(app.score(), { correct: 1, answered: 1, total: 2 });
  app.exit();
});

test('exit rejects old handles and late fulfillment even after re-entering the same pack', async () => {
  const oldLoad = Promise.withResolvers();
  const lateVisual = Object.freeze({ sentinel: 'old attempt' });
  let loads = 0;
  const { app, events } = harness({ load: () => loads++ === 0 ? oldLoad.promise : FAKE_VISUAL });
  const opening = app.enterStudy();
  await settle();
  assert.deepEqual(events, [['load', PACK]]);
  const oldQuestion = app.startPractical();
  app.exit();
  assert.equal(app.studyState, null);
  assert.equal(app.startPractical(), null);
  assert.equal(await app.enterStudy(), true);
  const current = app.startPractical();
  oldLoad.resolve(lateVisual);
  assert.equal(await opening, false, 'a released load must not attach after re-entry');
  assert.deepEqual(events, [['load', PACK], ['release', PACK], ['load', PACK], ['attach', FAKE_VISUAL, PACK]]);
  assert.equal(current.id, oldQuestion.id);
  assert.notStrictEqual(current, oldQuestion);
  assert.equal(app.answer(oldQuestion, 'ripple'), false);
  assert.deepEqual(app.score(), EMPTY_SCORE);
  assert.equal(app.answer(current, 'ripple'), true);
  app.exit();
});

test('full reset clears grading and releases the load before a late rejection', async () => {
  const oldLoad = Promise.withResolvers();
  let loads = 0;
  const { app, events } = harness({ load: () => loads++ === 0 ? oldLoad.promise : FAKE_VISUAL });
  const opening = app.enterStudy();
  await settle();
  const oldQuestion = app.startPractical();
  assert.equal(app.answer(oldQuestion, 'ripple'), true);
  assert.equal(app.reveal().correct, true);
  app.reset();
  app.reset();
  assert.deepEqual(events, [['load', PACK], ['release', PACK]], 'reset releases the borrow immediately');
  oldLoad.reject(new Error('late fixture rejection'));
  assert.equal(await opening, false);
  assert.deepEqual(events, [['load', PACK], ['release', PACK]], 'late rejection must not release twice');
  assert.equal(app.studyState, null);
  assert.equal(app.present(), null);
  assert.equal(app.reveal(), null);
  assert.deepEqual(app.score(), EMPTY_SCORE);
  assert.equal(app.answer(oldQuestion, 'ripple'), false);
  assert.equal(await app.enterStudy(), true);
  const fresh = app.startPractical();
  assert.equal(fresh.id, 'q-ripple');
  assert.notStrictEqual(fresh, oldQuestion);
  assert.equal(app.answer(oldQuestion, 'ripple'), false);
  assert.equal(app.answer(fresh, 'ripple'), true);
  app.exit();
});
