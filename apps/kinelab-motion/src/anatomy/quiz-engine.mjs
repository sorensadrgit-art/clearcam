// Grading core retained from L06-study/input/quiz-engine.mjs.
import { DEVELOPMENT_CATALOG } from './catalog.mjs';
import { projectDevelopmentSchematic } from './neuro-schematic.mjs';

const hasText = (value) => typeof value === 'string' && value.trim() !== '';
const isId = (value) => hasText(value) && value.trim() === value;

export function createQuiz({ questions, seed = 0, structureIds } = {}) {
  if (!Array.isArray(questions) || questions.length === 0) {
    throw new TypeError('questions must be a non-empty array');
  }
  if (!(structureIds instanceof Set)) throw new TypeError('structureIds must be a Set');
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) {
    throw new TypeError('seed must be an unsigned 32-bit integer');
  }

  const questionIds = new Set();
  const bank = Array.from(questions, (question) => {
    const { id, structureId, prompt, textPrompt, choices, correctChoiceId, feedback } = question ?? {};
    if (!isId(id)) throw new TypeError('question ID must be a non-blank string without surrounding whitespace');
    if (questionIds.has(id)) throw new TypeError(`duplicate question ID: ${id}`);
    questionIds.add(id);
    if (!isId(structureId) || !structureIds.has(structureId)) {
      throw new TypeError(`question ${id}: missing or unknown structure ID`);
    }

    for (const [name, text] of [['prompt', prompt], ['textPrompt', textPrompt], ['feedback', feedback]]) {
      if (!hasText(text)) throw new TypeError(`question ${id}: ${name} must be non-blank text`);
    }
    if (!Array.isArray(choices) || choices.length < 2) {
      throw new TypeError(`question ${id}: at least two choices are required`);
    }
    const choiceIds = new Set();
    const publicChoices = Array.from(choices, (choice) => {
      const { id: choiceId, text } = choice ?? {};
      if (!isId(choiceId)) throw new TypeError(`question ${id}: invalid or missing choice ID`);
      if (choiceIds.has(choiceId)) throw new TypeError(`question ${id}: duplicate choice ID: ${choiceId}`);
      if (!hasText(text)) throw new TypeError(`question ${id}: choice text must be non-blank`);
      choiceIds.add(choiceId);
      return Object.freeze({ id: choiceId, text });
    });
    if (!isId(correctChoiceId) || !choiceIds.has(correctChoiceId)) {
      throw new TypeError(`question ${id}: correctChoiceId must match exactly one choice ID`);
    }
    return {
      publicFields: { id, prompt, textPrompt, choices: Object.freeze(publicChoices) },
      correctChoiceId,
      feedback,
    };
  });

  // Shuffle only the private question array; retain each question's authored choice order.
  let state = seed;
  for (let i = bank.length - 1; i > 0; i -= 1) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const j = Math.floor((state / 0x100000000) * (i + 1));
    [bank[i], bank[j]] = [bank[j], bank[i]];
  }

  let cursor = 0;
  let active = null;
  let correct = 0;
  let answered = 0;

  function next() {
    const question = bank[cursor];
    if (!question) {
      active = null;
      return null;
    }
    cursor += 1;
    // Each showing has a fresh handle, even after replaying the same seed.
    const view = Object.freeze({ ...question.publicFields });
    active = { question, view, result: null };
    return view;
  }

  function answer(view, choiceId) {
    if (!active || active.view !== view || active.result || !view.choices.some(({ id }) => id === choiceId)) {
      return false;
    }
    const { correctChoiceId, feedback } = active.question;
    const isCorrect = choiceId === correctChoiceId;
    active.result = Object.freeze({ choiceId, correctChoiceId, correct: isCorrect, feedback });
    answered += 1;
    if (isCorrect) correct += 1;
    return true;
  }

  function reset() {
    cursor = 0;
    active = null;
    correct = 0;
    answered = 0;
  }

  return {
    next,
    answer,
    reveal: () => active?.result ?? null,
    score: () => ({ correct, answered, total: bank.length }),
    reset,
  };
}

// The local practical is about the authored schematic only. Choice IDs do not
// encode correctness. No question, key, or asset is loaded from an external source.
const names = new Map(DEVELOPMENT_CATALOG.map(({ id, name }) => [id, name]));
const question = (id, structureId, textPrompt, options, feedback) => {
  const ids = ['a', 'b', 'c'];
  return {
    id, structureId, prompt: 'Which structure matches the cue?', textPrompt, feedback,
    choices: options.map((option, index) => ({ id: ids[index], text: names.get(option) })),
    correctChoiceId: ids[options.indexOf(structureId)],
  };
};
const questions = [
  question('fixture-p01', 'fixture-crown-junction',
    'Find the diamond-shaped node at the top, above the middle relay.',
    ['fixture-lower-hub', 'fixture-crown-junction', 'fixture-west-terminal'],
    'Both drawn routes start at the diamond at the top of the model.'),
  question('fixture-p02', 'fixture-lower-hub',
    'Find the box below the central relay where the two drawn branches split.',
    ['fixture-lower-hub', 'fixture-east-gate', 'fixture-axial-relay'],
    'The lower box is the last shared node before the drawn routes split.'),
  question('fixture-p03', 'fixture-west-gate',
    'Find the triangular node on the west (front-view left) branch, between the shared hub and its endpoint.',
    ['fixture-east-gate', 'fixture-west-terminal', 'fixture-west-gate'],
    'The west branch passes through this triangle before it reaches its endpoint.'),
  question('fixture-p04', 'fixture-east-terminal',
    'Find the faceted endpoint on the east (front-view right) branch, past its triangular gate.',
    ['fixture-crown-junction', 'fixture-east-terminal', 'fixture-east-gate'],
    'The east branch ends here, after its triangular node.'),
];
const targetByQuestion = new Map(questions.map(({ id, structureId }) => [id, structureId]));

export function createDevelopmentPractical() {
  const quiz = createQuiz({ questions, seed: 0x4b4c, structureIds: new Set(names.keys()) });
  let active = null;
  return Object.freeze({
    next() {
      if (active !== null && !quiz.reveal()) return null;
      active = quiz.next();
      return active;
    },
    preview(view) {
      if (!view || view !== active) return null;
      const scene = projectDevelopmentSchematic({
        yaw: 0, pitch: 0,
        highlightedId: targetByQuestion.get(view.id),
        dimUnmarked: true,
      });
      // The mark is a visual cue, not catalog metadata or a grading key.
      return { ...scene, items: scene.items.map(({ id, ...shape }) => shape) };
    },
    answer: quiz.answer,
    reveal: quiz.reveal,
    score: quiz.score,
    reset() { active = null; quiz.reset(); },
  });
}
