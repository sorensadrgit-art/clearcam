import { validateCatalog } from './input/catalog.mjs';
import { createQuiz } from './input/quiz-engine.mjs';
import { createStudyView } from './input/study-view.mjs';

const FIXTURE_PACK_ID = 'fixture-study-pack';

/** Offline fixture composition. The harness has no live session to stop. */
export function createStudyPractical({ records, catalogOptions, questions, seed, renderer, assets }) {
  const catalog = validateCatalog(records, catalogOptions);
  if (!catalog?.length) throw new TypeError('invalid fictional catalog');

  const structures = catalog.map(({ id, name, system }) => ({ id, label: name, layer: system }));
  const packs = [{ id: FIXTURE_PACK_ID, structures }];
  const quiz = createQuiz({ questions, seed, structureIds: new Set(catalog.map(({ id }) => id)) });
  let study = null;
  let started = false;
  let question = null;

  function enterStudy() {
    study ??= createStudyView({ renderer, assets, catalog: packs });
    return study.open({ packId: FIXTURE_PACK_ID, stopLive: () => true });
  }

  function startPractical() {
    if (started || !['opening', 'ready', 'unavailable'].includes(study?.state.phase)) return null;
    started = true;
    return nextQuestion();
  }

  function nextQuestion() {
    if (!started) return null;
    question = quiz.next();
    return question;
  }

  function present({ textOnly = false } = {}) {
    if (!question) return null;
    const useText = textOnly || study.state.phase !== 'ready';
    return Object.freeze({
      mode: useText ? 'text' : 'visual',
      cue: useText ? question.textPrompt : question.prompt,
      question,
    });
  }

  function reset() {
    // Invalidate the attempt before teardown can call out to either adapter.
    const previous = study;
    study = null;
    started = false;
    question = null;
    quiz.reset();
    previous?.exit();
  }

  return Object.freeze({
    get studyState() { return study?.state ?? null; },
    enterStudy,
    searchStudy: (query) => study?.search(query) ?? [],
    selectStructure: (id) => study?.select(id) ?? false,
    startPractical,
    nextQuestion,
    present,
    answer: quiz.answer,
    reveal: quiz.reveal,
    score: quiz.score,
    reset,
    exit: reset,
  });
}
