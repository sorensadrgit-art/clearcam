// Camera-free local smoke only. Run from any directory:
// node browser-smoke.mjs <path-to-playwright/index.mjs> <path-to-three.module.js> [chrome-executable]
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [playwrightPath, threePath, executablePath] = process.argv.slice(2);
assert.ok(playwrightPath && threePath, 'Pass local Playwright and Three r160 files');
const { chromium } = await import(pathToFileURL(resolve(playwrightPath)));
const source = new URL('../../../apps/kinelab-motion/src/anatomy/', import.meta.url);
const html = `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>T21 local fixture smoke</title><link rel="icon" href="data:,">
<link rel="stylesheet" href="/anatomy/anatomy-ui.css">
<body style="background:#101724;color:#f5f7ff;font:1rem system-ui">
<main><h1>T21 local fixture smoke</h1><div data-anatomy-controls-fixture>
<canvas hidden role="img" aria-label="Procedural reveal sample" style="max-inline-size:100%;height:auto"></canvas>
</div></main><script type="module">
import * as Three from '/three.mjs';
import { createRevealMaterial } from '/anatomy/reveal-material.mjs';
import { mountDevelopmentFixtureControls } from '/anatomy/dev-fixture-controls.mjs';
const host = document.querySelector('[data-anatomy-controls-fixture]');
const canvas = host.querySelector('canvas');
const variant = new URLSearchParams(location.search).get('variant');
const viewport = { width: 201, height: 101 };
const view = { sourceWidth: 201, sourceHeight: 101, viewportWidth: 201, viewportHeight: 101 };
const state = window.fixture = { requests: 0, painted: [], proofs: [], unavailable: variant === 'unavailable', failDraw: false };
const getContext = canvas.getContext.bind(canvas);
canvas.getContext = (...args) => {
  state.requests++;
  return state.unavailable ? null : getContext(...args);
};
let renderer, render, proved;
function alpha() {
  const gl = renderer.getContext();
  const pixel = new Uint8Array(4);
  gl.readPixels(100, 50, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
  if (gl.getError() !== gl.NO_ERROR) throw new Error('Could not sample fixture pixel');
  return pixel[3];
}
const three = { ...Three, WebGLRenderer: class extends Three.WebGLRenderer {
  constructor(options) {
    super(options);
    renderer = this;
    proved = new Set();
    render = this.render.bind(this);
    this.debug.onShaderError = () => { throw new Error('T19 shader compilation failed'); };
    this.render = (scene, camera) => {
      if (state.failDraw) throw new Error('Injected draw failure');
      render(scene, camera);
      const { material } = scene.children[0].children[0].children[0];
      state.painted.push({ alpha: alpha(), opacity: material.opacity, mask: material.uniforms?.uMask.value ?? null });
    };
  }
}};
function shaderSupported({ mode }) {
  if (variant === 'fallback') return false;
  if (proved.has(mode)) return true;
  // Qualify the real shader on this renderer/context before the binding uses it.
  // This temporary scene has no fixture lease and does not write through T19.
  const result = createRevealMaterial({ three, mode, opacity: 1, shaderSupported: true, view,
    split: .75, lens: { x: .5, y: .5, radius: .2 } });
  if (result?.mode !== mode) return false;
  const geometry = new Three.PlaneGeometry(1, 1);
  try {
    const scene = new Three.Scene();
    const mesh = new Three.Mesh(geometry, result.material);
    mesh.position.set(100.5, -50.5, 0);
    scene.add(mesh);
    const camera = new Three.OrthographicCamera(0, 201, 0, -101);
    camera.position.z = 1000;
    render(scene, camera);
    if (alpha() !== 255) return false;
    proved.add(mode);
    state.proofs.push(mode);
    return true;
  } catch (error) {
    state.probesFailed = String(error);
    return false;
  } finally {
    geometry.dispose();
    result.material.dispose();
  }
}
const binding = mountDevelopmentFixtureControls(host, { localPreview: variant !== 'off', canvas, three, viewport, shaderSupported });
state.destroy = () => binding?.destroy();
state.loseContext = () => {
  const extension = renderer.getContext().getExtension('WEBGL_lose_context');
  if (!extension) return false;
  canvas.addEventListener('webglcontextrestored', () => { state.restored = true; }, { once: true });
  state.restoreContext = () => extension.restoreContext();
  extension.loseContext();
  return true;
};
</script></body></html>`;

const server = createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://127.0.0.1');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=()');
  res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src data:");
  try {
    let bytes, type;
    if (pathname === '/') { bytes = html; type = 'text/html'; }
    else if (pathname === '/three.mjs') { bytes = await readFile(threePath); type = 'text/javascript'; }
    else if (/^\/anatomy\/[\w-]+\.(mjs|css)$/.test(pathname)) {
      bytes = await readFile(new URL(pathname.slice(9), source));
      type = pathname.endsWith('.css') ? 'text/css' : 'text/javascript';
    } else { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'Content-Type': type }).end(bytes);
  } catch { res.writeHead(404).end(); }
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = `http://127.0.0.1:${server.address().port}`;
const errors = [];
const offOrigin = [];
const browser = await chromium.launch({ executablePath, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
  .catch(error => { server.close(); throw error; });
try {
  console.log('Chromium', browser.version());
  async function open(variant, options = {}) {
    const context = await browser.newContext({ reducedMotion: 'reduce', ...options });
    await context.route('**/*', route => {
      if (new URL(route.request().url()).origin === origin) return route.continue();
      offOrigin.push(route.request().url());
      return route.abort();
    });
    await context.addInitScript(() => {
      window.mediaAttempts = 0;
      navigator.mediaDevices.getUserMedia = () => { window.mediaAttempts++; throw new Error('Fixture must not request media'); };
    });
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    await page.goto(origin + '/?variant=' + variant);
    await page.waitForFunction(() => window.fixture !== undefined);
    return page;
  }
  const button = (page, name) => page.getByRole('button', { name, exact: true });
  const radio = (page, name) => page.getByRole('radio', { name, exact: true });
  const slide = (page, name) => page.getByRole('slider', { name, exact: true });
  const select = (page, name) => page.getByRole('combobox', { name, exact: true });
  const disclosure = page => page.getByText('Anatomy options', { exact: true });
  const pixel = page => page.evaluate(() => window.fixture.painted.at(-1));
  const status = page => page.getByRole('status').textContent();
  const details = page => page.locator('details').evaluate(node => node.open);
  async function finish(page) {
    assert.equal(await page.evaluate(() => window.mediaAttempts), 0);
    await page.context().close();
  }

  const off = await open('off');
  assert.equal(await off.locator('.anatomy-ui').count(), 0);
  assert.equal(await off.evaluate(() => window.fixture.requests), 0);
  await finish(off);
  console.log('PASS flag OFF: zero panel mounts or WebGL acquisition');

  const desktop = await open('ready', { viewport: { width: 1000, height: 900 } });
  await button(desktop, 'Enable anatomy controls').evaluate(node => node.click());
  assert.equal(await desktop.getByRole('radio').count(), 0);
  await desktop.keyboard.press('Tab');
  assert.equal(await desktop.locator(':focus').textContent(), 'Enable anatomy controls');
  await desktop.keyboard.press('Enter');
  assert.equal(await desktop.locator(':focus').getAttribute('value'), 'motion');
  assert.equal(await desktop.evaluate(() => window.fixture.requests), 0);
  await desktop.keyboard.press('ArrowRight');
  assert.equal(await radio(desktop, 'Anatomy').isChecked(), true);
  assert.equal(await details(desktop), false);
  assert.deepEqual(await pixel(desktop), { alpha: 64, opacity: .25, mask: null });
  await disclosure(desktop).press('Enter');
  await desktop.keyboard.press('Tab');
  assert.equal(await desktop.locator(':focus').getAttribute('type'), 'range');
  assert.equal(await slide(desktop, 'Opacity').evaluate(node => getComputedStyle(node).outlineStyle), 'solid');
  await desktop.keyboard.press('End');
  assert.deepEqual(await pixel(desktop), { alpha: 128, opacity: .5, mask: null });
  await select(desktop, 'Reveal mode').press('End');
  assert.equal(await select(desktop, 'Reveal mode').inputValue(), 'split');
  await slide(desktop, 'Split position').press('Home');
  assert.deepEqual(await pixel(desktop), { alpha: 0, opacity: 1, mask: 0 });
  await slide(desktop, 'Split position').press('End');
  assert.deepEqual(await pixel(desktop), { alpha: 255, opacity: 1, mask: 1 });
  assert.match(await desktop.locator('.anatomy-ui__labels').textContent(), /Applied Split at 1/);
  await select(desktop, 'Lens mode').press('ArrowDown');
  assert.equal(await select(desktop, 'Lens mode').inputValue(), 'manual');
  assert.equal(await slide(desktop, 'Split position').isDisabled(), true);
  await slide(desktop, 'Manual lens horizontal').press('ArrowRight');
  assert.deepEqual(await pixel(desktop), { alpha: 255, opacity: 1, mask: 3 });
  await slide(desktop, 'Manual lens horizontal').press('End');
  assert.deepEqual(await pixel(desktop), { alpha: 0, opacity: 1, mask: 3 });
  await slide(desktop, 'Manual lens vertical').press('Home');
  assert.match(await desktop.locator('.anatomy-ui__labels').textContent(), /Applied Manual lens at \(1, 0\)/);
  await button(desktop, 'Clear manual lens').press('Enter');
  assert.match(await desktop.locator('.anatomy-ui__labels').textContent(), /No point set/);
  assert.deepEqual(await desktop.evaluate(() => window.fixture.proofs), ['split', 'lens']);
  assert.ok(await radio(desktop, 'Study').isDisabled());
  assert.ok(await desktop.getByRole('checkbox', { name: 'Skull' }).isDisabled());
  assert.ok(await button(desktop, 'Reset visual fit').isDisabled());
  assert.ok(await desktop.locator('option[value=fingertip]').isDisabled());
  const cdp = await desktop.context().newCDPSession(desktop);
  const { nodes } = await cdp.send('Accessibility.getFullAXTree');
  for (const [role, name] of [['slider', 'Opacity'], ['combobox', 'Reveal mode'], ['status', ''], ['radio', 'Study']]) {
    assert.ok(nodes.some(node => !node.ignored && node.role?.value === role && (node.name?.value ?? '') === name), `${role}: ${name}`);
  }
  assert.deepEqual(await desktop.evaluate(() => {
    const ids = [...document.querySelectorAll('[id]')].map(node => node.id);
    return [...document.querySelectorAll('[for], [aria-describedby]')].flatMap(node =>
      [node.htmlFor, node.getAttribute('aria-describedby')].filter(Boolean).flatMap(value =>
        value.split(/\s+/).filter(id => ids.filter(candidate => candidate === id).length !== 1)));
  }), []);
  await button(desktop, 'Disable anatomy controls').press('Enter');
  assert.equal(await desktop.locator(':focus').textContent(), 'Enable anatomy controls');
  assert.equal(await desktop.locator('canvas').isVisible(), false);
  await desktop.evaluate(() => window.fixture.destroy());
  assert.equal(await desktop.locator('.anatomy-ui').count(), 0);
  await finish(desktop);
  console.log('PASS desktop keyboard/focus/AX: measured X-ray alpha 64→128, split 0→255, manual 255→0; teardown');

  for (const viewport of [{ width: 360, height: 780 }, { width: 780, height: 360 }]) {
    const mobile = await open('ready', { viewport, hasTouch: true, isMobile: true });
    await button(mobile, 'Enable anatomy controls').tap();
    await mobile.locator('label').filter({ has: radio(mobile, 'Anatomy') }).tap();
    assert.equal(await radio(mobile, 'Anatomy').isChecked(), true);
    assert.equal(await details(mobile), false);
    await disclosure(mobile).tap();
    const opacity = slide(mobile, 'Opacity');
    const box = await opacity.boundingBox();
    assert.ok(box.height >= 44);
    await opacity.tap({ position: { x: box.width - 8, y: box.height / 2 } });
    assert.ok((await pixel(mobile)).alpha > 100, 'native tap must change the material, not just the input');
    assert.ok(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await finish(mobile);
    console.log('PASS emulated touch', viewport, 'collapsed disclosure, tap affects WebGL, no horizontal overflow');
  }

  const fallback = await open('fallback');
  await button(fallback, 'Enable anatomy controls').press('Enter');
  await radio(fallback, 'Motion').press('ArrowRight');
  await disclosure(fallback).press('Enter');
  await select(fallback, 'Reveal mode').press('End');
  assert.deepEqual(await pixel(fallback), { alpha: 128, opacity: .5, mask: null });
  assert.match(await fallback.locator('.anatomy-ui__labels').textContent(), /Applied Solid.*fallback \(shader unsupported\)/);
  await finish(fallback);
  console.log('PASS unsupported shader: actual solid pixel and explicit fallback label');

  const error = await open('unavailable');
  await button(error, 'Enable anatomy controls').press('Enter');
  await radio(error, 'Motion').press('ArrowRight');
  assert.match(await status(error), /unavailable/);
  assert.equal(await error.locator('canvas').isVisible(), false);
  await error.evaluate(() => { window.fixture.unavailable = false; });
  await button(error, 'Retry').press('Enter');
  assert.match(await status(error), /ready/);
  await disclosure(error).press('Enter');
  await error.evaluate(() => { window.fixture.failDraw = true; });
  await slide(error, 'Opacity').press('End');
  assert.match(await status(error), /Could not/);
  assert.equal(await error.locator(':focus').textContent(), 'Retry');
  assert.equal(await slide(error, 'Opacity').isDisabled(), true);
  assert.equal(await error.locator('.anatomy-ui__labels > span').count(), 0);
  assert.equal(await error.locator('canvas').isVisible(), false);
  await error.evaluate(() => { window.fixture.failDraw = false; });
  await button(error, 'Retry').press('Enter');
  assert.deepEqual(await pixel(error), { alpha: 64, opacity: .25, mask: null });
  assert.equal(await error.evaluate(() => window.fixture.loseContext()), true);
  await error.getByRole('status').filter({ hasText: 'Could not' }).waitFor();
  assert.equal(await error.locator('canvas').isVisible(), false);
  await error.evaluate(() => window.fixture.restoreContext());
  await error.waitForFunction(() => window.fixture.restored);
  assert.match(await status(error), /Could not/, 'restoration does not silently re-enable drawing');
  await button(error, 'Retry').press('Enter');
  assert.deepEqual(await pixel(error), { alpha: 64, opacity: .25, mask: null });
  assert.match(await status(error), /ready/);
  await finish(error);
  console.log('PASS unavailable context, injected draw error and WebGL loss/restoration: explicit Retry restores last accepted state');
  assert.deepEqual(errors, []);
  assert.deepEqual(offOrigin, []);
  console.log('PASS no console/page errors, off-origin requests, or media attempts');
} finally {
  await browser.close();
  server.close();
}
