// Returns a list of problems. An empty list means the card may load. No packages needed.
export const EQUIPMENT = ['tape', 'heel_block', 'wall', 'tape_measure', 'dynamometer'];
export const FLAGS = ['cannot_squat', 'no_full_weight', 'no_resisted_testing'];
export const LINKS = ['limited', 'moderate', 'conflicting', 'expert_agreement'];
const READ = ['citation', 'excerpt', 'abstract', 'full'];
export const BANNED = /\b(because|caus(?:e|es|ed) by|predicts?|will|diagnos\w*|abnormal|treat\w*|prevents?|detects?|screens?|accurate)\b/i;

export function validateKnowledge(k) {
  const bad = [], say = m => bad.push(m);
  if (k?.format !== 'kinelab-detective.knowledge/1') return ['Unknown format'];
  const ids = list => new Set((list ?? []).map(x => x.id));
  const causes = ids(k.causes), sources = ids(k.sources);
  for (const [name, list] of [['causes', k.causes], ['tests', k.tests], ['sources', k.sources]]) {
    if (!list?.length) say(`${name} is empty`);
    if (ids(list).size !== (list ?? []).length) say(`${name} has a repeated id`);
  }
  const cites = (what, list) => { for (const id of list ?? []) if (!sources.has(id)) say(`${what} cites unknown source ${id}`); };
  if (!(k.finding?.minChangeDeg > 0)) say('finding needs a minChangeDeg above 0');
  if (!k.finding?.sources?.length) say('finding has no source'); cites('finding', k.finding?.sources);
  for (const c of k.causes ?? []) {
    if (!LINKS.includes(c.link)) say(`cause ${c.id}: link "${c.link}" is not allowed`);
    if (!c.sources?.length) say(`cause ${c.id} has no source`);
    cites(`cause ${c.id}`, [...(c.sources ?? []), ...(c.against ?? [])]);
    const touched = key => (k.tests ?? []).some(t => Object.values(t.outcomes ?? {}).some(o => o[key]?.includes(c.id)));
    if (!touched('supports') || !touched('weakens')) say(`cause ${c.id} needs a test that can support it and one that can weaken it`);
  }
  for (const t of k.tests ?? []) {
    if (!t.clue) say(`test ${t.id} has no clue group`);
    if (!t.sources?.length) say(`test ${t.id} has no source`); cites(`test ${t.id}`, t.sources);
    for (const n of t.needs ?? []) if (!EQUIPMENT.includes(n)) say(`test ${t.id} needs unknown equipment ${n}`);
    for (const f of t.blockedBy ?? []) if (!FLAGS.includes(f)) say(`test ${t.id} is blocked by unknown flag ${f}`);
    if (!Object.hasOwn(t.outcomes ?? {}, 'cannot_judge')) say(`test ${t.id} has no cannot_judge outcome`);
    for (const o of Object.values(t.outcomes ?? {})) for (const id of [...(o.supports ?? []), ...(o.weakens ?? [])]) if (!causes.has(id)) say(`test ${t.id} names unknown cause ${id}`);
  }
  for (const x of [k.finding, ...(k.causes ?? []), ...(k.tests ?? [])]) if (BANNED.test(x?.label ?? '')) say(`blocked word in "${x.label}"`);
  for (const s of k.sources ?? []) {
    if (!s.doi && !s.url) say(`source ${s.id} has no DOI or link`);
    if (!READ.includes(s.read)) say(`source ${s.id}: read "${s.read}" is not allowed`);
  }
  if (k.status === 'reviewed') {
    if ((k.signOff ?? []).length < 2) say('a reviewed card needs two faculty sign-offs');
    for (const s of k.sources ?? []) if (s.read !== 'full') say(`a reviewed card needs source ${s.id} read in full`);
  } else if (k.status !== 'draft') say('status must be draft or reviewed');
  return bad;
}
