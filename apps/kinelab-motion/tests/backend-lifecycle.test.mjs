import test from 'node:test';
import assert from 'node:assert/strict';
import { BaseExercise } from '../src/exercises/exercise-base.mjs';
import { CalibrationCheck } from '../src/precision/calibration-check.mjs';
import { PrecisionEngine } from '../src/precision/precision-engine.mjs';
import { AdaptiveController } from '../src/tracking/adaptive-controller.mjs';
import { PerformanceMonitor } from '../src/tracking/performance-monitor.mjs';
import { calculateShankAngle } from '../src/biomechanics/angle-calculations.mjs';
import { KinematicBoneFilter } from '../src/filters/kinematic-filter.mjs';
import { PoseFilter } from '../src/filters/pose-filter.mjs';
import { PoseInterpolator } from '../src/filters/pose-interpolator.mjs';
import { smoothSeriesOffline } from '../src/filters/zero-phase.mjs';
import { REFERENCE_TRANSFORMS } from '../src/validation/reference-io.mjs';
import { MovementChallenge } from '../src/integrations/movement-challenge.mjs';
import { ExtensionManager } from '../src/integrations/extension-contracts.mjs';
import { AudioCueSynthesizer } from '../src/integrations/audio-cues.mjs';

test('abstract exercises reject missing implementations and weak or invalid points', () => {
  const ex = new BaseExercise({ id: 'test', requiredLandmarks: [0] });
  assert.throws(() => ex.createState(), /createState/);
  assert.throws(() => ex.update(), /update/);
  assert.deepEqual(ex.getTelemetry({}), []);
  assert.ok(ex.hasRequiredLandmarks([{x: 0, y: 1}]));
  for (const point of [{x: NaN, y: 1}, {x: 0, y: 1, visibility: .1}, {x: 0, y: 1, presence: .1},
    {x: 0, y: 1, visibility: NaN}, {x: 0, y: 1, presence: NaN}]) {
    assert.equal(ex.hasRequiredLandmarks([point]), false);
  }
});

test('camera change discards enhancement history and calibration counts input samples', () => {
  const calibration = new CalibrationCheck();
  calibration.add({landmarks: null});
  assert.equal(calibration.frameCount, 1);
  const engine = new PrecisionEngine();
  engine.history.push([{}]);
  engine.restartEnhancementTrial();
  assert.deepEqual(engine.history, []);
  engine.validate(null, 0, .55, 1);
  engine.judge({timeMs: 0});
  assert.equal(engine.status().level, 'waiting');
});

test('model settings and latency counters reset between cameras', () => {
  const control = new AdaptiveController();
  control.pin();
  control.configure({lowFpsThreshold: 12, allowUpgrade: true, highLatencyThresholdMs: 55});
  assert.deepEqual([control.pinned, control.lowFpsThreshold, control.allowUpgrade, control.highLatencyThresholdMs],
    [true, 12, true, 55]);
  control.reset();
  assert.equal(control.pinned, false);
  const monitor = new PerformanceMonitor();
  monitor.endInference(monitor.startInference());
  monitor.recordRenderFrame();
  assert.equal(monitor.renderFrameCount, 1);
  monitor.reset();
  assert.deepEqual([monitor.renderFrameCount, monitor.inferenceTimes.length], [0, 0]);
});

test('shank angle respects pixel aspect, side and confidence', () => {
  const points = [];
  points[26] = {x: .25, y: .25};
  points[28] = {x: .5, y: .75};
  assert.equal(calculateShankAngle(points, 200, 100, 'right'), 45);
  assert.equal(calculateShankAngle(points, 200, 100), null);
  points[28].presence = .1;
  assert.equal(calculateShankAngle(points, 200, 100, 'right'), null);
  assert.equal(REFERENCE_TRANSFORMS['flexion-abs'](-45), 135);
});

test('pose filters forget track state and normalize short or frozen series', () => {
  const bones = new KinematicBoneFilter();
  bones.calibratedLengths.clear();
  bones.reset();
  assert.ok(bones.calibratedLengths.size > 0);
  const filter = new PoseFilter();
  filter.setPreset('high');
  assert.equal(filter.presetName, 'high');
  const display = new PoseInterpolator();
  display.setPrediction(25);
  display.setTarget([{x: .2, y: .5}], 0);
  assert.equal(display.step(5)[0].x, .2);
  display.reset();
  assert.equal(display.step(10), null);
  assert.deepEqual(smoothSeriesOffline([0, 1], [NaN, 2]), [null, 2]);
  assert.deepEqual(smoothSeriesOffline([0, 0, 0], [1, Infinity, 2]), [1, null, 2]);
});

test('optional coaching extensions are isolated and muted cues create no audio context', () => {
  const manager = new ExtensionManager();
  const challenge = new MovementChallenge();
  manager.registerExtension('challenge', {id: 'reach', challenge});
  assert.equal(manager.getExtension('challenge', 'reach').challenge, challenge);
  challenge.reset();
  assert.equal(challenge.isActive, true);
  challenge.stop();
  challenge.draw(null, 10, 10);
  assert.equal(challenge.isActive, false);
  const audio = new AudioCueSynthesizer();
  audio.setEnabled(false);
  audio.playHoldTick();
  audio.playTrackingLost();
  assert.equal(audio.ctx, null);
});
