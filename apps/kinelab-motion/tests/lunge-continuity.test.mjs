import test from 'node:test';
import assert from 'node:assert/strict';
import { LungeExercise } from '../src/exercises/lunge-exercise.mjs';
import { analyzeReps } from '../src/exercises/rep-analysis.mjs';

const down = [[0,175,157],[100,125,140],[200,93,110],[300,88,105],[400,82,98]];
const rise = [[700,132,136],[800,165,150],[900,176,155],[1000,176,155]];
function replay(series) {
  const exercise = new LungeExercise();
  let state = exercise.createState();
  const frames = series.map(([timestampMs,leftKnee,rightKnee,trackingQuality='good']) => {
    const angles = { leftKnee, rightKnee };
    state = exercise.update(state, { angles, timestampMs, trackingQuality });
    return { timestampMs, angles, reps: state.reps, repSide: state.completedSide, status: state.status };
  });
  return { frames, state, reps: analyzeReps(frames, 'lunge') };
}

test('summary measures the same knee from start to depth even when the other knee bends more at rest', () => {
  const { frames, reps } = replay([...down,...rise]);
  assert.deepEqual(frames.filter(f => f.repSide).map(f => f.repSide), ['left']);
  assert.equal(reps.length, 1);
  assert.equal(reps[0].romDeg, 93);
  const legacy = analyzeReps(frames.map(({repSide,...rest}) => rest), 'lunge');
  assert.equal(legacy[0].romDeg, 75);
});

test('a brief dropout after confirmed depth keeps the count but flags incomplete evidence', () => {
  const { state, reps } = replay([...down,[500,null,null,'lost'],...rise]);
  assert.equal(state.reps, 1);
  assert.equal(reps[0]?.quality, 'low-confidence');
});

test('a cut longer than the allowed gap clears depth and demands a new upright start', () => {
  const cut = [...down,[440,null,null,'lost'],[1880,91,100],...rise.map(([t,...v])=>[t+1500,...v])];
  assert.equal(replay(cut).state.reps, 0);
  const again = replay([...cut,...[...down,...rise].map(([t,l,r])=>[t+2600,r,l])]);
  assert.equal(again.state.reps, 1);
  assert.equal(again.frames.find(f=>f.repSide)?.repSide, 'right');
});

test('missing measurements cannot join separate one-frame depth observations', () => {
  const { state } = replay([...down.slice(0,3),[300,null,null],[400,92,100],...rise]);
  assert.equal(state.reps, 0);
});
test('uncertain rest cannot inflate ROM when there is a reliable start', () => {
  const { frames } = replay([...down,...rise]);
  const reliable = Array.from({length:33}, () => ({visibility:.95, presence:.99}));
  const series = frames.map(f => ({...f, timestampMs:f.timestampMs+100, landmarks:reliable}));
  series.unshift({...series[0], timestampMs:0, angles:{leftKnee:180,rightKnee:175},
    landmarks:reliable.map(p=>({...p,visibility:.6}))});
  assert.equal(analyzeReps(series,'lunge')[0].romDeg,93);
});

test('a single knee cannot borrow depth confirmation from the opposite leg', () => {
  const { state } = replay([[0,170,170],[100,125,125],[200,90,145],[300,145,90],...rise]);
  assert.equal(state.reps, 0);
});

test('the other leg alone cannot complete a lunge when the measured knee disappears', () => {
  const missing = rise.map(([t]) => [t,null,172,'partial']);
  assert.equal(replay([...down,...missing]).state.reps,0);
});

test('returning below the upright threshold interrupts the completion streak', () => {
  const { state } = replay([...down,[650,134,150],[750,170,170],[850,145,158],[950,170,170]]);
  assert.equal(state.reps,0);
});

test('recorded lunge retains the knee used for the live range', async () => {
  const { SessionRecorder } = await import('../src/sessions/session-recorder.mjs');
  const { frames } = replay([...down,...rise]);
  const recorder = new SessionRecorder({ MediaRecorderClass: null });
  const landmarks = Array.from({length:33}, () => ({x:.4,y:.6,z:0,visibility:.95,presence:.99}));
  recorder.start({exerciseId:'lunge'});
  for (const frame of frames) {
    recorder.recordFrame({...frame,landmarks,timestampMs:recorder.startTimeMs+frame.timestampMs});
  }
  const recorded = recorder.stop().frames;
  assert.deepEqual(recorded.filter(f=>f.repSide).map(f=>f.repSide),['left']);
  assert.equal(analyzeReps(recorded,'lunge')[0].romDeg,93);
});
