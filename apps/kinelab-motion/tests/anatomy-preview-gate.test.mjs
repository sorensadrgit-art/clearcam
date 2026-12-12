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
