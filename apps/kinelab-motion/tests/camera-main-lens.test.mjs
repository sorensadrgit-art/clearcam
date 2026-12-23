import test from 'node:test'; import assert from 'node:assert/strict';
import { planTrackTuning } from '../src/tracking/camera-acquisition.mjs';

const zoomAsked = zoom => planTrackTuning({ zoom }, 'adaptive').find(step => step.control === 'zoom')?.constraint.advanced[0].zoom;

test('start-up asks for the main 1x lens, not the ultra-wide one', () => {
  assert.equal(zoomAsked({ min: 0.5, max: 8 }), 1);
  assert.equal(zoomAsked({ min: 0.6, max: 10 }), 1);
});
test('a camera whose range starts at or above 1x keeps its widest setting', () => {
  assert.equal(zoomAsked({ min: 1, max: 4 }), 1);
  assert.equal(zoomAsked({ min: 2, max: 8 }), 2);
});
test('a camera that cannot reach 1x gets the closest it has', () => {
  assert.equal(zoomAsked({ min: 0.5, max: 0.8 }), 0.8);
});
test('a camera that reports no usable zoom is not asked for one', () => {
  assert.equal(zoomAsked(undefined), undefined);
  assert.equal(zoomAsked({ min: NaN, max: 4 }), undefined);
});
