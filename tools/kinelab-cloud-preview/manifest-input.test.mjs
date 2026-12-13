import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('preview verifier accepts a piped manifest and validates it before network access', () => {
  const script = fileURLToPath(new URL('./verify-candidate.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [script, '1234abcd'], {
    input: JSON.stringify({ files: {} }), encoding: 'utf8',
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Missing required runtime files/);
});
