import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createObservation } from '../src/anatomy/observation.mjs';
import { ANGLE_DEFINITIONS } from '../src/biomechanics/angle-calculations.mjs';
import { SessionRecorder } from '../src/sessions/session-recorder.mjs';
import { applyFixtureHeadLayers } from '../src/anatomy/dev-fixture-head-layers.mjs';

const HIDDEN = { visible: false, matrix: null, layers: [] };
const DEMAND = Object.freeze({
  enabled: true,
  mode: 'motion',
  layers: Object.freeze({ brain: true, facialMuscles: true }),
});
const BINDINGS = Object.freeze([
  Object.freeze({ layer: 'brain', assetId: 'brain' }),
  Object.freeze({ layer: 'facialMuscles', assetId: 'facial_muscles' }),
]);
const UNREVIEWED = Object.freeze([
  Object.freeze({ id: 'skull', path: 'assets/anatomy/skull.glb' }),
]);

function assertHidden(result) {
  assert.deepEqual(result, HIDDEN);
  assert.ok(Object.isFrozen(result) && Object.isFrozen(result.layers));
  for (const id of ['brain', 'facialMuscles', 'facial_muscles']) {
    assert.equal(result.layers.some(row => row.id === id && row.visible !== false), false);
  }
}

function countingFetch() {
  const calls = [];
  function fetch(...args) {
    calls.push(args);
    throw new Error('fixture Head layers must not use the network');
  }
  fetch.calls = calls;
  return fetch;
}

test('demand without authored bindings hides every Head layer without throwing', () => {
  const fetch = countingFetch();
  const previous = globalThis.fetch;
  globalThis.fetch = fetch;
  try {
    assert.doesNotThrow(() => {
      assertHidden(applyFixtureHeadLayers({ demand: DEMAND }));
      assertHidden(applyFixtureHeadLayers({ demand: DEMAND, bindings: undefined, reviewedAssets: UNREVIEWED }));
      assertHidden(applyFixtureHeadLayers({ demand: DEMAND, bindings: [], reviewedAssets: UNREVIEWED }));
      assertHidden(applyFixtureHeadLayers({ demand: DEMAND.layers }));
      assertHidden(applyFixtureHeadLayers(null));
    });
  } finally {
    globalThis.fetch = previous;
  }
  assert.equal(fetch.calls.length, 0);
});

test('the dormant fixture does not call input accessors', () => {
  let accessorCalls = 0;
  assertHidden(applyFixtureHeadLayers({
    get demand() { accessorCalls += 1; return DEMAND; },
  }));
  assert.equal(accessorCalls, 0, 'demand-only input must not call its getter');

  assertHidden(applyFixtureHeadLayers({
    get demand() { accessorCalls += 1; return DEMAND; },
    get bindings() { accessorCalls += 1; return BINDINGS; },
    get reviewedAssets() { accessorCalls += 1; return [{ id: 'brain' }, { id: 'facial_muscles' }]; },
  }));
  assert.equal(accessorCalls, 0, 'matching input must not call any getters');
});

test('unreviewed bound assets hide every Head layer without throwing', () => {
  const fetch = countingFetch();
  const previous = globalThis.fetch;
  globalThis.fetch = fetch;
  try {
    assert.doesNotThrow(() => {
      assertHidden(applyFixtureHeadLayers({
        demand: DEMAND, bindings: BINDINGS, reviewedAssets: UNREVIEWED,
      }));
      assertHidden(applyFixtureHeadLayers({
        demand: DEMAND, bindings: BINDINGS, reviewedAssets: [],
      }));
      assertHidden(applyFixtureHeadLayers({
        demand: DEMAND, bindings: BINDINGS, reviewedAssets: undefined,
      }));
      assertHidden(applyFixtureHeadLayers({
        demand: DEMAND,
        bindings: BINDINGS,
        reviewedAssets: Object.freeze([Object.freeze({ id: 'brain' })]),
      }));
    });
  } finally {
    globalThis.fetch = previous;
  }
  assert.equal(fetch.calls.length, 0);
});

test('matching asset IDs still hide every Head layer without using the network', () => {
  const fetch = countingFetch();
  const previous = globalThis.fetch;
  globalThis.fetch = fetch;
  try {
    assertHidden(applyFixtureHeadLayers({
      demand: DEMAND,
      bindings: BINDINGS,
      reviewedAssets: [{ id: 'brain' }, { id: 'facial_muscles' }],
    }));
  } finally {
    globalThis.fetch = previous;
  }
  assert.equal(fetch.calls.length, 0);
});

test('applying fixture Head layers does not mutate observation, ANGLE_DEFINITIONS, or the session recorder', () => {
  const obs = createObservation({
    sessionToken: 17, frameId: 5, timeMs: 42, width: 640, height: 320, quality: 'good',
    source: 'face',
    landmarks: { image: [{ x: 0.375, y: 0.625, z: 0 }, { x: 0.5, y: 0.5, z: 0 }] },
  });
  const beforeLandmarks = obs.landmarks;
  const beforeClone = structuredClone(obs);
  const angleSnapshot = structuredClone(ANGLE_DEFINITIONS);
  const recorder = new SessionRecorder();
  recorder.start({ exerciseId: 'squat' });
  const originalRecord = recorder.recordFrame.bind(recorder);
  let writes = 0;
  recorder.recordFrame = (...args) => {
    writes += 1;
    return originalRecord(...args);
  };
  assertHidden(applyFixtureHeadLayers({
    demand: DEMAND, bindings: BINDINGS, reviewedAssets: UNREVIEWED,
  }));
  assert.strictEqual(obs.landmarks, beforeLandmarks);
  assert.deepEqual(obs, beforeClone);
  assert.deepEqual(ANGLE_DEFINITIONS, angleSnapshot);
  assert.equal(writes, 0);
  assert.equal(recorder.frames.length, 0);
  assert.equal(recorder.isRecording, true);
});

test('the dormant fixture has no dependencies or app wiring', () => {
  const source = readFileSync(new URL('../src/anatomy/dev-fixture-head-layers.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /\bimport\b|\bfrom\s*['"]|app\.mjs|\bPose\b|\.glb|fetch|manifest/i);
});
