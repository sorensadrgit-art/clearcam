import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { runInNewContext } from 'node:vm';
import { DEFAULT_SETTINGS } from '../../../apps/kinelab-motion/src/settings/settings-schema.mjs';

const app = new URL('../../../apps/kinelab-motion/src/app.mjs', import.meta.url);

function loadLifecycle(bindings) {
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
  const lifecycle = section('\n// Camera Lifecycle', '\n// Recording & Sessions');
  const lateTrackStop = 'stream.getTracks().forEach(t => t.stop());';
  let cameraCode = lifecycle;
  if (process.env.KINELAB_T34_NEGATIVE_CONTROL === 'omit-late-track-stop') {
    // Deliberately break just the VM input to prove the late-track assertion can fail.
    assert.equal(lifecycle.split(lateTrackStop).length, 2, 'negative-control site must be unique');
    cameraCode = lifecycle.replace(lateTrackStop, '/* late track stop omitted only in VM */');
  }
  return runInNewContext([
    "'use strict';",
    section('\n// Application State', '\n/** Overlay extrapolation cap'),
    section('\nlet lastSubjectAt = -Infinity;', '\nfunction updateAutoFrame('),
    section('\nlet anatomyBridge = null;', '\napplyAngleConvention(settings.get().overlays.angleConvention);'),
    section('\nfunction announce(', '\nconst ANGLE_MODES ='),
    cameraCode,
    section("\nnodes.startBtn.addEventListener('click', startCamera);", "\nnodes.flipBtn.addEventListener('click',"),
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

test('T34 Motion lifecycle: denial is terminal until retry, and stop retires a late fake track without attachment', { timeout: 5000 }, async () => {
  const denied = Promise.withResolvers();
  const lateGrant = Promise.withResolvers();
  const pending = [denied, lateGrant];
  const errors = [];
  const warnings = [];
  const attached = [];
  let requestCount = 0;
  let stops = 0;
  let playCalls = 0;
  let modelLoads = 0;
  let frameLoops = 0;
  let runnerCloses = 0;
  let srcObject = null;
  const nodes = {
    startBtn: button(), stopBtn: button(), flipBtn: {}, recordBtn: {}, modelChoice: {},
    captureLabel: { classList: classList(), lastElementChild: {} }, empty: {},
    message: { classList: classList() }, trackingPill: { classList: classList(), lastChild: {} },
    inferenceFps: {}, latencyDisplay: {}, hudState: {}, followLayer: { style: {} },
    anatomyCanvas: { hidden: true },
    video: {
      get srcObject() { return srcObject; },
      set srcObject(value) { if (value != null) attached.push(value); srcObject = value; },
      style: {}, pause: noop, play() { playCalls++; },
    },
  };
  const config = {
    ...DEFAULT_SETTINGS,
    exercise: { ...DEFAULT_SETTINGS.exercise, audioCues: false },
    tracking: { ...DEFAULT_SETTINGS.tracking, levelGuidance: false, tiltCorrection: false },
    anatomy: { ...DEFAULT_SETTINGS.anatomy, enabled: true, mode: 'anatomy' },
  };
  const resettable = { reset: noop };
  const readState = loadLifecycle({
    nodes, angleRows: new Map(), settings: { get: () => config },
    window: { isSecureContext: true, cancelAnimationFrame: noop },
    navigator: { mediaDevices: { getUserMedia() {
      const request = pending[requestCount++];
      assert.ok(request, 'unexpected extra fake media request');
      return request.promise;
    } } },
    console: { error: (...args) => errors.push(args), warn: (...args) => warnings.push(args) },
    repTracker: { flush: () => null }, recorder: { isRecording: false },
    runner: { initialize() { modelLoads++; }, close() { runnerCloses++; }, setSubjectExtent: noop },
    frameLoop() { frameLoops++; }, overlay: { clear: noop }, deviceLevel: { stop: noop },
    filter: resettable, worldFilter: resettable, kinematicFilter: resettable,
    viewEstimator: resettable, interpolator: resettable, perf: resettable, adaptive: resettable,
  });
  const assertOffline = () => {
    const state = readState();
    assert.equal(state.active, false);
    assert.equal(state.starting, false);
    assert.equal(state.stream, null);
    assert.equal(state.anatomyBridge, null);
    assert.equal(nodes.video.srcObject, null);
    assert.equal(nodes.captureLabel.lastElementChild.textContent, 'OFFLINE');
    assert.equal(nodes.startBtn.disabled, false);
    assert.equal(nodes.stopBtn.disabled, true);
    assert.equal(nodes.flipBtn.disabled, true);
  };

  const first = nodes.startBtn.click();
  assert.equal(nodes.captureLabel.lastElementChild.textContent, 'STARTING');
  assert.equal(requestCount, 1);
  const refusal = new DOMException('Injected refusal (not a browser permission prompt)', 'NotAllowedError');
  denied.reject(refusal);
  await first;
  await nextTurn();
  assertOffline();
  assert.match(nodes.message.textContent, /camera permission denied.*settings.*retry/i);
  assert.equal(nodes.message.classList.names.has('is-error'), true);
  assert.equal(requestCount, 1, 'denial must not request again on its own');
  assert.deepEqual(errors, [['Camera startup failed:', refusal]]);

  const retry = nodes.startBtn.click();
  assert.equal(requestCount, 2, 'only an explicit retry starts the second request');
  nodes.stopBtn.click();
  assertOffline();
  const track = { stop() { stops++; } };
  lateGrant.resolve({ getTracks: () => [track] });
  await retry;
  await nextTurn();
  assert.equal(stops, 1, 'late fake stream track must be stopped exactly once');
  assertOffline();
  assert.deepEqual(attached, [], 'neither path may attach a stream to video');
  assert.equal(requestCount, 2);
  assert.equal(runnerCloses, 2, 'denial and explicit stop both run Motion teardown');
  assert.deepEqual([playCalls, modelLoads, frameLoops, warnings.length], [0, 0, 0, 0]);
  assert.equal(errors.length, 1);
});
