#!/usr/bin/env node
/**
 * Movement detective, phase 2: scores a tracker against a reference, one value per person.
 *
 *   node bench/detective-validate.mjs manifest.json
 *
 * manifest.json (paths are relative to it, and it lives outside the repo with the data):
 *   { "exercise": "squat",
 *     "joints": ["knee_angle_r:rightKnee[:flexion]"],          reference column : app key [: transform]
 *     "trials": [{ "person": "P01", "app": "clip.json", "ref": "ik.mot" }] }
 *
 * The measured side ("app") may be a clip-runner export ("pass": index or preset, default 0),
 * an exported session, an OpenSim .mot/.sto ("appColumns": { appKey: column }, default the
 * reference column; a key that is not scored, such as rightHip, only helps find the reps), or joint positions ({ timeSec, points }, with "angles": { appKey: [a, b, c] }),
 * or a PC-check file (format "kinelab-detective.pc-check/1": rightKnee and leftKnee only).
 *
 * bench/validate.mjs pools every rep as if it were a separate person, so its intervals come
 * out too narrow. Here a person counts once: their mean difference over all their reps. The
 * limits therefore describe a value averaged over a person's reps, not a single rep.
 * All angles are in the app's convention (180 = straight limb), so "bias" is app minus
 * reference in that convention.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { blandAltman } from '../src/validation/agreement.mjs';
import { compareJoint } from '../src/validation/compare.mjs';
import { analyzeReps } from '../src/exercises/rep-analysis.mjs';
import { parseOpenSimMot, parseReference, defaultTransform, REFERENCE_TRANSFORMS } from '../src/validation/reference-io.mjs';
import { defaultExerciseRegistry } from '../src/exercises/exercise-registry.mjs';
import { ANGLE_DEFINITIONS } from '../src/biomechanics/angle-calculations.mjs';

const PERSON_CODE = /^[A-Z]{1,3}\d{1,4}$/;
const mean = a => a.reduce((s, v) => s + v, 0) / a.length;

/**
 * A clip-runner export (passes[].frames[].mediaTimeSec) as a session (frames[].timeMs).
 * Everything else the runner recorded is kept: its rep state decides the rep windows, exactly
 * as it did in the run. Rebuilding that from angles alone finds different reps.
 */
export function clipRunToSession(result, { pass = 0, exerciseId = null } = {}) {
  const passes = result?.passes ?? [];
  const chosen = typeof pass === 'number' ? passes[pass] : passes.find(p => p.preset === pass);
  if (!chosen) throw new Error(`clip run has no pass ${pass}`);
  return { exerciseId, frames: chosen.frames.map(f => ({ ...f, timeMs: Math.round(f.mediaTimeSec * 1e6) / 1e3 })) };
}

/** A parsed .mot as a session. map: { appKey: { column, transform } }. */
export function motToSession(parsed, map, exerciseId = null) {
  const series = Object.entries(map).map(([key, { column, transform }]) => {
    const values = parsed.columns[column];
    if (!values) throw new Error(`measured column not found: ${column} (have: ${Object.keys(parsed.columns).join(', ')})`);
    return [key, values, REFERENCE_TRANSFORMS[transform]];
  });
  return {
    exerciseId,
    frames: parsed.timeMs.map((timeMs, i) => ({ timeMs, angles: Object.fromEntries(series.map(([key, values, fn]) => [key, values[i] === null ? null : fn(values[i])])) })),
  };
}

const PC_CHECK_FORMAT = 'kinelab-detective.pc-check/1';
const PC_CHECK_ANGLES = { rightKnee: 'rightKneeFlexionDeg', leftKnee: 'leftKneeFlexionDeg' };

/**
 * A PC-check file (tools/kinelab-pc-check/pc_check.py) as a session. Its knee series are bend
 * in degrees, bend positive; the app's angle is 180 minus that. Its hip series is adduction,
 * which the app has no angle for, so it is not passed on.
 */
export function pcCheckToSession(data, exerciseId = null) {
  const byTime = new Map();
  for (const [key, series] of Object.entries(PC_CHECK_ANGLES)) {
    for (const [timeSec, bendDeg] of data.angles?.[series] ?? []) {
      const timeMs = Math.round(timeSec * 1e6) / 1e3;
      if (!byTime.has(timeMs)) byTime.set(timeMs, { timeMs, angles: {} });
      byTime.get(timeMs).angles[key] = 180 - bendDeg;
    }
  }
  return { exerciseId, frames: [...byTime.values()].sort((x, y) => x.timeMs - y.timeMs) };
}

/** Interior angle at b, in degrees, from three positions ([x, y] or [x, y, z]); null when it cannot be measured. */
export function jointAngleDeg(a, b, c) {
  if (![a, b, c].every(p => Array.isArray(p) && p.length >= 2 && p.every(Number.isFinite))) return null;
  const u = [a[0] - b[0], a[1] - b[1], (a[2] ?? 0) - (b[2] ?? 0)];
  const v = [c[0] - b[0], c[1] - b[1], (c[2] ?? 0) - (b[2] ?? 0)];
  const lengths = Math.hypot(...u) * Math.hypot(...v);
  if (lengths < 1e-12) return null;
  return Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / lengths))) * 180 / Math.PI;
}

/** Joint positions over time as a session. angles: { appKey: [nameA, nameB, nameC] }. */
export function pointsToSession({ timeSec, points }, angles, exerciseId = null) {
  if (!angles) throw new Error('joint positions need "angles": { appKey: [a, b, c] } in the trial');
  for (const names of Object.values(angles)) for (const n of names) if (!points[n]) throw new Error(`point not found: ${n}`);
  return {
    exerciseId,
    frames: timeSec.map((t, i) => ({
      timeMs: Math.round(t * 1e6) / 1e3,
      angles: Object.fromEntries(Object.entries(angles).map(([key, [a, b, c]]) => [key, jointAngleDeg(points[a][i], points[b][i], points[c][i])])),
    })),
  };
}

/**
 * Rep windows need the exercise's own status on each frame. Sources without it (a .mot,
 * joint positions) get it from the same state machine the app runs. Where only one side
 * was measured, the state machine is shown that side twice. That is for finding the
 * windows only; no value is scored from it.
 */
function withRepStatus(session) {
  const exercise = session.exerciseId && defaultExerciseRegistry.has(session.exerciseId) ? defaultExerciseRegistry.get(session.exerciseId) : null;
  if (!exercise || session.frames.some(f => f.status !== undefined)) return session;
  let state = exercise.createState();
  const frames = session.frames.map(f => {
    const angles = { ...f.angles };
    for (const [key, value] of Object.entries(f.angles ?? {})) {
      const other = key.startsWith('left') ? `right${key.slice(4)}` : key.startsWith('right') ? `left${key.slice(5)}` : null;
      if (other && angles[other] === undefined) angles[other] = value;
    }
    state = exercise.update(state, { angles, landmarks: null, timestampMs: f.timeMs, trackingQuality: 'good' });
    return { ...f, status: state.status, reps: state.reps };
  });
  return { ...session, frames };
}

/**
 * One row of the results table. trials: [{ person, scored: [{ app, ref }], excluded, failed? }].
 * A person's value is their mean over all their scored reps; the people are then compared.
 */
export function summarizeByPerson(trials) {
  const byPerson = new Map();
  let scored = 0;
  let excluded = 0;
  for (const t of trials) {
    const list = byPerson.get(t.person) ?? [];
    list.push(...t.scored);
    byPerson.set(t.person, list);
    scored += t.scored.length;
    excluded += t.excluded;
  }
  const measured = [...byPerson.values()].filter(reps => reps.length);
  const perPerson = blandAltman(measured.map(reps => mean(reps.map(r => r.app))), measured.map(reps => mean(reps.map(r => r.ref))));
  const all = measured.flat();
  return {
    people: measured.length,
    peopleWithoutAValue: byPerson.size - measured.length,
    trials: trials.length,
    trialsFailed: trials.filter(t => t.failed).length,
    reps: scored,
    shareMeasurable: scored + excluded ? scored / (scored + excluded) : null,
    // Each person's own error first, then the mean over people.
    maeDeg: measured.length ? mean(measured.map(reps => mean(reps.map(r => Math.abs(r.app - r.ref))))) : null,
    rmseDeg: measured.length ? mean(measured.map(reps => Math.sqrt(mean(reps.map(r => (r.app - r.ref) ** 2))))) : null,
    biasDeg: perPerson?.bias ?? null,
    sdDeg: perPerson?.sd ?? null,
    // Plan 5.8: the outer edge of the limits' confidence interval, larger side.
    halfRangeDeg: perPerson ? Math.max(Math.abs(perPerson.loaCI.lower[0]), Math.abs(perPerson.loaCI.upper[1])) : null,
    perPerson,
    pooledRepsForContrastOnly: blandAltman(all.map(r => r.app), all.map(r => r.ref)),
  };
}

function loadMeasured(text, trial, joints, exerciseId, referenceFormat) {
  if (/\.(mot|sto)$/i.test(trial.app)) {
    const scored = new Set(joints.map(j => j.appKey));
    const map = Object.fromEntries([
      ...joints.map(j => [j.appKey, { column: trial.appColumns?.[j.appKey] ?? j.refColumn, transform: j.transform ?? defaultTransform(referenceFormat, j.refColumn) }]),
      // Columns for angles that are not scored (a hip for sit-to-stand): they only let the app's rep rules run.
      ...Object.entries(trial.appColumns ?? {}).filter(([key]) => !scored.has(key)).map(([key, column]) => [key, { column, transform: defaultTransform('opensim', column) }]),
    ]);
    return motToSession(parseOpenSimMot(text), map, exerciseId);
  }
  const data = JSON.parse(text);
  if (Array.isArray(data.passes)) return clipRunToSession(data, { pass: trial.pass ?? 0, exerciseId });
  if (data.format === PC_CHECK_FORMAT) {
    const session = pcCheckToSession(data, exerciseId);
    for (const j of joints) if (!session.frames.some(f => f.angles[j.appKey] !== undefined)) throw new Error(`${trial.app}: the PC-check file has no ${j.appKey} series`);
    return session;
  }
  if (data.points) return pointsToSession(data, trial.angles, exerciseId);
  if (Array.isArray(data.frames)) return { ...data, exerciseId: exerciseId ?? data.exerciseId ?? null };
  throw new Error(`${trial.app}: not a clip run, a session, joint positions, a PC-check file or a .mot`);
}

/**
 * compareJoint, except that an app angle with too few values to match in time is a failed trial (PROTOCOL.md),
 * not an error: a tracker may never see the far knee. An angle the app does not have is still an error.
 */
function compareOrFail(session, reference, spec) {
  try { return compareJoint(session, reference, spec); } catch (e) {
    if (!ANGLE_DEFINITIONS.some(a => a.key === spec.appKey) || !e.message.endsWith('has too few values')) throw e;
    return { alignment: 'failed', lagMs: null, lagCorrelation: null, frameLevel: null, repLevel: null };
  }
}

/**
 * @param {{ exercise?: string, joints: string[], trials: Object[], source?: 'offline'|'live' }} manifest
 * @param {{ keepReps?: boolean }} [options] keepReps adds "scored": what summarizeByPerson was given, per joint
 */
export function runDetectiveValidation(manifest, read = p => readFileSync(p, 'utf8'), { keepReps = false } = {}) {
  const joints = (manifest.joints ?? []).map(j => { const [refColumn, appKey, transform] = j.split(':'); return { key: `${refColumn}:${appKey}`, refColumn, appKey, transform }; });
  if (!joints.length || !manifest.trials?.length || joints.some(j => !j.appKey)) throw new Error('need "joints": ["refColumn:appKey[:transform]"] and "trials"');
  for (const t of manifest.trials) if (!PERSON_CODE.test(t.person ?? '')) throw new Error('every trial needs a person code such as P01 (letters then digits, never a name)');
  const perJoint = Object.fromEntries(joints.map(j => [j.key, []]));
  const trials = [];
  for (const trial of manifest.trials) {
    const reference = parseReference(read(trial.ref), trial.ref);
    const session = withRepStatus(loadMeasured(read(trial.app), trial, joints, manifest.exercise ?? null, reference.format));
    for (const j of joints) {
      const res = compareOrFail(session, reference, {
        refColumn: j.refColumn, appKey: j.appKey, transform: j.transform ?? defaultTransform(reference.format, j.refColumn),
        appSource: manifest.source ?? 'offline', lagMs: trial.lagMs ?? null,
      });
      // Reps the app found, whether or not they could be scored: a failed trial's reps count as unmeasurable.
      const found = analyzeReps(session.frames, session.exerciseId).length;
      const noReps = res.alignment !== 'failed' && !((res.repLevel?.reps.length ?? 0) + (res.repLevel?.excluded ?? 0));
      const failed = res.alignment === 'failed' || noReps;
      perJoint[j.key].push({ person: trial.person, scored: failed ? [] : res.repLevel.reps, excluded: failed ? found : res.repLevel.excluded, failed });
      trials.push({ person: trial.person, app: trial.app, ref: trial.ref, joint: j.key, alignment: noReps ? 'no_reps' : res.alignment, lagMs: res.lagMs, lagCorrelation: res.lagCorrelation, reps: res.repLevel?.reps.length ?? 0, excluded: res.repLevel?.excluded ?? null, frameLevelRmseDeg: res.frameLevel?.rmse ?? null });
    }
  }
  return { format: 'kinelab-detective.validation/1', convention: 'interior', unit: 'one value per person', exercise: manifest.exercise ?? null, rows: Object.fromEntries(Object.entries(perJoint).map(([key, list]) => [key, summarizeByPerson(list)])), trials, ...(keepReps ? { scored: perJoint } : {}) };
}

// Compare filesystem paths so URL encoding and Windows separators don't affect entry detection.
if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    const path = process.argv[2];
    if (!path || path === '--help') {
      console.log('usage: node bench/detective-validate.mjs manifest.json   (see the top of this file)');
    } else {
      const base = dirname(resolve(path));
      const out = runDetectiveValidation(JSON.parse(readFileSync(path, 'utf8')), p => readFileSync(resolve(base, p), 'utf8'));
      console.log(JSON.stringify(out, (k, v) => (typeof v === 'number' ? Math.round(v * 1000) / 1000 : v), 2));
    }
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
