import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ANATOMY_CLOUD_PREVIEW_HOST,
  isAnatomySurfaceAuthorized,
  isCloudPreviewAnatomyPage,
  isLoopbackAnatomyPage,
  readAnatomySurfaceAuthorization,
} from '../src/anatomy/preview-gate.mjs';

const loopback = { protocol: 'http:', hostname: '127.0.0.1', topIsSelf: true, hasLocalMarker: true, hasPreviewMarker: false };
const cloud = { protocol: 'https:', hostname: ANATOMY_CLOUD_PREVIEW_HOST, topIsSelf: true, hasLocalMarker: false, hasPreviewMarker: true };

test('loopback development entry stays authorized exactly as before', () => {
  assert.equal(isLoopbackAnatomyPage(loopback), true);
  assert.equal(isAnatomySurfaceAuthorized(loopback), true);
});

test('loopback rule rejects every deviation', () => {
  for (const patch of [
    { protocol: 'https:' },
    { hostname: 'localhost' },
    { hostname: '127.0.0.2' },
    { topIsSelf: false },
    { hasLocalMarker: false },
  ]) {
    assert.equal(isLoopbackAnatomyPage({ ...loopback, ...patch }), false, JSON.stringify(patch));
  }
});

test('cloud preview entry is authorized on the project host and its subdomains', () => {
  assert.equal(isCloudPreviewAnatomyPage(cloud), true);
  assert.equal(isAnatomySurfaceAuthorized(cloud), true);
  for (const hostname of [
    `anatomy-cloud-preview.${ANATOMY_CLOUD_PREVIEW_HOST}`,
    `a1b2c3d4.${ANATOMY_CLOUD_PREVIEW_HOST}`,
  ]) {
    assert.equal(isCloudPreviewAnatomyPage({ ...cloud, hostname }), true, hostname);
  }
});

test('cloud preview rule rejects other origins, plain http, framing, and missing stamps', () => {
  for (const patch of [
    { protocol: 'http:' },
    { hostname: 'kinelab-motion-preview.pages.dev' },
    { hostname: 'cam-tracker.onrender.com' },
    { hostname: 'kinelab-anatomy-preview.pages.dev.evil.example' },
    { hostname: 'notkinelab-anatomy-preview.pages.dev' },
    { hostname: '127.0.0.1' },
    { topIsSelf: false },
    { hasPreviewMarker: false },
  ]) {
    assert.equal(isCloudPreviewAnatomyPage({ ...cloud, ...patch }), false, JSON.stringify(patch));
    assert.equal(isAnatomySurfaceAuthorized({ ...cloud, ...patch }), false, JSON.stringify(patch));
  }
});

test('markers do not cross-authorize: each environment needs its own stamp', () => {
  // The loopback stamp on the cloud host authorizes nothing.
  assert.equal(isAnatomySurfaceAuthorized({ ...cloud, hasLocalMarker: true, hasPreviewMarker: false }), false);
  // The cloud stamp on the loopback host authorizes nothing.
  assert.equal(isAnatomySurfaceAuthorized({ ...loopback, hasLocalMarker: false, hasPreviewMarker: true }), false);
});

test('missing or malformed environments are never authorized', () => {
  for (const env of [undefined, null, {}, { protocol: 'https:' }, { hostname: ANATOMY_CLOUD_PREVIEW_HOST }]) {
    assert.equal(isAnatomySurfaceAuthorized(env), false);
  }
  assert.equal(readAnatomySurfaceAuthorization(), false); // No DOM/location in Node.
});
