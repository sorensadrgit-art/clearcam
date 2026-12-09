import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { runInNewContext } from 'node:vm';
import { DEFAULT_SETTINGS } from '../../../apps/kinelab-motion/src/settings/settings-schema.mjs';
import { resolveModelChoice } from '../../../apps/kinelab-motion/src/tracking/device-profile.mjs';
import { FrameSampler, supportsVideoFrameCallback } from '../../../apps/kinelab-motion/src/tracking/frame-clock.mjs';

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
  if (negativeControl === 'omit-late-track-stop' || negativeControl === 'omit-generation-fence') {
    // Mutate only the VM input; the production file and positive witness stay unchanged.
    const omitStop = negativeControl === 'omit-late-track-stop';
    const site = omitStop ? 'stream.getTracks().forEach(t => t.stop());' : 'if (appState.sessionToken !== currentToken) {';
    assert.equal(cameraCode.split(site).length, 2, 'negative-control site must be unique');
    cameraCode = cameraCode.replace(site, omitStop ? '/* late track stop omitted */' : 'if (false) {');
  }
  return runInNewContext([
    "'use strict';",
    section('\n// Application State', '\n/** Overlay extrapolation cap'),
    section('\nlet lastSubjectAt = -Infinity;', '\nfunction updateAutoFrame('),
    section('\nlet anatomyBridge = null;', '\napplyAngleConvention(settings.get().overlays.angleConvention);'),
    section('\nfunction announce(', '\nconst ANGLE_MODES ='),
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
  const track = { stop() { stops++; } };
  return { stream: { getTracks: () => [track] }, get stops() { return stops; } };
}

function cameraHarness({ anatomy = false, negativeControl } = {}) {
  const requests = [];
  const errors = [];
  const warnings = [];
  const attached = [];
  const calls = { play: 0, pause: 0, modelLoad: 0, runnerClose: 0, frameLoop: 0 };
  const pendingFrames = new Map();
  let frameHandle = 0;
  let srcObject = null;
  let runnerOpen = false;
  const nodes = {
    startBtn: button(), stopBtn: button(), flipBtn: button(), recordBtn: {}, modelChoice: {}, modelName: {},
    captureLabel: { classList: classList(), lastElementChild: {} }, empty: {},
    message: { classList: classList() }, trackingPill: { classList: classList(), lastChild: {} },
    inferenceFps: {}, latencyDisplay: {}, hudState: {}, followLayer: { style: {} },
    anatomyCanvas: { hidden: true }, stage: { style: {} }, canvas: {},
    video: {
      get srcObject() { return srcObject; },
      set srcObject(value) { if (value != null) attached.push(value); srcObject = value; },
      style: {}, pause() { calls.pause++; }, async play() { calls.play++; },
      // Observe scheduled callback ownership without ever supplying video frames.
      requestVideoFrameCallback() { pendingFrames.set(++frameHandle, srcObject); return frameHandle; },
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
    navigator: { mediaDevices: { getUserMedia(constraints) {
      const grant = Promise.withResolvers();
      requests.push({ ...grant, constraints: structuredClone(constraints) });
      return grant.promise;
    } } },
    console: { error: (...args) => errors.push(args), warn: (...args) => warnings.push(args) },
    repTracker: { flush: () => null }, recorder: { isRecording: false },
    runner: {
      activeModel: 'heavy',
      async initialize() { calls.modelLoad++; runnerOpen = true; },
      close() { calls.runnerClose++; runnerOpen = false; },
      setSubjectExtent: noop,
    },
    frameLoop() { calls.frameLoop++; }, overlay: { clear: noop }, deviceLevel: { stop: noop },
    resolveModelChoice, isLikelyMobile: () => false, switchExercise: noop, supportsVideoFrameCallback, FrameSampler,
    filter: { ...resettable, setPreset: noop, setVisibilityThreshold: noop },
    worldFilter: resettable, kinematicFilter: resettable, viewEstimator: resettable,
    interpolator: resettable, perf: resettable, adaptive: { ...resettable, setCurrentModel: noop },
  }, negativeControl);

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
    if (live) assert.equal(pendingFrames.values().next().value, stream);
  }
  return { nodes, requests, attached, calls, errors, warnings, assertState };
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
