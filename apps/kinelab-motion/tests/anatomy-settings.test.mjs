import test from 'node:test';
import assert from 'node:assert/strict';
import { createDefaultSettings, validateSettings, SETTINGS_VERSION, STORAGE_KEY } from '../src/settings/settings-schema.mjs';
import { SettingsManager } from '../src/settings/settings-manager.mjs';
import { ExtensionManager, FEATURE_FLAGS, createExtensionIfEnabled } from '../src/integrations/extension-contracts.mjs';

const off = {
  enabled: false,
  mode: 'motion',
  layers: { skull: true, jaw: false, brain: false, facialMuscles: false, eyes: false, hands: true },
  style: 'xray',
  opacity: 0.5,
  replayConsent: false,
};

const v4Motion = {
  camera: { facingMode: 'user', mirroring: 'off', resolution: '1080p' },
  tracking: {
    model: 'heavy', autoFallback: false, smoothing: 'high', confidenceThreshold: 0.7,
    angleDimension: '3d', levelGuidance: false, tiltCorrection: true,
  },
  overlays: {
    showSkeleton: false, showJointMarkers: false, showDegreeLabels: false, showAngleArcs: false,
    showMotionTrails: true, showDirection: true, showSymmetryHUD: false, showGhost: true,
    predictiveOverlay: false, angleConvention: 'interior',
  },
  exercise: {
    activeExercise: 'lunge', sensitivity: 'strict', audioCues: false, voiceCoach: true,
    baseline: { standingKneeDeg: 165, standingHipDeg: 170 },
  },
  privacy: { localProcessingOnly: true, recordingMode: 'off' },
};

test('v4_defaults_off: all validated Motion choices survive and V4 cannot opt in', () => {
  const legacy = { version: 4, ...v4Motion, anatomy: { enabled: true, mode: 'anatomy', replayConsent: true } };
  const { version, anatomy, ...motion } = validateSettings(legacy);
  assert.equal(version, 5);
  // Legacy preferences survive. Missing display and precision controls use their defaults.
  assert.deepEqual(motion, { ...v4Motion,
    overlays: { ...v4Motion.overlays, angleSize: 'auto', angleContrast: false, background: 'auto' },
    tracking: { ...v4Motion.tracking, precisionMode: 'maximum' },
  });
  assert.deepEqual(anatomy, off);
});

test('fresh settings are off and nested preferences are independent copies', () => {
  const first = createDefaultSettings();
  const second = createDefaultSettings();
  assert.deepEqual(first.anatomy, off);
  first.anatomy.layers.skull = false;
  assert.deepEqual(second.anatomy, off);
  assert.equal(createDefaultSettings().anatomy.layers.skull, true);
  assert.equal(first.exercise.activeExercise, 'squat');
  assert.equal(first.tracking.model, 'auto');
  assert.equal(first.privacy.recordingMode, 'manual');
});

test('invalid anatomy fields and unexpected keys fall back without weakening local processing', () => {
  const result = validateSettings({
    version: 5,
    anatomy: {
      enabled: 'true', mode: 'unrecognized', style: 'wireframe', opacity: Infinity, replayConsent: true,
      layers: { skull: 'false', hands: 0, unknown: true }, remoteUrl: 'https://example.invalid/asset',
    },
    privacy: { localProcessingOnly: false, recordingMode: 'off' },
  });
  assert.deepEqual(result.anatomy, off);
  assert.deepEqual(result.privacy, { localProcessingOnly: true, recordingMode: 'off' });
});

test('only valid current-version opt-in and separate boolean replay consent are recognized', () => {
  const optIn = { enabled: true, mode: 'study', layers: { jaw: true, skull: false }, style: 'solid', opacity: 0, replayConsent: true };
  const configured = { ...off, ...optIn, layers: { ...off.layers, jaw: true, skull: false } };
  assert.deepEqual(validateSettings({ version: 5, anatomy: optIn }).anatomy, configured);
  for (const version of [undefined, 2, '5', 6]) {
    assert.deepEqual(validateSettings({ version, anatomy: optIn }).anatomy, off);
  }
  for (const opacity of [-0.01, 1.01, NaN, '0.5']) {
    const sanitized = validateSettings({ version: 5, anatomy: { enabled: true, mode: 'invalid', opacity, replayConsent: 'true' } }).anatomy;
    assert.equal(sanitized?.enabled, true);
    assert.equal(sanitized.mode, 'motion');
    assert.equal(sanitized.opacity, 0.5);
    assert.equal(sanitized.replayConsent, false);
  }
  assert.equal(validateSettings({ version: 5, anatomy: { enabled: true, opacity: 1 } }).anatomy?.opacity, 1);
  const inherited = Object.create({ enabled: true, mode: 'anatomy', replayConsent: true });
  assert.deepEqual(validateSettings({ version: 5, anatomy: inherited }).anatomy, off);
});

test('settings manager uses the existing storage key and retains sibling layer preferences', () => {
  assert.equal(STORAGE_KEY, 'kinelab_motion_settings_v2');
  assert.equal(SETTINGS_VERSION, 5);
  const stored = new Map([[STORAGE_KEY, JSON.stringify({ version: 4, ...v4Motion })]]);
  const storage = { getItem: key => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value) };
  const manager = new SettingsManager({ storage });
  assert.deepEqual(manager.get().anatomy, off);
  manager.update({ anatomy: { enabled: true, mode: 'anatomy', replayConsent: true, layers: { jaw: true } } });
  manager.update({ anatomy: { opacity: 0.8, layers: { skull: false } } });
  const reopened = new SettingsManager({ storage });
  assert.deepEqual(reopened.get().camera, v4Motion.camera);
  assert.deepEqual(reopened.get().tracking, { ...v4Motion.tracking, precisionMode: 'maximum' });
  assert.deepEqual(reopened.get().anatomy, {
    ...off, enabled: true, mode: 'anatomy', opacity: 0.8, replayConsent: true,
    layers: { ...off.layers, jaw: true, skull: false },
  });
  const disabled = reopened.update({ anatomy: { enabled: false } });
  assert.equal(disabled.anatomy.mode, 'motion');
  assert.equal(disabled.anatomy.replayConsent, false);
  assert.equal(disabled.anatomy.layers.jaw, true);
  assert.deepEqual(reopened.reset().anatomy, off);
  assert.deepEqual([...stored.keys()], ['kinelab_motion_settings_v2']);
  assert.deepEqual(JSON.parse(stored.get(STORAGE_KEY)).anatomy, off);
});

test('the Anatomy flag never calls its factory before explicit boolean enablement', () => {
  const manager = new ExtensionManager();
  const flag = FEATURE_FLAGS.ANATOMY_VISION;
  assert.equal(flag, 'anatomy_vision');
  assert.equal(manager.isFeatureEnabled(flag), false);
  assert.equal(manager.isFeatureEnabled(FEATURE_FLAGS.AUDIO_CUES), true);
  const extension = { id: 'anatomy' };
  let constructions = 0;
  const factory = () => { constructions += 1; return extension; };
  assert.equal(createExtensionIfEnabled(manager, flag, factory), null);
  manager.setFeatureEnabled(flag, 'true');
  assert.equal(createExtensionIfEnabled(manager, flag, factory), null);
  assert.equal(constructions, 0);
  manager.setFeatureEnabled(flag, true);
  assert.equal(createExtensionIfEnabled(manager, flag, factory), extension);
  manager.setFeatureEnabled(flag, false);
  assert.equal(createExtensionIfEnabled(manager, flag, factory), null);
  assert.equal(constructions, 1);
});
