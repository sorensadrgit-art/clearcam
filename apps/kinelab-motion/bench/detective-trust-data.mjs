#!/usr/bin/env node
/**
 * Movement detective, task 2.9: writes trust-data.json, how far off each tracker was in the lab test.
 *
 *   node bench/detective-trust-data.mjs RUNS_DIR OUT.json [CORRECTION.json]
 *
 * RUNS_DIR holds the scoring manifests and the tracker files. Every number is computed here from
 * those files with the same scorer as the gate; none is typed in. Nothing in the app reads the
 * result yet. The rules for "gate" and "show" are in docs/detective/PROTOCOL.md.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runDetectiveValidation } from './detective-validate.mjs';

export const FORMAT = 'kinelab-detective.trust-data/1';
export const LIMITS = { live: { passBelow: 10 }, pcCheck: { passUpTo: 5, feedbackUpTo: 10 } };
const VIEWS = { 70: ['Cam0', 'Cam4'], 45: ['Cam1', 'Cam3'] };
const LIVE = { tracker: 'live', kind: 'live', settings: 'MediaPipe Tasks Vision 1.2.3, Full model, adaptive pass', prefix: '' };
const PC = [
  { tracker: 'pbl', kind: 'pcCheck', settings: 'paper', prefix: 'pbl-paper-' },
  { tracker: 'pbl', kind: 'pcCheck', settings: 'demo', prefix: 'pbl-' },
  { tracker: 'rtmpose', kind: 'pcCheck', settings: 'performance, 2D angle', prefix: 'rtmpose-' },
];
const MOVEMENTS = {
  'squat-both': { movement: 'squat', value: 'deepest knee bend' },
  STS1: { movement: 'sit to stand', value: 'straightest knee' },
  STSweakLegs1: { movement: 'sit to stand, weak-legs trial', value: 'straightest knee' },
};
export const MEASURES = [
  ...Object.keys(MOVEMENTS).flatMap(set => [70, 45].map(viewDeg => ({ ...LIVE, set, viewDeg }))),
  ...PC.map(p => ({ ...p, set: 'squat-both', viewDeg: 70 })),
];

/** The gate's own reading: the squat in the 70 degree view, worst knee and camera. Anything else was not judged. */
export function gateOf({ kind, movement, viewDeg, rows }) {
  if (movement !== 'squat' || viewDeg !== 70) return 'not_judged';
  if (!rows.length || rows.some(r => !Number.isFinite(r.maeDeg) || !Number.isFinite(r.rangeDeg))) return 'fails';
  const worst = Math.max(...rows.map(r => r.maeDeg));
  if (kind === 'live') return worst < LIMITS.live.passBelow ? 'passes' : 'fails';
  return worst <= LIMITS.pcCheck.passUpTo ? 'passes' : worst <= LIMITS.pcCheck.feedbackUpTo ? 'feedback_only' : 'fails';
}
/** What the app may do with a number: only a judged and passed one may be shown, and only beside its range. */
export const showOf = gate => ({ passes: 'with_range', feedback_only: 'feedback_only' })[gate] ?? 'hidden';

const round = v => (Number.isFinite(v) ? Math.round(v * 100) / 100 : null);

/** Judged on the full numbers; only what is saved is rounded. Rounding first would let 5.004 pass a limit of 5. */
export function judged(m) {
  const gate = gateOf(m), whole = new Set(['people', 'trials', 'trialsFailed', 'reps']);
  return { ...m, rows: m.rows.map(r => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === 'number' && !whole.has(k) ? round(v) : v]))), gate, show: showOf(gate) };
}

/**
 * The rule of task 2.8 decides whether the correction helps. The lab clips were never part of that rule. If any lab row
 * gets worse, or none was checked, the correction is held for the owner and its line is left out, so nothing can apply it.
 */
export function correctionOf(c) {
  if (!c) return { status: 'not_scored' };
  const part = w => ({ maeDeg: round(w.maeDeg), rangeDeg: round(w.halfRangeDeg) });
  const lab = (c.lab ?? []).flatMap(m => m.rows), checked = lab.length > 0 && lab.every(r => Number.isFinite(r.before.maeDeg) && Number.isFinite(r.after.maeDeg));
  const rowsWorse = lab.filter(r => r.after.maeDeg > r.before.maeDeg).length, worst = k => round(Math.max(...lab.map(r => r[k].maeDeg)));
  const status = !c.use ? 'not_used' : checked && !rowsWorse ? 'helps' : 'held';
  return {
    status, ...(status === 'held' ? { reason: checked ? 'worse on the lab clips' : 'not checked on the lab clips' } : {}),
    appliesTo: 'live tracker, deepest squat bend', fittedOn: 'REHAB24-6',
    worstRowOnPeopleLeftOut: { before: part(c.worstRow.before), after: part(c.worstRow.after) },
    ...(checked ? { onLabClips: { rows: lab.length, rowsWorse, worstMaeDeg: { before: worst('before'), after: worst('after') } } } : {}),
    ...(status === 'helps' ? { line: { a: round(c.line.a), b: Math.round(c.line.b * 1e4) / 1e4, fromDeg: round(c.line.minDeg), toDeg: round(c.line.maxDeg) } } : {}),
  };
}

export function buildTrustData(read, correction = null) {
  const measures = MEASURES.map(({ tracker, kind, settings, prefix, set, viewDeg }) => {
    const rows = VIEWS[viewDeg].flatMap(camera => {
      const out = runDetectiveValidation(JSON.parse(read(`manifest-${prefix}${set}-${camera}.json`)), read);
      return Object.entries(out.rows).map(([joint, r]) => ({
        camera, knee: joint.endsWith('leftKnee') ? 'left' : 'right', people: r.people, trials: r.trials, trialsFailed: r.trialsFailed, reps: r.reps,
        shareMeasurable: r.shareMeasurable, maeDeg: r.maeDeg, biasDeg: r.biasDeg, sdDeg: r.sdDeg, rangeDeg: r.halfRangeDeg,
      }));
    });
    return judged({ tracker, kind, settings, ...MOVEMENTS[set], viewDeg, rows });
  });
  return {
    format: FORMAT,
    about: 'How far each tracker was from a marker-based lab system. One value per person, averaged over their reps. Not a medical accuracy claim.',
    convention: '180 degrees is a straight knee. Bias is tracker minus lab, so a negative bias reads the knee as more bent.',
    range: 'Outer edge of the confidence interval of the 95% limits of agreement, larger side.',
    testedOn: { set: 'OpenCap lab validation', people: 9, where: 'motion lab, fixed phones, markers on the legs', reference: 'marker-based inverse kinematics' },
    limitsDeg: LIMITS,
    measures,
    correction: correctionOf(correction),
    notTested: ['true side view', 'front view and knee path', 'hip', 'ankle', 'trunk', 'hand-held phone', 'everyday clothes', 'people with pain or injury'],
  };
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    const [runs, outPath, correctionPath] = process.argv.slice(2);
    if (!outPath) throw new Error('usage: node bench/detective-trust-data.mjs RUNS_DIR OUT.json [CORRECTION.json]');
    const data = buildTrustData(p => readFileSync(resolve(runs, p), 'utf8'), correctionPath ? JSON.parse(readFileSync(correctionPath, 'utf8')) : null);
    writeFileSync(outPath, `${JSON.stringify(data, null, 1)}\n`);
    for (const m of data.measures) {
      const w = [...m.rows].sort((a, b) => (b.maeDeg ?? Infinity) - (a.maeDeg ?? Infinity))[0];
      console.log(`${m.tracker} (${m.settings}), ${m.movement}, ${m.viewDeg} deg: worst ${w.camera} ${w.knee} MAE ${w.maeDeg}, range +-${w.rangeDeg} -> ${m.gate}, ${m.show}`);
    }
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
