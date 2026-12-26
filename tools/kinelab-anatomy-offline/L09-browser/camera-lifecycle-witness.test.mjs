import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { runInNewContext } from 'node:vm';
import { DEFAULT_SETTINGS } from '../../../apps/kinelab-motion/src/settings/settings-schema.mjs';
import { resolveModelChoice } from '../../../apps/kinelab-motion/src/tracking/device-profile.mjs';
import { FrameSampler, missedFrames, selectFrameTime, supportsVideoFrameCallback } from '../../../apps/kinelab-motion/src/tracking/frame-clock.mjs';
import { readAnatomySurfaceAuthorization } from '../../../apps/kinelab-motion/src/anatomy/preview-gate.mjs';
import { buildConstraintLadder, acquireCamera, tuneTrack, describeCapture, CadenceMeter } from '../../../apps/kinelab-motion/src/tracking/camera-acquisition.mjs';
import { PrecisionEngine } from '../../../apps/kinelab-motion/src/precision/precision-engine.mjs';

const app = new URL('../../../apps/kinelab-motion/src/app.mjs', import.meta.url);

function loadLifecycle(bindings, negativeControl = process.env.KINELAB_T34_NEGATIVE_CONTROL) {
  // Evaluate unchanged app declarations and click-handler bodies without loading the app's
  // top-level bootstrap. Fail closed if declaration boundaries drift; don't replicate app logic.
  const source = readFileSync(app, 'utf8');
  const section = (start, end) => {
    const first = source.indexOf(start);
    const last = source.indexOf(end);
    assert.ok(first >= 0 && last > first && first === source.lastIndexOf(start) &&
      last === source.lastIndexOf(end), `lifecycle source boundaries changed: ${start} -> ${end}`);
    return source.slice(first, last);
  };
  let cameraCode = section('\n// Camera Lifecycle', '\n// Recording & Sessions');
  let frameCode = section('\n/** requestVideoFrameCallback handler:', '\nfunction processFrame(');
  // Only the VM input is mutated, and each control targets one unique site.
  const omit = (code, site, substitute = '') => {
    assert.equal([...code.matchAll(site)].length, 1, `negative-control site must be unique: ${negativeControl}`);
    return code.replace(site, substitute);
  };
  switch (negativeControl) {
    case 'omit-late-track-stop':
      cameraCode = omit(cameraCode, /stream\.getTracks\(\)\.forEach\(t => t\.stop\(\)\);/g);
      break;
    case 'omit-generation-fence':
      cameraCode = omit(cameraCode, /if \(appState\.sessionToken !== currentToken\) \{/g, 'if (false) {');
      break;
    case 'omit-rejection-fence':
      cameraCode = omit(cameraCode, /if \(currentToken !== appState\.sessionToken\) return;/g);
      break;
    case 'omit-frame-fence':
      frameCode = omit(frameCode, / \|\| token !== appState\.sessionToken/g);
      break;
    case 'omit-play-fence':
      cameraCode = omit(cameraCode, /(await nodes\.video\.play\(\);\s+)if \(appState\.sessionToken !== currentToken\) return;/g, '$1');
      break;
    case 'omit-model-fence':
      cameraCode = omit(cameraCode, /(await runner\.initialize\([^\r\n]+\);\s+)if \(appState\.sessionToken !== currentToken\) return;/g, '$1');
      break;
  }
  return runInNewContext([
    "'use strict';",
    section('\n// Application State', '\n/** Overlay extrapolation cap'),
    section('\nlet lastSubjectAt = -Infinity;', '\nfunction updateAutoFrame('),
    section('\nlet anatomyBridge = null;', '\napplyAngleConvention(settings.get().overlays.angleConvention);'),
    section('\nfunction announce(', '\nconst ANGLE_MODES ='),
    frameCode,
    cameraCode,
    section("\nnodes.startBtn.addEventListener('click', startCamera);", "\nnodes.recordBtn.addEventListener('click',"),
    '() => ({ active: appState.active, starting: appState.starting, stream: appState.stream, anatomyBridge });',
  ].join('\n'), bindings, {
    filename: 'kinelab-app.mjs[isolated-camera-declarations]',
    codeGeneration: { strings: false, wasm: false },
    timeout: 1000,
  });
}

const noop = () => {};
const classList = () => ({
  names: new Set(),
  toggle(name, force) { force ? this.names.add(name) : this.names.delete(name); },
});
function button() {
  let click;
  return {
    disabled: false,
    addEventListener(type, listener) { assert.equal(type, 'click'); assert.equal(click, undefined); click = listener; },
    click() { assert.equal(this.disabled, false, 'test click must be enabled'); return click(); },
  };
}

function fakeStream() {
  let stops = 0;
  // Like a real camera MediaStream: one live video track that accepts 'ended' listeners
  // (every page now watches for device loss; this witness never ends a track).
  const track = { readyState: 'live', stop() { stops++; }, addEventListener() {}, removeEventListener() {} };
  return { stream: { getTracks: () => [track], getVideoTracks: () => [track] }, get stops() { return stops; } };
}

function cameraHarness({ anatomy = false, negativeControl, heldStart } = {}) {
  const requests = [];
  const errors = [];
  const warnings = [];
  const attached = [];
  const calls = { play: 0, pause: 0, modelLoad: 0, runnerClose: 0, frameLoop: 0 };
  const processed = [];
  const pendingFrames = new Map();
  const frameNow = 2000;
  let frameHandle = 0;
  let dropSamples = 0;
  let srcObject = null;
  let runnerOpen = false;
  let statusWrites = 0;
  function trackedText() {
    let text;
    return {
      get textContent() { return text; },
      set textContent(value) { statusWrites++; text = value; },
    };
  }
  function waitAt(stage) {
    if (heldStart?.stage !== stage || heldStart.entered) return;
    heldStart.entered = true;
    return heldStart.promise;
  }
  const nodes = {
    startBtn: button(), stopBtn: button(), flipBtn: button(), recordBtn: {}, modelChoice: {}, modelName: trackedText(),
    captureLabel: { classList: classList(), lastElementChild: trackedText() }, empty: {},
    message: Object.assign(trackedText(), { classList: classList() }),
    trackingPill: { classList: classList(), lastChild: {} },
    inferenceFps: {}, latencyDisplay: {}, hudState: {}, followLayer: { style: {}, dataset: {} },
    anatomyCanvas: { hidden: true }, stage: { style: {}, scrollIntoView: noop }, canvas: {},
    video: {
      get srcObject() { return srcObject; },
      set srcObject(value) { if (value != null) attached.push(value); srcObject = value; },
      style: {}, pause() { calls.pause++; }, async play() { calls.play++; return waitAt('play'); },
      requestVideoFrameCallback(callback) {
        const handle = ++frameHandle;
        pendingFrames.set(handle, {
          stream: srcObject,
          // A saved callback can still be delivered even though Stop canceled its registration.
          deliver(metadata) { pendingFrames.delete(handle); callback(frameNow, metadata); },
        });
        return handle;
      },
      cancelVideoFrameCallback(handle) { pendingFrames.delete(handle); },
    },
  };
  let config = {
    ...DEFAULT_SETTINGS,
    camera: { ...DEFAULT_SETTINGS.camera, facingMode: 'environment' },
    exercise: { ...DEFAULT_SETTINGS.exercise, audioCues: false },
    tracking: { ...DEFAULT_SETTINGS.tracking, levelGuidance: false, tiltCorrection: false },
    anatomy: { ...DEFAULT_SETTINGS.anatomy, enabled: anatomy, mode: 'anatomy' },
  };
  const resettable = { reset: noop };
  const readState = loadLifecycle({
    nodes, angleRows: new Map(), settings: {
      get: () => config,
      update: ({ camera }) => { config = { ...config, camera: { ...config.camera, ...camera } }; },
    },
    window: { isSecureContext: true, cancelAnimationFrame: noop },
    matchMedia: () => ({ matches: true }),
    navigator: { mediaDevices: { getUserMedia(constraints) {
      const grant = Promise.withResolvers();
      requests.push({ ...grant, constraints: structuredClone(constraints) });
      return grant.promise;
    } } },
    console: { error: (...args) => errors.push(args), warn: (...args) => warnings.push(args) },
    repTracker: { flush: () => null }, recorder: { isRecording: false },
    runner: {
      activeModel: 'heavy',
      async initialize() {
        calls.modelLoad++;
        const deferred = waitAt('model');
        if (deferred) return deferred; // Its resolution does not acquire a runner after Close.
        runnerOpen = true;
      },
      close() { calls.runnerClose++; runnerOpen = false; },
      setSubjectExtent: noop, setEnhancer: noop, setMinSubjectPx: noop,
    },
    frameLoop() { calls.frameLoop++; }, overlay: { clear: noop }, deviceLevel: { stop: noop },
    resolveModelChoice, switchExercise: noop, supportsVideoFrameCallback, FrameSampler,
    missedFrames, selectFrameTime, performance: { now: () => frameNow },
    readAnatomySurfaceAuthorization,
    // The camera path now goes through the real acquisition helpers and precision engine
    // (both DOM-free); the quality panel and setup check are UI outside this witness.
    buildConstraintLadder, acquireCamera, tuneTrack, describeCapture,
    cadence: new CadenceMeter(), precision: new PrecisionEngine(config.tracking.precisionMode),
    // These enhanced feedback/rendering ports do not own camera acquisition. Keep
    // the stock lifecycle bodies and their generation fences under test, while
    // providing the same teardown/startup interface as the full browser bootstrap.
    guidedRom: { update: noop, reset: noop },
    stageView: { setSession: noop, loadStatus: noop, error: noop, reveal: noop }, cameraErrorKind: noop,
    cameraZoom: { showArms: noop, observe: noop, start: noop, stop: noop, restore: noop },
    exposure: { attach: noop, reset: noop },
    angleGuard: resettable, continuity: resettable, framingCoach: resettable,
    applyPrecisionMode: noop, renderQualityPanel: noop, showCalibrationCountdown: noop,
    processFrame(video, now, metadata) { processed.push({ stream: video.srcObject, now, metadata }); },
    filter: { ...resettable, setPreset: noop, setVisibilityThreshold: noop },
    worldFilter: resettable, kinematicFilter: resettable, viewEstimator: resettable,
    interpolator: resettable, perf: { ...resettable, recordDroppedFrame() { dropSamples++; } },
    adaptive: { ...resettable, setCurrentModel: noop },
  }, negativeControl);

  const queuedFrame = () => pendingFrames.values().next().value;
  const snapshot = () => ({
    calls: { ...calls }, requests: requests.length, attached: [...attached],
    errors: [...errors], warnings: [...warnings], statusWrites, errorNotice: nodes.message.classList.names.has('is-error'),
    registrations: frameHandle, queued: [...pendingFrames.keys()], processed: processed.length, dropSamples,
  });
  function assertState(label, stream = null) {
    const state = readState();
    const live = label === 'LIVE';
    const starting = label === 'STARTING';
    assert.equal(state.active, live);
    assert.equal(state.starting, starting);
    assert.equal(state.stream, stream);
    assert.equal(state.anatomyBridge, null);
    assert.equal(nodes.video.srcObject, stream);
    assert.equal(nodes.captureLabel.lastElementChild.textContent, label);
    assert.equal(nodes.startBtn.disabled, live || starting);
    assert.equal(nodes.stopBtn.disabled, !live && !starting);
    assert.equal(nodes.flipBtn.disabled, !live);
    assert.equal(runnerOpen, live);
    assert.equal(pendingFrames.size, live ? 1 : 0);
    if (live) assert.equal(queuedFrame().stream, stream);
  }
  return { nodes, requests, attached, calls, errors, warnings, assertState, queuedFrame, processed, snapshot };
}

test('T34 Motion lifecycle: denial is terminal until retry, and stop retires a late fake track without attachment', { timeout: 5000 }, async () => {
  const { nodes, requests, attached, calls, errors, warnings, assertState } = cameraHarness({ anatomy: true });
  const first = nodes.startBtn.click();
  assert.equal(nodes.captureLabel.lastElementChild.textContent, 'STARTING');
  assert.equal(requests.length, 1);
  const refusal = new DOMException('Injected refusal (not a browser permission prompt)', 'NotAllowedError');
  requests[0].reject(refusal);
  await first;
  await nextTurn();
  assertState('OFFLINE');
  assert.match(nodes.message.textContent, /camera permission denied.*settings.*retry/i);
  assert.equal(nodes.message.classList.names.has('is-error'), true);
  assert.equal(requests.length, 1, 'denial must not request again on its own');
  assert.deepEqual(errors, [['Camera startup failed:', refusal]]);

  const retry = nodes.startBtn.click();
  assert.equal(requests.length, 2, 'only an explicit retry starts the second request');
  nodes.stopBtn.click();
  assertState('OFFLINE');
  const late = fakeStream();
  requests[1].resolve(late.stream);
  await retry;
  await nextTurn();
  assert.equal(late.stops, 1, 'late fake stream track must be stopped exactly once');
  assertState('OFFLINE');
  assert.deepEqual(attached, [], 'neither path may attach a stream to video');
  assert.equal(requests.length, 2);
  assert.equal(calls.runnerClose, 2, 'denial and explicit stop both run Motion teardown');
  assert.deepEqual([calls.play, calls.modelLoad, calls.frameLoop, warnings.length], [0, 0, 0, 0]);
  assert.equal(errors.length, 1);
});

async function runFlipCycle(harness, initialMode, flippedMode, flipBack) {
  const { nodes, requests, attached, calls, errors, warnings, assertState } = harness;
  let requestIndex = requests.length;
  const attachmentStart = attached.length;
  const before = { ...calls };
  const expectRequest = (mode) => {
    assert.equal(requests.length, requestIndex + 1, 'each start/flip click issues exactly one request');
    const request = requests[requestIndex++];
    assert.equal(request.constraints.audio, false);
    assert.deepEqual(request.constraints.video.facingMode, { ideal: mode });
    return request;
  };

  const initial = fakeStream();
  const start = nodes.startBtn.click();
  expectRequest(initialMode).resolve(initial.stream);
  await start;
  assertState('LIVE', initial.stream);
  assert.equal(initial.stops, 0);

  nodes.flipBtn.click();
  const stalePermission = expectRequest(flippedMode);
  assertState('STARTING');
  assert.equal(initial.stops, 1, 'real flip retires the original stream before its replacement is granted');
  nodes.stopBtn.click();
  assertState('OFFLINE');

  const restarted = fakeStream();
  const restart = nodes.startBtn.click();
  expectRequest(flippedMode).resolve(restarted.stream); // The stock flip preference survives Stop.
  await restart;
  assertState('LIVE', restarted.stream);

  let current = restarted;
  if (flipBack) {
    // Also settle the stale grant against a current stream with the opposite facing constraint.
    current = fakeStream();
    nodes.flipBtn.click();
    expectRequest(initialMode).resolve(current.stream);
    await nextTurn();
    assert.equal(restarted.stops, 1);
    assertState('LIVE', current.stream);
  }
  assert.equal(current.stops, 0);
  const beforeLateGrant = { ...calls };
  const stale = fakeStream();
  stalePermission.resolve(stale.stream);
  await nextTurn(); // Flip doesn't return its start promise; drain the fake ports' microtasks.
  assert.ok(!attached.includes(stale.stream), 'stale flip stream must never attach to video');
  assert.equal(stale.stops, 1, 'stale flip track must be stopped exactly once');
  assert.equal(current.stops, 0);
  assertState('LIVE', current.stream);
  assert.deepEqual(calls, beforeLateGrant, 'stale permission must not disturb current resources');

  nodes.stopBtn.click();
  assertState('OFFLINE');
  assert.equal(current.stops, 1, 'Stop retires the current track once');
  assert.equal(initial.stops, 1);
  assert.equal(restarted.stops, 1);
  assert.equal(stale.stops, 1);
  assert.deepEqual(attached.slice(attachmentStart), flipBack
    ? [initial.stream, restarted.stream, current.stream] : [initial.stream, current.stream]);
  assert.equal(requests.length, requestIndex, 'late grant and Stop cannot trigger new requests');
  const starts = flipBack ? 3 : 2;
  assert.deepEqual(calls, {
    play: before.play + starts, modelLoad: before.modelLoad + starts, frameLoop: before.frameLoop + starts,
    pause: before.pause + starts + 1, runnerClose: before.runnerClose + starts + 1,
  });
  assert.deepEqual(errors, []);
  assert.deepEqual(warnings, []);
}

test('T34 Motion lifecycle: real flip and stop fence late permissions across 20 offline restart cycles', { timeout: 5000 }, async () => {
  const harness = cameraHarness();
  // One instance exposes cumulative leaks. Alternate grant schedules and cover both flip directions.
  const schedules = [
    ['environment', 'user', false], ['user', 'environment', true],
    ['user', 'environment', false], ['environment', 'user', true],
  ];
  for (let cycle = 0; cycle < 20; cycle++) {
    await runFlipCycle(harness, ...schedules[cycle % schedules.length]);
  }
});

test('T34 Motion lifecycle: flip witness detects missing cleanup or generation fence in VM-only controls', { timeout: 5000 }, async () => {
  for (const [negativeControl, failure] of [
    ['omit-late-track-stop', { message: /^stale flip track must be stopped exactly once\b/, actual: 0, expected: 1 }],
    ['omit-generation-fence', { message: 'stale flip stream must never attach to video' }],
  ]) {
    await assert.rejects(runFlipCycle(cameraHarness({ negativeControl }), 'environment', 'user', true),
      { code: 'ERR_ASSERTION', ...failure });
  }
});

function beginStart({ nodes, requests }, fake) {
  const index = requests.length;
  const started = nodes.startBtn.click();
  assert.equal(requests.length, index + 1, 'explicit Start must issue one permission request');
  const permission = requests[index];
  if (fake) permission.resolve(fake.stream);
  return { started, permission };
}

async function liveStart(harness) {
  const fake = fakeStream();
  await beginStart(harness, fake).started;
  harness.assertState('LIVE', fake.stream);
  assert.equal(fake.stops, 0);
  return fake;
}

function stopReplacement(harness, current) {
  const before = harness.snapshot();
  harness.nodes.stopBtn.click();
  harness.assertState('OFFLINE'); // Also checks that the runner is closed and no callback remains queued.
  assert.equal(current.stops, 1, 'explicit Stop must stop the replacement track exactly once');
  const after = harness.snapshot();
  assert.deepEqual(after.calls, { ...before.calls, pause: before.calls.pause + 1, runnerClose: before.calls.runnerClose + 1 });
  assert.equal(after.requests, before.requests);
  assert.deepEqual(after.attached, before.attached);
}

async function witnessRetiredRejection(negativeControl) {
  const harness = cameraHarness({ negativeControl });
  const { nodes, attached, assertState, snapshot } = harness;
  const retired = beginStart(harness);
  assertState('STARTING');
  nodes.stopBtn.click();
  assertState('OFFLINE');
  const current = await liveStart(harness);
  const before = snapshot();
  retired.permission.reject(new DOMException('Injected retired refusal', 'NotAllowedError'));
  await retired.started;

  assert.equal(current.stops, 0, 'retired rejection must not stop the replacement track');
  assertState('LIVE', current.stream);
  assert.deepEqual(snapshot(), before, 'retired rejection must not write status, log, attach, or touch replacement resources');
  assert.deepEqual(attached, [current.stream]);
  stopReplacement(harness, current);
}

async function witnessRetiredFrame(negativeControl) {
  const harness = cameraHarness({ negativeControl });
  const { nodes, assertState, queuedFrame, processed, snapshot } = harness;
  const retired = await liveStart(harness);
  const retiredFrame = queuedFrame(); // Save the actual callback registered by stock startup before cancellation.
  nodes.stopBtn.click();
  assertState('OFFLINE');
  assert.equal(retired.stops, 1);
  const current = await liveStart(harness);
  const currentFrame = queuedFrame();
  const before = snapshot();
  retiredFrame.deliver({ mediaTime: 1, presentedFrames: 1 });

  const after = snapshot();
  assert.deepEqual([after.processed - before.processed, after.registrations - before.registrations], [0, 0],
    'retired frame callback must not process or reschedule');
  assert.deepEqual(after, before, 'retired frame callback must leave current callback ownership and telemetry intact');
  assertState('LIVE', current.stream);
  assert.equal(queuedFrame(), currentFrame);
  assert.equal(current.stops, 0);

  const metadata = { mediaTime: 2, presentedFrames: 2 };
  currentFrame.deliver(metadata);
  assert.equal(processed.length, 1, 'current callback must reach the fake frame processor');
  assert.equal(processed[0].stream, current.stream);
  assert.equal(processed[0].metadata, metadata);
  assert.equal(snapshot().registrations, before.registrations + 1, 'current callback must schedule exactly one successor');
  assert.equal(snapshot().dropSamples, before.dropSamples + 1);
  assert.notEqual(queuedFrame(), currentFrame);
  assertState('LIVE', current.stream);
  stopReplacement(harness, current);
  assert.equal(retired.stops, 1);
}

async function witnessRetiredStartup(stage, negativeControl) {
  const release = Promise.withResolvers();
  const heldStart = { stage, promise: release.promise, entered: false };
  const harness = cameraHarness({ negativeControl, heldStart });
  const { nodes, attached, calls, assertState, snapshot } = harness;
  const retired = fakeStream();
  const { started } = beginStart(harness, retired);
  await nextTurn();
  assert.equal(heldStart.entered, true, `retired startup must reach its deferred ${stage} port`);
  assertState('STARTING', retired.stream);
  assert.equal(calls.play, 1);
  assert.equal(calls.modelLoad, stage === 'model' ? 1 : 0);
  assert.equal(calls.frameLoop, 0);

  nodes.stopBtn.click();
  assertState('OFFLINE');
  assert.equal(retired.stops, 1);
  const current = await liveStart(harness);
  assert.equal(calls.frameLoop, 1);
  const before = snapshot();
  release.resolve();
  await started;

  if (stage === 'play') {
    assert.equal(calls.modelLoad, before.calls.modelLoad, 'retired playback must not initialize the runner');
  } else {
    assert.equal(calls.frameLoop, before.calls.frameLoop, 'retired initialization must not start another frame loop');
  }
  assert.equal(current.stops, 0);
  assert.equal(retired.stops, 1);
  assertState('LIVE', current.stream);
  assert.deepEqual(snapshot(), before, 'retired startup must not write status, attach, run another loop, or mutate replacement resources');
  assert.deepEqual(attached, [retired.stream, current.stream]);
  stopReplacement(harness, current);
  assert.equal(retired.stops, 1);
}

const retirementScenarios = [
  ['retired permission rejection leaves the replacement LIVE', witnessRetiredRejection,
    'omit-rejection-fence', { message: /^retired rejection must not stop the replacement track\b/, actual: 1, expected: 0 }],
  ['retired queued frame cannot run, but the replacement callback processes and reschedules', witnessRetiredFrame,
    'omit-frame-fence', { message: /^retired frame callback must not process or reschedule\b/, actual: [1, 1], expected: [0, 0] }],
  ['retired deferred playback cannot resume startup', control => witnessRetiredStartup('play', control),
    'omit-play-fence', { message: /^retired playback must not initialize the runner\b/, actual: 2, expected: 1 }],
  ['retired deferred initialization cannot resume startup', control => witnessRetiredStartup('model', control),
    'omit-model-fence', { message: /^retired initialization must not start another frame loop\b/, actual: 2, expected: 1 }],
];

for (const [name, witness] of retirementScenarios) {
  test(`T34 Motion lifecycle: ${name}`, { timeout: 5000 }, () => witness());
}

test('T34 Motion lifecycle: retirement witnesses detect each omitted stock guard in VM-only controls', { timeout: 5000 }, async () => {
  for (const [, witness, negativeControl, failure] of retirementScenarios) {
    await assert.rejects(witness(negativeControl), { code: 'ERR_ASSERTION', ...failure });
  }
});
