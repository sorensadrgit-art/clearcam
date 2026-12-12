import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [pw, three, executable] = process.argv.slice(2);
for (const [path, version] of [[resolve(dirname(pw), 'package.json'), '1.65.1'],
  [resolve(dirname(three), '../package.json'), '0.160.1']]) {
  assert.equal(JSON.parse(await readFile(path, 'utf8')).version, version);
}
const { chromium } = await import(pathToFileURL(pw));
const origin = 'https://t21-qualified-fixture.invalid';
const modules = new Map([
  ['/three.mjs', three], ['/fixture.mjs', new URL('./fixture.mjs', import.meta.url)],
  ...['anatomy-ui', 'labels', 'dev-qualified-controls', 'asset-loader', 'projection', 'qualified-binding',
    'qualified-live-scene', 'qualified-resources', 'renderer', 'dev-qualified-reveal', 'reveal-material',
    'dev-qualified-fingertip-lens', 'dev-hand-pose-lease', 'fingertip-lens', 'observation', 'pose-input-broker',
    'subject-association', 'qualified-placement', 'calibration', 'head-rig', 'hand-rig'].map(name =>
    [`/anatomy/${name}.mjs`, new URL(`../../../apps/kinelab-motion/src/anatomy/${name}.mjs`, import.meta.url)]),
  ['/biomechanics/landmark-indices.mjs', new URL('../../../apps/kinelab-motion/src/biomechanics/landmark-indices.mjs', import.meta.url)],
  ['/ui.css', new URL('../../../apps/kinelab-motion/src/anatomy/anatomy-ui.css', import.meta.url)],
]);
const html = '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="data:,"><link rel="stylesheet" href="/ui.css"><title>Qualified synthetic controls</title><main data-anatomy-qualified-controls><canvas width="128" height="128"></canvas></main>';
const headings = { solid: [230,230,230,255], blue: [112,214,255,255], clear: [0,0,0,0], red: [255,0,0,255], green: [0,255,0,255] };
const loaded = {}, errors = [], unknown = [], consoleErrors = [], results = [];
const splitStates = [], retiredChoices = [];
const splitDescription = slider => slider.evaluate(control => {
  const id = control.getAttribute('aria-describedby');
  const note = id ? control.ownerDocument.getElementById(id) : null;
  return { disabled: control.disabled, linked: id !== null, note: note?.textContent ?? null,
    visible: !!note?.checkVisibility() };
});
const browser = await chromium.launch({ executablePath: resolve(executable),
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-background-networking'] });

async function setup(kind, { enabled = true, narrow = false, width = 900, height = 800, ...options } = {}) {
  const context = await browser.newContext({ offline: true, serviceWorkers: 'block', reducedMotion: 'reduce',
    viewport: { width, height }, hasTouch: narrow, isMobile: narrow });
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin === origin && !url.search && route.request().method() === 'GET') {
      if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: html, headers: {
        'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src data:",
        'permissions-policy': 'camera=(), microphone=()' } });
      const path = modules.get(url.pathname);
      if (path) {
        try {
          const bytes = await readFile(path);
          loaded[url.pathname] = createHash('sha256').update(bytes).digest('hex');
          return route.fulfill({ contentType: url.pathname.endsWith('.css') ? 'text/css' : 'text/javascript', body: bytes });
        } catch (error) {
          if (error.code === 'ENOENT' && url.pathname === '/anatomy/dev-qualified-controls.mjs') {
            return route.fulfill({ status: 404, body: 'T21 adapter not present' });
          }
          throw error;
        }
      }
    }
    unknown.push(url.href);
    await route.abort();
  });
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', msg => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
  await page.goto(origin);
  await page.evaluate(async ([kind, enabled, options]) => {
    window.fx = await (await import('/fixture.mjs')).install(kind, enabled, options);
  }, [kind, enabled, options]);
  const enable = page.getByRole('button', { name: 'Enable anatomy controls' });
  const anatomy = page.getByRole('radio', { name: 'Anatomy', exact: true });
  const motion = page.getByRole('radio', { name: 'Motion', exact: true });
  const status = page.getByRole('status');
  const read = (x, y) => page.evaluate(([x,y]) => fx.pixel(x,y), [x,y]);
  const call = (method, input) => page.evaluate(([method, input]) => fx[method](input), [method, input]);
  const trace = () => page.evaluate(() => fx.trace);
  const wait = text => status.getByText(text).waitFor({ timeout: 2500 });
  const start = async () => {
    assert.equal(await enable.count(), 1, 'explicit qualified opt-in must expose a native Enable button');
    const attempts = (await trace()).attempts;
    await enable.click();
    assert.equal((await trace()).attempts, attempts, 'Motion does not open the scene');
    await motion.focus();
    await page.keyboard.press('ArrowRight');
    assert.equal(await anatomy.isChecked(), true, 'native arrow selects Anatomy');
  };
  return { context, page, call, trace, read, enable, anatomy, motion, status, start, wait };
}

try {
  const off = await setup('reveal', { enabled:false });
  assert.equal(await off.page.locator('.anatomy-ui').count(), 0);
  assert.equal(await off.page.locator('canvas').getAttribute('hidden'), null);
  assert.deepEqual(await off.trace(), { attempts: 0, contexts: 0, renders: 0, liveRenderers: 0, maxRenderers: 0,
    reads: 0, disposals: 0, broker: [], raf: 0, listeners: 0 });
  await off.context.close();

  const p = await setup('placement');
  const { page } = p;
  await page.keyboard.press('Tab');
  assert.equal(await p.enable.count(), 1, 'explicit qualified opt-in must expose a native Enable button');
  assert.equal(await p.enable.evaluate(e => e === document.activeElement && e.matches(':focus-visible') &&
    getComputedStyle(e).outlineStyle === 'solid'), true);
  assert.equal(await page.getByRole('radio', { name: 'Study' }).count(), 0);
  assert.equal(await p.call('mount'), null, 'same host/canvas cannot mount twice');
  await p.start();
  await p.wait(/waiting/i);
  assert.equal(await p.call('tick'), true);
  assert.deepEqual(await p.read(32,64), headings.red);
  assert.deepEqual(await p.read(64,64), headings.green);
  assert.equal(await page.getByRole('radio', { name: 'Study' }).isDisabled(), true);
  assert.equal(await page.getByRole('slider', { name: 'Opacity' }).isDisabled(), true);
  assert.equal(await page.getByRole('checkbox', { name: 'Brain' }).isDisabled(), true);
  const labels = page.locator('.anatomy-ui__labels');
  assert.equal(await labels.locator('img').count(), 0);
  assert.equal(await labels.locator('span').first().textContent(), '<img src=x onerror=alert(1)>');
  assert.equal(await labels.evaluate(e => getComputedStyle(e).pointerEvents), 'none');
  assert.equal(await page.getByText(/local only.*educational/i).isVisible(), true);
  assert.equal(await p.status.getAttribute('aria-live'), 'polite');
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('[for], [aria-describedby]')].flatMap(e =>
    (e.htmlFor || e.getAttribute('aria-describedby')).split(/\s+/).filter(id => document.querySelectorAll(`#${CSS.escape(id)}`).length !== 1))), []);
  assert.equal(await p.call('setFitted'), true);
  assert.equal(await p.call('tick'), true);
  assert.deepEqual(await p.read(32,64), headings.clear);
  assert.deepEqual(await p.read(53,64), headings.red);
  await page.getByRole('button', { name: 'Reset visual fit' }).press('Enter');
  assert.equal(await p.call('fitTicketCurrent'), false);
  assert.equal(await p.call('tick'), true);
  assert.deepEqual(await p.read(32,64), headings.red);
  await page.getByRole('checkbox', { name: 'Skull' }).press('Space');
  await p.wait(/not shown/i);
  assert.equal(await page.locator('canvas').isHidden(), true);
  assert.equal(await p.call('tick'), true);
  assert.deepEqual(await p.read(32,64), headings.clear);
  assert.deepEqual(await p.read(64,64), headings.green);
  assert.equal(await p.call('tick', { stale: true }), false);
  assert.equal(await labels.isHidden(), true);
  assert.equal(await page.locator('canvas').isHidden(), true);
  await p.anatomy.focus();
  await page.keyboard.press('ArrowLeft');
  assert.equal(await p.motion.isChecked(), true);
  assert.equal(await p.call('tick'), false);
  assert.equal((await p.trace()).listeners, 0);
  await page.getByRole('button', { name:'Disable anatomy controls' }).press('Enter');
  assert.equal(await p.enable.evaluate(e => e === document.activeElement), true);
  assert.equal((await p.trace()).raf, 0);
  results.push({ placement: await p.trace() });
  await p.context.close();

  for (const [width, height] of [[360,640], [640,360]]) {
    const r = await setup('reveal', { narrow: true, width, height });
    await r.start(); await r.wait(/waiting/i);
    assert.equal(await r.call('tick'), true);
    const details = r.page.locator('details');
    assert.equal(await details.evaluate(e => e.open), false);
    assert.equal(await r.page.evaluate(() => document.documentElement.scrollWidth === innerWidth && matchMedia('(prefers-reduced-motion: reduce)').matches), true);
    await r.page.locator('summary').tap();
    assert.equal(await details.evaluate(e => e.open), true);
    const menu = r.page.getByLabel('Reveal mode', { exact: true });
    const split = r.page.getByRole('slider', { name: 'Split position' });
    const unselected = await splitDescription(split);
    await menu.press('End');
    assert.equal(await menu.inputValue(), 'split');
    assert.equal(await r.call('tick'), true);
    assert.deepEqual(await r.page.evaluate(() => [fx.presentation().mode, fx.presentation().mask.fraction]), ['split', .5]);
    const halves = [await r.read(29,64), await r.read(99,64)];
    assert.deepEqual(halves.map(x => x[3]).sort((a,b) => a-b), [0,128], 'split changes the actual drawing buffer');
    const usable = await splitDescription(split);
    assert.equal(await split.evaluate(input => input.parentElement.querySelector('.anatomy-ui__note').hidden), true);
    await split.press('End');
    assert.equal(await r.call('tick'), true);
    assert.deepEqual(await r.page.evaluate(() => [fx.presentation().mode, fx.presentation().mask.fraction]), ['split', 1]);
    assert.deepEqual([await r.read(29,64), await r.read(99,64)].map(x => x[3]), [128,128]);
    await menu.press('ArrowUp');
    const opacity = r.page.getByRole('slider', { name: 'Opacity' });
    await opacity.press('End');
    assert.equal(await r.call('tick'), true);
    assert.deepEqual(await r.read(64,64), headings.solid);
    await opacity.press('ArrowLeft');
    assert.equal(await r.call('tick'), true);
    assert.equal((await r.read(64,64))[3], 252);
    const lens = r.page.getByLabel('Lens mode', { exact: true });
    assert.equal(await lens.locator('option[value=fingertip]').isDisabled(), true);
    await lens.press('ArrowDown');
    splitStates.push({ unselected, usable, lens: await splitDescription(split) });
    const x = r.page.getByRole('slider', { name: 'Manual lens horizontal' });
    await x.press('ArrowRight');
    assert.equal(await r.call('tick'), true);
    assert.equal(await r.page.evaluate(() => fx.presentation().mode), 'lens');
    assert.ok((await r.read(65,64))[3] > 200);
    assert.deepEqual(await r.read(20,64), headings.clear);
    await x.scrollIntoViewIfNeeded();
    const box = await x.boundingBox();
    await r.page.touchscreen.tap(box.x + box.width * .24, box.y + box.height / 2);
    assert.equal(await r.call('tick'), true);
    assert.ok((await r.read(31,64))[3] > 200);
    assert.deepEqual(await r.read(65,64), headings.clear);
    await r.page.getByRole('button', { name: 'Clear manual lens' }).press('Enter');
    assert.equal(await r.call('tick'), true);
    assert.equal(await r.page.evaluate(() => fx.presentation().mode), 'solid');
    const tr = await r.trace();
    assert.equal(tr.raf, 0);
    assert.equal(tr.maxRenderers, 1);
    results.push({ viewport: [width,height], reveal:tr });
    await r.context.close();
  }

  const f = await setup('fingertip');
  await f.start(); await f.wait(/waiting/i);
  assert.equal(await f.call('tick'), false);
  assert.equal(await f.call('observe', 1), false, 'admission does not activate fingertip');
  assert.equal(await f.page.getByLabel('Reveal mode').isDisabled(), true);
  const lens = f.page.getByLabel('Lens mode');
  await lens.press('ArrowDown');
  await f.page.getByRole('slider', { name:'Manual lens horizontal' }).press('ArrowRight');
  assert.equal(await f.call('tick'), true);
  assert.ok((await f.read(65,64))[3] > 100);
  await lens.press('ArrowDown');
  assert.equal(await f.call('tick'), true);
  const maskPixels = async () => [(await f.read(65,64))[3], (await f.read(32,64))[3]];
  assert.deepEqual(await maskPixels(), [128,0], 'manual fallback before any B1 work');
  for (const [mode, key] of [['manual', 'ArrowUp'], ['off', 'Home']]) {
    await f.call('queueObservation', 1);
    await lens.press(key);
    assert.equal(await lens.inputValue(), mode);
    const whileAway = await f.call('deliverQueued');
    await lens.press('End');
    assert.equal(await lens.inputValue(), 'fingertip');
    // Nothing ticks between exit, re-selection, and arrival of the old callback.
    const draws = (await f.trace()).renders;
    const admitted = await f.call('deliverQueued');
    const { renders, broker } = await f.trace();
    assert.equal(await f.call('tick'), true);
    retiredChoices.push({ mode, whileAway, admitted, drew: draws !== renders, broker, alpha: await maskPixels() });
  }
  const fresh = await f.call('observe', 1);
  assert.equal(fresh, true, 'fresh authority can use the same stamp rejected with an old ticket');
  assert.equal(await f.call('tick'), true);
  assert.deepEqual(await maskPixels(), [0,128], 'fresh evidence moves the real mask');
  assert.equal(await f.call('holdObservation', 2), true, 'actual T20 dispatch reaches held synthetic tracker');
  await lens.press('ArrowUp');
  await lens.press('End');
  const drawsBeforeSettle = (await f.trace()).renders;
  assert.equal(await f.call('settleObservation'), false, 'retired in-flight tracker settlement is ignored');
  assert.equal((await f.trace()).renders, drawsBeforeSettle);
  assert.equal(await f.call('tick', { frameId: 2, nowMs: 102 }), true);
  assert.deepEqual(await maskPixels(), [128,0], 'exit clears the owner even without an intervening tick');
  assert.equal(await f.call('observe', 3), true);
  assert.equal(await f.call('tick', { frameId: 3, nowMs: 103 }), true);
  assert.deepEqual(await maskPixels(), [0,128]);
  assert.equal(await f.call('tick', { frameId: 3, stale: true }), true);
  assert.deepEqual(await maskPixels(), [128,0]);
  const beforeAbort = await f.trace();
  assert.equal(await f.call('abortDuringObserve', 4), false, 'abort during graphics preparation cannot enter B1');
  assert.deepEqual((await f.trace()).broker, beforeAbort.broker);
  assert.equal((await f.trace()).listeners, 0);
  results.push({ fingertip: await f.trace() });
  await f.context.close();

  const e = await setup('reveal', { fail:true });
  await e.start(); await e.wait(/could not/i);
  const retry = e.page.getByRole('button', { name: 'Retry' });
  await retry.press('Enter');
  await e.wait(/waiting/i);
  assert.equal(await e.call('tick'), true);
  await e.call('checkpoint');
  await e.page.getByRole('slider', { name:'Opacity' }).focus();
  await e.call('loss');
  await e.wait(/context lost/i);
  assert.equal(await retry.evaluate(node => node === document.activeElement), true);
  assert.equal(await e.page.locator('canvas').isHidden(), true);
  assert.equal(await e.call('tick'), false);
  await e.call('restore');
  await e.wait(/Graphics context restored\./i);
  assert.equal(await e.call('tick'), false);
  await retry.press('Enter');
  assert.equal(await e.call('tick'), true);
  assert.equal((await e.trace()).attempts, 2);
  const resumed = await e.read(64,64);
  assert.equal(await e.call('tick', { old:true }), false, 'old graphics epoch may not write after restore');
  assert.deepEqual(await e.read(64,64), resumed, 'stale attempt leaves the successor pixel unchanged');
  await e.call('armAbort');
  assert.equal(await e.call('tick'), false);
  assert.equal(await e.page.locator('.anatomy-ui').count(), 0);
  assert.equal((await e.trace()).listeners, 0);
  assert.deepEqual(await e.page.evaluate(() => fx.receipt), [true]);
  results.push({ errorLossAbort: await e.trace() });
  await e.context.close();

  const l = await setup('reveal', { delay:true, noProof:true });
  await l.start();
  await l.page.waitForFunction(() => fx.acquired());
  await l.page.getByRole('button', { name:'Disable anatomy controls' }).press('Enter');
  assert.equal(await l.enable.evaluate(e => e === document.activeElement), true);
  await l.start();
  assert.equal((await l.trace()).attempts, 1, 'replacement must wait for late factory');
  await l.call('finish');
  await l.wait(/waiting/i);
  assert.equal(await l.call('tick'), true);
  assert.equal(await l.page.getByLabel('Reveal mode').locator('option[value=split]').isDisabled(), true);
  const noProof = await splitDescription(l.page.getByRole('slider', { name: 'Split position' }));
  assert.equal(await l.page.getByLabel('Lens mode').isDisabled(), true);
  assert.equal((await l.trace()).maxRenderers, 1);
  assert.deepEqual(await l.page.evaluate(() => fx.receipt), [true]);
  await l.call('checkpoint');
  await l.call('destroy');
  assert.equal((await l.trace()).listeners, 0);
  assert.equal(await l.call('remount'), true);
  await l.start(); await l.wait(/waiting/i);
  assert.equal(await l.call('tick'), true);
  assert.equal(await l.page.locator('canvas').isVisible(), true);
  const livePixel = await l.read(64,64);
  assert.equal(await l.call('tick', { old:true }), false);
  assert.deepEqual(await l.read(64,64), livePixel);
  assert.equal((await l.trace()).maxRenderers, 1);
  results.push({ lateReplacement: await l.trace() });
  await l.context.close();
  assert.deepEqual(unknown, []);
  assert.deepEqual(errors, []);
  assert.deepEqual(consoleErrors, []);
  console.log(JSON.stringify({ browser: browser.version(), node: process.version, results, loaded,
    retiredChoices, splitStates, noProof, unexpectedRequests: unknown, pageErrors: errors, consoleErrors }));
  const reason = note => ({ disabled: true, linked: true, note, visible: true });
  const failures = [];
  for (const [label, actual, expected] of [
    ['retired Fingertip selections cannot dispatch or move the mask', retiredChoices, ['manual', 'off'].map(mode =>
      ({ mode, whileAway: false, admitted: false, drew: false, broker: [], alpha: [128,0] }))],
    ['only new selections dispatch, including the real in-flight frame', results.find(row => row.fingertip).fingertip.broker, [1,2,3]],
    ['no-proof Split has a truthful linked description', noProof, reason('Split is unavailable on this qualified surface.')],
    ['Split descriptions distinguish an active lens, unselected Split, and usable Split', splitStates,
      Array.from({ length: 2 }, () => ({ unselected: reason('Choose Split to adjust the split position.'),
        usable: { disabled: false, linked: false, note: null, visible: false },
        lens: reason('Turn the lens Off before choosing or adjusting Split.') }))],
  ]) {
    try { assert.deepEqual(actual, expected, label); } catch (error) { failures.push(error); }
  }
  if (failures.length) throw new AggregateError(failures, failures.map(error => error.message.split('\n')[0]).join('; '));
} finally { await browser.close(); }
