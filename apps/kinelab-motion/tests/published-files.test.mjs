import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Render publishes every file in this folder, whether or not the app uses it, and ignores
// redirect rules for paths where a file exists. So a held file must not be stored here.
const repo = fileURLToPath(new URL('../../../', import.meta.url));
const tracked = (folder) => execFileSync('git', ['ls-files', '-z', '--', folder], { cwd: repo, encoding: 'utf8' }).split('\0').filter(Boolean);
const published = 'apps/kinelab-motion/';
const packRoot = 'tools/kinelab-anatomy-offline/reference-atlas/';
const packPaths = JSON.parse(readFileSync(`${repo}${packRoot}runtime-files.json`, 'utf8')).files.map(({ path }) => path).sort();
const NOTE = 'Not available. This anatomy reference file was withdrawn from this site until its licence and educator reviews are complete.\n';

// Render also keeps serving a file that a later deployment removed (seen 2026-12-26), so each
// old address holds this note. Deleting the notes is not safe while Render behaves like that.
test('every old mesh address in the published folder holds only the withdrawal note', () => {
  assert.equal(packPaths.length, 34);
  assert.deepEqual(tracked(`${published}assets`).sort(), packPaths.map((path) => published + path));
  for (const path of packPaths) assert.equal(readFileSync(repo + published + path, 'utf8'), NOTE, path);
});

test('no other mesh file is stored in the published folder', () => {
  const files = tracked(published);
  assert.ok(files.includes(`${published}index.html`), 'the listing sees the published folder');
  assert.deepEqual(files.filter((path) => /\.(?:glb|gltf|obj|stl|ply|fbx|drc)$/i.test(path) && !packPaths.includes(path.slice(published.length))), []);
});

test('the held BodyParts3D pack is complete, with its credits, outside the published folder', () => {
  assert.deepEqual(tracked(`${packRoot}pack`).sort(), packPaths.map((path) => `${packRoot}pack/${path}`));
});
