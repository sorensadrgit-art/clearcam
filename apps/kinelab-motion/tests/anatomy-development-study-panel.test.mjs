import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { mountDevelopmentStudy } from '../src/anatomy/dev-study-panel.mjs';
import { createStudyReleaseInventory } from '../src/anatomy/study-release.mjs';
import { challengeStudyText, edgeStudyText, syntheticStudyManifest } from './fixtures/study-release-fixture.mjs';

// Narrow DOM fixture: no native focus traversal, layout, media, rendering, or AT claims.
class Element extends EventTarget {
  constructor(doc, localName) {
    super();
    this.ownerDocument = doc;
    this.localName = localName;
    this.children = [];
    this.attributes = new Map();
    this.hidden = this.disabled = this.checked = false;
    this.value = '';
    this.parentNode = null;
    this.text = '';
  }

  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  get isConnected() { return this.ownerDocument.body.contains(this); }
  contains(node) { return this === node || this.children.some((child) => child.contains(node)); }
  get textContent() { return this.text + this.children.map((node) => node.textContent).join(''); }
  set textContent(value) { this.replaceChildren(); this.text = String(value); }
  set innerHTML(_) { assert.fail('Study must not parse HTML'); }

  append(...nodes) {
    for (const node of nodes) {
      if (node.parentNode) node.remove();
      this.children.push(node);
      node.parentNode = this;
    }
  }

  replaceChildren(...nodes) {
    for (const child of [...this.children]) child.remove();
    this.text = '';
    this.append(...nodes);
  }

  remove() {
    if (!this.parentNode) return;
    const doc = this.ownerDocument;
    if (this.contains(doc.activeElement)) doc.activeElement = doc.body;
    this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1);
    this.parentNode = null;
  }

  focus() {
    if (this.isConnected && shown(this)) this.ownerDocument.activeElement = this;
  }

  setPointerCapture(id) { this.capturedPointer = id; }
  hasPointerCapture(id) { return this.capturedPointer === id; }
  releasePointerCapture(id) { if (this.hasPointerCapture(id)) this.capturedPointer = undefined; }
}

function shown(node) {
  for (let current = node; current; current = current.parentNode) {
    if (current.hidden) return false;
  }
  return true;
}

const all = (root) => [root, ...root.children.flatMap(all)];
const visible = (root, name) => all(root).filter((node) => node.localName === name && shown(node));
const button = (root, name) => visible(root, 'button').find((node) => node.textContent === name);
const status = (host) => all(host).filter((node) => node.getAttribute('role') === 'status').map((node) => node.textContent).join(' ');

function dispatch(target, type, fields = {}) {
  assert.ok(target, `missing target for ${type}`);
  const event = new Event(type, { cancelable: true });
  for (const [key, value] of Object.entries(fields)) Object.defineProperty(event, key, { value });
  target.dispatchEvent(event);
  return event;
}

const turn = () => new Promise((resolve) => setImmediate(resolve));
const deferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};

function fixture() {
  const doc = {
    svgAllocations: 0,
    createElement(name) { return new Element(this, name); },
    createElementNS(ns, name) {
      assert.equal(ns, 'http://www.w3.org/2000/svg');
      if (name === 'svg') this.svgAllocations += 1;
      return this.createElement(name);
    },
  };
  doc.body = doc.createElement('body');
  const trigger = doc.createElement('button');
  const host = doc.createElement('div');
  doc.body.append(trigger, host);
  trigger.focus();
  return { doc, trigger, host };
}

test('mount is inert; concurrent opens await a single Motion stop before allocating the Study scene', async () => {
  const { doc, host, trigger } = fixture();
  const gate = deferred();
  let stops = 0;
  let returns = 0;
  const panel = mountDevelopmentStudy({ host, stopLive: () => { stops += 1; return gate.promise; }, onReturn: () => { returns += 1; } });
  assert.equal(host.children.length, 0);
  assert.equal(stops, 0);
  const first = panel.open();
  const duplicate = panel.open();
  await turn();
  assert.equal(stops, 1);
  assert.equal(doc.svgAllocations, 0);
  assert.match(status(host), /stopping.*Motion/i);
  assert.equal(button(host, 'Start practical'), undefined);
  gate.resolve();
  assert.deepEqual(await Promise.all([first, duplicate]), [true, true]);
  assert.equal(host.children.length, 1);
  assert.equal(doc.svgAllocations, 1);
  assert.equal(doc.activeElement.localName, 'h2');
  assert.equal(await panel.open(), true);
  assert.equal(doc.svgAllocations, 1);
  assert.match(host.textContent, /licensed anatomical references.*unavailable/i);
  assert.match(host.textContent, /illustrative/i);
  dispatch(button(host, 'Return to Motion'), 'click');
  assert.equal(host.children.length, 0);
  assert.equal(returns, 1);
  assert.equal(stops, 1);
  assert.equal(doc.activeElement, trigger);
  panel.close();
  assert.equal(returns, 1);
});

test('closing during stop cancels that entry; reopening waits for a fresh stop and stale buttons cannot close it', async () => {
  const { doc, host } = fixture();
  const gates = [deferred(), deferred()];
  let calls = 0;
  let returns = 0;
  const panel = mountDevelopmentStudy({ host, stopLive: () => gates[calls++].promise, onReturn: () => { returns += 1; } });
  const abandoned = panel.open();
  await turn();
  const staleReturn = button(host, 'Return to Motion');
  dispatch(staleReturn, 'click');
  assert.equal(await abandoned, false);
  assert.equal(host.children.length, 0);
  const fresh = panel.open();
  await turn();
  assert.equal(calls, 1);
  gates[0].reject(new Error('abandoned raw stop failure'));
  await turn();
  assert.equal(calls, 2);
  assert.equal(doc.svgAllocations, 0);
  assert.doesNotMatch(status(host), /failure|unavailable/i);
  gates[1].resolve(true);
  assert.equal(await fresh, true);
  dispatch(staleReturn, 'click');
  assert.equal(host.children.length, 1);
  assert.equal(returns, 1);
  panel.dispose();
  assert.equal(host.children.length, 0);
  assert.equal(returns, 1);
  assert.equal(await panel.open(), false);
});

test('disposing during stop fences later completion without a return callback', async () => {
  const { doc, host } = fixture();
  const gate = deferred();
  const panel = mountDevelopmentStudy({ host, stopLive: () => gate.promise, onReturn: () => assert.fail('dispose is not a return') });
  const opening = panel.open();
  await turn();
  panel.dispose();
  gate.resolve(true);
  assert.equal(await opening, false);
  await turn();
  assert.equal(doc.svgAllocations, 0);
  assert.equal(host.children.length, 0);
});

test('an untrusted release value fails closed before any Study content can render', async (t) => {
  const { doc, host } = fixture();
  const panel = mountDevelopmentStudy({ host, stopLive() {}, releaseInventory: { activeId: null, entries: [] } });
  t.after(() => panel.dispose());
  assert.equal(await panel.open(), false);
  assert.match(status(host), /Study unavailable.*reference/i);
  assert.equal(doc.svgAllocations, 0);
  assert.equal(button(host, 'Start practical'), undefined);
  assert.ok(button(host, 'Return to Motion'));
});

test('a pinned synthetic release drives the actual atlas selection, geometry, and text-only stations', async (t) => {
  const { host } = fixture();
  const panel = mountDevelopmentStudy({ host, stopLive() {}, releaseInventory: createStudyReleaseInventory(syntheticStudyManifest()) });
  t.after(() => panel.dispose());
  assert.equal(await panel.open(), true);
  assert.match(host.textContent, /Invented solids atlas/);
  assert.match(host.textContent, /synthetic test.*not human anatomy/i);
  assert.doesNotMatch(host.textContent, /Crown junction|West gate/);
  assert.match(host.textContent, /Copper spindle → Indigo block → Paper marker/);
  assert.match(host.textContent, /The final station is text only\./);

  const [scene] = visible(host, 'svg');
  const search = visible(host, 'input').find(({ type }) => type === 'search');
  const [isolation] = visible(host, 'select');
  assert.equal(visible(scene, 'g').length, 2, 'render the two admitted solids, not seven demo stations');
  assert.equal(visible(scene, 'line').length, 1, 'do not draw across the text-only station');
  search.value = '  SKY PIVOT ';
  dispatch(search, 'input');
  const indigo = button(host, 'Indigo block');
  assert.equal(button(host, 'Copper spindle'), undefined);
  dispatch(indigo, 'click');
  assert.equal(indigo.getAttribute('aria-pressed'), 'true');
  assert.match(host.textContent, /Test bench description/);
  assert.match(host.textContent, /original geometry for tests only/i);
  const mark = () => visible(scene, 'circle')[0];
  assert.ok(Number(mark().getAttribute('cx')) > 280);
  assert.ok(Number(mark().getAttribute('cy')) < 210);

  isolation.value = 'layer:Connectors';
  dispatch(isolation, 'change');
  assert.equal(mark(), undefined);
  assert.equal(indigo.getAttribute('aria-pressed'), 'true', 'changing the visible layer must not reset selected ID');
  isolation.value = 'selection';
  dispatch(isolation, 'change');
  assert.equal(visible(scene, 'g').length, 1);
  assert.equal(mark().getAttribute('cx'), '280.00');
  const points = () => visible(scene, 'polygon').map((node) => node.getAttribute('points'));
  const before = points();
  assert.ok(before.length > 0);
  assert.equal(dispatch(scene, 'keydown', { key: 'ArrowRight' }).defaultPrevented, true);
  assert.notDeepEqual(points(), before);
  dispatch(scene, 'keydown', { key: 'Home' });
  assert.deepEqual(points(), before);

  search.value = 'paper cue';
  dispatch(search, 'input');
  dispatch(button(host, 'Paper marker'), 'click');
  assert.equal(visible(scene, 'g').length, 0);
  assert.match(status(host), /Paper marker.*text only/i);
  assert.match(host.textContent, /A text-only station not drawn in the scene\./);
});

test('off-origin admitted geometry fits on open and reset without overriding orbit, zoom, or layer isolation', async (t) => {
  const { host } = fixture();
  const manifest = syntheticStudyManifest(edgeStudyText());
  const [pin] = manifest.entries;
  pin.byteLength = pin.bytes.byteLength;
  pin.sha256 = createHash('sha256').update(pin.bytes).digest('hex');
  const panel = mountDevelopmentStudy({ host, stopLive() {}, releaseInventory: createStudyReleaseInventory(manifest) });
  t.after(() => panel.dispose());
  assert.equal(await panel.open(), true);
  const [scene] = visible(host, 'svg');
  const faces = () => visible(scene, 'polygon').map((node) => node.getAttribute('points'));
  const facePoints = () => faces().flatMap((face) => face.split(' ').map((point) => point.split(',').map(Number)));
  const fits = ([x, y]) => x > 1 && x < 559 && y > 1 && y < 419;
  const route = () => visible(scene, 'line').flatMap((line) => ['1', '2'].map((end) =>
    ['x', 'y'].map((axis) => Number(line.getAttribute(`${axis}${end}`)))));
  assert.equal(visible(scene, 'g').length, 2);
  assert.ok(facePoints().length > 0);
  assert.equal(route().length, 2);
  assert.ok([...facePoints(), ...route()].every(fits), 'both off-origin solids and their route must fit at home');
  const home = faces();

  dispatch(scene, 'keydown', { key: 'ArrowRight' });
  assert.notDeepEqual(faces(), home, 'orbit still changes projected facets');
  const beforeZoom = facePoints();
  const spreadX = (points) => Math.max(...points.map(([x]) => x)) - Math.min(...points.map(([x]) => x));
  for (let step = 0; step < 8; step += 1) dispatch(scene, 'keydown', { key: '+' });
  assert.ok(spreadX(facePoints()) > 2.9 * spreadX(beforeZoom), 'user zoom magnifies the fitted scene');
  assert.ok(facePoints().some((point) => !fits(point)), 'deliberate zoom is not silently fit again');
  dispatch(button(host, 'Reset view'), 'click');
  assert.deepEqual(faces(), home);

  const indigo = button(host, 'Indigo block');
  dispatch(indigo, 'click');
  const [isolation] = visible(host, 'select');
  isolation.value = 'layer:Connectors';
  dispatch(isolation, 'change');
  const isolated = faces();
  dispatch(scene, 'keydown', { key: 'ArrowLeft' });
  dispatch(scene, 'keydown', { key: 'Home' });
  assert.equal(isolation.value, 'layer:Connectors');
  assert.equal(indigo.getAttribute('aria-pressed'), 'true');
  assert.deepEqual(faces(), isolated, 'keyboard reset preserves the layer and restores the fitted view');
  assert.ok(isolated.every((face) => home.includes(face)), 'layer isolation preserves the atlas frame');
});

test('Home keeps the off-center asymmetric selected marker in bounds without moving the atlas facets', async (t) => {
  const { host } = fixture();
  const manifest = syntheticStudyManifest(challengeStudyText('asymmetric-atlas'));
  const [pin] = manifest.entries;
  pin.byteLength = pin.bytes.byteLength;
  pin.sha256 = createHash('sha256').update(pin.bytes).digest('hex');
  const panel = mountDevelopmentStudy({ host, stopLive() {}, releaseInventory: createStudyReleaseInventory(manifest) });
  t.after(() => panel.dispose());
  assert.equal(await panel.open(), true);
  const [scene] = visible(host, 'svg');
  const facets = () => visible(scene, 'polygon').map((node) => node.getAttribute('points'));
  const home = facets();
  assert.ok(home.length);
  const selection = button(host, 'Copper spindle');
  dispatch(selection, 'click');
  dispatch(scene, 'keydown', { key: 'ArrowRight' });
  assert.notDeepEqual(facets(), home);
  dispatch(scene, 'keydown', { key: 'Home' });
  assert.deepEqual(facets(), home);
  assert.equal(selection.getAttribute('aria-pressed'), 'true');
  assert.equal(visible(host, 'select')[0].value, 'all');
  const mark = all(scene).find((node) => node.getAttribute('class') === 'dev-study__mark');
  assert.ok(mark, 'the selection is still marked');
  const num = (key) => Number(mark.getAttribute(key));
  const [left, top, right, bottom] = mark.localName === 'circle'
    ? [num('cx') - num('r'), num('cy') - num('r'), num('cx') + num('r'), num('cy') + num('r')]
    : [num('x'), num('y'), num('x') + num('width'), num('y') + num('height')];
  assert.ok(left > 2 && top > 2 && right < 558 && bottom < 418,
    `selection outline clips at home: ${[left, top, right, bottom]}`);
  for (const points of home) {
    assert.ok(points.split(' ').every((pair) => {
      const [x, y] = pair.split(',').map(Number);
      return x > left && x < right && y > top && y < bottom;
    }), 'the marker encloses the unchanged facets');
  }
});

test('the admitted practical scores visual and text-only cues without leaking feedback or double counting', async (t) => {
  const { doc, host } = fixture();
  const panel = mountDevelopmentStudy({ host, stopLive() {}, releaseInventory: createStudyReleaseInventory(syntheticStudyManifest()) });
  t.after(() => panel.dispose());
  assert.equal(await panel.open(), true);
  dispatch(button(host, 'Start practical'), 'click');
  const cues = [];
  for (let n = 0; n < 2; n += 1) {
    const [form] = visible(host, 'form');
    const [fieldset] = visible(form, 'fieldset');
    const [legend] = visible(form, 'legend');
    assert.equal(button(host, 'Indigo block'), undefined, 'named atlas is hidden while answering');
    const describedBy = fieldset.getAttribute('aria-describedby');
    const cue = visible(form, 'p').find((node) => node.id === describedBy);
    const guess = {
      'Text cue: Which solid sits at the upper right of the invented bench?':
        { prompt: 'Which solid is marked?', label: 'Indigo block', answer: 'Indigo block', visual: true },
      'Text cue: Which station connects two points in the invented model?':
        { prompt: 'What links the invented bench?', label: 'Paper marker', answer: 'Copper spindle', visual: false },
    }[cue?.textContent];
    assert.ok(guess, `wrong practical cue: ${cue?.textContent}`);
    // This shim does not implement the container query that swaps prompts.
    assert.ok(legend.textContent.includes(guess.prompt));
    cues.push(cue.textContent);
    if (guess.visual) {
      const [scene] = visible(form, 'svg');
      assert.equal(scene.getAttribute('role'), 'img');
      assert.doesNotMatch(scene.getAttribute('aria-label'), /Indigo/);
      const [marker] = visible(scene, 'circle');
      assert.ok(Number(marker.getAttribute('cx')) > 280 && Number(marker.getAttribute('cy')) < 210);
      assert.equal(visible(scene, 'circle').length, 1);
      const [toggle] = visible(host, 'input').filter(({ type }) => type === 'checkbox');
      toggle.checked = true;
      dispatch(toggle, 'change');
      assert.equal(visible(form, 'svg').length, 0);
      assert.ok(visible(form, 'p').includes(cue));
    } else {
      assert.equal(visible(form, 'svg').length, 0);
    }
    const radio = visible(form, 'input').find((input) => input.parentNode.textContent === guess.label);
    assert.ok(radio);
    radio.checked = true;
    dispatch(radio, 'change');
    assert.doesNotMatch(form.textContent, /Correct answer:|Learning note:/);
    dispatch(form, 'submit');
    assert.match(doc.activeElement.textContent, new RegExp(`Correct answer: ${guess.answer}\\.`));
    if (!guess.visual) assert.match(doc.activeElement.textContent, /Not quite.*Learning note:.*no clinical interpretation/);
    dispatch(form, 'submit');
    dispatch(button(host, n === 0 ? 'Next question' : 'See results'), 'click');
  }
  assert.match(host.textContent, /1 of 2 correct\./);
  dispatch(button(host, 'Retry same questions'), 'click');
  const [retry] = visible(host, 'form');
  assert.ok(visible(retry, 'p').some((node) => node.textContent === cues[0]));
  assert.doesNotMatch(retry.textContent, /Correct answer:/);
});

test('closing during digest prevents a stale admitted release from painting a later entry', async (t) => {
  const { doc, host, trigger } = fixture();
  const subtle = globalThis.crypto.subtle;
  const actualDigest = subtle.digest.bind(subtle);
  const pending = deferred();
  let calls = 0;
  t.mock.method(subtle, 'digest', (algorithm, bytes) => (++calls === 1 ? pending.promise : Promise.resolve())
    .then(() => actualDigest(algorithm, bytes)));
  const panel = mountDevelopmentStudy({ host, stopLive() {}, releaseInventory: createStudyReleaseInventory(syntheticStudyManifest()) });
  t.after(() => panel.dispose());
  const old = panel.open();
  await turn();
  assert.equal(calls, 1);
  assert.equal(doc.svgAllocations, 0);
  dispatch(button(host, 'Return to Motion'), 'click');
  assert.equal(await old, false);
  assert.equal(doc.activeElement, trigger);
  assert.equal(await panel.open(), true);
  assert.equal(doc.svgAllocations, 1);
  pending.resolve();
  await turn();
  assert.equal(doc.svgAllocations, 1);
  assert.equal(host.children.length, 1);
});

test('a refused or rejected Motion stop leaves a readable recovery without a scene', async () => {
  for (const stopLive of [() => false, async () => { throw new Error('<sensitive>'); }]) {
    const { doc, host } = fixture();
    const panel = mountDevelopmentStudy({ host, stopLive, onReturn() {} });
    assert.equal(await panel.open(), false);
    assert.equal(doc.svgAllocations, 0);
    assert.match(status(host), /unavailable.*Motion did not stop/i);
    assert.doesNotMatch(host.textContent, /sensitive/);
    assert.ok(button(host, 'Return to Motion'));
    panel.dispose();
  }
});

test('real control handlers filter, select and repaint the scene, with shortcuts scoped to the view', async () => {
  const { host } = fixture();
  const panel = mountDevelopmentStudy({ host, stopLive() {}, onReturn() {} });
  assert.equal(await panel.open(), true);
  const [search] = visible(host, 'input').filter(({ type }) => type === 'search');
  const [opacity] = visible(host, 'input').filter(({ type }) => type === 'range');
  const [isolation] = visible(host, 'select');
  const [scene] = visible(host, 'svg');
  assert.ok(search && opacity && isolation && scene);
  search.focus();
  search.value = '  WEST SWITCH ';
  dispatch(search, 'input');
  assert.ok(button(host, 'West gate'));
  assert.equal(button(host, 'East gate'), undefined);
  assert.match(status(host), /1 structure/i);
  dispatch(button(host, 'West gate'), 'click');
  assert.equal(button(host, 'West gate').getAttribute('aria-pressed'), 'true');
  isolation.value = 'selection';
  dispatch(isolation, 'change');
  opacity.value = '35';
  dispatch(opacity, 'input');
  assert.equal(visible(scene, 'line').length, 0);
  assert.ok(visible(scene, 'g').some((node) => node.getAttribute('opacity') === '0.35'));
  assert.match(host.textContent, /35%/);
  const geometry = () => visible(scene, 'polygon').map((node) => node.getAttribute('points'));
  const initial = geometry();
  assert.equal(dispatch(search, 'keydown', { key: 'ArrowRight' }).defaultPrevented, false);
  assert.deepEqual(geometry(), initial);
  scene.focus();
  assert.equal(dispatch(scene, 'keydown', { key: 'ArrowRight' }).defaultPrevented, true);
  assert.notDeepEqual(geometry(), initial);
  dispatch(scene, 'keydown', { key: 'Home' });
  assert.deepEqual(geometry(), initial);
  dispatch(scene, 'pointerdown', { pointerId: 1, button: 0, clientX: 10, clientY: 10 });
  dispatch(scene, 'pointermove', { pointerId: 1, clientX: 55, clientY: 20 });
  dispatch(scene, 'pointerup', { pointerId: 1 });
  assert.notDeepEqual(geometry(), initial);
  dispatch(button(host, 'Reset view'), 'click');
  assert.deepEqual(geometry(), initial);
  dispatch(button(host, 'Zoom in'), 'click');
  assert.match(host.textContent, /Zoom 125%/);
  assert.notDeepEqual(geometry(), initial);
  dispatch(button(host, 'Zoom out'), 'click');
  assert.deepEqual(geometry(), initial);
  panel.dispose();
});

for (const input of ['keyboard', 'pointer']) {
  test(`${input}: isolating the offscreen East terminal at 300% fits its outline and facets`, async (t) => {
    const { host } = fixture();
    const panel = mountDevelopmentStudy({ host, stopLive() {} });
    t.after(() => panel.dispose());
    assert.equal(await panel.open(), true);
    const [scene] = visible(host, 'svg');
    const [isolation] = visible(host, 'select');
    const readout = () => visible(host, 'p').find((node) => node.className?.includes('dev-study__viewpoint')).textContent;
    if (input === 'keyboard') {
      scene.focus();
    } else {
      const initial = readout();
      dispatch(scene, 'pointerdown', { pointerId: 1, button: 0, clientX: 10, clientY: 10 });
      dispatch(scene, 'pointermove', { pointerId: 1, clientX: 34, clientY: 30 });
      dispatch(scene, 'pointerup', { pointerId: 1 });
      assert.notEqual(readout(), initial, 'pointer orbit changes the starting viewpoint');
    }
    for (let n = 0; n < 9; n += 1) {
      if (input === 'keyboard') assert.ok(dispatch(scene, 'keydown', { key: '+' }).defaultPrevented);
      else dispatch(button(host, 'Zoom in'), 'click');
    }
    const maxZoomReadout = readout();
    assert.match(maxZoomReadout, /Zoom 300%$/);
    const terminal = button(host, 'East terminal');
    dispatch(terminal, 'click');

    const [left, top, width, height] = scene.getAttribute('viewBox').split(' ').map(Number);
    const right = left + width;
    const bottom = top + height;
    const readMark = () => {
      const marks = visible(scene, 'circle');
      assert.equal(marks.length, 1);
      return ['cx', 'cy', 'r'].map((name) => Number(marks[0].getAttribute(name)));
    };
    const before = readMark();
    assert.ok(before[1] - before[2] > bottom, `reproduction: entire outline must start below ${bottom}`);

    isolation.value = 'selection';
    dispatch(isolation, 'change');
    const [x, y, r] = readMark();
    assert.ok(x - r > left && x + r < right && y - r > top && y + r < bottom,
      `isolated outline at (${x}, ${y}), radius ${r}, must fit inside ${width} × ${height}`);
    const facets = visible(scene, 'polygon');
    assert.ok(facets.length > 0);
    for (const facet of facets) {
      for (const point of facet.getAttribute('points').split(' ')) {
        const [px, py] = point.split(',').map(Number);
        assert.ok(px > left && px < right && py > top && py < bottom, `clipped facet at ${point}`);
      }
    }
    assert.equal(r, before[2], 'recenter without reducing a zoom that fits');
    assert.equal(readout(), maxZoomReadout, 'isolation preserves turn, tilt and zoom');
    assert.equal(terminal.getAttribute('aria-pressed'), 'true');
    assert.equal(visible(scene, 'g').length, 1);
    assert.equal(visible(scene, 'line').length, 0);
    assert.match(status(host), /Selected: East terminal\. Isolated: East terminal\./);

    isolation.value = 'all';
    dispatch(isolation, 'change');
    assert.deepEqual(readMark(), before, 'leaving isolation restores the original framing');
    assert.equal(terminal.getAttribute('aria-pressed'), 'true');
    assert.ok(visible(scene, 'line').length > 0);
  });
}

test('selection isolation remains available after recovering from an empty structure search', async (t) => {
  const { host } = fixture();
  const panel = mountDevelopmentStudy({ host, stopLive() {} });
  t.after(() => panel.dispose());
  assert.equal(await panel.open(), true);
  const [scene] = visible(host, 'svg');
  const [search] = visible(host, 'input').filter(({ type }) => type === 'search');
  const [isolation] = visible(host, 'select');
  const selectedOption = isolation.children.find(({ value }) => value === 'selection');
  const [textMap] = visible(host, 'details');
  textMap.setAttribute('open', '');

  search.value = 'no matching structure';
  dispatch(search, 'input');
  assert.match(status(host), /No matching structures\. No structure selected\./);
  assert.equal(selectedOption.disabled, true);
  assert.equal(isolation.value, 'all');
  assert.equal(visible(scene, 'circle').length, 0);

  search.value = 'East terminal';
  dispatch(search, 'input');
  const terminal = button(host, 'East terminal');
  dispatch(terminal, 'click');
  assert.equal(selectedOption.disabled, false);
  isolation.value = 'selection';
  dispatch(isolation, 'change');
  assert.equal(visible(scene, 'circle').length, 1);
  assert.equal(terminal.getAttribute('aria-pressed'), 'true');
  assert.equal(visible(host, 'details')[0], textMap);
  assert.equal(textMap.getAttribute('open'), '');
  assert.match(host.textContent, /Illustrative fictional model.*not for clinical use/);
});

test('a practical can be completed with text; draft choices reveal nothing, submit shows feedback, retry conceals it', async () => {
  const { doc, host } = fixture();
  const panel = mountDevelopmentStudy({ host, stopLive() {}, onReturn() {} });
  assert.equal(await panel.open(), true);
  dispatch(button(host, 'Start practical'), 'click');
  const [textOnly] = visible(host, 'input').filter(({ type }) => type === 'checkbox');
  assert.ok(textOnly);
  const firstPrompt = visible(host, 'legend')[0].textContent;
  const form = () => visible(host, 'form')[0];
  assert.equal(visible(host, 'svg').length, 1, 'practical only shows its anonymous preview');
  assert.doesNotMatch(form().textContent, /Correct answer:|Not quite|Correct!/i);
  assert.equal(button(host, 'West gate'), undefined, 'labeled atlas is not exposed while answering');
  const [firstRadio] = visible(form(), 'input');
  dispatch(form(), 'submit');
  assert.equal(doc.activeElement, firstRadio);
  assert.match(status(form()), /choose an answer/i);
  textOnly.checked = true;
  dispatch(textOnly, 'change');
  assert.equal(visible(host, 'svg').length, 0);
  assert.match(form().textContent, /find/i);
  for (let n = 0; n < 4; n += 1) {
    const [firstChoice] = visible(form(), 'input');
    firstChoice.checked = true;
    dispatch(firstChoice, 'change');
    assert.doesNotMatch(form().textContent, /Correct answer:|Not quite|Correct!/i);
    dispatch(form(), 'submit');
    assert.match(form().textContent, /Correct answer:/i);
    assert.match(doc.activeElement.textContent, /Correct answer:/i);
    dispatch(button(host, n === 3 ? 'See results' : 'Next question'), 'click');
  }
  assert.match(host.textContent, /[0-4] of 4 correct/i);
  dispatch(button(host, 'Retry same questions'), 'click');
  assert.equal(visible(host, 'legend')[0].textContent, firstPrompt);
  assert.equal(visible(host, 'svg').length, 0);
  assert.doesNotMatch(form().textContent, /Correct answer:|Not quite|Correct!/i);
  dispatch(button(host, 'Back to atlas'), 'click');
  assert.equal(doc.activeElement, button(host, 'Start practical'));
  panel.dispose();
});

test('when the SVG surface is unavailable, the atlas and practical still work through text', async () => {
  const { doc, host } = fixture();
  doc.createElementNS = () => { throw new Error('SVG unavailable in fixture'); };
  const panel = mountDevelopmentStudy({ host, stopLive() {}, onReturn() {} });
  assert.equal(await panel.open(), true);
  assert.equal(visible(host, 'svg').length, 0);
  assert.match(host.textContent, /3D scene unavailable/i);
  dispatch(button(host, 'East gate'), 'click');
  assert.match(host.textContent, /triangular node on the model’s east/);
  dispatch(button(host, 'Start practical'), 'click');
  const [form] = visible(host, 'form');
  assert.match(form.textContent, /Find the/i);
  const [radio] = visible(form, 'input');
  radio.checked = true;
  dispatch(form, 'submit');
  assert.match(form.textContent, /Correct answer:/i);
  panel.dispose();
});

test('a browser that allocates SVG but cannot paint facets offers focusable text recovery', async (t) => {
  const { doc, host } = fixture();
  const create = doc.createElementNS.bind(doc);
  doc.createElementNS = (namespace, name) => {
    if (name === 'polygon') throw new Error('Private painting failure');
    return create(namespace, name);
  };
  const panel = mountDevelopmentStudy({ host, stopLive() {}, releaseInventory: createStudyReleaseInventory(syntheticStudyManifest()) });
  t.after(() => panel.dispose());
  assert.equal(await panel.open(), true);
  assert.equal(visible(host, 'svg').length, 0);
  assert.doesNotMatch(host.textContent, /Private painting failure/);
  dispatch(button(host, 'Go to structure search'), 'click');
  assert.equal(doc.activeElement.type, 'search');
  dispatch(button(host, 'Copper spindle'), 'click');
  assert.match(host.textContent, /lower left of the invented workbench/);
  dispatch(button(host, 'Start practical'), 'click');
  const [form] = visible(host, 'form');
  assert.ok(form);
  assert.equal(visible(form, 'svg').length, 0);
  const [radio] = visible(form, 'input');
  radio.checked = true;
  dispatch(form, 'submit');
  assert.match(doc.activeElement.textContent, /Correct answer:/);
});

test('a stylesheet or narrow fallback does not credit unpresented visual geometry', async (t) => {
  const { host } = fixture();
  const panel = mountDevelopmentStudy({ host, stopLive() {}, releaseInventory: createStudyReleaseInventory(syntheticStudyManifest()) });
  t.after(() => panel.dispose());
  assert.equal(await panel.open(), true);
  dispatch(button(host, 'Start practical'), 'click');
  const formOf = () => visible(host, 'form')[0];
  const describedBy = visible(formOf(), 'fieldset')[0].getAttribute('aria-describedby');
  const firstCue = visible(formOf(), 'p').find((node) => node.id === describedBy)?.textContent;
  if (firstCue !== 'Text cue: Which solid sits at the upper right of the invented bench?') {
    const radio = visible(formOf(), 'input').find((input) => input.parentNode.textContent === 'Copper spindle');
    radio.checked = true;
    dispatch(formOf(), 'submit');
    dispatch(button(host, 'Next question'), 'click');
  }
  const [form] = visible(host, 'form');
  const radio = visible(form, 'input').find((input) => input.parentNode.textContent === 'Indigo block');
  radio.checked = true;
  dispatch(form, 'submit');
  assert.match(form.textContent, /Practical item sources and license/);
  assert.doesNotMatch(form.textContent, /Visual cue geometry sources and license/);
});

test('text-only retry credits the presented cue without visual geometry or answer leak', async (t) => {
  const { doc, host } = fixture();
  const panel = mountDevelopmentStudy({ host, stopLive() {}, releaseInventory: createStudyReleaseInventory(syntheticStudyManifest()) });
  t.after(() => panel.dispose());
  assert.equal(await panel.open(), true);
  dispatch(button(host, 'Start practical'), 'click');
  const [textOnly] = visible(host, 'input').filter(({ type }) => type === 'checkbox');
  textOnly.checked = true;
  dispatch(textOnly, 'change');
  for (let n = 0; n < 2; n += 1) {
    const [form] = visible(host, 'form');
    const describedBy = visible(form, 'fieldset')[0].getAttribute('aria-describedby');
    const cue = visible(form, 'p').find((node) => node.id === describedBy);
    const guess = {
      'Text cue: Which solid sits at the upper right of the invented bench?':
        { label: 'Indigo block', note: false },
      'Text cue: Which station connects two points in the invented model?':
        { label: 'Copper spindle', note: true },
    }[cue?.textContent];
    assert.ok(guess, `wrong practical cue: ${cue?.textContent}`);
    assert.equal(visible(form, 'svg').length, 0);
    assert.doesNotMatch(form.textContent, /Correct answer:|Visual cue geometry sources and license/);
    const radio = visible(form, 'input').find((input) => input.parentNode.textContent === guess.label);
    radio.checked = true;
    dispatch(radio, 'change');
    dispatch(form, 'submit');
    assert.match(doc.activeElement.textContent, new RegExp(`Correct answer: ${guess.label}\\.`));
    assert.match(form.textContent, /Practical item sources and license/);
    if (guess.note) assert.match(form.textContent, /Learning note sources and license/);
    else assert.doesNotMatch(form.textContent, /Learning note sources and license/);
    assert.doesNotMatch(form.textContent, /Visual cue geometry sources and license/);
    assert.equal(visible(form, 'svg').length, 0);
    dispatch(button(host, n === 0 ? 'Next question' : 'See results'), 'click');
  }
  assert.match(host.textContent, /2 of 2 correct\./);
  dispatch(button(host, 'Retry same questions'), 'click');
  const [retry] = visible(host, 'form');
  assert.equal(visible(retry, 'svg').length, 0);
  assert.doesNotMatch(retry.textContent, /Correct answer:|Visual cue geometry sources and license/);
});

test('a presented visual cue credits geometry after submit', async (t) => {
  globalThis.getComputedStyle = (node) => ({ display: node.hidden ? 'none' : 'grid' });
  t.after(() => { delete globalThis.getComputedStyle; });
  const { host } = fixture();
  const panel = mountDevelopmentStudy({ host, stopLive() {}, releaseInventory: createStudyReleaseInventory(syntheticStudyManifest()) });
  t.after(() => panel.dispose());
  assert.equal(await panel.open(), true);
  dispatch(button(host, 'Start practical'), 'click');
  const formOf = () => visible(host, 'form')[0];
  const describedBy = visible(formOf(), 'fieldset')[0].getAttribute('aria-describedby');
  const firstCue = visible(formOf(), 'p').find((node) => node.id === describedBy)?.textContent;
  if (firstCue !== 'Text cue: Which solid sits at the upper right of the invented bench?') {
    const radio = visible(formOf(), 'input').find((input) => input.parentNode.textContent === 'Copper spindle');
    radio.checked = true;
    dispatch(formOf(), 'submit');
    dispatch(button(host, 'Next question'), 'click');
  }
  const [form] = visible(host, 'form');
  assert.ok(visible(form, 'svg').length);
  const radio = visible(form, 'input').find((input) => input.parentNode.textContent === 'Indigo block');
  radio.checked = true;
  dispatch(form, 'submit');
  assert.match(form.textContent, /Visual cue geometry sources and license/);
  assert.match(form.textContent, /Practical item sources and license/);
});


test('source atlas is lazy, separate from practice, and disposed when Study closes', async () => {
  const { host } = fixture();
  let loads = 0, mounts = 0, disposals = 0;
  let sourceSignal;
  const panel = mountDevelopmentStudy({ host, stopLive() {}, referenceAtlasEnabled: true,
    loadReferenceAtlas: async () => {
      loads++;
      return { release: { id: 'source-fixture' }, mountReferenceAtlasPanel({ host: target, signal }) {
        mounts++;
        sourceSignal = signal;
        target.append(target.ownerDocument.createElement('canvas'));
        return { ready: Promise.resolve(true), dispose() { disposals++; } };
      } };
    },
  });
  assert.equal(loads, 0);
  assert.equal(await panel.open(), true);
  assert.equal(loads, 0, 'opening Study does not download atlas code or assets');
  assert.ok(button(host, 'Start practical'));
  assert.match(host.textContent, /Source anatomy is available separately/);
  dispatch(button(host, 'Open reference anatomy'), 'click');
  await turn();
  assert.equal(loads, 1);
  assert.equal(mounts, 1);
  assert.match(status(host), /Source anatomy loaded/);
  assert.ok(button(host, 'Start practical'));
  panel.close();
  assert.equal(sourceSignal.aborted, true);
  assert.equal(disposals, 1);
  assert.equal(host.children.length, 0);
  panel.dispose();
  assert.equal(disposals, 1);
});

test('late source module completion after Study closes cannot mount an atlas', async () => {
  const { host } = fixture();
  const loading = deferred();
  let mounts = 0;
  const panel = mountDevelopmentStudy({ host, stopLive() {}, referenceAtlasEnabled: true,
    loadReferenceAtlas: () => loading.promise });
  await panel.open();
  dispatch(button(host, 'Open reference anatomy'), 'click');
  panel.close();
  loading.resolve({ release: {}, mountReferenceAtlasPanel() { mounts++; } });
  await turn();
  assert.equal(mounts, 0);
  assert.equal(host.children.length, 0);
});

test('source viewer failure can be retried and never removes schematic practice', async () => {
  const { host } = fixture();
  let calls = 0, disposals = 0;
  const panel = mountDevelopmentStudy({ host, stopLive() {}, referenceAtlasEnabled: true,
    loadReferenceAtlas: async () => {
      if (++calls === 1) throw new Error('fixture unavailable');
      return { release: {}, mountReferenceAtlasPanel() {
        return { ready: Promise.resolve(calls > 2), dispose() { disposals++; } };
      } };
    } });
  await panel.open();
  dispatch(button(host, 'Open reference anatomy'), 'click');
  await turn();
  assert.match(status(host), /could not load/);
  assert.ok(button(host, 'Start practical'));
  assert.equal(button(host, 'Retry reference anatomy').disabled, false);
  dispatch(button(host, 'Retry reference anatomy'), 'click');
  await turn();
  assert.equal(calls, 2);
  assert.match(status(host), /3D view is unavailable/);
  dispatch(button(host, 'Retry reference anatomy'), 'click');
  await turn();
  assert.equal(calls, 3);
  assert.equal(disposals, 1, 'a failed panel is disposed before retrying');
  assert.match(status(host), /Source anatomy loaded/);
  panel.dispose();
  assert.equal(disposals, 2);
});

test('a rejected source panel and a failing cleanup cannot trap the Study user', async () => {
  const { host } = fixture();
  let calls = 0;
  const panel = mountDevelopmentStudy({ host, stopLive() {}, referenceAtlasEnabled: true,
    loadReferenceAtlas: async () => ({ release: {}, mountReferenceAtlasPanel() {
      if (++calls === 1) return null;
      return { ready: Promise.reject(new Error('fixture decoder failed')), dispose() { throw new Error('fixture disposal failed'); } };
    } }) });
  await panel.open();
  dispatch(button(host, 'Open reference anatomy'), 'click');
  await turn();
  assert.match(status(host), /could not load/);
  dispatch(button(host, 'Retry reference anatomy'), 'click');
  await turn();
  assert.equal(calls, 2);
  assert.match(status(host), /could not load/);
  assert.ok(button(host, 'Start practical'));
  assert.doesNotThrow(() => panel.close());
  assert.equal(host.children.length, 0);
});

test('a malformed synchronous atlas result cannot announce a loaded viewer', async () => {
  const { host } = fixture();
  let disposed = 0;
  const panel = mountDevelopmentStudy({ host, stopLive() {}, referenceAtlasEnabled: true,
    loadReferenceAtlas: async () => ({ release: {}, mountReferenceAtlasPanel() {
      return { ready: true, dispose() { disposed++; } };
    } }) });
  await panel.open();
  dispatch(button(host, 'Open reference anatomy'), 'click');
  await turn();
  assert.match(status(host), /could not load/);
  assert.equal(disposed, 1);
  assert.ok(button(host, 'Retry reference anatomy'));
  panel.dispose();
});
