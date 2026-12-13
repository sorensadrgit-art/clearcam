// Run with the manifest produced by build.sh for the intended revision.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';

const candidate = process.argv[2] ?? 'kinelab-unified-candidate';
assert.match(candidate, /^(kinelab-unified-candidate|[a-f0-9]{8})$/);
const { files } = JSON.parse(readFileSync(0, 'utf8'));
const paths = Object.keys(files).filter(path => path !== '_headers');
assert.ok(paths.includes('src/precision/precision-engine.mjs') && paths.includes('index.html'), 'Missing required runtime files');
test('Pages preview matches every committed runtime asset', async () => {
  const failures = [];
  async function check() {
    while (paths.length) {
      const path = paths.pop();
      const url = new URL('https://' + candidate + '.kinelab-anatomy-preview.pages.dev/');
      url.pathname = path === 'index.html' ? '/' : path === 'export.html' ? '/export' : '/' + path;
      const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(20000) });
      const digest = createHash('sha256').update(new Uint8Array(await response.arrayBuffer())).digest('hex');
      if (!response.ok || digest !== files[path]) failures.push(path);
    }
  }
  await Promise.all(Array.from({ length: 6 }, check));
  assert.deepEqual(failures.sort((a, b) => a.localeCompare(b)), []);
});
