import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const script = 'tools/kinelab-cloud-preview/deploy.sh';
const bash = process.env.KINELAB_BASH || 'bash';
function run(args) {
  const env = { ...process.env, CLOUDFLARE_API_TOKEN: '', CLOUDFLARE_ACCOUNT_ID: '' };
  const result = spawnSync(bash, [script, ...args], { cwd: root, env, encoding: 'utf8' });
  assert.ifError(result.error);
  return { status: result.status, output: result.stdout + result.stderr };
}
test('reject the obsolete separate Motion project before reading credentials', () => {
  const r = run(['kinelab-motion-preview', 'kinelab-unified-candidate']);
  assert.equal(r.status, 2);
  assert.match(r.output, /Only the canonical KineLab preview project/);
});
test('reject replacing the canonical live preview from candidate tooling', () => {
  const r = run(['kinelab-anatomy-preview', 'anatomy-cloud-preview']);
  assert.equal(r.status, 2);
  assert.match(r.output, /Only the isolated candidate branch/);
});
test('a canonical isolated candidate still requires scoped Cloudflare credentials', () => {
  const r = run(['kinelab-anatomy-preview', 'kinelab-unified-candidate']);
  assert.equal(r.status, 2);
  assert.match(r.output, /CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID/);
});
