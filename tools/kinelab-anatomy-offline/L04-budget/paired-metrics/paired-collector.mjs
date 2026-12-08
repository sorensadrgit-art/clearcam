// Dev-only, passive scalar collector. No clock, app, media, or I/O of its own.
export const RECEIPT_SCHEMA = 'kinelab.dev.paired-performance-receipt/v1';
const WINDOW_SCHEMA = 'kinelab.t22.performance-window/v1';
const MAX_ATTEMPTS = 32_000; // T22's inclusive per-stage sample limit.
const MAX_EVENTS = 128_000;
const MAX_DURATION_MS = 300_000;
const SOURCES = new Set(['synthetic', 'pinned-replay', 'operator-camera']);
const FRAME_CLOCKS = new Set(['capture', 'presentation', 'callback']);
const STOCK_MODELS = new Set(['heavy', 'full', 'lite']);
const HASH_KEYS = ['buildSha256', 'coreSettingsSha256'];
const IDENTITY_KEYS = [...HASH_KEYS, 'scenario', 'device', 'browser', 'model', 'delegate', 'sdkVersion',
  'source', 'width', 'height', 'cameraHz'];
const START_KEYS = ['optionalEnabled', 'tracking', 'anatomyWorkObserved'];
const STOP_KEYS = ['displayedFrames', 'heapDeltaBytes'];
const CLEANUP_KEYS = ['cameraTracksOpened', 'cameraTracksEnded', 'anatomyLiveResourcesAfterStop', 'startAvailable'];
const WORK = Object.freeze({
  'anatomy-request': 'anatomyRequests', 'anatomy-allocation': 'anatomyAllocations', 'anatomy-draw': 'anatomyDraws',
});
const EVENT_KEYS = new Map(Object.entries({
  attempt: ['attemptId', 'clock', 'detectMs', 'landmarksMs', 'poseDetected', 'coreFrame', 'usableCore', 'tracking'],
  overlay: ['attemptId', 'clock', 'ms'],
  options: ['enabled'],
  budget: ['action', 'changed', 'frameId', 'costMs', 'tier', 'intervalMs', 'maxDpr', 'maxSceneItems', 'maxPending'],
  'render-callback': [], 'identity-changed': [],
  'anatomy-request': [], 'anatomy-allocation': [], 'anatomy-draw': [],
}));
const EMPTY = Object.freeze({});
const count = x => Number.isSafeInteger(x) && x >= 0;
const bool = x => typeof x === 'boolean';
const maybe = (x, predicate) => x === null || predicate(x);
const stageMs = x => Number.isFinite(x) && x >= 0 && Number.isFinite(x * 10);
const instant = x => Number.isFinite(x) && x >= 0 && x <= Number.MAX_SAFE_INTEGER;
const tag = x => typeof x === 'string' && x.length <= 160 && /^[A-Za-z0-9]+(?:[-_][A-Za-z0-9]+)*$/.test(x);
const sdkVersion = x => typeof x === 'string' && x.length <= 160 && /^\d+\.\d+\.\d+$/.test(x);
function fail(code, message) { throw Object.assign(new Error(message), { code }); }

// Project only exact own data fields. Do not invoke getters or retain any supplied object.
export function readExactRecord(input, required, optional = []) {
  if (input === null || typeof input !== 'object') return null;
  const proto = Object.getPrototypeOf(input);
  if (proto !== Object.prototype && proto !== null) return null;
  const names = Reflect.ownKeys(input);
  if (names.length < required.length || names.length > required.length + optional.length ||
      names.some(name => !required.includes(name) && !optional.includes(name))) return null;
  const out = {};
  for (const name of names) {
    const entry = Object.getOwnPropertyDescriptor(input, name);
    if (!entry || !Object.hasOwn(entry, 'value')) return null;
    out[name] = entry.value;
  }
  return required.every(key => Object.hasOwn(out, key)) ? out : null;
}

function publicIdentity(input) {
  const x = readExactRecord(input, IDENTITY_KEYS);
  if (!x || !SOURCES.has(x.source) ||
      !HASH_KEYS.every(key => typeof x[key] === 'string' && /^[0-9a-f]{64}$/.test(x[key])) ||
      ![x.scenario, x.device, x.browser].every(tag) ||
      ![x.width, x.height].every(n => count(n) && n > 0) || !Number.isFinite(x.cameraHz) || x.cameraHz <= 0 ||
      (x.source === 'synthetic' ? ![x.model, x.delegate].every(tag) || !(tag(x.sdkVersion) || sdkVersion(x.sdkVersion)) :
        !STOCK_MODELS.has(x.model) || (x.delegate !== 'CPU' && x.delegate !== 'GPU') || !sdkVersion(x.sdkVersion))) {
    fail('INVALID_IDENTITY', 'Supply the full public T22 identity and explicitly observed stock runtime for non-synthetic arms.');
  }
  return Object.freeze(x);
}

function validEvent(kind, x) {
  switch (kind) {
    case 'attempt':
      return count(x.attemptId) && FRAME_CLOCKS.has(x.clock) && maybe(x.detectMs, stageMs) &&
        maybe(x.landmarksMs, stageMs) && bool(x.poseDetected) && bool(x.coreFrame) && bool(x.usableCore) &&
        (!x.usableCore || x.coreFrame && x.tracking === true) && maybe(x.tracking, bool);
    case 'overlay': return count(x.attemptId) && FRAME_CLOCKS.has(x.clock) && stageMs(x.ms);
    case 'options': return bool(x.enabled);
    case 'budget':
      return ['snapshot', 'begin', 'observe', 'stop'].includes(x.action) && bool(x.changed) &&
        maybe(x.frameId, count) && maybe(x.costMs, stageMs) &&
        ['off', 'standard', 'low', 'suspended'].includes(x.tier) && maybe(x.intervalMs, stageMs) &&
        stageMs(x.maxDpr) && count(x.maxSceneItems) && count(x.maxPending);
    default: return true; // Other registered events carry no payload.
  }
}

function project(events, initial, observedThroughMs, playback, cleanup, issues) {
  const observations = {
    anatomyRequests: 0, anatomyAllocations: 0, anatomyDraws: 0,
    attempts: 0, poses: 0, coreFrames: 0, usableCoreFrames: 0, renderCallbacks: 0,
    ...playback, ...cleanup,
  };
  const exposure = { enabledMs: 0, trackedWhileEnabledMs: 0, lostWhileEnabledMs: 0,
    unknownTrackingWhileEnabledMs: 0, drawsWhileDisabled: 0, drawsWhileTrackingLost: 0 };
  const detectMs = [];
  const landmarks = new Map();
  const overlay = new Map();
  function addSample(byClock, clock, ms) {
    if (ms === null) return;
    if (!byClock.has(clock)) byClock.set(clock, []);
    byClock.get(clock).push(ms);
  }
  let { optionalEnabled: enabled, tracking } = initial;
  let previous = 0;
  function accrue(atMs) {
    if (enabled) {
      const elapsed = atMs - previous;
      exposure.enabledMs += elapsed;
      const key = tracking === null ? 'unknownTrackingWhileEnabledMs' : tracking ? 'trackedWhileEnabledMs' : 'lostWhileEnabledMs';
      exposure[key] += elapsed;
    }
    previous = atMs;
  }
  for (const row of events) {
    accrue(row.atMs);
    if (Object.hasOwn(WORK, row.kind)) observations[WORK[row.kind]]++;
    switch (row.kind) {
      case 'attempt':
        observations.attempts++;
        if (row.poseDetected) observations.poses++;
        if (row.coreFrame) observations.coreFrames++;
        if (row.usableCore) observations.usableCoreFrames++;
        if (row.detectMs !== null) detectMs.push(row.detectMs);
        addSample(landmarks, row.clock, row.landmarksMs);
        tracking = row.tracking;
        break;
      case 'overlay': addSample(overlay, row.clock, row.ms); break;
      case 'render-callback': observations.renderCallbacks++; break;
      case 'options': enabled = row.enabled; break;
      case 'anatomy-draw':
        if (!enabled) exposure.drawsWhileDisabled++;
        if (tracking === false) exposure.drawsWhileTrackingLost++;
        break;
      case 'identity-changed': issues.add('IDENTITY_CHANGED'); break;
      default: break;
    }
  }
  accrue(observedThroughMs);
  if (landmarks.size > 1 || overlay.size > 1) issues.add('MIXED_CLOCK');
  if (!observations.attempts || !observations.coreFrames) issues.add('NO_COVERAGE');
  const nLandmarks = [...landmarks.values()].reduce((sum, ms) => sum + ms.length, 0);
  if (detectMs.length !== observations.attempts || nLandmarks !== observations.attempts || !overlay.size) {
    issues.add('INCOMPLETE_SAMPLES');
  }
  if (CLEANUP_KEYS.some(key => cleanup[key] === null)) issues.add('CLEANUP_UNOBSERVED');
  const singleStage = buckets => {
    const [clock, ms] = buckets.entries().next().value;
    return Object.freeze({ clock, ms: Object.freeze(ms) });
  };
  const samples = issues.size ? null : Object.freeze({
    detectForVideo: Object.freeze({ clock: 'interval', ms: Object.freeze(detectMs) }),
    landmarks: singleStage(landmarks), overlay: singleStage(overlay),
  });
  return { observations: Object.freeze(observations), exposure: Object.freeze(exposure), samples };
}

export function createPerformanceCollector(arm, suppliedIdentity, { maxEvents = 32_000, maxDurationMs = 120_000 } = {}) {
  if (arm !== 'off' && arm !== 'on') fail('WRONG_ARM', 'Choose off or on explicitly.');
  const identity = publicIdentity(suppliedIdentity);
  if (!count(maxEvents) || maxEvents < 1 || maxEvents > MAX_EVENTS ||
      !count(maxDurationMs) || maxDurationMs < 1 || maxDurationMs > MAX_DURATION_MS) {
    fail('INVALID_LIMITS', 'The event or duration limit is outside the supported bounds.');
  }
  let phase = 'idle';
  let initial, began, stopped, lastAt, playback;
  let lastAttemptId = -1;
  const attemptLinks = new Map();
  const events = [];
  const issues = new Set();
  let omittedEvents = 0;
  let intactPrefix = true;

  function start(atMs, state) {
    if (phase !== 'idle') fail('LIFECYCLE', 'Create a fresh collector for each arm.');
    const x = readExactRecord(state, START_KEYS);
    if (!instant(atMs) || !x || !bool(x.optionalEnabled) || !maybe(x.tracking, bool) || !bool(x.anatomyWorkObserved)) {
      fail('INVALID_START', 'Supply a monotonic start time and explicit initial observation state.');
    }
    initial = Object.freeze(x);
    if (!initial.anatomyWorkObserved) issues.add('ANATOMY_WORK_UNOBSERVED');
    began = lastAt = atMs;
    phase = 'running';
  }

  function omit(code) {
    if (code) issues.add(code);
    intactPrefix = false;
    if (omittedEvents < Number.MAX_SAFE_INTEGER) omittedEvents++;
    return false;
  }

  function record(kind, atMs, payload = EMPTY) {
    if (phase !== 'running') return false;
    if (!instant(atMs)) return omit('INVALID_EVENT');
    if (atMs < lastAt) return omit('EVENT_ORDER');
    lastAt = atMs;
    if (!intactPrefix) return omit();
    const relativeMs = atMs - began;
    if (relativeMs > maxDurationMs) return omit('DURATION_LIMIT');
    if (events.length >= maxEvents) return omit('EVENT_LIMIT');
    const keys = EVENT_KEYS.get(kind);
    const x = keys ? readExactRecord(payload, keys) : null;
    if (!x || !validEvent(kind, x)) return omit('INVALID_EVENT');
    if (kind === 'attempt') {
      if (x.attemptId <= lastAttemptId) return omit('ATTEMPT_ORDER');
      if (attemptLinks.size >= MAX_ATTEMPTS) return omit('ATTEMPT_LIMIT');
      lastAttemptId = x.attemptId;
      attemptLinks.set(x.attemptId, { clock: x.clock, drawn: false });
    } else if (kind === 'overlay') {
      const link = attemptLinks.get(x.attemptId);
      if (!link || link.drawn || link.clock !== x.clock) return omit('OVERLAY_LINK');
      link.drawn = true;
    }
    events.push(Object.freeze({ kind, atMs: relativeMs, ...x }));
    return true;
  }

  function stop(atMs, metrics = EMPTY) {
    if (phase !== 'running') fail('LIFECYCLE', 'Stop requires a running window.');
    if (!instant(atMs) || atMs < lastAt || atMs <= began) fail('WINDOW_ORDER', 'Stop must follow Start and all observations.');
    const x = readExactRecord(metrics, [], STOP_KEYS);
    if (!x || (Object.hasOwn(x, 'displayedFrames') && !maybe(x.displayedFrames, count)) ||
        (Object.hasOwn(x, 'heapDeltaBytes') && !maybe(x.heapDeltaBytes, Number.isSafeInteger))) {
      fail('INVALID_WINDOW_METRICS', 'Supply only explicit whole-window displayed frames and/or heap delta.');
    }
    playback = { displayedFrames: x.displayedFrames ?? null, heapDeltaBytes: x.heapDeltaBytes ?? null };
    stopped = atMs;
    if (stopped - began > maxDurationMs) {
      issues.add('DURATION_LIMIT');
      intactPrefix = false;
    }
    attemptLinks.clear();
    phase = 'stopped';
  }

  function finish(atMs, teardown) {
    if (phase !== 'stopped') fail('LIFECYCLE', 'Finish requires a stopped, not-yet-sealed window.');
    if (!instant(atMs) || atMs < stopped) fail('WINDOW_ORDER', 'Teardown observation must not precede Stop.');
    const x = readExactRecord(teardown, CLEANUP_KEYS);
    if (!x || !CLEANUP_KEYS.slice(0, 3).every(key => maybe(x[key], count)) || !maybe(x.startAvailable, bool)) {
      fail('INVALID_CLEANUP', 'Supply all four teardown observations; use null where unobserved.');
    }
    const durationMs = stopped - began;
    const observedThroughMs = intactPrefix ? durationMs : (events.at(-1)?.atMs ?? 0);
    const { observations, exposure, samples } = project(events, initial, observedThroughMs, playback, x, issues);
    const window = samples ? Object.freeze({ schema: WINDOW_SCHEMA, arm, identity, durationMs, observations, samples }) : null;
    phase = 'finished';
    return Object.freeze({ schema: RECEIPT_SCHEMA, formalAcceptance: false, arm, identity, initial,
      durationMs, teardownAtMs: atMs - began, observedThroughMs, omittedEvents, observations, exposure,
      issues: Object.freeze([...issues]), events: Object.freeze(events), window });
  }

  return Object.freeze({ start, record, stop, finish });
}
