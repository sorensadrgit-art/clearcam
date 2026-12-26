import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Render publishes every file in this folder, whether or not the app uses it, and ignores
// redirect rules for paths where a file exists. So a held file must not be stored here.
const repo = fileURLToPath(new URL('../../../', import.meta.url));
const tracked = (folder) => execFileSync('git', ['ls-files', '-z', '--', folder], { cwd: repo, encoding: 'utf8' }).split('\0').filter(Boolean);

test('no anatomy mesh or mesh pack is stored in the published folder', () => {
  const published = tracked('apps/kinelab-motion');
  assert.ok(published.includes('apps/kinelab-motion/index.html'), 'the listing sees the published folder');
  assert.deepEqual(published.filter((path) => /\.(?:glb|gltf|obj|stl|ply|fbx|drc)$/i.test(path) || path.startsWith('apps/kinelab-motion/assets/anatomy/')), []);
});

test('the held BodyParts3D pack is complete, with its credits, outside the published folder', () => {
  const root = 'tools/kinelab-anatomy-offline/reference-atlas/';
  const { files } = JSON.parse(readFileSync(new URL(`../../../${root}runtime-files.json`, import.meta.url), 'utf8'));
  assert.equal(files.length, 34);
  assert.deepEqual(tracked(`${root}pack`).sort(), files.map(({ path }) => `${root}pack/${path}`).sort());
});
