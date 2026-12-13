import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ANATOMY_CAPABILITIES,
  resolveAnatomyCapabilities,
  isAnatomyCapabilityAvailable,
  anatomyLockReason,
} from '../src/anatomy/capability-gate.mjs';
import { isAnatomySurfaceAuthorized } from '../src/anatomy/preview-gate.mjs';

const ids = Object.keys(ANATOMY_CAPABILITIES);

test('capability registry is frozen and every entry is fully described', () => {
  assert.ok(Object.isFrozen(ANATOMY_CAPABILITIES));
  assert.ok(ids.length >= 6);
  for (const id of ids) {
    const cap = ANATOMY_CAPABILITIES[id];
    assert.ok(Object.isFrozen(cap), id);
    assert.ok(['educational', 'asset', 'data-processing', 'clinical'].includes(cap.kind), id);
    assert.ok(['dev-qualified', 'held'].includes(cap.status), id);
    assert.equal(typeof cap.label, 'string');
    assert.ok(Array.isArray(cap.blockers) && Object.isFrozen(cap.blockers), id);
    // A held capability must say what holds it; nothing is held without a stated reason.
    if (cap.status === 'held') assert.ok(cap.blockers.length > 0, id);
  }
});

test('no capability is available when the surface gate refuses the page', () => {
  const resolved = resolveAnatomyCapabilities({ surfaceAuthorized: false });
  for (const id of ids) {
    assert.equal(resolved[id].available, false, id);
    assert.equal(isAnatomyCapabilityAvailable(id, { surfaceAuthorized: false }), false, id);
  }
});

test('the capability layer can only narrow the surface gate, never widen it', () => {
  // The production Render origin stays refused by the unchanged surface gate...
  const render = isAnatomySurfaceAuthorized({
    protocol: 'https:', hostname: 'cam-tracker.onrender.com', topIsSelf: true, hasLocalMarker: true, hasPreviewMarker: true,
  });
  assert.equal(render, false);
  // ...and nothing but a strict boolean true from that gate opens a capability.
  for (const value of [undefined, null, 1, 'true', {}, []]) {
    const resolved = resolveAnatomyCapabilities({ surfaceAuthorized: value });
    assert.ok(ids.every(id => resolved[id].available === false));
  }
  assert.ok(ids.every(id => resolveAnatomyCapabilities()[id].available === false));
});

test('on an authorized surface only educational capabilities and the reviewed regional atlas open', () => {
  const resolved = resolveAnatomyCapabilities({ surfaceAuthorized: true });
  for (const id of ids) {
    const cap = ANATOMY_CAPABILITIES[id];
    assert.equal(resolved[id].available, cap.status === 'dev-qualified' &&
      (cap.kind === 'educational' || id === 'referenceAtlas'), id);
    if (!resolved[id].available) assert.ok(resolved[id].reason.length > 0, id);
  }
  assert.equal(resolved.bodyReference.available, true);
  assert.equal(resolved.educationalOverlays.available, true);
  assert.equal(resolved.studyPractice.available, true);
  assert.equal(resolved.referenceAtlas.available, true);
  assert.equal(ANATOMY_CAPABILITIES.referenceAtlas.kind, 'asset');
  assert.equal(ANATOMY_CAPABILITIES.referenceAtlas.packId, 'bodyparts3d-4-0-regions-v1');
});

test('unapproved assets, extra vision processing, replay capture and clinical use stay held', () => {
  const resolved = resolveAnatomyCapabilities({ surfaceAuthorized: true });
  for (const id of ['licensedAnatomyMeshes', 'faceHandVision', 'anatomyRecordingReplay', 'clinicalInterpretation']) {
    assert.equal(ANATOMY_CAPABILITIES[id].status, 'held', id);
    assert.equal(resolved[id].available, false, id);
  }
  assert.notEqual(ANATOMY_CAPABILITIES.clinicalInterpretation.kind, 'educational');
});

test('unknown capability ids are never available', () => {
  assert.equal(isAnatomyCapabilityAvailable('nope', { surfaceAuthorized: true }), false);
  assert.equal(isAnatomyCapabilityAvailable('__proto__', { surfaceAuthorized: true }), false);
  assert.equal(isAnatomyCapabilityAvailable('constructor', { surfaceAuthorized: true }), false);
});

test('lock reason names the release hold without implying a clinical or licensed claim', () => {
  const locked = anatomyLockReason(false);
  assert.match(locked, /release hold/i);
  assert.doesNotMatch(locked, /clinical(ly)? (valid|verified|approved)/i);
  assert.equal(anatomyLockReason(true), '');
});

test('held anatomy modules are outside the import closure of the app and the development preview', async () => {
  const { readFileSync, existsSync } = await import('node:fs');
  const { dirname, resolve } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const src = resolve(dirname(fileURLToPath(import.meta.url)), '../src');
  const seen = new Set();
  const queue = [resolve(src, 'app.mjs'), resolve(src, 'anatomy/dev-preview.mjs')];
  while (queue.length) {
    const file = queue.pop();
    if (seen.has(file) || !existsSync(file)) continue;
    seen.add(file);
    for (const m of readFileSync(file, 'utf8').matchAll(/(?:from\s*|import\s*\(\s*|import\s+)['"](\.[^'"]+)['"]/g)) {
      queue.push(resolve(dirname(file), m[1].split('?')[0]));
    }
  }
  assert.ok(seen.size > 20, 'walker found the module graph');
  // The regional source atlas now uses the qualified byte-checking loader.
  // Additional vision processing and recording/replay remain unreachable.
  const held = [...seen].filter(f => /face-tracker|hand-tracker|dev-recording-authority|dev-replay-|dev-privacy-controls/.test(f));
  assert.deepEqual(held, []);
  assert.ok([...seen].some(f => f === resolve(src, 'anatomy/asset-loader.mjs')));
});
