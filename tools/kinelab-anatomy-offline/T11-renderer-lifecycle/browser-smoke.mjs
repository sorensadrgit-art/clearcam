// Offline native Chromium witness. Pass a local, pinned Playwright 1.65.1
// entrypoint and an installed Chrome or Edge executable; nothing is downloaded.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [playwright, executablePath] = process.argv.slice(2);
assert.ok(playwright && executablePath, 'Usage: node browser-smoke.mjs <playwright/index.mjs> <browser-executable>');
const entry = resolve(playwright);
const { name, version } = JSON.parse(await readFile(resolve(dirname(entry), 'package.json'), 'utf8'));
assert.equal(`${name}@${version}`, 'playwright@1.65.1');
const { chromium } = await import(pathToFileURL(entry));
const src = new URL('../../../apps/kinelab-motion/src/', import.meta.url);
const origin = 'https://t11-local-fixture.invalid';
const html = '<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,"><title>Detached WebGL witness</title>';
const modules = new Map([
  ['/witness.mjs', new URL('./witness.mjs', import.meta.url)],
  ...['asset-loader', 'projection', 'qualified-binding', 'qualified-live-scene',
    'qualified-resources', 'renderer'].map(name => [`/anatomy/${name}.mjs`, new URL(`anatomy/${name}.mjs`, src)]),
  ...['angle-calculations', 'frame-angles', 'landmark-indices', 'view-orientation']
    .map(name => [`/biomechanics/${name}.mjs`, new URL(`biomechanics/${name}.mjs`, src)]),
]);
const browser = await chromium.launch({ executablePath: resolve(executablePath),
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-background-networking'] });
console.log(`Chromium ${browser.version()} (headless, SwiftShader); injected Three interface double, not Three.js`);
try {
  const context = await browser.newContext({ offline: true, serviceWorkers: 'block' });
  const unexpected = [];
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin === origin && !url.search && route.request().method() === 'GET') {
      if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: html, headers: {
        'content-security-policy': "default-src 'none'; script-src 'self'; img-src data:",
        'permissions-policy': 'camera=(), microphone=()',
      } });
      const module = modules.get(url.pathname);
      if (module) return route.fulfill({ contentType: 'text/javascript', body: await readFile(module) });
    }
    unexpected.push(url.href);
    return route.abort();
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin);
  const result = await page.evaluate(() => import('/witness.mjs').then(({ witness }) => witness()));
  assert.deepEqual(unexpected, [], 'unexpected browser requests');
  assert.deepEqual(errors, [], 'unhandled page errors');
  console.log(JSON.stringify(result));
  if (result.unavailable) process.exitCode = 2;
} finally {
  await browser.close();
}
