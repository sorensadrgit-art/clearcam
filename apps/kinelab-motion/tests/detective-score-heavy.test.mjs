/** The Heavy mode of tools/kinelab-pc-check/score-pbl.mjs, on made-up files in a temporary folder. No clip, model or browser. */
import test from 'node:test'; import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCORER = fileURLToPath(new URL('../../../tools/kinelab-pc-check/score-pbl.mjs', import.meta.url));
const HEAVY = '64437af838a65d18e5ba7a0d39b465540069bc8aae8308de3e318aad31fcbc7b';
const TRIALS = ['squats1', 'squatsAsym1'], CAMS = ['Cam0', 'Cam4'], PEOPLE = Array.from({ length: 9 }, (_, i) => i + 1);
const REP = 2400, TIMES = Array.from({ length: 450 }, (_, i) => i / 30);
const bend = (sec, p) => { const t = sec * 1000 - 1500; return t > 0 && t < 5 * REP ? (40 + p) * (1 - Math.cos((t % REP) / REP * 2 * Math.PI)) : 0; };
const sha = name => Buffer.from(name.padEnd(32, '.')).toString('hex').slice(0, 64);

/** One clip's result as live_clip_run.py saves it; every knee reads `error` degrees too straight. */
function heavyRun(p, name, error) {
  const frames = TIMES.map((t, id) => ({ id, mediaTimeSec: t, angles: { rightKnee: 180 - bend(t, p) + error, leftKnee: 180 - bend(t, p) + error } }));
  const ran = { model: 'heavy', delegate: 'GPU' };
  return {
    format: 'kinelab-motion.paired-clip-bench/1', source: { durationSec: 15 }, schedule: { sampleFps: 30, durationSec: 14.9 },
    runtime: { ...ran, matched: true }, passes: [{ preset: 'adaptive', ...ran, frames }, { preset: 'direct', ...ran, frames: [] }],
    lab: { requestedModel: 'heavy', exercise: 'squat', clipSha256: sha(name), modelSha256: [HEAVY], codeSha256: 'c'.repeat(64) },
  };
}

/** A data folder with all 36 results. edit(run, name) may change one, or return null to leave it out. */
function dataFolder(edit = run => run, error = 6) {
  const dir = mkdtempSync(join(tmpdir(), 'score-heavy-')), runs = join(dir, 'opencap-runs');
  mkdirSync(join(dir, 'opencap-prepared'), { recursive: true });
  const sums = [];
  for (const p of PEOPLE) {
    mkdirSync(join(runs, 'live-heavy', `P0${p}`), { recursive: true });
    writeFileSync(join(runs, `P0${p}.mot`), `IK\ninDegrees=yes\nendheader\ntime\tknee_angle_r\tknee_angle_l\n${TIMES.map(t => `${t.toFixed(5)}\t${bend(t, p).toFixed(3)}\t${bend(t, p).toFixed(3)}`).join('\n')}`);
    for (const t of TRIALS) for (const c of CAMS) {
      const name = `P0${p}/${t}_${c}`, run = edit(heavyRun(p, name, error), name);
      sums.push(`${sha(name)}  ${name}.mp4`);
      if (run) writeFileSync(join(runs, 'live-heavy', `${name}.json`), JSON.stringify(run));
    }
  }
  writeFileSync(join(dir, 'opencap-prepared', 'SHA256SUMS.txt'), `${sums.join('\n')}\n`);
  for (const [set, trials] of [['squat-both', TRIALS], ['squats1', ['squats1']], ['squatsAsym1', ['squatsAsym1']]]) for (const cam of CAMS) {
    writeFileSync(join(runs, `manifest-${set}-${cam}.json`), JSON.stringify({ exercise: 'squat', source: 'live', joints: ['knee_angle_r:rightKnee:flexion', 'knee_angle_l:leftKnee:flexion'],
      trials: PEOPLE.flatMap(p => trials.map(t => ({ person: `P0${p}`, app: `live-full/P0${p}/${t}_${cam}.json`, ref: `P0${p}.mot` }))) }));
  }
  return dir;
}
const score = (dir, ...more) => { const r = spawnSync(process.execPath, [SCORER, dir, 'heavy', ...more], { encoding: 'utf8' }); return { code: r.status, text: r.stdout + r.stderr }; };
const refuses = (edit, pattern) => {
  const dir = dataFolder(edit), { code, text } = score(dir);
  assert.equal(code, 1, text); assert.match(text, pattern); assert.doesNotMatch(text, /GATE/);
  assert.equal(existsSync(join(dir, 'opencap-runs', 'result-live-heavy-squat-both-Cam0.json')), false, 'nothing is written');
};
const only = (name, change) => (run, at) => { if (at === name) change(run); return run; };

test('36 clean Heavy files are scored as live numbers and read against the live limit', () => {
  const dir = dataFolder(), { code, text } = score(dir), runs = join(dir, 'opencap-runs');
  assert.equal(code, 0, text);
  assert.match(text, /FILES 36 of 36 clean \(MediaPipe Heavy, live\)/);
  assert.match(text, /HEAVY GATE: passes/);
  const manifest = JSON.parse(readFileSync(join(runs, 'manifest-live-heavy-squat-both-Cam4.json'), 'utf8'));
  assert.equal(manifest.source, 'live', 'the angles the app recorded, not a re-analysis: the same as for Full');
  assert.ok(manifest.trials.length === 18 && manifest.trials.every(t => t.app.startsWith('live-heavy/')));
  const row = JSON.parse(readFileSync(join(runs, 'result-live-heavy-squat-both-Cam4.json'), 'utf8')).rows['knee_angle_l:leftKnee'];
  assert.equal(row.people, 9); assert.ok(Math.abs(row.maeDeg - 6) < 0.2, `error ${row.maeDeg}`);
});

test('a far knee that was never measured is counted and named in the score, not hidden', () => {
  const { code, text } = score(dataFolder((run, name) => {
    if (/^P01.*Cam0$/.test(name)) for (const f of run.passes[0].frames) delete f.angles.leftKnee;
    return run;
  }));
  assert.equal(code, 0, text);
  assert.match(text, /squat-both Cam0[^]*?leftKnee: failed 2 of 18, people 8, reps 80, measurable 89%[^\n]*, no value for 1 person/);
  assert.match(text, /CHECK squat-both Cam0 live-heavy\/P01\/squats1_Cam0\.json knee_angle_l:leftKnee: failed/);
});

test('an average error of 10 degrees or more fails, and one bad knee in one camera is enough', () => {
  const { code, text } = score(dataFolder((run, name) => {
    if (name.endsWith('Cam4')) for (const f of run.passes[0].frames) f.angles.leftKnee += 5;
    return run;
  }));
  assert.equal(code, 0, text); assert.match(text, /worst Cam4 knee_angle_l:leftKnee/); assert.match(text, /HEAVY GATE: fails/);
});

test('a run that used another model, in either pass, is refused', () => {
  refuses(only('P03/squats1_Cam0', r => { r.runtime.model = 'full'; for (const p of r.passes) p.model = 'full'; }), /P03\/squats1_Cam0: .*model full/);
  refuses(only('P03/squats1_Cam0', r => { r.passes[1].model = 'lite'; }), /model heavy, heavy, lite/);
  refuses(only('P03/squats1_Cam0', r => { r.lab.modelSha256 = ['ab'.repeat(32)]; }), /model file/);
  refuses(only('P03/squats1_Cam0', r => { r.lab.modelSha256.push('ab'.repeat(32)); }), /model file/);
});

test('a missing clip, another clip, or a clip that cannot be identified is refused', () => {
  refuses((run, name) => (name === 'P09/squatsAsym1_Cam4' ? null : run), /P09\/squatsAsym1_Cam4: missing/);
  refuses(only('P02/squats1_Cam4', r => { r.lab.clipSha256 = sha('P02/squats1_Cam0'); }), /P02\/squats1_Cam4: clip checksum/);
  refuses(only('P02/squats1_Cam4', r => { delete r.lab; }), /P02\/squats1_Cam4: .*clip checksum/);
});

test('a run made another way than the Full one is refused', () => {
  refuses(only('P01/squats1_Cam0', r => { r.passes[0].delegate = 'CPU'; }), /delegate/);
  refuses(only('P01/squats1_Cam0', r => { r.passes.reverse(); }), /first pass direct/);
  refuses(only('P01/squats1_Cam0', r => { r.schedule.sampleFps = 15; }), /fps 15/);
  refuses(only('P01/squats1_Cam0', r => { r.schedule.durationSec = 10; }), /10 of 15 s/);
  refuses(only('P01/squats1_Cam0', r => { r.lab.exercise = 'sit_to_stand'; }), /exercise sit_to_stand/);
  refuses(only('P01/squats1_Cam0', r => { r.lab.codeSha256 = 'd'.repeat(64); }), /2 different versions/);
});

test('the Full results are never taken for Heavy ones', () => {
  const dir = dataFolder(), runs = join(dir, 'opencap-runs');
  renameSync(join(runs, 'live-heavy'), join(runs, 'live-full'));
  const { code, text } = score(dir);
  assert.equal(code, 1); assert.match(text, /FILES 0 of 36 clean/);
});

test('the score is given once: a second run refuses and leaves the first result alone', () => {
  const dir = dataFolder(), first = score(dir), file = join(dir, 'opencap-runs', 'result-live-heavy-squat-both-Cam0.json');
  assert.equal(first.code, 0, first.text);
  writeFileSync(file, 'the first result');
  const { code, text } = score(dir);
  assert.equal(code, 1); assert.match(text, /already scored/i); assert.doesNotMatch(text, /MAE|GATE/);
  assert.equal(readFileSync(file, 'utf8'), 'the first result');
});

test('a missing reference or manifest gives no number at all, not a part of the score', () => {
  for (const [lost, pattern] of [['P05.mot', /P05\.mot/], ['manifest-squatsAsym1-Cam4.json', /manifest-squatsAsym1-Cam4\.json/]]) {
    const dir = dataFolder(), runs = join(dir, 'opencap-runs');
    rmSync(join(runs, lost));
    const { code, text } = score(dir);
    assert.equal(code, 1); assert.match(text, pattern); assert.doesNotMatch(text, /MAE|GATE/);
    assert.equal(existsSync(join(runs, 'result-live-heavy-squat-both-Cam0.json')), false);
  }
  const dir = dataFolder(), file = join(dir, 'opencap-runs', 'manifest-squat-both-Cam0.json'), m = JSON.parse(readFileSync(file, 'utf8'));
  m.trials.pop(); writeFileSync(file, JSON.stringify(m));
  const { code, text } = score(dir);
  assert.equal(code, 1); assert.match(text, /manifest-squat-both-Cam0\.json.*36 gate clips/); assert.doesNotMatch(text, /MAE|GATE/);
});

test('"check" looks at the finished files only and never gives a number', () => {
  const some = edit => dataFolder((run, name) => (name.startsWith('P01/') ? edit(run, name) : null)), CODE = 'c'.repeat(64);
  const fine = score(some(run => run), 'check', CODE);
  assert.equal(fine.code, 0, fine.text); assert.match(fine.text, /4 of 36/); assert.doesNotMatch(fine.text, /MAE|GATE/);
  const wrong = [
    [only('P01/squats1_Cam4', r => { r.runtime.model = 'full'; }), CODE, /P01\/squats1_Cam4: model full/],
    [run => run, 'd'.repeat(64), /P01\/squats1_Cam0: .*another version of the code/],
  ];
  for (const [edit, code, pattern] of wrong) { const r = score(some(edit), 'check', code); assert.equal(r.code, 1, r.text); assert.match(r.text, pattern); }
  const dir = some(run => run), file = join(dir, 'opencap-runs', 'live-heavy', 'P01', 'squats1_Cam0.json');
  writeFileSync(file, readFileSync(file, 'utf8').slice(0, 5000));
  assert.match(score(dir, 'check', CODE).text, /P01\/squats1_Cam0: .*JSON/);
  assert.equal(score(dir, 'check', CODE, 'P01/squats1_Cam4').code, 0, 'one clip: the others are not read');
  assert.equal(score(dir, 'check', CODE, 'P01/squats1_Cam0').code, 1);
  writeFileSync(file, '');
  assert.equal(score(dir, 'check', CODE).code, 0, 'an empty file is not a result: the clip is run again');
  assert.equal(score(dir, 'check', CODE, 'P01/squats1_Cam0').code, 1, 'but not right after its run');
});

test('a mistyped word after "heavy" is not a score', () => {
  const { code, text } = score(dataFolder(), 'chekc'); assert.equal(code, 1); assert.doesNotMatch(text, /MAE|GATE/);
});
