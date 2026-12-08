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
