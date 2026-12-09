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
const state = window.fixture = { requests: 0, painted: [], proofs: [], disposals: [0, 0, 0],
  unavailable: variant === 'unavailable', failDraw: false };
const getContext = canvas.getContext.bind(canvas);
canvas.getContext = (...args) => {
  state.requests++;
  const gl = state.unavailable ? null : getContext(...args);
  if (gl && variant === 'acquire-context' && !state.lossGL) loseContext(gl);
  return gl;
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
    const dispose = this.dispose.bind(this);
    this.dispose = () => {
      state.disposals[0]++;
      if (state.loseAt === 'dispose') loseContext(this.getContext());
      dispose();
    };
    if (variant === 'acquire-constructor' && !state.lossGL) loseContext(this.getContext());
    proved = new Set();
    render = this.render.bind(this);
    this.debug.onShaderError = () => { throw new Error('T19 shader compilation failed'); };
    this.render = (scene, camera) => {
      if (state.failDraw) throw new Error('Injected draw failure');
      render(scene, camera);
      const { material, geometry } = scene.children[0].children[0].children[0];
      material.addEventListener('dispose', () => { state.disposals[1]++; state.onMaterialDispose?.(); });
      geometry.addEventListener('dispose', () => { state.disposals[2]++; });
      state.painted.push({ alpha: alpha(), opacity: material.opacity, mask: material.uniforms?.uMask.value ?? null });
      if (state.loseAt === 'draw') loseContext();
    };
  }
}};
function shaderSupported({ mode }) {
  if (state.loseAt === 'proof') { loseContext(); return true; }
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
const mount = () => mountDevelopmentFixtureControls(host, { localPreview: variant !== 'off', canvas, three, viewport, shaderSupported });
let binding = mount();
state.remount = () => {
  const next = mount();
  if (next) binding = next;
  return next !== null;
};
state.destroy = () => binding?.destroy();
state.isLost = () => (state.lossGL ?? renderer.getContext()).isContextLost();
state.sameContext = () => renderer.getContext() === state.lossGL;
state.loseContext = loseContext;
function loseContext(gl = renderer.getContext()) {
  state.loseAt = null;
  state.lossGL = gl;
  state.lossEvent = null;
  state.restored = false;
  const extension = gl.getExtension('WEBGL_lose_context');
  if (!extension) return false;
  canvas.addEventListener('webglcontextlost', event => { state.lossEvent = event; }, { once: true });
  canvas.addEventListener('webglcontextrestored', () => { state.restored = true; }, { once: true });
  state.restoreContext = () => extension.restoreContext();
  extension.loseContext();
  return true;
}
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

  const regressions = [];
  async function regression(name, variant, check) {
    const page = await open(variant);
    try {
      await button(page, 'Enable anatomy controls').press('Enter');
      await radio(page, 'Motion').press('ArrowRight');
      await disclosure(page).press('Enter');
      await check(page);
    } catch (error) {
      console.error(`FAIL ${name}: ${error.message}`);
      regressions.push(error);
    } finally {
      await finish(page);
    }
  }

  await regression('actual fallback status', 'fallback', async page => {
    const reveal = select(page, 'Reveal mode');
    await page.evaluate(() => {
      const live = document.querySelector('[role=status]');
      window.fixture.statusWrites = 0;
      new MutationObserver(records => { window.fixture.statusWrites += records.length; })
        .observe(live, { childList: true, subtree: true, characterData: true });
      document.addEventListener('change', event => { window.fixture.trustedEdit = event.isTrusted; });
    });
    await reveal.press('End');
    assert.equal(await page.evaluate(() => window.fixture.trustedEdit), true);
    assert.deepEqual(await pixel(page), { alpha: 128, opacity: .5, mask: null });
    assert.match(await page.locator('.anatomy-ui__labels').textContent(), /Applied Solid.*fallback \(shader unsupported\)/);
    assert.match(await status(page), /split.*solid/i);
    assert.equal(await reveal.evaluate(node => document.activeElement === node), true);
    const session = await page.context().newCDPSession(page);
    const { nodes } = await session.send('Accessibility.getFullAXTree');
    const live = nodes.find(node => !node.ignored && node.role?.value === 'status');
    const text = nodes.find(node => node.parentId === live?.nodeId && node.role?.value === 'StaticText');
    assert.match(text?.name?.value ?? '', /split.*solid/i);
    assert.ok(live.properties.some(property => property.name === 'live' && property.value.value === 'polite'));
    const writes = await page.evaluate(() => window.fixture.statusWrites);
    assert.ok(writes > 0);
    await slide(page, 'Split position').press('End');
    await slide(page, 'Opacity').press('End');
    assert.equal(await page.evaluate(() => window.fixture.statusWrites), writes);
    const lens = select(page, 'Lens mode');
    await lens.press('ArrowDown');
    assert.match(await lens.evaluate(node => document.getElementById(node.getAttribute('aria-describedby')).textContent), /Fingertip tracking/);
    assert.doesNotMatch(await status(page), /solid/i);
    const point = slide(page, 'Manual lens horizontal');
    await point.press('End');
    assert.equal(await point.evaluate(node => document.activeElement === node), true);
    assert.match(await status(page), /manual lens.*solid/i);
    assert.equal((await pixel(page)).mask, null);
    await button(page, 'Clear manual lens').press('Enter');
    assert.doesNotMatch(await status(page), /solid/i);
    await lens.press('Home');
    assert.match(await status(page), /split.*solid/i);
    await page.evaluate(() => { window.fixture.failDraw = true; });
    await slide(page, 'Opacity').press('Home');
    assert.match(await status(page), /Could not/);
    assert.doesNotMatch(await status(page), /solid/i);
    await button(page, 'Disable anatomy controls').press('Enter');
    assert.doesNotMatch(await page.locator('[role=status]').textContent(), /solid/i);
    console.log('PASS trusted unsupported-shader edits: Solid pixel, polite AX fallback status, stable focus and no slider-cadence status mutations');
  });

  for (const order of ['draw', 'proof']) {
    await regression(order + '-time pre-notification loss', 'ready', async page => {
      const edited = order === 'draw' ? slide(page, 'Opacity') : select(page, 'Reveal mode');
      assert.equal((await pixel(page)).alpha, 64);
      await edited.evaluate((node, order) => {
        const fixture = window.fixture;
        fixture.loseAt = order;
        node.addEventListener('change', event => {
          fixture.sameStack = {
            trusted: event.isTrusted, lost: fixture.isLost(), notified: !!fixture.lossEvent,
            hidden: document.querySelector('canvas').hidden,
            status: document.querySelector('[role=status]').textContent,
            labels: document.querySelector('.anatomy-ui__labels').textContent,
            value: node.value, draws: fixture.painted.length, requests: fixture.requests,
          };
        }, { once: true });
      }, order);
      await edited.press('End');
      await page.waitForFunction(() => window.fixture.lossEvent);
      const observed = await page.evaluate(() => ({ ...window.fixture.sameStack,
        prevented: window.fixture.lossEvent.defaultPrevented, nativeLoss: window.fixture.lossEvent.isTrusted }));
      console.log(order + '-time loss', JSON.stringify(observed));
      assert.deepEqual(observed, { trusted: true, lost: true, notified: false, hidden: true,
        status: 'Could not load anatomy reference.', labels: '', value: order === 'draw' ? '0.5' : 'xray',
        draws: order === 'draw' ? 2 : 1, requests: 1, prevented: true, nativeLoss: true });
      assert.equal(await page.locator(':focus').textContent(), 'Retry');
      await button(page, 'Retry').press('Enter');
      await page.evaluate(() => window.fixture.restoreContext());
      await page.waitForFunction(() => window.fixture.restored);
      assert.match(await status(page), /Could not/);
      assert.equal(await page.locator('canvas').isVisible(), false);
      assert.deepEqual(await page.evaluate(() => [window.fixture.painted.length, window.fixture.requests]), [observed.draws, 1]);
      await button(page, 'Retry').press('Enter');
      assert.deepEqual(await pixel(page), { alpha: 64, opacity: .25, mask: null });
      assert.deepEqual(await page.evaluate(() => [window.fixture.painted.length, window.fixture.requests]), [observed.draws + 1, 1]);
      assert.match(await status(page), /ready/);
      console.log('PASS ' + order + '-time loss: canceled native event, no restore-time replay, explicit Retry alpha 64 on the same context');
    });
  }
  assert.equal(regressions.length, 0, 'T21 round 1 browser regressions');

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

  async function round2(name, variant, check) {
    const page = await open(variant);
    try {
      await button(page, 'Enable anatomy controls').press('Enter');
      if (!variant.startsWith('acquire-')) await radio(page, 'Motion').press('ArrowRight');
      await check(page);
      console.log('PASS round 2 ' + name);
    } catch (error) {
      console.error('FAIL round 2 ' + name + ': ' + error.message);
      regressions.push(error);
    } finally {
      await finish(page);
    }
  }
  const loss = page => page.evaluate(() => ({
    trusted: window.fixture.lossEvent.isTrusted, canceled: window.fixture.lossEvent.defaultPrevented,
  }));
  async function restore(page, draws, requests) {
    await page.evaluate(() => window.fixture.restoreContext());
    await page.waitForFunction(() => window.fixture.restored, null, { timeout: 5000 });
    assert.equal(await page.locator('canvas').isVisible(), false);
    assert.deepEqual(await page.evaluate(() => [window.fixture.painted.length, window.fixture.requests]), [draws, requests]);
  }

  for (const action of ['disable', 'motion', 'destroy']) for (const when of ['before', 'after']) {
    await round2(action + '-' + when, 'ready', async page => {
      await disclosure(page).press('Enter');
      await slide(page, 'Opacity').press('End');
      assert.equal((await pixel(page)).alpha, 128);
      if (when === 'after') {
        assert.equal(await page.evaluate(() => window.fixture.loseContext()), true);
        await page.waitForFunction(() => window.fixture.lossEvent);
      }
      if (action === 'destroy') {
        await page.evaluate(when => {
          const f = window.fixture;
          if (when === 'before') f.loseContext();
          f.retireStack = { trusted: null, lost: f.isLost(), notified: !!f.lossEvent };
          f.destroy();
          f.replacement = f.remount(); // New default-OFF panel must not be needed to cancel.
        }, when);
      } else {
        const control = action === 'motion' ? radio(page, 'Motion') : button(page, 'Disable anatomy controls');
        await control.evaluate((node, when) => node.addEventListener('click', event => {
          const f = window.fixture;
          if (when === 'before') f.loseContext();
          f.retireStack = { trusted: event.isTrusted, lost: f.isLost(), notified: !!f.lossEvent };
        }, { capture: true, once: true }), when);
        await control.click();
      }
      await page.waitForFunction(() => window.fixture.lossEvent);
      const retired = await page.evaluate(() => ({ ...window.fixture.retireStack,
        disposals: window.fixture.disposals, replacement: window.fixture.replacement ?? null }));
      const native = await loss(page);
      console.log(action + '-' + when, JSON.stringify({ ...retired, native }));
      assert.deepEqual(retired, { trusted: action === 'destroy' ? null : true, lost: true,
        notified: when === 'after', disposals: [1, 2, 2], replacement: action === 'destroy' ? true : null });
      assert.deepEqual(native, { trusted: true, canceled: true });
      assert.equal(await page.locator('canvas').isVisible(), false);
      assert.equal(await page.locator('.anatomy-ui__labels > span').count(), 0);
      assert.match(await page.locator('[role=status]').textContent(), /idle/);
      await restore(page, 2, 1);
      if (action !== 'motion') await button(page, 'Enable anatomy controls').press('Enter');
      await radio(page, 'Anatomy').click();
      assert.equal(await page.locator('canvas').isVisible(), true);
      const alpha = action === 'motion' ? 128 : 64;
      assert.equal((await pixel(page)).alpha, alpha);
      assert.equal(await page.evaluate(() => window.fixture.sameContext()), true);
      assert.deepEqual(await page.evaluate(() => [window.fixture.painted.length, window.fixture.requests]), [3, 2]);
      console.log('explicit re-entry alpha', alpha);
    });
  }

  for (const variant of ['acquire-context', 'acquire-constructor', 'dispose']) {
    await round2(variant + ' with immediate remount', variant, async page => {
      const disposing = variant === 'dispose';
      if (disposing) {
        assert.equal(await page.evaluate(() => {
          const f = window.fixture;
          f.loseAt = 'dispose';
          f.destroy();
          return f.remount();
        }), true);
      } else {
        const anatomy = radio(page, 'Anatomy');
        await anatomy.evaluate(node => node.addEventListener('change', event => {
          const f = window.fixture;
          f.rejected = { trusted: event.isTrusted, lost: f.isLost(), notified: !!f.lossEvent,
            hidden: document.querySelector('canvas').hidden };
          f.destroy();
          f.replacement = f.remount();
        }, { once: true }));
        await anatomy.click();
        assert.deepEqual(await page.evaluate(() => ({ ...window.fixture.rejected, replacement: window.fixture.replacement })),
          { trusted: true, lost: true, notified: false, hidden: true, replacement: true });
      }
      await page.waitForFunction(() => window.fixture.lossEvent);
      assert.deepEqual(await loss(page), { trusted: true, canceled: true });
      assert.deepEqual(await page.evaluate(() => window.fixture.disposals),
        disposing ? [1, 1, 1] : [variant === 'acquire-context' ? 0 : 1, 0, 0]);
      await restore(page, disposing ? 1 : 0, 1);
      await button(page, 'Enable anatomy controls').press('Enter');
      await radio(page, 'Motion').press('ArrowRight');
      assert.equal((await pixel(page)).alpha, 64);
    });
  }

  for (const hook of ['focus', 'material']) {
    await round2('native loss ' + hook + ' remount fence', 'ready', async page => {
      await disclosure(page).press('Enter');
      await slide(page, 'Opacity').focus();
      assert.equal(await page.evaluate(hook => {
        const f = window.fixture;
        const callback = () => {
          f.onMaterialDispose = undefined;
          f.destroy();
          f.remountInside = f.remount();
          f.geometryAtAttempt = f.disposals[2];
        };
        if (hook === 'material') f.onMaterialDispose = callback;
        else [...document.querySelectorAll('button')].find(node => node.textContent === 'Retry')
          .addEventListener('focus', callback, { once: true });
        return f.loseContext();
      }, hook), true);
      await page.waitForFunction(() => window.fixture.lossEvent);
      const snapshot = await page.evaluate(() => ({ remountInside: window.fixture.remountInside,
        geometryAtAttempt: window.fixture.geometryAtAttempt, disposals: window.fixture.disposals }));
      console.log(hook + ' cleanup', JSON.stringify(snapshot));
      assert.deepEqual(await loss(page), { trusted: true, canceled: true });
      assert.deepEqual(snapshot, { remountInside: false, geometryAtAttempt: 0, disposals: [1, 1, 1] });
      assert.equal(await page.locator('.anatomy-ui').count(), 0);
      assert.equal(await page.evaluate(() => window.fixture.remount()), true);
      await restore(page, 1, 1);
      await button(page, 'Enable anatomy controls').press('Enter');
      await radio(page, 'Motion').press('ArrowRight');
      assert.equal((await pixel(page)).alpha, 64);
    });
  }
  assert.equal(regressions.length, 0, 'T21 round 2 browser regressions');

  async function fixtureContextListeners(page) {
    const cdp = await page.context().newCDPSession(page);
    const sources = new Map();
    cdp.on('Debugger.scriptParsed', event => sources.set(event.scriptId, event.url));
    try {
      await cdp.send('Debugger.enable');
      const { result } = await cdp.send('Runtime.evaluate', { expression: 'document.querySelector("canvas")' });
      const { listeners } = await cdp.send('DOMDebugger.getEventListeners', { objectId: result.objectId });
      return listeners.filter(listener => /^webglcontext/.test(listener.type) &&
        sources.get(listener.scriptId)?.endsWith('/anatomy/dev-fixture-controls.mjs')).map(listener => listener.type);
    } finally { await cdp.detach(); }
  }

  async function nativeDispatchCase(kind, ordering, capture) {
    const name = kind + ' ' + ordering + (capture ? ' capture' : '');
    const page = await open('ready');
    try {
      const enter = async () => {
        await button(page, 'Enable anatomy controls').press('Enter');
        await radio(page, 'Anatomy').click();
      };
      await page.evaluate(() => {
        const f = window.fixture;
        f.nativeEvents = [];
        const canvas = document.querySelector('canvas');
        for (const type of ['webglcontextlost', 'webglcontextrestored']) {
          canvas.addEventListener(type, event => { if (event.isTrusted) f.nativeEvents.push(event); });
        }
      });
      const install = () => page.evaluate(({ kind, capture }) => {
        const f = window.fixture;
        document.querySelector('canvas').addEventListener(kind === 'loss' ? 'webglcontextlost' : 'webglcontextrestored', event => {
          f.hostOrder = { trusted: event.isTrusted, lostAtEntry: f.isLost(), canceledAtEntry: event.defaultPrevented };
          if (kind === 'repeat') f.hostOrder.reloss = f.loseContext() && f.isLost();
          f.destroy();
          f.hostOrder.remounted = f.remount();
        }, { capture, once: true });
      }, { kind, capture });
      if (ordering === 'earlier') await install();
      await enter();
      if (ordering === 'later') await install();
      assert.equal(await page.evaluate(() => window.fixture.loseContext()), true);
      await page.waitForFunction(() => window.fixture.nativeEvents.length === 1);
      if (kind === 'repeat') {
        assert.deepEqual(await loss(page), { trusted: true, canceled: true });
        await page.evaluate(() => window.fixture.restoreContext());
        await page.waitForFunction(() => window.fixture.nativeEvents.length === 3);
      }
      const observed = await page.evaluate(() => {
        const f = window.fixture;
        return { events: f.nativeEvents.map(event => [event.type, event.defaultPrevented]),
          host: f.hostOrder, counts: [f.requests, f.painted.length], disposals: f.disposals,
          hidden: document.querySelector('canvas').hidden };
      });
      const listeners = await fixtureContextListeners(page);
      console.log('round 3 ' + name, JSON.stringify({ ...observed, listeners }));
      assert.deepEqual(observed.host, kind === 'repeat'
        ? { trusted: true, lostAtEntry: false, canceledAtEntry: false, reloss: true, remounted: true }
        : { trusted: true, lostAtEntry: true, canceledAtEntry: ordering === 'later', remounted: true });
      assert.deepEqual(observed.counts, [1, 1], 'the host callback must not paint or acquire');
      assert.deepEqual(observed.disposals, [1, 1, 1]);
      assert.equal(observed.hidden, true);
      const lost = ['webglcontextlost', true];
      const restored = ['webglcontextrestored', false];
      assert.deepEqual(observed.events, kind === 'repeat' ? [lost, restored, lost] : [lost]);
      assert.deepEqual(listeners, [], 'no cancellation or writer listener remains after dispatch in the inactive replacement');
      await page.evaluate(() => window.fixture.restoreContext());
      // A shared restored flag can still reflect the first restoration in a repeat case.
      await page.waitForFunction(count => window.fixture.nativeEvents.length === count,
        kind === 'repeat' ? 4 : 2, { timeout: 5000 });
      assert.deepEqual(await page.evaluate(() => {
        const f = window.fixture;
        return [f.nativeEvents.at(-1).type, f.isLost(), f.requests, f.painted.length];
      }), ['webglcontextrestored', false, 1, 1]);
      assert.equal(await page.locator('canvas').isVisible(), false);
      await enter();
      assert.deepEqual(await pixel(page), { alpha: 64, opacity: .25, mask: null });
      assert.equal(await page.evaluate(() => window.fixture.sameContext()), true);
      assert.deepEqual(await page.evaluate(() => [window.fixture.requests, window.fixture.painted.length]), [2, 2]);
      console.log('PASS round 3 ' + name + ': canceled native loss, same context after explicit re-entry');
    } catch (error) {
      console.error('FAIL round 3 ' + name + ': ' + error.message);
      regressions.push(error);
    } finally { await finish(page); }
  }

  for (const kind of ['loss', 'repeat']) {
    await nativeDispatchCase(kind, 'earlier', false);
    await nativeDispatchCase(kind, 'earlier', true);
    await nativeDispatchCase(kind, 'later', false);
  }
  assert.equal(regressions.length, 0, 'T21 round 3 browser regressions');
  assert.deepEqual(errors, []);
  assert.deepEqual(offOrigin, []);
  console.log('PASS no console/page errors, off-origin requests, or media attempts');
} finally {
  await browser.close();
  server.close();
}
