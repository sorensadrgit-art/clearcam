import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildConstraintLadder,
  acquireCamera,
  planTrackTuning,
  tuneTrack,
  describeCapture,
  CadenceMeter,
} from '../src/tracking/camera-acquisition.mjs';

test('constraint ladder starts at the requested size and ends unconstrained', () => {
  const ladder = buildConstraintLadder({ facingMode: 'user', resolution: '1080p' });
  assert.equal(ladder[0].video.width.ideal, 1920);
  assert.equal(ladder[0].video.height.ideal, 1080);
  assert.equal(ladder[1].video.width.ideal, 1280);
  const last = ladder.at(-1);
  assert.equal(last.video.width, undefined);
  assert.equal(last.video.facingMode.ideal, 'user');
  assert.ok(ladder.every(c => c.audio === false));
});

test('the saved camera size is honoured in every mode; unknown sizes fall back to 720p', () => {
  assert.equal(buildConstraintLadder({ resolution: '720p', mode: 'precision' })[0].video.height.ideal, 720);
  assert.equal(buildConstraintLadder({ resolution: 'bogus' })[0].video.height.ideal, 720);
  // No duplicate rungs.
  const heights = buildConstraintLadder({ resolution: '720p' }).map(c => c.video.height?.ideal);
  assert.equal(new Set(heights).size, heights.length);
});

test('acquireCamera walks the ladder on constraint errors and reports the rung used', async () => {
  const calls = [];
  const mediaDevices = {
    async getUserMedia(c) {
      calls.push(c);
      if (calls.length < 3) { const e = new Error('no'); e.name = 'OverconstrainedError'; throw e; }
      return { id: 'stream' };
    },
  };
  const ladder = buildConstraintLadder({ resolution: '1080p' });
  const out = await acquireCamera(mediaDevices, ladder);
  assert.equal(out.stream.id, 'stream');
  assert.equal(out.rung, 2);
  assert.equal(out.fellBack, true);
});

test('acquireCamera does not retry a permission denial', async () => {
  let calls = 0;
  const mediaDevices = { async getUserMedia() { calls++; const e = new Error('denied'); e.name = 'NotAllowedError'; throw e; } };
  await assert.rejects(acquireCamera(mediaDevices, buildConstraintLadder({})), { name: 'NotAllowedError' });
  assert.equal(calls, 1);
});

test('tuning plan only uses controls the track reports', () => {
  assert.deepEqual(planTrackTuning({}, 'adaptive'), []);
  assert.deepEqual(planTrackTuning(null, 'adaptive'), []);
  const plan = planTrackTuning({
    focusMode: ['manual', 'continuous'], exposureMode: ['continuous'], whiteBalanceMode: ['manual'],
    frameRate: { min: 1, max: 60 },
  }, 'precision');
  assert.deepEqual(plan.map(p => p.control), ['focusMode', 'exposureMode', 'frameRate']);
  assert.deepEqual(plan.find(p => p.control === 'frameRate').constraint, { frameRate: { ideal: 60 } });
});

test('higher frame rate is not requested in low light or on 30 fps hardware', () => {
  const caps = { frameRate: { min: 1, max: 60 } };
  assert.equal(planTrackTuning(caps, 'lowLight').some(p => p.control === 'frameRate'), false);
  assert.equal(planTrackTuning({ frameRate: { max: 30 } }, 'precision').some(p => p.control === 'frameRate'), false);
});

test('tuneTrack applies each control on its own and survives rejections', async () => {
  const applied = [];
  const track = {
    getCapabilities: () => ({ focusMode: ['continuous'], exposureMode: ['continuous'], whiteBalanceMode: ['continuous'] }),
    async applyConstraints(c) {
      if (c.advanced?.some(a => a.exposureMode)) throw new Error('unsupported'); // requests carry the controls accepted so far
      applied.push(c);
    },
  };
  const result = await tuneTrack(track, 'adaptive');
  assert.deepEqual(result.applied, ['focusMode', 'whiteBalanceMode']);
  assert.deepEqual(result.rejected, ['exposureMode']);
  assert.equal(applied.length, 2);
});

test('tuneTrack tolerates browsers without getCapabilities', async () => {
  assert.deepEqual(await tuneTrack({}, 'precision'), { applied: [], rejected: [] });
  assert.deepEqual(await tuneTrack(null, 'precision'), { applied: [], rejected: [] });
  assert.deepEqual(await tuneTrack({ getCapabilities() { throw new Error('x'); } }, 'precision'), { applied: [], rejected: [] });
});

test('describeCapture reports actual size and flags a downgrade', () => {
  const track = { getSettings: () => ({ width: 1280, height: 720, frameRate: 30 }) };
  const d = describeCapture(track, { width: 1920, height: 1080 }, { videoWidth: 1280, videoHeight: 720 });
  assert.deepEqual({ w: d.width, h: d.height, fps: d.reportedFrameRate }, { w: 1280, h: 720, fps: 30 });
  assert.equal(d.downgraded, true);
  assert.match(d.note, /1280×720/);
  const same = describeCapture(track, { width: 1280, height: 720 }, { videoWidth: 1280, videoHeight: 720 });
  assert.equal(same.downgraded, false);
  // Portrait phone delivering the rotated size is not a downgrade.
  const portrait = describeCapture({ getSettings: () => ({}) }, { width: 1280, height: 720 }, { videoWidth: 720, videoHeight: 1280 });
  assert.equal(portrait.downgraded, false);
  assert.equal(portrait.reportedFrameRate, null);
});

test('CadenceMeter measures presented frames per second and ignores bad samples', () => {
  const meter = new CadenceMeter({ windowMs: 1000 });
  assert.equal(meter.fps, null);
  meter.sample(0, 0);
  meter.sample(15, 500);
  assert.equal(meter.fps, null); // window not yet full
  meter.sample(30, 1000);
  assert.equal(meter.fps, 30);
  meter.sample(NaN, 1500);
  assert.equal(meter.fps, 30);
  meter.sample(5, 2000); // counter went backwards: new stream
  assert.equal(meter.fps, null);
});
