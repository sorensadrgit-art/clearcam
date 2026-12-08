// T22 evidence-only comparator. It does not collect metrics or decide acceptance.
const VERSION = 'kinelab.t22.performance-window/v1';
const SOURCE = new Set(['synthetic', 'pinned-replay', 'operator-camera']);
const STAGES = ['detectForVideo', 'landmarks', 'overlay'];
const FRAME_CLOCKS = new Set(['capture', 'presentation', 'callback']);
const HASHES = ['buildSha256', 'coreSettingsSha256'];
const TEXT = ['scenario', 'device', 'browser', 'model', 'delegate', 'sdkVersion'];
const IDENTITY = [...HASHES, ...TEXT, 'source', 'width', 'height', 'cameraHz'];
const ANATOMY_WORK = ['anatomyRequests', 'anatomyAllocations', 'anatomyDraws'];
const COUNTS = [
  ...ANATOMY_WORK, 'attempts', 'poses', 'coreFrames', 'usableCoreFrames', 'renderCallbacks',
  'anatomyLiveResourcesAfterStop', 'cameraTracksOpened', 'cameraTracksEnded',
];
const MAX_STAGE_SAMPLES = 32_000;
const object = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const count = x => Number.isSafeInteger(x) && x >= 0;
const positive = x => Number.isFinite(x) && x > 0;
const sameKeys = (x, keys) => Object.keys(x).length === keys.length && keys.every(k => Object.hasOwn(x, k));
const fail = (code, reason) => { throw Object.assign(new Error(reason), { code }); };

function checkIdentity(x) {
  if (!object(x) || !sameKeys(x, IDENTITY) || !SOURCE.has(x.source) ||
      !HASHES.every(k => typeof x[k] === 'string' && /^[0-9a-f]{64}$/.test(x[k])) ||
      !TEXT.every(k => typeof x[k] === 'string' && x[k].trim().length > 0 && x[k].length <= 160) ||
      ![x.width, x.height].every(n => count(n) && n > 0) || !positive(x.cameraHz)) {
    fail('INVALID_IDENTITY', 'Each arm needs the full build, stock settings, scenario, device, video and runtime identity.');
  }
}

function checkWindow(w, arm) {
  if (!object(w) || w.schema !== VERSION || w.arm !== arm) {
    fail('WRONG_ARM', `Expected the v1 ${arm.toUpperCase()} window.`);
  }
  checkIdentity(w.identity);
  const o = w.observations;
  if (!positive(w.durationMs) || !object(o) || !COUNTS.every(k => count(o[k])) ||
      !o.attempts || !o.coreFrames || o.poses > o.attempts || o.coreFrames > o.attempts ||
      o.usableCoreFrames > o.coreFrames || (o.displayedFrames !== null && !count(o.displayedFrames)) ||
      (o.heapDeltaBytes !== null && !Number.isSafeInteger(o.heapDeltaBytes)) ||
      !Number.isFinite(o.attempts / (w.durationMs / 1000)) ||
      (o.displayedFrames !== null && !Number.isFinite(o.displayedFrames / (w.durationMs / 1000)))) {
    fail('INVALID_COUNTS', `${arm}: invalid measurement length, counts or coverage denominator.`);
  }
  if (o.cameraTracksOpened !== o.cameraTracksEnded || o.startAvailable !== true ||
      o.anatomyLiveResourcesAfterStop !== 0 || (w.identity.source === 'operator-camera' && o.cameraTracksOpened !== 1)) {
    fail('CLEANUP', `${arm}: the claimed stopped window does not show complete track/resource cleanup and Start availability.`);
  }
  if (arm === 'off' && ANATOMY_WORK.some(k => o[k] !== 0)) fail('OFF_ACTIVITY', 'Anatomy work was recorded in the OFF arm.');
  if (arm === 'on' && o.anatomyDraws === 0) fail('ON_INACTIVE', 'No anatomy draw was recorded in the ON arm.');
  if (!object(w.samples) || !sameKeys(w.samples, STAGES)) fail('INVALID_SAMPLES', `${arm}: expected all three timing stages.`);
  for (const stage of STAGES) {
    const s = w.samples[stage];
    if (!object(s) || !Array.isArray(s.ms) || !s.ms.length || s.ms.length > MAX_STAGE_SAMPLES ||
        (stage === 'overlay' ? s.ms.length > o.attempts : s.ms.length !== o.attempts)) {
      fail('INVALID_SAMPLES', `${arm}: invalid ${stage} sample count.`);
    }
    for (let i = 0; i < s.ms.length; i++) {
      if (!Object.hasOwn(s.ms, i) || !Number.isFinite(s.ms[i]) || s.ms[i] < 0 || !Number.isFinite(s.ms[i] * 10)) {
        fail('INVALID_SAMPLES', `${arm}: invalid ${stage} sample.`);
      }
    }
    if (stage === 'detectForVideo' ? s.clock !== 'interval' : !FRAME_CLOCKS.has(s.clock)) {
      fail('INVALID_CLOCK', `${arm}: invalid ${stage} clock.`);
    }
  }
  return o;
}

function timing({ ms }) {
  const sorted = [...ms].sort((a, b) => a - b);
  const n = sorted.length;
  const p = share => Math.round(sorted[Math.ceil(share * n) - 1] * 10) / 10;
  return { n, p50Ms: p(0.5), p95Ms: p(0.95) };
}

function windowSummary(o, ms) {
  const seconds = ms / 1000;
  return {
    attemptsPerSecond: o.attempts / seconds,
    poses: { valid: o.poses, total: o.attempts },
    core: { valid: o.usableCoreFrames, total: o.coreFrames },
    renderCallbacks: o.renderCallbacks,
    displayedFps: o.displayedFrames === null ? null : o.displayedFrames / seconds,
    heapDeltaBytes: o.heapDeltaBytes,
  };
}

export function comparePerformancePair(off, on) {
  const offObs = checkWindow(off, 'off');
  const onObs = checkWindow(on, 'on');
  for (const key of IDENTITY) {
    if (off.identity[key] !== on.identity[key]) fail('UNMATCHED_IDENTITY', `Arms differ in ${key}.`);
  }
  const stages = Object.fromEntries(STAGES.map(stage => {
    const x = off.samples[stage], y = on.samples[stage];
    if (x.clock !== y.clock) fail('UNMATCHED_CLOCK', `Arms use different clocks for ${stage}.`);
    const a = timing(x), b = timing(y);
    return [stage, { clock: x.clock, off: a, on: b, p95DeltaMs: Number((b.p95Ms - a.p95Ms).toFixed(1)) }];
  }));
  return {
    evidenceSource: off.identity.source, formalAcceptance: false,
    off: windowSummary(offObs, off.durationMs), on: windowSummary(onObs, on.durationMs), stages,
  };
}
