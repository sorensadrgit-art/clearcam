import test from 'node:test';
import assert from 'node:assert/strict';

import { createProjection } from '../src/anatomy/projection.mjs';

const portrait = { sourceWidth: 400, sourceHeight: 800, viewportWidth: 800, viewportHeight: 400 };
const landscape = { sourceWidth: 1600, sourceHeight: 800, viewportWidth: 400, viewportHeight: 800 };
function near(actual, x, y) {
  assert.ok(actual);
  assert.ok(Math.abs(actual.x - x) <= 1e-8, `x=${actual.x}, expected ${x}`);
  assert.ok(Math.abs(actual.y - y) <= 1e-8, `y=${actual.y}, expected ${y}`);
}

test('project_corners_and_sides: contain letterboxes both orientations', () => {
  for (const [sizes, corners] of [[portrait, [300, 0, 500, 400]], [landscape, [0, 300, 400, 500]]]) {
    const p = createProjection(sizes);
    assert.ok(p);
    near(p.imageToDisplay({ x: 0, y: 0 }), corners[0], corners[1]);
    near(p.imageToDisplay({ x: 1, y: 1 }), corners[2], corners[3]);
    near(p.displayToImage({ x: corners[2], y: corners[3] }), 1, 1);
  }
});

test('cover expands through the crop window on either axis without clipping the projection', () => {
  for (const [sizes, corners] of [[portrait, [0, -600, 800, 1000]], [landscape, [-600, 0, 1000, 800]]]) {
    const p = createProjection({ ...sizes, fit: 'cover' });
    assert.ok(p);
    near(p.imageToDisplay({ x: 0, y: 0 }), corners[0], corners[1]);
    near(p.imageToDisplay({ x: 1, y: 1 }), corners[2], corners[3]);
    near(p.displayToImage({ x: corners[0], y: corners[1] }), 0, 0);
    const offscreen = { x: -0.1, y: 1.1 };
    near(p.displayToImage(p.imageToDisplay(offscreen)), offscreen.x, offscreen.y);
  }
});

test('mirror reflects x and positioning does not replace anatomical labels', () => {
  const left = Object.freeze({ x: 0.25, y: 0.25, side: 'left' });
  const right = Object.freeze({ x: 0.75, y: 0.25, side: 'right' });
  const p = createProjection({ ...portrait, mirrored: true });
  near(p.imageToDisplay(left), 450, 100);
  near(p.imageToDisplay(right), 350, 100);
  near(p.displayToImage({ x: 450, y: 100 }), left.x, left.y);
  assert.equal(left.side, 'left');
  assert.equal(right.side, 'right');
});

test('follow scales about the center, then translates once in CSS pixels', () => {
  const follow = { scale: 1.5, translateX: 24, translateY: -18 };
  const input = { ...portrait, follow };
  const p = createProjection(input);
  const mirrored = createProjection({ ...input, mirrored: true });
  const child = createProjection(portrait); // DOM parent supplies the only follow transform.
  near(p.imageToDisplay({ x: 0.2, y: 0.25 }), 334, 32);
  near(p.imageToDisplay({ x: 0.5, y: 0.5 }), 424, 182);
  near(p.displayToImage({ x: 334, y: 32 }), 0.2, 0.25);
  near(mirrored.imageToDisplay({ x: 0.2, y: 0.25 }), 514, 32);
  near(child.imageToDisplay({ x: 0.2, y: 0.25 }), 340, 100);
  follow.translateX = 200;
  input.viewportWidth = 1280;
  near(p.imageToDisplay({ x: 0.2, y: 0.25 }), 334, 32);
});

test('a degenerate or nonfinite projection is rejected', () => {
  for (const config of [null, {}, { ...portrait, sourceWidth: 0 }, { ...portrait, sourceHeight: Infinity },
    { ...portrait, viewportWidth: -1 }, { ...portrait, viewportHeight: '400' },
    { ...portrait, fit: 'fill' }, { ...portrait, mirrored: 'true' },
    { ...portrait, follow: 2 }, { ...portrait, follow: { scale: 0 } },
    { ...portrait, follow: { scale: Infinity } }, { ...portrait, follow: { translateY: NaN } },
    { ...portrait, follow: { translateX: Number.MAX_VALUE } },
    { ...portrait, follow: { scale: Number.MAX_VALUE } }]) {
    assert.equal(createProjection(config), null);
  }
});

test('mapping rejects invalid or overflowing point inputs', () => {
  const p = createProjection(portrait);
  for (const bad of [undefined, null, { x: '0.5', y: 0.5 }, { x: 0.5 }, { x: 0.5, y: Infinity }]) {
    assert.equal(p.imageToDisplay(bad), null);
    assert.equal(p.displayToImage(bad), null);
  }
  assert.equal(p.imageToDisplay({ x: Number.MAX_VALUE, y: 0 }), null);
});
