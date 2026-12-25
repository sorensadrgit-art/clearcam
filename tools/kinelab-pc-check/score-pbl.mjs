// Task 2.6: checks the 36 PBL gate files, then scores them against the lab reference (gate 2, PC-check half).
// Needs the manifests from make-manifests.py. Writes manifest-pbl-*.json and result-pbl-*.json beside them.
// Usage: node tools/kinelab-pc-check/score-pbl.mjs [DATA_DIR]      Stops without a score if a file is missing or was not made as the protocol says.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { runDetectiveValidation } from '../../apps/kinelab-motion/bench/detective-validate.mjs';

const DATA = process.argv[2] ?? 'C:/kinelab-data', RUNS = `${DATA}/opencap-runs`;
const sums = new Map(readFileSync(`${DATA}/opencap-prepared/SHA256SUMS.txt`, 'utf8').trim().split(/\r?\n/).map(l => { const [h, f] = l.split(/\s+\*?/); return [f, h]; }));
const problems = [], warnings = []; let ok = 0;
for (let i = 1; i <= 9; i++) for (const t of ['squats1', 'squatsAsym1']) for (const c of ['Cam0', 'Cam4']) {
  const name = `P0${i}/${t}_${c}`, file = `${RUNS}/pbl-demo/${name}.json`;
  if (!existsSync(file)) { problems.push(`${name}: missing`); continue; }
  try {
    const d = JSON.parse(readFileSync(file, 'utf8')), s = d.settings, bad = [];
    if (d.format !== 'kinelab-detective.pc-check/1') bad.push(`format ${d.format}`);
    if (!d.engineCommit?.startsWith('118de08')) bad.push(`PBL commit ${d.engineCommit}`);
    if (s?.iterations !== 10000 || s.confidence !== 'ones' || s.tilt !== false || s.lens !== 'galaxy-s20') bad.push(`settings ${JSON.stringify(s)}`);
    if (d.clipSha256 !== sums.get(`${name}.mp4`)) bad.push('clip checksum does not match SHA256SUMS.txt');
    if (Math.abs(d.fps - 30) > 0.01) bad.push(`fps ${d.fps}`);
    if (!(d.quality?.framesUsed >= 1)) warnings.push(`${name}: framesUsed ${d.quality?.framesUsed}`); // allowed: frames without a person are left out
    if (bad.length) problems.push(`${name}: ${bad.join('; ')}`); else ok++;
  } catch (e) { problems.push(`${name}: ${e.message}`); }
}
console.log(`FILES ${ok} of 36 clean`); problems.forEach(p => console.log('  ' + p)); warnings.forEach(w => console.log('  WARNING ' + w));
if (problems.length) { console.log('Not scored: fix the files above first.'); process.exit(1); }
const f = (v, n = 1) => (v === null || v === undefined ? '-' : v.toFixed(n)), gate = [];
for (const set of ['squat-both', 'squats1', 'squatsAsym1']) for (const cam of ['Cam0', 'Cam4']) {
  const m = JSON.parse(readFileSync(`${RUNS}/manifest-${set}-${cam}.json`, 'utf8').replaceAll('live-full/', 'pbl-demo/'));
  m.source = 'offline';
  writeFileSync(`${RUNS}/manifest-pbl-${set}-${cam}.json`, JSON.stringify(m, null, 1));
  const out = runDetectiveValidation(m, p => readFileSync(resolve(RUNS, p), 'utf8'));
  writeFileSync(`${RUNS}/result-pbl-${set}-${cam}.json`, JSON.stringify(out, null, 2));
  for (const t of out.trials) if (t.alignment !== 'estimated' || Math.abs(t.lagMs) > 500 || t.lagCorrelation < 0.8 || t.excluded)
    console.log(`  CHECK ${set} ${cam} ${t.app} ${t.joint}: ${t.alignment}, lag ${t.lagMs} ms, r ${f(t.lagCorrelation, 2)}, reps ${t.reps}, excluded ${t.excluded}`);
  const lags = out.trials.filter(t => t.lagMs !== null);
  console.log(`${set} ${cam} lag ${Math.min(...lags.map(t => t.lagMs))} to ${Math.max(...lags.map(t => t.lagMs))} ms, lowest r ${f(Math.min(...lags.map(t => t.lagCorrelation)), 2)}`);
  for (const [knee, r] of Object.entries(out.rows)) {
    console.log(`  ${knee}: failed ${r.trialsFailed} of ${r.trials}, people ${r.people}, reps ${r.reps}, measurable ${f(r.shareMeasurable * 100, 0)}%, MAE ${f(r.maeDeg)}, bias ${f(r.biasDeg)}, SD ${f(r.sdDeg)}, range +-${f(r.halfRangeDeg)}`);
    if (set === 'squat-both') gate.push({ where: `${cam} ${knee}`, mae: r.maeDeg, range: r.halfRangeDeg, people: r.people });
  }
}
if (gate.some(g => g.mae === null)) console.log('GATE: a row has no value, not decided');
else { const w = gate.sort((a, b) => b.mae - a.mae)[0]; console.log(`GATE (PBL demo settings) worst ${w.where}: MAE ${f(w.mae, 2)}, range +-${f(w.range)}, ${w.people} people`); }
