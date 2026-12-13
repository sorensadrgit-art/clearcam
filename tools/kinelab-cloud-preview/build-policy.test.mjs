import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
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
test('build packages unchanged runtime files from committed bytes, not the checkout', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'kinelab-build-test-'));
  try {
    const output = join(tmp, 'artifact');
    const result = build(output);
    assert.equal(result.status, 0, result.stderr);
    const manifest = JSON.parse(readFileSync(output + '-manifest.json', 'utf8'));
    for (const name of ['styles.css', 'src/app.mjs', 'src/anatomy/preview-gate.mjs', 'export.html', 'src/sessions/continuity-export-page.mjs']) {
      const git = spawnSync('git', ['show', 'HEAD:apps/kinelab-motion/' + name], {cwd: root});
      assert.equal(git.status, 0);
      const bytes = readFileSync(join(output, name));
      assert.ok(bytes.equals(git.stdout), name + ' differs from committed bytes');
      assert.equal(manifest.files[name], createHash('sha256').update(bytes).digest('hex'), name);
    }
    assert.ok(existsSync(join(output, '_headers')));
    assert.ok(!existsSync(join(output, 'tests')));
    assert.ok(!existsSync(join(output, 'serve.py')));
  } finally { rmSync(tmp, {recursive: true, force: true}); }
});
test('build adds exactly one cloud marker to the unmarked committed index and hashes the result', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'kinelab-build-test-'));
  try {
    const output = join(tmp, 'artifact');
    const result = build(output);
    assert.equal(result.status, 0, result.stderr);
    const git = spawnSync('git', ['show', 'HEAD:apps/kinelab-motion/index.html'], {cwd: root});
    assert.equal(git.status, 0);
    const source = git.stdout.toString('utf8');
    const newline = source.includes('\r\n') ? '\r\n' : '\n';
    const stamp = '<meta name="kinelab-anatomy-preview" content="cloud-preview-v1" />';
    const served = readFileSync(join(output, 'index.html'));
    const expected = source.replace('</head>', `  ${stamp}${newline}</head>`);
    assert.ok(served.equals(Buffer.from(expected)), 'index must differ from HEAD only by the cloud marker');
    assert.doesNotMatch(source, /kinelab-anatomy-(?:dev|preview)/);
    assert.equal(served.toString('utf8').split(stamp).length - 1, 1);
    const manifest = JSON.parse(readFileSync(output + '-manifest.json', 'utf8'));
    assert.equal(manifest.files['index.html'], createHash('sha256').update(served).digest('hex'));
  } finally { rmSync(tmp, {recursive: true, force: true}); }
});
test('build reproduces the full served file set including the anatomy descriptors', () => {
  // The deployed preview serves /assets/anatomy/CREDITS.md and
  // /assets/anatomy/manifest.json. They live in the PR0 bench rather than in the
  // app directory, so the build must include them or a rebuild would drop two
  // paths the deployment actually serves.
  const tmp = mkdtempSync(join(tmpdir(), 'kinelab-build-test-'));
  try {
    const output = join(tmp, 'artifact');
    const result = build(output);
    assert.equal(result.status, 0, result.stderr);
    for (const name of ['assets/anatomy/CREDITS.md', 'assets/anatomy/manifest.json']) {
      const gitPath = 'tools/kinelab-anatomy-pr0/' + name;
      const git = spawnSync('git', ['show', 'HEAD:' + gitPath], {cwd: root});
      assert.equal(git.status, 0, gitPath + ' missing from HEAD');
      assert.ok(readFileSync(join(output, name)).equals(git.stdout), name + ' differs from committed bytes');
    }
    const manifest = JSON.parse(readFileSync(output + '-manifest.json', 'utf8'));
    assert.ok('assets/anatomy/CREDITS.md' in manifest.files);
    assert.ok('assets/anatomy/manifest.json' in manifest.files);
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

test('build packages only the byte-pinned source atlas and its attribution', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'kinelab-reference-build-test-'));
  try {
    const output = join(tmp, 'artifact');
    const result = build(output);
    assert.equal(result.status, 0, result.stderr);
    const git = spawnSync('git', ['show', 'HEAD:tools/kinelab-anatomy-offline/reference-atlas/runtime-files.json'], {cwd: root, encoding: 'utf8'});
    assert.equal(git.status, 0, git.stderr);
    const inventory = JSON.parse(git.stdout);
    const built = JSON.parse(readFileSync(output + '-manifest.json', 'utf8'));
    const packed = Object.keys(built.files).filter(path => path.startsWith('assets/anatomy/bodyparts3d-4-0/'));
    assert.deepEqual(packed.sort(), inventory.files.map(row => row.path).sort());
    assert.equal(packed.filter(path => path.endsWith('.glb')).length, 32);
    for (const pin of inventory.files) {
      const bytes = readFileSync(join(output, pin.path));
      assert.equal(bytes.length, pin.bytes, pin.path);
      assert.equal(createHash('sha256').update(bytes).digest('hex'), pin.sha256, pin.path);
      assert.equal(built.files[pin.path], pin.sha256, pin.path);
      assert.ok(bytes.length < 25 * 1024 * 1024, 'each static asset fits the deployment file limit');
    }
    assert.match(readFileSync(join(output, 'assets/anatomy/bodyparts3d-4-0/CREDITS.md'), 'utf8'), /CC.*(?:BY|Attribution).*4\.0/i);
    for (const path of Object.keys(built.files)) {
      assert.doesNotMatch(path, /(?:\.zip$|\.obj$|(?:^|\/)input\/|(?:^|\/)qa\/|reference-atlas\/prepare\.py$)/);
    }
  } finally { rmSync(tmp, {recursive: true, force: true}); }
});

test('build hardens the export page: no framing, no camera or sensors, site-wide policy detached first', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'kinelab-build-test-'));
  try {
    const output = join(tmp, 'artifact');
    const result = build(output);
    assert.equal(result.status, 0, result.stderr);
    const text = readFileSync(join(output, '_headers'), 'utf8');
    const rules = {};
    let current = null;
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      if (!line.startsWith(' ')) { current = line.trim(); rules[current] = []; continue; }
      rules[current].push(line.trim());
    }
    assert.deepEqual(Object.keys(rules), ['/*', '/export', '/export.html']);
    assert.ok(rules['/*'].includes('Permissions-Policy: camera=(self), microphone=(), geolocation=(), accelerometer=(self), gyroscope=(self)'),
      'the app itself keeps camera=(self)');
    for (const path of ['/export', '/export.html']) {
      const r = rules[path];
      assert.ok(r.indexOf('! Permissions-Policy') === 0, `${path}: the site-wide policy is detached before the override`);
      assert.ok(r.includes('Permissions-Policy: camera=(), microphone=(), geolocation=(), accelerometer=(), gyroscope=(), magnetometer=()'), `${path}: exact export permissions denylist`);
      const csp = r.find((x) => x.startsWith('Content-Security-Policy: '));
      assert.ok(csp, `${path}: CSP present`);
      for (const directive of ["frame-ancestors 'none'", "default-src 'self'", "object-src 'none'", "base-uri 'none'", "form-action 'none'"]) {
        assert.ok(csp.includes(directive), `${path}: ${directive}`);
      }
      assert.ok(r.includes('X-Frame-Options: DENY'), path);
    }
    const manifest = JSON.parse(readFileSync(output + '-manifest.json', 'utf8'));
    assert.equal(manifest.files._headers, createHash('sha256').update(readFileSync(join(output, '_headers'))).digest('hex'));
  } finally { rmSync(tmp, {recursive: true, force: true}); }
});
