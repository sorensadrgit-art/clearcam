import { createHash } from 'node:crypto';
import { setImmediate as turn } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { createObservation } from './input/predecessor/observation.mjs';
import { createScheduler } from './input/predecessor/inference-scheduler.mjs';
import { createOptionalBudget } from './input/optional-budget.mjs';
import { comparePerformancePair } from './input/paired-performance.mjs';

// All clock values, costs, pose outputs and caps here are authored fixture data.
// No real model/camera is started. "Draw" means a write to an in-memory sink.
const SCENARIO = 't22-t33-authored-slow-optional-work';
const FRAME_STEP_MS = 50;
const SESSION_TOKEN = 1;
const CORE_SETTINGS = Object.freeze({ model: 'fixture-stock-body', delegate: 'fixture-only', bendDeg: 95, standDeg: 160 });
const ANGLES = [168.5, 128.125, 84.375, null, 171.25, 169.125, 136.5, 103.375, 81.125, 132.25,
  169.625, 155.5, 119.25, 92.5, 78.125, 102.75, 138.5, 156.125, null, 173.75, 164.125];
const FRAMES = Object.freeze(ANGLES.map((angleDeg, i) => Object.freeze({
  frameId: i + 1, timeMs: i * FRAME_STEP_MS, angleDeg,
})));
const DURATION_MS = FRAMES.length * FRAME_STEP_MS;
const OPTIONAL_COSTS_MS = [13, 13, 13, 13, 13, 65];
const REQUESTED_DPR = 2;
const SCENE_ITEMS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'];
const digest = value => createHash('sha256').update(value).digest('hex');
const IDENTITY = Object.freeze({
  buildSha256: digest(`synthetic-witness/v1:${SCENARIO}`),
  coreSettingsSha256: digest(JSON.stringify(CORE_SETTINGS)),
  scenario: SCENARIO, source: 'synthetic', device: 'fixture-no-device', browser: 'fixture-no-browser',
  width: 640, height: 480, cameraHz: 1000 / FRAME_STEP_MS,
  model: CORE_SETTINGS.model, delegate: CORE_SETTINGS.delegate, sdkVersion: 'fixture-no-sdk',
});

function createCoreRecorder() {
  let reps = 0;
  let bent = false;
  return ({ frameId, timeMs, angleDeg }) => {
    const hasPose = angleDeg !== null;
    if (hasPose && angleDeg <= CORE_SETTINGS.bendDeg) bent = true;
    if (hasPose && bent && angleDeg >= CORE_SETTINGS.standDeg) {
      reps += 1;
      bent = false;
    }
    return {
      frameId, timeMs, angleDeg, reps, phase: hasPose ? (bent ? 'bent' : 'upright') : 'lost',
      corePath: CORE_SETTINGS.model, poseSource: hasPose ? 'body' : null,
      elapsed: {
        detectForVideo: (31 + frameId % 5) / 10,
        landmarks: (71 + frameId % 7) / 10,
        overlay: hasPose ? (98 + frameId % 9) / 10 : null,
      },
    };
  };
}

function createOptionalRecorder() {
  const budget = createOptionalBudget();
  const owned = new Set();
  const trace = {
    policies: [], allocations: [], starts: [], completed: [], publications: [], draws: [], releases: [],
    errors: [], peakPending: 0, peakOwned: 0,
  };
  let nowMs = 0;
  let lastStartMs = -Infinity;
  let runningFrame = null;
  let job = null;
  const notePolicy = triggerFrame => trace.policies.push({ atMs: nowMs, triggerFrame, ...budget.current() });
  const scheduler = createScheduler({
    clock: () => nowMs,
    run(source, { body, frame }) {
      runningFrame = frame;
      lastStartMs = nowMs;
      const fixtureCost = OPTIONAL_COSTS_MS[trace.starts.length] ?? 13;
      trace.starts.push({ frameId: body.frameId, atMs: nowMs, tier: budget.current().tier, source });
      return new Promise(resolve => {
        job = { source, body, resolve, startedAtMs: nowMs, dueAtMs: nowMs + fixtureCost };
      });
    },
    disposeFrame(frame) {
      if (!owned.delete(frame)) throw new Error(`Optional frame ${frame.id} released more than once`);
      if (runningFrame === frame) runningFrame = null;
      trace.releases.push({ frameId: frame.id, atMs: nowMs });
    },
    onObservation({ frameId, timeMs, source }) {
      trace.publications.push({ frameId, timeMs, atMs: nowMs, source });
      const policy = budget.current();
      if (!policy.maxPending) return;
      trace.draws.push({
        frameId, timeMs, atMs: nowMs, tier: policy.tier, dpr: Math.min(REQUESTED_DPR, policy.maxDpr),
        sceneItems: SCENE_ITEMS.slice(0, policy.maxSceneItems),
      });
    },
    onError: error => trace.errors.push(String(error)),
  });
  scheduler.reset(SESSION_TOKEN);
  budget.begin(SESSION_TOKEN, 'auto');
  notePolicy(null);
  scheduler.tick({ face: true });

  async function advanceTo(targetMs) {
    while (job && job.dueAtMs <= targetMs) {
      const done = job;
      job = null;
      nowMs = done.dueAtMs;
      const { sessionToken, frameId } = done.body;
      const elapsedMs = nowMs - done.startedAtMs;
      trace.completed.push({ frameId, atMs: nowMs, elapsedMs });
      const before = budget.current();
      const policy = budget.observe(sessionToken, frameId, elapsedMs);
      if (policy !== before) {
        notePolicy(frameId);
        // Retire pending ownership and invalidate this activation BEFORE the late result can publish.
        if (!policy.maxPending) scheduler.tick({ face: false });
      }
      done.resolve(createObservation({ ...done.body, source: done.source }));
      await turn();
    }
    nowMs = targetMs;
  }

  async function afterCore({ frameId, timeMs, poseSource }) {
    const policy = budget.current();
    if (!policy.maxPending || poseSource !== 'body') return;
    const body = createObservation({
      sessionToken: SESSION_TOKEN, frameId, timeMs, source: 'body', quality: 'good',
      width: IDENTITY.width, height: IDENTITY.height, landmarks: { image: [{ x: 0.5, y: 0.5, z: 0 }] },
    });
    const frame = Object.freeze({ id: frameId });
    owned.add(frame);
    const accepted = scheduler.offer({ body, frame });
    trace.allocations.push({ frameId, atMs: nowMs, accepted });
    // Sample retained ownership after the previous pending input has been synchronously replaced.
    trace.peakOwned = Math.max(trace.peakOwned, owned.size);
    trace.peakPending = Math.max(trace.peakPending, owned.size - (runningFrame === null ? 0 : 1));
    // T08's floor remains in force; skip dispatch ticks between stricter T33 slots without withdrawing demand.
    if (nowMs - lastStartMs >= policy.intervalMs) scheduler.tick({ face: true });
    await turn();
  }

  async function stop() {
    await advanceTo(DURATION_MS);
    budget.stop(SESSION_TOKEN);
    notePolicy(null);
    scheduler.dispose();
    return { ...trace, liveAfterStop: owned.size };
  }

  return { advanceTo, afterCore, stop };
}

function projectCoreWindow(core) {
  const stage = (key, clock) => ({ clock, ms: core.map(row => row.elapsed[key]).filter(ms => ms !== null) });
  return {
    observations: {
      attempts: core.length, poses: core.filter(row => row.poseSource !== null).length,
      coreFrames: core.length, usableCoreFrames: core.filter(row => row.angleDeg !== null).length,
      renderCallbacks: 0, displayedFrames: null, heapDeltaBytes: null,
    },
    samples: {
      detectForVideo: stage('detectForVideo', 'interval'),
      landmarks: stage('landmarks', 'presentation'),
      overlay: stage('overlay', 'presentation'),
    },
  };
}

export async function runBudgetArm(arm) {
  if (arm !== 'off' && arm !== 'on') throw new TypeError(`Unknown witness arm: ${arm}`);
  const recordCore = createCoreRecorder();
  const recorder = arm === 'on' ? createOptionalRecorder() : null;
  const core = [];
  for (const frame of FRAMES) {
    if (recorder) await recorder.advanceTo(frame.timeMs);
    const row = recordCore(frame);
    core.push(row);
    if (recorder) await recorder.afterCore(row);
  }
  const optional = recorder ? await recorder.stop() : null;
  const { observations, samples } = projectCoreWindow(core);
  const window = {
    schema: 'kinelab.t22.performance-window/v1', arm, identity: { ...IDENTITY }, durationMs: DURATION_MS,
    observations: {
      ...observations, anatomyRequests: 0,
      anatomyAllocations: optional?.allocations.length ?? 0, anatomyDraws: optional?.draws.length ?? 0,
      anatomyLiveResourcesAfterStop: optional?.liveAfterStop ?? 0,
      cameraTracksOpened: 0, cameraTracksEnded: 0, startAvailable: true,
    },
    samples,
  };
  return { core, window, optional };
}

function reject(code, reason) {
  throw Object.assign(new Error(reason), { code });
}

export function compareBudgetWitness(off, on) {
  const summary = comparePerformancePair(off.window, on.window);
  // The general comparator permits different valid window lengths and compares distributions,
  // not source-frame rows. This particular same-fixture witness requires both.
  for (const { core, window } of [off, on]) {
    if (window.durationMs !== DURATION_MS) reject('UNMATCHED_WINDOW', `${window.arm}: not the authored duration.`);
    if (core.length !== FRAMES.length || FRAMES.some(({ frameId, timeMs }, i) =>
      core[i]?.frameId !== frameId || core[i]?.timeMs !== timeMs)) {
      reject('UNMATCHED_SOURCE_FRAMES', `${window.arm}: not the complete authored source-frame sequence.`);
    }
  }
  for (let i = 0; i < FRAMES.length; i++) {
    if (!isDeepStrictEqual(off.core[i], on.core[i])) {
      reject('CORE_FRAME_MISMATCH', `Core differs at source frame ${FRAMES[i].frameId}.`);
    }
  }
  for (const { core, window } of [off, on]) {
    const { observations, samples } = projectCoreWindow(core);
    if (!isDeepStrictEqual(samples, window.samples) ||
        Object.entries(observations).some(([key, value]) => window.observations[key] !== value)) {
      reject('CORE_WINDOW_MISMATCH', `${window.arm}: reported core timings/counts do not match the trace.`);
    }
  }
  return { ...summary, commonFrames: FRAMES.length };
}

if (import.meta.main) {
  const off = await runBudgetArm('off');
  const on = await runBudgetArm('on');
  console.log(JSON.stringify({
    limits: 'Authored synthetic values and virtual time; no measured display FPS, device thresholds or gate acceptance.',
    summary: compareBudgetWitness(off, on), off, on,
  }, null, 2));
}
