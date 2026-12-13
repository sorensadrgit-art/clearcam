import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

// Resolve relative to this file so the suite passes from any working directory.
const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('Motion entry module parses before the browser boots it', () => {
  assert.doesNotThrow(() => execFileSync(process.execPath, ['--check', path.join(APP_DIR, 'src/app.mjs')], { stdio: 'pipe' }));
});

test('the hidden backup file picker has an accessible name and remains off the tab order', () => {
  const html = fs.readFileSync(path.join(APP_DIR, 'index.html'), 'utf8');
  const input = html.match(/<input\b[^>]*\bid="import-bundle-file"[^>]*>/)?.[0];
  assert.ok(input, 'the backup picker exists');
  assert.match(input, /\baria-label="Import a KineLab backup"/);
  assert.match(input, /\shidden(?:\s|\/|>)/);
});

test('DOM Contract: Every element queried by el() in app.mjs exists in index.html', () => {
  const htmlPath = path.join(APP_DIR, 'index.html');
  const appPath = path.join(APP_DIR, 'src/app.mjs');

  const html = fs.readFileSync(htmlPath, 'utf8');
  const app = fs.readFileSync(appPath, 'utf8');

  const matches = [...app.matchAll(/\bel\('([^']+)'\)/g)].map(m => m[1]);
  const uniqueIds = [...new Set(matches)];

  const missing = [];
  for (const id of uniqueIds) {
    const hasId = html.includes(`id="${id}"`) || html.includes(`id='${id}'`);
    if (!hasId) {
      missing.push(id);
    }
  }

  assert.deepEqual(missing, [], `Missing DOM IDs found in app.mjs: ${missing.join(', ')}`);
});

test('DOM Contract: Anatomy is a unique hidden, decorative canvas between the live video and pose canvas', () => {
  const html = fs.readFileSync(path.join(APP_DIR, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(APP_DIR, 'styles.css'), 'utf8');
  assert.equal([...html.matchAll(/\bid="anatomy-canvas"/g)].length, 1);
  const layer = html.match(/<div\b[^>]*\bid="follow-layer"[^>]*>([\s\S]*?)<\/div>/)?.[1];
  const liveLayers = layer?.match(/<(?:video|canvas)\b[^>]*>/g) ?? [];
  assert.deepEqual(liveLayers.map(tag => tag.match(/\bid="([^"]+)"/)?.[1]), [
    'camera-video', 'anatomy-canvas', 'pose-canvas',
  ]);
  assert.match(liveLayers[1], /^<canvas\b/);
  assert.match(liveLayers[1], /\shidden(?:\s|>)/);
  assert.match(liveLayers[1], /\saria-hidden="true"/);
  assert.match(css, /#anatomy-canvas\[hidden\]\s*\{\s*display:\s*none\s*;/);
});

test('DOM Contract: the integrated entry is one document with unique IDs and continuity controls', () => {
  const html = fs.readFileSync(path.join(APP_DIR, 'index.html'), 'utf8');
  assert.equal((html.match(/<!doctype html>/gi) ?? []).length, 1);
  assert.equal((html.match(/<\/head>/gi) ?? []).length, 1);
  assert.equal((html.match(/<\/html>/gi) ?? []).length, 1);
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);
  assert.equal(new Set(ids).size, ids.length, 'duplicate DOM IDs');
  for (const id of ['export-all-btn', 'import-bundle-btn', 'import-bundle-file', 'continuity-status']) {
    assert.ok(ids.includes(id), 'missing continuity control: ' + id);
  }
  // The committed entry stays unmarked; tools/kinelab-cloud-preview/build.sh adds exactly one
  // cloud marker to the preview artifact (build-policy.test.mjs) and serve.py adds the local one.
  assert.doesNotMatch(html, /kinelab-anatomy-(?:dev|preview)/);
});

test('privacy copy never denies the local recordings the Record button creates', () => {
  // Reviewed finding UX-10/A4: Record stores camera video locally, so the footer must not say otherwise.
  const html = fs.readFileSync(path.join(APP_DIR, 'index.html'), 'utf8');
  assert.doesNotMatch(html, /No recording/i);
  assert.match(html, /Recordings are stored on this device and can be exported\. KineLab does not upload video\./);
});
