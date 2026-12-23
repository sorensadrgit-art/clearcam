// Pure reasoning: same input, same output. No dates, no randomness, no percentages.
export const STATUS = Object.freeze({ MORE: 'more_supported', ONE: 'one_clue', OPEN: 'open', LESS: 'less_supported' });

/** Is there anything to explain? Only when the whole range sits on one side of straight. No cut-off angle is used. */
export function readFinding(value, halfRange) {
  if (![value, halfRange].every(Number.isFinite)) return 'cannot_judge';
  if (value - halfRange > 0) return 'inward';
  if (value + halfRange < 0) return 'outward';
  return 'cannot_tell';
}

/** A change only counts when it is bigger than the smallest change this camera can detect. */
export function classifyChange(before, after, minChange) {
  if (![before, after, minChange].every(Number.isFinite)) return 'cannot_judge';
  if (before - after > minChange) return 'better';
  if (after - before > minChange) return 'worse';
  return 'no_clear_change';
}

/** The matched squat: the finding is gone only if it clearly dropped and its range now reaches straight. */
export function classifySetup(own, matched, halfRange, minChange) {
  const change = classifyChange(own, matched, minChange);
  if (change === 'cannot_judge' || !Number.isFinite(halfRange)) return 'cannot_judge';
  return change === 'better' && readFinding(matched, halfRange) !== 'inward' ? 'finding_gone' : 'finding_stays';
}

export function createCase(knowledge, { equipment = [], flags = [] } = {}) {
  return { knowledge, equipment: [...equipment], flags: [...flags], results: [], ended: null };
}

export function causeStatus(state, causeId) {
  const supports = new Set(), weakens = new Set();
  for (const { testId, outcome } of state.results) {
    const test = state.knowledge.tests.find(t => t.id === testId);
    const effect = test.outcomes[outcome];
    if (effect.supports?.includes(causeId)) supports.add(test.clue);
    if (effect.weakens?.includes(causeId)) weakens.add(test.clue);
  }
  if (supports.size && weakens.size) return STATUS.OPEN;      // clues disagree
  if (supports.size >= 2) return STATUS.MORE;                 // two independent clues agree
  if (supports.size === 1) return STATUS.ONE;
  return weakens.size ? STATUS.LESS : STATUS.OPEN;
}

const inPlay = state => state.knowledge.causes.filter(c => causeStatus(state, c.id) !== STATUS.LESS);

export function applyResult(state, testId, outcome) {
  const test = state.knowledge.tests.find(t => t.id === testId);
  if (!test) throw new Error(`Unknown test: ${testId}`);
  if (!Object.hasOwn(test.outcomes, outcome)) throw new Error(`Unknown outcome for ${testId}: ${outcome}`);
  if (state.results.some(r => r.testId === testId)) throw new Error(`Already done: ${testId}`);
  const next = { ...state, results: [...state.results, { testId, outcome }] };
  if (test.outcomes[outcome].endsCase) next.ended = 'finding_gone';
  return next;
}

export function allowedTests(state) {
  const done = new Set(state.results.map(r => r.testId));
  return state.knowledge.tests.filter(t => !done.has(t.id)
    && t.needs.every(n => state.equipment.includes(n))
    && !t.blockedBy.some(f => state.flags.includes(f)));
}

/** Confirm first: a cause with one clue gets the test that could give it a second one. Otherwise shrink the list most. */
export function nextTest(state) {
  if (state.ended) return null;
  const tests = allowedTests(state);
  const canSupport = (t, id) => Object.values(t.outcomes).some(o => o.supports?.includes(id));
  const lead = state.knowledge.causes.find(c => causeStatus(state, c.id) === STATUS.ONE && tests.some(t => canSupport(t, c.id)));
  if (lead) return { testId: tests.find(t => canSupport(t, lead.id)).id, why: 'confirm', causeId: lead.id };
  const now = inPlay(state).length;
  let best = null;
  for (const test of tests) {
    // Outcomes with no effect are left out, or a test with more outcomes would look worse than it is.
    const outcomes = Object.keys(test.outcomes).filter(o => Object.keys(test.outcomes[o]).length);
    const left = outcomes.reduce((sum, o) => {
      const after = applyResult(state, test.id, o);
      return sum + (after.ended ? 0 : inPlay(after).length);
    }, 0) / outcomes.length;
    if (left < now && (!best || left < best.left)) best = { testId: test.id, why: 'narrow', left };  // ties keep card order
  }
  return best && { testId: best.testId, why: best.why };
}

export function ending(state) {
  if (state.ended) return state.ended;
  if (nextTest(state)) return null;
  const s = state.knowledge.causes.map(c => causeStatus(state, c.id));
  const more = s.filter(x => x === STATUS.MORE).length;
  if (more === 1 && s.filter(x => x !== STATUS.LESS).length === 1) return 'best_supported';
  if (more || s.includes(STATUS.ONE)) return 'several_possible';
  return 'cannot_tell';
}

/** If the return squat drifted from the baseline, no filmed comparison can be trusted. Replay the case without them. */
export function withoutFilmedResults(state, filmedTestIds) {
  const fresh = { ...state, results: [], ended: null };
  return state.results.reduce((s, r) => applyResult(s, r.testId, filmedTestIds.includes(r.testId) ? 'cannot_judge' : r.outcome), fresh);
}
