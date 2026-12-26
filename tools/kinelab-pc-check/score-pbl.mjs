// Tasks 2.6 and 2.7: checks the 36 gate files of one tracker on the PC (PBL or RTMPose), then scores them against the lab reference (gate 2, PC-check half).
// "heavy" does the same for the live engine with the Heavy model (run-live-heavy.sh), read against the live limit.
// Needs the manifests from make-manifests.py. Writes manifest-pbl-*.json and result-pbl-*.json (or -pbl-paper-, -rtmpose-, -live-heavy-) beside them.
// Usage: node tools/kinelab-pc-check/score-pbl.mjs [DATA_DIR] [demo|paper|rtmpose|heavy]      Stops without a score if a file is missing or was not made as the protocol says.
// Heavy is scored once: it refuses if result-live-heavy-*.json exist, and saves and prints nothing unless the whole score worked.
// ... DATA_DIR heavy check [CODE_SHA256] [CLIP]      looks at the finished Heavy files (or one clip) and never scores. run-live-heavy.sh uses it.
import { readFileSync, readdirSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { runDetectiveValidation } from '../../apps/kinelab-motion/bench/detective-validate.mjs';
import { gateOf } from '../../apps/kinelab-motion/bench/detective-trust-data.mjs';

const DATA = process.argv[2] ?? 'C:/kinelab-data', RUNS = `${DATA}/opencap-runs`;
const RECIPES = {
  demo: { label: 'PBL demo settings', commit: '118de08', folder: 'pbl-demo', prefix: 'pbl', settings: { iterations: 10000, confidence: 'ones', tilt: false, lens: 'galaxy-s20' } },
  paper: { label: 'PBL paper settings', commit: '118de08', folder: 'pbl-paper', prefix: 'pbl-paper', settings: { iterations: 25000, confidence: 'std-of-10-views', tilt: true, lens: 'iPhone13,3' } },
  rtmpose: { label: 'RTMPose', commit: 'rtmlib 0.0.16', folder: 'rtmpose', prefix: 'rtmpose', settings: { mode: 'performance', person: 'largest-box', angle: '2d', scoreThreshold: null } },
  // The model file's checksum is the one in PROTOCOL.md.
  heavy: { label: 'MediaPipe Heavy, live', live: true, model: 'heavy', modelSha256: '64437af838a65d18e5ba7a0d39b465540069bc8aae8308de3e318aad31fcbc7b', folder: 'live-heavy', prefix: 'live-heavy' },
};
const recipe = process.argv[3] ?? 'demo', R = RECIPES[recipe];
if (!R) { console.log(`Unknown recipe ${recipe}: use demo, paper, rtmpose or heavy.`); process.exit(1); }
const checkOnly = R.live && process.argv[4] === 'check', [wantedCode, onlyClip] = checkOnly ? process.argv.slice(5) : [];
if (R.live && process.argv[4] && !checkOnly) { console.log(`Unknown word ${process.argv[4]} after heavy: use check, or nothing to score.`); process.exit(1); }
const scored = R.live && !checkOnly ? readdirSync(RUNS).filter(f => f.startsWith(`result-${R.prefix}-`)) : [];
if (scored.length) { console.log(`Already scored: ${RUNS} holds ${scored.length} result-${R.prefix}-*.json files. Nothing was scored or overwritten.`); process.exit(1); }
const tools = new Set();
const sums = new Map(readFileSync(`${DATA}/opencap-prepared/SHA256SUMS.txt`, 'utf8').trim().split(/\r?\n/).map(l => { const [h, f] = l.split(/\s+\*?/); return [f, h]; }));
/** What is wrong with a live_clip_run.py result: another model, clip, code version or way of running than PROTOCOL.md fixes. */
function liveProblems(d, name) {
  const bad = [], ran = [d.runtime, ...(d.passes ?? [])], lab = d.lab ?? {}, all = k => ran.map(r => r?.[k]).join(', ');
  if (d.format !== 'kinelab-motion.paired-clip-bench/1') bad.push(`format ${d.format}`);
  if (ran.length !== 3 || ran.some(r => r?.model !== R.model)) bad.push(`model ${all('model')}`);
  if (lab.modelSha256?.length !== 1 || lab.modelSha256[0] !== R.modelSha256) bad.push(`model file ${lab.modelSha256}`);
  if (ran.some(r => r?.delegate !== 'GPU')) bad.push(`delegate ${all('delegate')}`);
  if (d.passes?.[0]?.preset !== 'adaptive') bad.push(`first pass ${d.passes?.[0]?.preset}`);
  if (!lab.clipSha256 || lab.clipSha256 !== sums.get(`${name}.mp4`)) bad.push('clip checksum does not match SHA256SUMS.txt');
  if (lab.exercise !== 'squat') bad.push(`exercise ${lab.exercise}`);
  if (d.schedule?.sampleFps !== 30) bad.push(`fps ${d.schedule?.sampleFps}`);
  if (!(d.source?.durationSec - d.schedule?.durationSec < 0.2)) bad.push(`ran ${d.schedule?.durationSec} of ${d.source?.durationSec} s`);
  if (lab.codeSha256) tools.add(lab.codeSha256); else bad.push('no code checksum');
  if (wantedCode && lab.codeSha256 !== wantedCode) bad.push('made by another version of the code than this folder holds');
  return bad;
}
/** What the Heavy score needs besides the 36 results. Looked at before the run and before the score. */
function manifestProblems() {
  const bad = [];
  for (const [set, trials] of [['squat-both', ['squats1', 'squatsAsym1']], ['squats1', ['squats1']], ['squatsAsym1', ['squatsAsym1']]]) for (const cam of ['Cam0', 'Cam4']) {
    const file = `manifest-${set}-${cam}.json`, wanted = [1, 2, 3, 4, 5, 6, 7, 8, 9].flatMap(i => trials.map(t => `P0${i} live-full/P0${i}/${t}_${cam}.json`));
    try {
      const listed = JSON.parse(readFileSync(`${RUNS}/${file}`, 'utf8')).trials;
      if (listed.map(t => `${t.person} ${t.app}`).sort().join() !== wanted.sort().join()) bad.push(`${file}: does not list its part of the 36 gate clips`);
      for (const ref of new Set(listed.map(t => t.ref))) if (!existsSync(resolve(RUNS, ref))) bad.push(`${file}: no reference file ${ref}`);
    } catch (e) { bad.push(`${file}: ${e.message}`); }
  }
  return bad;
}
const problems = R.live && !onlyClip ? manifestProblems() : [], warnings = []; let ok = 0;
for (let i = 1; i <= 9; i++) for (const t of ['squats1', 'squatsAsym1']) for (const c of ['Cam0', 'Cam4']) {
  const name = `P0${i}/${t}_${c}`, file = `${RUNS}/${R.folder}/${name}.json`;
  if (onlyClip && name !== onlyClip) continue;
  if (checkOnly && !onlyClip && (!existsSync(file) || !statSync(file).size)) continue; // not run yet
  if (!existsSync(file)) { problems.push(`${name}: missing`); continue; }
  try {
    const d = JSON.parse(readFileSync(file, 'utf8')), s = d.settings, bad = R.live ? liveProblems(d, name) : [];
    if (R.live) { if (bad.length) problems.push(`${name}: ${bad.join('; ')}`); else ok++; continue; }
    if (d.format !== 'kinelab-detective.pc-check/1') bad.push(`format ${d.format}`);
    if (!d.engineCommit?.startsWith(R.commit)) bad.push(`engine version ${d.engineCommit}`);
    if (!s || Object.entries(R.settings).some(([k, v]) => s[k] !== v)) bad.push(`settings ${JSON.stringify(s)}`);
    if (d.clipSha256 !== sums.get(`${name}.mp4`)) bad.push('clip checksum does not match SHA256SUMS.txt');
    if (recipe !== 'demo') { // the demo files are older than these two fields
      if (d.recipe !== recipe) bad.push(`recipe ${d.recipe}`);
      if (d.toolSha256) tools.add(d.toolSha256); else bad.push('no tool checksum');
    }
    if (Math.abs(d.fps - 30) > 0.01) bad.push(`fps ${d.fps}`);
    if (!(d.quality?.framesUsed >= 1)) warnings.push(`${name}: framesUsed ${d.quality?.framesUsed}`); // allowed: frames without a person are left out
    if (bad.length) problems.push(`${name}: ${bad.join('; ')}`); else ok++;
  } catch (e) { problems.push(`${name}: ${e.message}`); }
}
if (tools.size > 1) problems.push(`made by ${tools.size} different versions of the tool`);
if (checkOnly) { console.log(problems.length ? problems.join('\n') : `CHECKED ${ok} of 36, nothing wrong`); process.exit(problems.length ? 1 : 0); }
console.log(`FILES ${ok} of 36 clean (${R.label})`); problems.forEach(p => console.log('  ' + p)); warnings.forEach(w => console.log('  WARNING ' + w));
if (problems.length) { console.log('Not scored: fix the files above first.'); process.exit(1); }
const f = (v, n = 1) => (v === null || v === undefined ? '-' : v.toFixed(n)), gate = [];
const save = [], lines = [], write = R.live ? (...file) => save.push(file) : writeFileSync, say = R.live ? line => lines.push(line) : console.log;
for (const set of ['squat-both', 'squats1', 'squatsAsym1']) for (const cam of ['Cam0', 'Cam4']) {
  const m = JSON.parse(readFileSync(`${RUNS}/manifest-${set}-${cam}.json`, 'utf8').replaceAll('live-full/', `${R.folder}/`));
  m.source = R.live ? 'live' : 'offline';
  write(`${RUNS}/manifest-${R.prefix}-${set}-${cam}.json`, JSON.stringify(m, null, 1));
  const out = runDetectiveValidation(m, p => readFileSync(resolve(RUNS, p), 'utf8'));
  write(`${RUNS}/result-${R.prefix}-${set}-${cam}.json`, JSON.stringify(out, null, 2));
  for (const t of out.trials) if (t.alignment !== 'estimated' || Math.abs(t.lagMs) > 500 || t.lagCorrelation < 0.8 || t.excluded)
    say(`  CHECK ${set} ${cam} ${t.app} ${t.joint}: ${t.alignment}, lag ${t.lagMs} ms, r ${f(t.lagCorrelation, 2)}, reps ${t.reps}, excluded ${t.excluded}`);
  const lags = out.trials.filter(t => t.lagMs !== null);
  say(`${set} ${cam} lag ${Math.min(...lags.map(t => t.lagMs))} to ${Math.max(...lags.map(t => t.lagMs))} ms, lowest r ${f(Math.min(...lags.map(t => t.lagCorrelation)), 2)}`);
  for (const [knee, r] of Object.entries(out.rows)) {
    say(`  ${knee}: failed ${r.trialsFailed} of ${r.trials}, people ${r.people}, reps ${r.reps}, measurable ${f(r.shareMeasurable * 100, 0)}%, MAE ${f(r.maeDeg)}, bias ${f(r.biasDeg)}, SD ${f(r.sdDeg)}, range +-${f(r.halfRangeDeg)}${r.peopleWithoutAValue ? `, no value for ${r.peopleWithoutAValue} ${r.peopleWithoutAValue === 1 ? 'person' : 'people'}` : ''}`);
    if (set === 'squat-both') gate.push({ where: `${cam} ${knee}`, mae: r.maeDeg, range: r.halfRangeDeg, people: r.people });
  }
}
if (gate.some(g => g.mae === null)) say('GATE: a row has no value, not decided');
else { const w = gate.sort((a, b) => b.mae - a.mae)[0]; say(`GATE (${R.label}) worst ${w.where}: MAE ${f(w.mae, 2)}, range +-${f(w.range)}, ${w.people} people`); }
if (R.live) {
  const verdict = gateOf({ kind: 'live', movement: 'squat', viewDeg: 70, rows: gate.map(g => ({ maeDeg: g.mae, rangeDeg: g.range })) });
  say(`HEAVY GATE: ${verdict} (limit: every error under 10). Widest range of the four rows, the one the app would need: +-${gate.some(g => g.range === null) ? '-' : f(Math.max(...gate.map(g => g.range)))}`);
}
for (const file of save) writeFileSync(...file);
lines.forEach(line => console.log(line));
