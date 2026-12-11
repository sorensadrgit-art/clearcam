import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../../', import.meta.url));
const bash = process.env.KINELAB_BASH || 'bash';
function build(output) {
  const result = spawnSync(bash, ['tools/kinelab-cloud-preview/build.sh', output.replaceAll('\\', '/')], {cwd: root, encoding: 'utf8'});
  assert.ifError(result.error);
  return result;
}
test('build packages committed runtime bytes rather than platform-transformed checkout bytes', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'kinelab-build-test-'));
  try {
    const output = join(tmp, 'artifact');
    const result = build(output);
    assert.equal(result.status, 0, result.stderr);
    for (const name of ['index.html', 'styles.css', 'src/app.mjs', 'src/anatomy/preview-gate.mjs']) {
      const git = spawnSync('git', ['show', 'HEAD:apps/kinelab-motion/' + name], {cwd: root});
      assert.equal(git.status, 0);
      assert.ok(readFileSync(join(output, name)).equals(git.stdout), name + ' differs from committed bytes');
    }
    assert.ok(existsSync(join(output, '_headers')));
    assert.ok(!existsSync(join(output, 'tests')));
    assert.ok(!existsSync(join(output, 'serve.py')));
  } finally { rmSync(tmp, {recursive: true, force: true}); }
});
test('build refuses an existing output directory without deleting any content', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'kinelab-build-test-'));
  try {
    const output = join(tmp, 'artifact');
    mkdirSync(output);
    const sentinel = join(output, 'sentinel.txt');
    writeFileSync(sentinel, 'preserve');
    const result = build(output);
    assert.equal(result.status, 2);
    assert.equal(readFileSync(sentinel, 'utf8'), 'preserve');
  } finally { rmSync(tmp, {recursive: true, force: true}); }
});
