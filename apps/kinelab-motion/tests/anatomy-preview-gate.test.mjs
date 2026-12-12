import assert from 'node:assert/strict';
import test from 'node:test';
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ANATOMY_CLOUD_PREVIEW_HOST,
  ANATOMY_CLOUD_PREVIEW_MARKER,
  ANATOMY_LOCAL_MARKER,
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
const loopback = {
  protocol: 'http:',
  hostname: '127.0.0.1',
  topIsSelf: true,
  hasLocalMarker: true,
};

const cloud = {
  protocol: 'https:',
  hostname: ANATOMY_CLOUD_PREVIEW_HOST,
  topIsSelf: true,
  hasPreviewMarker: true,
};

test('loopback entry is authorized only with the local marker on 127.0.0.1', () => {
  assert.equal(isLoopbackAnatomyPage(loopback), true);
  assert.equal(isLoopbackAnatomyPage({ ...loopback, hasLocalMarker: false }), false);
  assert.equal(isLoopbackAnatomyPage({ ...loopback, hostname: 'localhost' }), false);
  assert.equal(isLoopbackAnatomyPage({ ...loopback, protocol: 'https:' }), false);
  assert.equal(isLoopbackAnatomyPage({ ...loopback, topIsSelf: false }), false);
});

test('cloud preview entry is authorized only over https on the allowlisted host', () => {
  assert.equal(isCloudPreviewAnatomyPage(cloud), true);
  assert.equal(isCloudPreviewAnatomyPage({ ...cloud, protocol: 'http:' }), false);
  assert.equal(isCloudPreviewAnatomyPage({ ...cloud, hasPreviewMarker: false }), false);
  assert.equal(isCloudPreviewAnatomyPage({ ...cloud, topIsSelf: false }), false);
  assert.equal(isCloudPreviewAnatomyPage({ ...cloud, hostname: 'evil.pages.dev' }), false);
});

test('deployment and branch hosts of the allowlisted project stay authorized', () => {
  assert.equal(isCloudPreviewAnatomyPage({ ...cloud, hostname: `abc.${ANATOMY_CLOUD_PREVIEW_HOST}` }), true);
  assert.equal(isCloudPreviewAnatomyPage({ ...cloud, hostname: `${ANATOMY_CLOUD_PREVIEW_HOST}.evil.dev` }), false);
});

test('neither entry is authorized without its marker, so a copied stamp does not travel', () => {
  assert.equal(isAnatomySurfaceAuthorized({ ...loopback, hasLocalMarker: false }), false);
  assert.equal(isAnatomySurfaceAuthorized({ ...cloud, hasPreviewMarker: false }), false);
  assert.equal(isAnatomySurfaceAuthorized({}), false);
  assert.equal(isAnatomySurfaceAuthorized(null), false);
});

test('marker constants are frozen and distinct', () => {
  assert.equal(ANATOMY_LOCAL_MARKER.name, 'kinelab-anatomy-dev');
  assert.equal(ANATOMY_LOCAL_MARKER.content, 'local-preview-v1');
  assert.equal(ANATOMY_CLOUD_PREVIEW_MARKER.name, 'kinelab-anatomy-preview');
  assert.equal(ANATOMY_CLOUD_PREVIEW_MARKER.content, 'cloud-preview-v1');
  assert.equal(Object.isFrozen(ANATOMY_LOCAL_MARKER), true);
  assert.equal(Object.isFrozen(ANATOMY_CLOUD_PREVIEW_MARKER), true);
});

test('the live reader falls back to a denied decision when the page is unreadable', () => {
  const originalLocation = globalThis.location;
  const originalWindow = globalThis.window;
  try {
    delete globalThis.location;
    delete globalThis.window;
    assert.equal(readAnatomySurfaceAuthorization(), false);
  } finally {
    if (originalLocation === undefined) delete globalThis.location;
    else globalThis.location = originalLocation;
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
  }
});

// Additional continuity-branch gate cases, with independent fixtures.
{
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
}
