#!/usr/bin/env node
/**
 * Movement detective, task 2.8: one straight-line correction for the live deepest-bend number,
 * fitted on REHAB24-6 only and tested on the person left out of each fit.
 *
 *   node bench/detective-correction.mjs PREPARED_DIR LIVE_DIR OUT.json [OPENCAP_MANIFEST.json ...]
 *
 * PREPARED_DIR: rehab_prepare.py's output (clips.json and a .csv per clip). LIVE_DIR: the clip
 * runner's export for each clip, NAME.json. The rules are in docs/detective/PROTOCOL.md.
 *
 * The line corrects a rep's deepest bend. It says nothing about any other angle on the screen.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runDetectiveValidation, summarizeByPerson } from './detective-validate.mjs';

export const MIN_PEOPLE = 5;
export const MIN_SLOPE = 0.5; // below this, turning the line round would more than double every error
const KNEES = { rightKnee: 'knee_r', leftKnee: 'knee_l' };
// Side view: the person faces camera 17 and camera 18 films their left. The right knee is behind the left leg and is not judged.
const FAR_KNEE = { side: 'rightKnee' };

/**
 * The line corrected = a + b * app, every person weighing the same however many reps they have.
 * It is fitted as app = c + d * reference and then turned round. Fitting the reference on the app
 * directly would pull every number towards the group's usual squat depth, which lowers the
 * average error without correcting anything.
 */
export function fitLine(trials) {
  const people = new Map();
  for (const t of trials) if (t.scored.length) people.set(t.person, [...(people.get(t.person) ?? []), ...t.scored]);
  if (people.size < MIN_PEOPLE) throw new Error(`a fit needs at least ${MIN_PEOPLE} people, got ${people.size}`);
  const points = [...people.values()].flatMap(reps => reps.map(r => ({ x: r.ref, y: r.app, w: 1 / reps.length / people.size })));
  const mx = points.reduce((s, p) => s + p.w * p.x, 0);
  const my = points.reduce((s, p) => s + p.w * p.y, 0);
  const sxx = points.reduce((s, p) => s + p.w * (p.x - mx) ** 2, 0);
  if (sxx < 1e-6) throw new Error('every rep has the same angle, so no line can be fitted');
  const d = points.reduce((s, p) => s + p.w * (p.x - mx) * (p.y - my), 0) / sxx;
  if (d < MIN_SLOPE) throw new Error(`the tracker follows the reference too weakly to be corrected (slope ${d.toFixed(2)})`);
  return { a: mx - my / d, b: 1 / d, minDeg: Math.min(...points.map(p => p.y)), maxDeg: Math.max(...points.map(p => p.y)), people: people.size, reps: points.length };
}

/** Outside the angles it was fitted on, the line is not extended: the shift at the nearest end is used. */
export function applyLine(line, deg) {
  const x = Math.min(line.maxDeg, Math.max(line.minDeg, deg));
  return deg + (line.a + line.b * x - x);
}

const corrected = (trials, line) => trials.map(t => ({ ...t, scored: t.scored.map(r => ({ ...r, app: applyLine(line, r.app) })) }));

/** Every person's reps, corrected by a line that never saw that person. */
export function leaveOnePersonOut(trials) {
  return [...new Set(trials.map(t => t.person))].flatMap(person =>
    corrected(trials.filter(t => t.person === person), fitLine(trials.filter(t => t.person !== person))));
}

const worst = (rows, key) => Math.max(...rows.map(r => r[key] ?? Infinity));

/**
 * @param {Object} rows { rowName: trials } with one row per view and knee
 * The line is worth using only if, on people it never saw, the worst row's mean error gets
 * smaller and the worst row's range does not get wider. A row with too few people for a range
 * (or without any value) has an infinite one, and then nothing is approved. The near knee of the
 * side view must also get a smaller mean error, and no row may get a larger one.
 */
export function judgeCorrection(rows) {
  const all = Object.entries(rows).flatMap(([row, trials]) => trials.map(t => ({ ...t, row })));
  const left = leaveOnePersonOut(all);
  const table = Object.keys(rows).map(row => ({ row, before: summarizeByPerson(rows[row]), after: summarizeByPerson(left.filter(t => t.row === row)) }));
  const [before, after] = ['before', 'after'].map(k => ({ maeDeg: worst(table.map(r => r[k]), 'maeDeg'), halfRangeDeg: worst(table.map(r => r[k]), 'halfRangeDeg') }));
  const gotWorse = table.filter(r => r.after.maeDeg > r.before.maeDeg).map(r => r.row);
  const nearKneeImproves = table.filter(r => r.row.startsWith('side ')).every(r => r.after.maeDeg < r.before.maeDeg);
  const use = Number.isFinite(after.halfRangeDeg) && after.maeDeg < before.maeDeg && after.halfRangeDeg <= before.halfRangeDeg && nearKneeImproves && !gotWorse.length;
  return { use, nearKneeImproves, gotWorse, worstRow: { before, after }, line: fitLine(all), table };
}

/** The REHAB24-6 reps by view and knee, without the far knee of the side view. The lag comes from the whole reference; only usable repetitions are then scored. */
export function rehabRows(clips, read) {
  const rows = {};
  for (const view of [...new Set(clips.map(c => c.view))]) for (const [appKey, column] of Object.entries(KNEES)) {
    if (FAR_KNEE[view] === appKey) continue;
    const trials = clips.filter(c => c.view === view).map(c => ({ person: c.person, app: `${c.name}.json`, ref: `${c.name}.csv` }));
    const manifest = { exercise: 'squat', source: 'live', joints: [`${column}:${appKey}:interior`], trials };
    const whole = runDetectiveValidation(manifest, read, { keepReps: true });
    const lags = whole.trials;
    const matched = trials.map((t, i) => ({ ...t, lagMs: lags[i].lagMs })).filter(t => t.lagMs !== null);
    const unmatched = whole.scored[`${column}:${appKey}`].filter((_, i) => lags[i].lagMs === null); // failed, with the reps the app found counted as excluded
    const joint = `${column}_ok:${appKey}:interior`;
    const scored = matched.length ? runDetectiveValidation({ ...manifest, joints: [joint], trials: matched }, read, { keepReps: true }).scored[`${column}_ok:${appKey}`] : [];
    rows[`${view} ${appKey}`] = [...scored, ...unmatched];
  }
  return rows;
}

/** How often each knee got an angle in the side-view clips. The far knee is only counted: nothing is said about its accuracy. */
export function farKneeCoverage(clips, read) {
  return clips.filter(c => FAR_KNEE[c.view]).map(c => {
    const frames = JSON.parse(read(`${c.name}.json`)).passes[0].frames;
    const farKnee = FAR_KNEE[c.view], measured = key => frames.filter(f => Number.isFinite(f.angles?.[key])).length;
    return { clip: c.name, farKnee, frames: frames.length, farMeasured: measured(farKnee), nearMeasured: measured(Object.keys(KNEES).find(k => k !== farKnee)) };
  });
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    const [prepared, live, outPath, ...manifests] = process.argv.slice(2);
    if (!outPath) throw new Error('usage: node bench/detective-correction.mjs PREPARED_DIR LIVE_DIR OUT.json [OPENCAP_MANIFEST.json ...]');
    const clips = JSON.parse(readFileSync(resolve(prepared, 'clips.json'), 'utf8'));
    const read = p => readFileSync(resolve(p.endsWith('.csv') ? prepared : live, p), 'utf8');
    const coverage = farKneeCoverage(clips, read);
    for (const c of coverage) console.log(`COVERAGE ${c.clip}: near knee ${c.nearMeasured} of ${c.frames} frames, far knee ${c.farMeasured ? `${c.farMeasured} of ${c.frames}` : 'unmeasured'} (far knee not judged)`);
    const verdict = judgeCorrection(rehabRows(clips, read));
    const n = v => (v === null || !Number.isFinite(v) ? '-' : v.toFixed(1));
    const show = (name, s) => `${name}: MAE ${n(s.maeDeg)}, bias ${n(s.biasDeg)}, range +-${n(s.halfRangeDeg)}, ${s.people} people, ${s.reps} reps, failed ${s.trialsFailed} of ${s.trials}`;
    for (const r of verdict.table) console.log(`${show(`${r.row} before`, r.before)}\n${show(`${r.row} after, person left out`, r.after)}`);
    const l = verdict.line;
    console.log(`LINE corrected = ${l.a.toFixed(2)} + ${l.b.toFixed(3)} x app, fitted on ${n(l.minDeg)} to ${n(l.maxDeg)} degrees, ${l.people} people, ${l.reps} reps`);
    console.log(`CORRECTION ${verdict.use ? 'helps on people left out' : 'does not help on people left out: not used'}. Near knee improves: ${verdict.nearKneeImproves ? 'yes' : 'no'}. Rows that got worse: ${verdict.gotWorse.join(', ') || 'none'}`);
    // The lab clips were never part of the fit. Reported beside the gate; the gate itself stays on uncorrected numbers.
    const lab = manifests.map(path => {
      const out = runDetectiveValidation(JSON.parse(readFileSync(path, 'utf8')), p => readFileSync(resolve(dirname(resolve(path)), p), 'utf8'), { keepReps: true });
      return { manifest: path, rows: Object.entries(out.scored).map(([joint, trials]) => ({ joint, before: summarizeByPerson(trials), after: summarizeByPerson(corrected(trials, l)) })) };
    });
    for (const m of lab) for (const r of m.rows) console.log(`LAB ${m.manifest}\n  ${show(`${r.joint} before`, r.before)}\n  ${show(`${r.joint} after`, r.after)}`);
    writeFileSync(outPath, JSON.stringify({ format: 'kinelab-detective.correction/1', ...verdict, coverage, lab }, null, 1));
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
