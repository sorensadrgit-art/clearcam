import test from 'node:test';
import assert from 'node:assert/strict';
import { previewTone, previewBackground } from '../src/precision/image-quality.mjs';
import { validateSettings } from '../src/settings/settings-schema.mjs';

test('auto adapts to lighting without oscillating near thresholds', () => {
  assert.equal(previewTone({ meanLuma: 32 }), 'dim');
  assert.equal(previewTone({ meanLuma: 81 }, 'dim'), 'dim');
  assert.equal(previewTone({ meanLuma: 115 }, 'dim'), 'balanced');
  assert.equal(previewTone({ meanLuma: 210 }), 'bright');
  assert.equal(previewTone({ meanLuma: 170 }, 'bright'), 'bright');
  assert.equal(previewTone({ meanLuma: 190, subjectLuma: 48, backlightRatio: 4 }), 'backlit');
  assert.equal(previewTone({ meanLuma: null }), 'balanced');
});

test('keep the camera visible for framing and recovery', () => {
  for (const mode of ['auto', 'clear', 'focus', 'solid']) {
    assert.equal(previewBackground(mode, 'bright', false), 'clear');
    assert.equal(previewBackground(mode, 'bright', true), mode === 'auto' ? 'bright' : mode);
    assert.equal(validateSettings({overlays: {background: mode}}).overlays.background, mode);
  }
  assert.equal(validateSettings({overlays: {background: 'unknown'}}).overlays.background, 'auto');
});
