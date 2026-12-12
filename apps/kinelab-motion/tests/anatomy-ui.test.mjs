import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import test from 'node:test';
import { mountAnatomyControls } from '../src/anatomy/anatomy-ui.mjs';
import { renderReferenceLabels } from '../src/anatomy/labels.mjs';

import { mountDevelopmentFixtureControls } from '../src/anatomy/dev-fixture-controls.mjs';

// Just the DOM operations the component uses. The trusted-bit and pointer sequences
// below are simulations, not evidence of browser provenance, native keyboard/touch,
// rendering, focus traversal, live announcements or AT behavior.
class Element extends EventTarget {
  constructor(doc, tag) {
    super();
    this.ownerDocument = doc;
    this.tag = tag;
    this.localName = tag;
    this.children = [];
    this.attributes = new Map();
    this.parentNode = null;
    this.hidden = this.disabled = this.checked = this.open = false;
    this._text = this._value = '';
    this.textWrites = 0;
  }
  get parentElement() { return this.parentNode instanceof Element ? this.parentNode : null; }
  get isConnected() { return this.ownerDocument.body.contains(this); }
  get childElementCount() { return this.children.length; }
  get childNodes() { return this._text ? [this._text, ...this.children] : this.children; }
  getRootNode() { return this.isConnected ? this.ownerDocument : this.parentElement?.getRootNode() ?? this; }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  hasAttributes() { return this.attributes.size !== 0; }
  removeAttribute(name) { this.attributes.delete(name); }
  set id(value) { this.setAttribute('id', value); }
  get id() { return this.getAttribute('id') ?? ''; }
  set htmlFor(value) { this.setAttribute('for', value); }
  get htmlFor() { return this.getAttribute('for') ?? ''; }
  set name(value) { this.setAttribute('name', value); }
  get name() { return this.getAttribute('name') ?? ''; }
  get textContent() { return this._text + this.children.map(node => node.textContent).join(''); }
  set textContent(value) { this.replaceChildren(); this._text = String(value); this.textWrites++; }
  set innerHTML(_) { assert.fail('Reference UI must not parse HTML'); }
  get value() {
    if (this.tag === 'select' && !this.children.some(node => node.value === this._value)) return '';
    return this._value;
  }
  set value(value) {
    if (this.type !== 'range') { this._value = String(value); return; }
    // The fixture represents native step snapping, not the browser's input mechanics.
    const n = Number(value);
    const step = Number(this.step);
    this._value = String(Number((Math.round(n / step) * step).toFixed(2)));
  }
  get valueAsNumber() { return this.type === 'range' ? Number(this.value) : NaN; }
  set checked(value) {
    this._checked = value;
    if (value && this.type === 'radio' && this.name && this.isConnected) {
      for (const other of all(this.ownerDocument.body)) {
        if (other !== this && other.type === 'radio' && other.name === this.name) other._checked = false;
      }
    }
  }
  get checked() { return this._checked; }
  contains(node) { return this === node || this.children.some(child => child.contains(node)); }
  append(...nodes) { for (const node of nodes) { node.remove(); this.children.push(node); node.parentNode = this; } }
  replaceChildren(...nodes) { for (const child of [...this.children]) child.remove(); this._text = ''; this.append(...nodes); }
  remove() {
    if (!this.parentNode) return;
    this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1);
    this.parentNode = null;
  }
  matches(selector) {
    assert.equal(selector, ':disabled');
    return this.disabled || !!this.parentElement?.closest('fieldset[disabled]');
  }
  closest(selector) {
    for (let node = this; node; node = node.parentElement) {
      if (selector === 'fieldset[disabled]' && node.tag === 'fieldset' && node.disabled) return node;
      if (selector === '[hidden], [inert]' && (node.hidden || node.attributes.has('inert'))) return node;
    }
    return null;
  }
  focus() { if (available(this)) this.ownerDocument.activeElement = this; }
  click({ trusted = false, cancelable = true, stopsBeforeTarget = false, withholdChange = false } = {}) {
    if (this.disabled) return;
    const isToggle = this.type === 'checkbox' || this.type === 'radio';
    const old = this.checked;
    const selected = this.type === 'radio' && all(this.ownerDocument.body).find(node =>
      node.type === 'radio' && node.name === this.name && node.checked);
    if (isToggle) this.checked = this.type === 'radio' || !old;
    // Model an ancestor that stops click propagation but not default activation.
    const activate = stopsBeforeTarget || this.dispatchEvent(modeledEvent('click', trusted, {}, cancelable));
    if (isToggle && !activate) {
      this.checked = old;
      if (selected) selected.checked = true;
    } else if (isToggle && old !== this.checked) {
      // Chromium can produce trusted input/change even from an untrusted click.
      event(this, 'input', true);
      if (!withholdChange) event(this, 'change', true);
    }
    if (activate && this.tag === 'summary') this.parentElement.open = !this.parentElement.open;
  }
}

const all = root => root.children.flatMap(node => [node, ...all(node)]);
const available = node => {
  if (node.disabled || !node.isConnected) return false;
  for (let current = node; current; current = current.parentElement) {
    if (current.hidden || current.getAttribute('inert') !== null) return false;
    if (current.parentElement?.tag === 'details' && !current.parentElement.open && current.tag !== 'summary') return false;
  }
  return true;
};

class Document {
  constructor() {
    this.activeElement = this.body = this.createElement('body');
    this.frames = [];
    this.defaultView = { requestAnimationFrame: callback => this.frames.push(callback) };
  }
  paint() { for (const callback of this.frames.splice(0)) callback(); }
  createElement(tag) { return new Element(this, tag); }
  getElementById(id) { return all(this.body).find(node => node.id === id) ?? null; }
  querySelector(selector) {
    const [, prefix, name] = /^\[id\^="([^"]+)"\], \[name="([^"]+)"\]$/.exec(selector);
    return all(this.body).find(node => node.id.startsWith(prefix) || node.name === name) ?? null;
  }
}

const active = overrides => ({ enabled: true, mode: 'anatomy', status: 'ready', ...overrides });
const modeledEvent = (name, trusted, fields = {}, cancelable = false) => {
  const input = new Event(name, { cancelable });
  for (const [key, value] of Object.entries({ ...fields, isTrusted: trusted })) {
    Object.defineProperty(input, key, { value });
  }
  return input;
};
const press = node => node.click({ trusted: true });
const event = (node, name = 'change', trusted = false, fields) => node.dispatchEvent(modeledEvent(name, trusted, fields));
const change = (node, value) => {
  if (node.type === 'range') event(node, 'keydown', true, { key: 'ArrowRight' });
  if (typeof value === 'boolean') {
    node.checked = value;
    // Pre-activation has already updated checked when the trusted click arrives.
    event(node, 'click', true);
  } else node.value = value;
  if (node.type === 'range' || typeof value === 'boolean') event(node, 'input', true);
  event(node, 'change', true);
  if (node.type === 'range') event(node, 'keyup', true, { key: 'ArrowRight' });
};
const names = ['Skull', 'Jaw', 'Brain', 'Facial muscles', 'Eyes', 'Hands'];
const layerIds = ['skull', 'jaw', 'brain', 'facialMuscles', 'eyes', 'hands'];

// Real T11/T19 code runs above this recording Three/GL boundary. Native
// provenance and real WebGL are covered separately in the browser fixture.
function fixtureControlsSetup(shaderSupported = () => true) {
  const doc = new Document();
  const host = doc.createElement('div');
  const canvas = doc.createElement('canvas');
  doc.body.append(host);
  host.append(canvas);
  const gpu = { requests: 0, noContext: false, drawFailed: false, draws: [], clears: 0, disposals: 0, lost: false,
    materials: [], geometries: [] };
  const context = { isContextLost: () => gpu.lost, getContextAttributes: () => ({ alpha: true }) };
  canvas.getContext = () => { gpu.requests++; gpu.onContext?.(); return gpu.noContext ? null : context; };
  class Object3D {
    children = [];
    parent = null;
    position = { set() {} };
    add(child) { child.parent = this; this.children.push(child); }
    remove(child) { this.children = this.children.filter(node => node !== child); child.parent = null; }
  }
  class Material {
    disposals = 0;
    setValues(values) {
      Object.assign(this, values);
      gpu.materials.push(this);
      gpu.onMaterial?.();
    }
    dispose() { this.disposals++; gpu.onMaterialDispose?.(); }
  }
  const three = {
    REVISION: '160', FrontSide: 0, Object3D, Group: Object3D, Scene: Object3D,
    OrthographicCamera: class extends Object3D { updateProjectionMatrix() {} },
    MeshBasicMaterial: Material, ShaderMaterial: Material, Color: class {},
    PlaneGeometry: class {
      disposals = 0;
      constructor() { gpu.geometries.push(this); }
      dispose() { this.disposals++; gpu.onGeometryDispose?.(); }
    },
    Mesh: class extends Object3D { constructor(_, material) { super(); this.material = material; } },
    WebGLRenderer: class {
      constructor() { gpu.onAcquire?.(); }
      setClearColor() {}
      setSize() { gpu.onResize?.(); }
      render(scene) {
        if (gpu.drawFailed) throw new Error('Fixture draw failed');
        gpu.draws.push(scene.children[0].children[0].children[0].material);
        gpu.onDraw?.();
      }
      clear() { gpu.clears++; gpu.onClear?.(); }
      dispose() { gpu.disposals++; gpu.onRendererDispose?.(); }
    },
  };
  const mount = (overrides = {}) => mountDevelopmentFixtureControls(host, {
    canvas, three, viewport: { width: 200, height: 100 }, shaderSupported, compact: false, ...overrides,
  });
  const marked = () => host.setAttribute('data-anatomy-controls-fixture', '');
  const panel = () => { marked(); return mount({ localPreview: true }); };
  const control = (tag, label) => get(host, tag, label);
  const button = label => control('button', label);
  const enable = () => press(button('Enable anatomy controls'));
  const mode = label => press(control('input', label));
  const enter = () => { enable(); mode('Anatomy'); };
  return { host, canvas, gpu, marked, mount, panel, control, button, enable, mode, enter };
}

test('T21 requires a marked host and literal local opt-in, with no renderer until native Anatomy selection', () => {
  const f = fixtureControlsSetup();
  assert.equal(f.mount({ localPreview: true }), null);
  f.marked();
  assert.equal(f.mount(), null);
  assert.equal(f.mount({ localPreview: 'true' }), null);
  assert.deepEqual(f.host.children, [f.canvas]);
  const api = f.panel();
  assert.ok(api);
  assert.equal(f.mount({ localPreview: true }), null, 'only one writer can own this fixture');
  assert.ok(f.canvas.hidden);
  const stops = () => all(f.host).filter(node => ['input', 'select', 'button', 'summary'].includes(node.tag) && available(node));
  const optIn = f.button('Enable anatomy controls');
  assert.deepEqual(stops(), [optIn]);
  optIn.click();
  assert.deepEqual(stops(), [optIn]);
  f.enable();
  assert.ok(f.control('input', 'Motion').checked);
  assert.equal(f.gpu.requests, 0);
  f.mode('Anatomy');
  assert.equal(f.gpu.requests, 1);
  assert.equal(f.canvas.hidden, false);
  assert.equal(f.gpu.draws.at(-1).opacity, .25);
  assert.ok(f.control('input', 'Study').disabled);
  assert.ok(f.control('input', 'Skull').disabled);
  assert.ok(f.button('Reset visual fit').disabled);
  assert.ok(f.control('select', 'Lens mode').children.find(node => node.value === 'fingertip').disabled);
  api.destroy();
});

test('T21 applies admitted appearance edits to the drawn T19 material and reports what applied', () => {
  const f = fixtureControlsSetup();
  const api = f.panel();
  f.enter();
  const opacity = f.control('input', 'Opacity');
  opacity.value = '.67'; event(opacity);
  assert.equal(f.gpu.draws.length, 1);
  const first = f.gpu.draws.at(-1);
  change(opacity, '.8');
  assert.equal(first.disposals, 1);
  assert.equal(f.gpu.draws.at(-1).opacity, .4, 'X-ray effective alpha is half the opacity setting');
  assert.match(f.host.textContent, /X-ray.*alpha 0\.4/i);
  const reveal = f.control('select', 'Reveal mode');
  const split = f.control('input', 'Split position');
  change(reveal, 'split');
  change(split, '.75');
  assert.equal(f.gpu.draws.at(-1).uniforms.uSplitXCss.value, 150);
  assert.match(f.host.textContent, /Split.*0\.75/i);
  const lens = f.control('select', 'Lens mode');
  change(lens, 'manual');
  assert.equal(split.disabled, true);
  assert.equal(f.gpu.draws.at(-1).uniforms, undefined, 'manual waits for a deliberate point');
  assert.match(f.host.textContent, /no point|point is not set/i);
  change(f.control('input', 'Manual lens horizontal'), '1');
  change(f.control('input', 'Manual lens vertical'), '0');
  const shade = f.gpu.draws.at(-1);
  assert.deepEqual(shade.uniforms.uLensCenterCss.value, [200, 0]);
  assert.equal(shade.uniforms.uLensRadiusCss.value, 20);
  assert.match(f.host.textContent, /Manual lens.*1.*0/i);
  press(f.button('Clear manual lens'));
  assert.equal(shade.disposals, 1);
  assert.equal(f.gpu.draws.at(-1).uniforms, undefined);
  change(lens, 'off');
  assert.equal(f.gpu.draws.at(-1).uniforms.uSplitXCss.value, 150);
  api.destroy();
});

test('T21 exposes actual material fallback, not a successful shader or tracked lens', () => {
  const f = fixtureControlsSetup(() => false);
  const api = f.panel();
  f.enter();
  const lens = f.control('select', 'Lens mode');
  change(lens, 'fingertip');
  assert.equal(lens.value, 'off');
  assert.equal(f.gpu.draws.length, 1);
  change(lens, 'manual');
  change(f.control('input', 'Manual lens horizontal'), '.75');
  assert.equal(f.gpu.draws.at(-1).uniforms, undefined);
  assert.match(f.host.textContent, /Solid.*fallback.*shader/i);
  assert.match(f.host.textContent, /Fingertip tracking is unavailable/);
  api.destroy();
});

test('T21 makes unavailable and failed draws non-editable, and retry does not commit a failed edit', () => {
  const f = fixtureControlsSetup();
  const api = f.panel();
  f.gpu.noContext = true;
  f.enter();
  const opacity = f.control('input', 'Opacity');
  assert.match(status(f.host).textContent, /unavailable/i);
  assert.ok(opacity.disabled && f.canvas.hidden);
  const retry = f.button('Retry');
  assert.ok(available(retry));
  f.gpu.noContext = false;
  retry.click();
  assert.equal(f.gpu.draws.length, 0);
  press(retry);
  assert.equal(f.gpu.draws.at(-1).opacity, .25);
  f.gpu.drawFailed = true;
  const old = f.gpu.draws.at(-1);
  opacity.focus();
  change(opacity, '.9');
  assert.ok(f.host.ownerDocument.activeElement === retry, 'a failed focused edit leads to the available recovery action');
  assert.match(status(f.host).textContent, /could not/i);
  assert.ok(opacity.disabled && f.canvas.hidden);
  assert.doesNotMatch(f.host.textContent, /Applied X-ray/);
  assert.equal(old.disposals, 1);
  f.gpu.drawFailed = false;
  press(retry);
  assert.equal(f.gpu.draws.at(-1).opacity, .25);
  assert.equal(opacity.valueAsNumber, .5);
  f.gpu.lost = true;
  f.canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
  assert.match(status(f.host).textContent, /could not/i);
  assert.ok(f.canvas.hidden && opacity.disabled);
  f.gpu.lost = false;
  f.canvas.dispatchEvent(new Event('webglcontextrestored'));
  press(retry);
  assert.equal(f.canvas.hidden, false);
  api.destroy();
});

test('T21 retires rendering on Motion, OFF and destroy without disturbing host children', () => {
  const f = fixtureControlsSetup();
  const api = f.panel();
  f.enter();
  const old = f.gpu.draws.at(-1);
  f.mode('Motion');
  assert.equal(old.disposals, 1);
  assert.ok(f.canvas.hidden && f.gpu.clears === 1);
  f.mode('Anatomy');
  press(f.button('Disable anatomy controls'));
  assert.ok(f.canvas.hidden && f.gpu.disposals === 2);
  f.enter();
  const stale = f.button('Disable anatomy controls');
  const shade = f.gpu.draws.at(-1);
  api.destroy(); api.destroy();
  press(stale);
  assert.equal(shade.disposals, 1);
  assert.equal(f.gpu.disposals, 3);
  assert.deepEqual(f.host.children, [f.canvas]);
  assert.ok(f.canvas.hidden);
  f.panel().destroy();
});

// The modeled loss flag is set within the same stack as a trusted-control
// simulation; the separate event models what the browser delivers later.
for (const order of ['draw', 'proof']) {
  test(`T21 round 1: ${order}-time loss fails before notification and Retry restores the last successful edit`, () => {
    const f = fixtureControlsSetup(() => { f.gpu.lost = true; return true; });
    const api = f.panel();
    f.enter();
    const opacity = f.control('input', 'Opacity');
    const reveal = f.control('select', 'Reveal mode');
    const edited = order === 'draw' ? opacity : reveal;
    if (order === 'draw') f.gpu.onDraw = () => { f.gpu.lost = true; };
    edited.focus();
    change(edited, order === 'draw' ? '1' : 'split');
    f.gpu.onDraw = undefined;
    const draws = f.gpu.draws.length;
    const retry = f.button('Retry');
    assert.equal(f.canvas.hidden, true, 'lost context must be hidden in the edit stack');
    assert.match(status(f.host).textContent, /could not/i);
    assert.doesNotMatch(f.host.textContent, /Applied /);
    assert.equal(f.host.ownerDocument.activeElement, retry);
    assert.equal(opacity.value, '0.5');
    assert.equal(reveal.value, 'xray');
    assert.equal(draws, order === 'draw' ? 2 : 1);
    const loss = new Event('webglcontextlost', { cancelable: true });
    f.canvas.dispatchEvent(loss);
    assert.equal(loss.defaultPrevented, true, 'the real loss notification must still be cancelable');
    press(retry);
    assert.equal(f.gpu.draws.length, draws);
    assert.equal(f.gpu.requests, 1, 'readiness uses the acquired context');
    f.gpu.lost = false;
    f.canvas.dispatchEvent(new Event('webglcontextrestored'));
    assert.equal(f.gpu.draws.length, draws, 'restoration never replays');
    assert.equal(f.canvas.hidden, true);
    press(retry);
    assert.equal(f.gpu.draws.length, draws + 1);
    assert.equal(f.gpu.draws.at(-1).opacity, .25);
    assert.equal(f.canvas.hidden, false);
    api.destroy();
  });
}

for (const hook of ['onAcquire', 'onResize', 'onProof', 'onMaterial', 'onDraw', 'onClear']) {
  test(`T21 round 1: retirement inside ${hook.slice(2)} retains ownership until cleanup unwinds`, () => {
    const f = fixtureControlsSetup(() => { f.gpu.onProof?.(); return true; });
    const api = f.panel();
    let during;
    f.gpu[hook] = () => {
      f.gpu[hook] = undefined;
      api.destroy();
      during = f.panel();
    };
    f.enter();
    if (hook === 'onClear') f.mode('Motion');
    if (hook === 'onProof') change(f.control('select', 'Reveal mode'), 'split');
    assert.equal(f.gpu.disposals, 1, 'the actual renderer must be disposed once');
    const hadMaterial = ['onProof', 'onMaterial', 'onDraw', 'onClear'].includes(hook) ? 1 : 0;
    assert.deepEqual(f.gpu.materials.map(material => material.disposals), Array(hadMaterial).fill(1));
    assert.deepEqual(f.gpu.geometries.map(geometry => geometry.disposals), Array(hadMaterial).fill(1));
    assert.equal(f.gpu.draws.length, ['onProof', 'onDraw', 'onClear'].includes(hook) ? 1 : 0);
    assert.equal(during, null, 'another binding must not own the same canvas while the old stack is active');
    assert.deepEqual(f.host.children, [f.canvas]);
    assert.ok(f.canvas.hidden);
    assert.equal(f.gpu.requests, 1);
    const staleLoss = new Event('webglcontextlost', { cancelable: true });
    f.canvas.dispatchEvent(staleLoss);
    assert.equal(staleLoss.defaultPrevented, false, 'no retired loss listener remains');
    const later = f.panel();
    assert.ok(later);
    f.enter();
    assert.equal(f.canvas.hidden, false);
    assert.match(status(f.host).textContent, /ready/i);
    later.destroy();
  });
}

for (const throws of [false, true]) {
  test(`T21 round 1: a retired draw ${throws ? 'throw' : 'return'} cannot overwrite a replacement`, () => {
    const f = fixtureControlsSetup();
    const api = f.panel();
    f.enter();
    const before = f.gpu.draws.at(-1);
    let replacement;
    f.gpu.onDraw = () => {
      f.gpu.onDraw = undefined;
      // The real renderer returns false if a loss event changes its status in render().
      if (!throws) f.canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
      api.destroy();
      replacement = f.panel();
      if (replacement) {
        f.enter();
        f.control('input', 'Opacity').focus();
      }
      if (throws) throw new Error('Old draw failed while unwinding');
    };
    change(f.control('input', 'Opacity'), '1');
    const acceptedDuringDraw = replacement !== null;
    if (!replacement) {
      replacement = f.panel();
      f.enter();
      f.control('input', 'Opacity').focus();
    }
    assert.equal(f.canvas.hidden, false, 'the old completion must not hide a later owner');
    assert.match(status(f.host).textContent, /ready/i);
    assert.equal(f.host.ownerDocument.activeElement, f.control('input', 'Opacity'));
    assert.equal(acceptedDuringDraw, false);
    assert.equal(before.disposals, 1);
    assert.equal(f.gpu.disposals, 1);
    const loss = new Event('webglcontextlost', { cancelable: true });
    f.gpu.lost = true;
    f.canvas.dispatchEvent(loss);
    assert.equal(loss.defaultPrevented, true);
    assert.equal(f.host.ownerDocument.activeElement, f.button('Retry'), 'only the new owner handles loss and focus');
    replacement.destroy();
  });
}

test('T21 round 1: the live status reports actual fallback transitions without stealing focus or repeating on edits', () => {
  const f = fixtureControlsSetup(() => false);
  const api = f.panel();
  f.enter();
  const live = status(f.host);
  const reveal = f.control('select', 'Reveal mode');
  const lens = f.control('select', 'Lens mode');
  const x = f.control('input', 'Manual lens horizontal');
  reveal.focus();
  change(reveal, 'split');
  assert.match(live.textContent, /split.*solid/i);
  assert.equal(f.host.ownerDocument.activeElement, reveal);
  const writes = live.textWrites;
  change(f.control('input', 'Split position'), '.75');
  change(f.control('input', 'Opacity'), '.75');
  assert.equal(live.textWrites, writes);
  change(lens, 'manual');
  assert.doesNotMatch(live.textContent, /solid/i, 'no point is not a failed masked render');
  x.focus();
  change(x, '1');
  assert.match(live.textContent, /manual lens.*solid/i);
  assert.equal(f.host.ownerDocument.activeElement, x);
  assert.match(f.host.textContent, /Fingertip tracking is unavailable/);
  press(f.button('Clear manual lens'));
  assert.doesNotMatch(live.textContent, /solid/i);
  change(x, '.8');
  f.gpu.drawFailed = true;
  change(x, '.7');
  assert.match(live.textContent, /could not/i);
  assert.doesNotMatch(live.textContent, /solid/i);
  f.gpu.drawFailed = false;
  press(f.button('Retry'));
  assert.match(live.textContent, /manual lens.*solid/i);
  press(f.button('Disable anatomy controls'));
  assert.doesNotMatch(live.textContent, /solid/i);
  api.destroy();
});

const lossEvent = (f, trusted = true) => {
  const loss = modeledEvent('webglcontextlost', trusted, {}, true);
  let dispatching = true;
  // Node's EventTarget clears currentTarget after the first listener. Model
  // the DOM dispatch boundary so later same-target callbacks see it too.
  Object.defineProperty(loss, 'currentTarget', { get: () => dispatching ? f.canvas : null });
  try { f.canvas.dispatchEvent(loss); } finally { dispatching = false; }
  return loss.defaultPrevented;
};
const restoreFixture = f => {
  f.gpu.lost = false;
  event(f.canvas, 'webglcontextrestored', true);
};
const contextListeners = f => ['webglcontextlost', 'webglcontextrestored'].map(type => getEventListeners(f.canvas, type).length);

for (const action of ['Motion', 'Disable', 'destroy']) {
  test(`T21 round 2: ${action} before loss notification preserves cancellation only`, () => {
    const f = fixtureControlsSetup();
    const api = f.panel();
    f.enter();
    change(f.control('input', 'Opacity'), '1');
    f.gpu.lost = true;
    if (action === 'Motion') f.mode('Motion');
    else if (action === 'Disable') press(f.button('Disable anatomy controls'));
    else api.destroy();
    assert.ok(f.canvas.hidden);
    assert.equal(f.gpu.disposals, 1);
    assert.deepEqual(f.gpu.materials.map(material => material.disposals), [1, 1]);
    assert.deepEqual(f.gpu.geometries.map(geometry => geometry.disposals), [1, 1]);
    // A test-script event must not consume the native cancellation obligation.
    assert.equal(lossEvent(f, false), false);
    assert.equal(lossEvent(f), true, 'retiring the writer must not strand the canvas');
    assert.deepEqual(contextListeners(f), [0, 0]);
    restoreFixture(f);
    assert.equal(f.gpu.draws.length, 2);
    assert.equal(f.gpu.requests, 1);
    assert.ok(f.canvas.hidden);
    if (action === 'Motion') f.mode('Anatomy');
    else {
      const next = action === 'destroy' ? f.panel() : api;
      assert.ok(next);
      f.enter();
      assert.equal(f.gpu.draws.at(-1).opacity, .25);
      next.destroy();
    }
    if (action === 'Motion') {
      assert.equal(f.gpu.draws.at(-1).opacity, .5);
      api.destroy();
    }
    assert.equal(f.gpu.draws.length, 3);
    assert.deepEqual(contextListeners(f), [0, 0]);
  });
}

for (const hook of ['onContext', 'onAcquire', 'onRendererDispose']) {
  test(`T21 round 2: loss at ${hook.slice(2)} survives rejection or teardown and same-canvas remount`, () => {
    const f = fixtureControlsSetup();
    const api = f.panel();
    f.gpu[hook] = () => { f.gpu[hook] = undefined; f.gpu.lost = true; };
    f.enter();
    api.destroy();
    const newOwner = f.panel();
    assert.ok(newOwner, 'cancellation-only bridge must not retain the old reservation');
    const baseline = f.host.textContent;
    const draws = hook === 'onRendererDispose' ? 1 : 0;
    assert.equal(f.gpu.draws.length, draws);
    assert.equal(f.gpu.disposals, hook === 'onContext' ? 0 : 1);
    assert.equal(lossEvent(f), true);
    assert.deepEqual(contextListeners(f), [0, 0]);
    assert.equal(f.host.textContent, baseline, 'only cancellation, no retired or replacement UI projection');
    assert.equal(f.gpu.requests, 1);
    restoreFixture(f);
    assert.equal(f.gpu.draws.length, draws);
    f.enter();
    assert.equal(f.gpu.draws.length, draws + 1);
    assert.equal(f.gpu.draws.at(-1).opacity, .25);
    newOwner.destroy();
  });
}

test('T21 round 2: a bridge does not intercept loss from a newly active same-canvas owner', () => {
  const f = fixtureControlsSetup();
  const old = f.panel();
  f.enter();
  f.gpu.lost = true;
  old.destroy();
  const current = f.panel();
  assert.ok(current);
  f.enter();
  assert.match(status(f.host).textContent, /unavailable/i);
  assert.equal(lossEvent(f), true);
  assert.match(status(f.host).textContent, /could not/i, 'new owner still receives the notification');
  assert.deepEqual(contextListeners(f), [2, 1], 'only the shared observer and new UI listener remain');
  restoreFixture(f);
  assert.equal(f.gpu.draws.length, 1);
  press(f.button('Retry'));
  assert.equal(f.gpu.draws.length, 2);
  assert.equal(f.gpu.draws.at(-1).opacity, .25);
  current.destroy();
  assert.deepEqual(contextListeners(f), [0, 0]);
});

test('T21 round 2: synchronous loss during renderer disposal is canceled without leaving a bridge', () => {
  const f = fixtureControlsSetup();
  const api = f.panel();
  f.enter();
  let canceled;
  f.gpu.onRendererDispose = () => { f.gpu.lost = true; canceled = lossEvent(f); };
  api.destroy();
  assert.equal(canceled, true);
  assert.deepEqual(contextListeners(f), [0, 0]);
  assert.deepEqual(f.host.children, [f.canvas]);
  restoreFixture(f);
  assert.equal(f.gpu.draws.length, 1);
});

test('T21 round 2: a new loss after restore but before Retry is independently canceled', () => {
  const f = fixtureControlsSetup();
  const api = f.panel();
  f.enter();
  f.gpu.lost = true;
  assert.equal(lossEvent(f), true);
  restoreFixture(f);
  f.gpu.lost = true;
  api.destroy();
  assert.equal(lossEvent(f), true);
  assert.deepEqual(contextListeners(f), [0, 0]);
  assert.equal(f.gpu.draws.length, 1);
});

test('T21 round 2: native-loss cleanup holds ownership through geometry and renderer disposal', () => {
  const f = fixtureControlsSetup();
  const api = f.panel();
  f.enter();
  const [material] = f.gpu.materials;
  const [geometry] = f.gpu.geometries;
  const order = [];
  const admission = [];
  const attempt = hook => {
    order.push([hook, material.disposals, geometry.disposals, f.gpu.disposals]);
    admission.push(f.panel());
  };
  f.gpu.onMaterialDispose = () => { api.destroy(); attempt('material'); };
  f.gpu.onGeometryDispose = () => attempt('geometry');
  f.gpu.onRendererDispose = () => attempt('renderer');
  f.gpu.lost = true;
  assert.equal(lossEvent(f), true);
  assert.deepEqual(admission.map(Boolean), [false, false, false]);
  assert.deepEqual(order, [['material', 1, 0, 0], ['geometry', 1, 1, 0], ['renderer', 1, 1, 1]]);
  assert.deepEqual(contextListeners(f), [0, 0]);
  assert.deepEqual(f.host.children, [f.canvas]);
  assert.ok(f.canvas.hidden);
  f.gpu.onMaterialDispose = f.gpu.onGeometryDispose = f.gpu.onRendererDispose = undefined;
  restoreFixture(f);
  assert.equal(f.gpu.draws.length, 1);
  const later = f.panel();
  assert.ok(later);
  f.enter();
  assert.equal(f.gpu.draws.length, 2);
  later.destroy();
});

test('T21 round 2: healthy and unavailable retirement leave no context listeners', () => {
  for (const noContext of [true, false]) {
    const f = fixtureControlsSetup();
    const api = f.panel();
    f.gpu.noContext = noContext;
    f.enter();
    api.destroy();
    assert.deepEqual(contextListeners(f), [0, 0]);
    assert.equal(lossEvent(f), false);
    assert.deepEqual(f.host.children, [f.canvas]);
  }
});

for (const kind of ['loss', 'restored']) {
  test(`T21 round 3: earlier native-style ${kind} callback can teardown and remount`, () => {
    const f = fixtureControlsSetup();
    const api = f.panel();
    let replacement;
    f.canvas.addEventListener(kind === 'loss' ? 'webglcontextlost' : 'webglcontextrestored', () => {
      if (kind === 'restored') f.gpu.lost = true;
      api.destroy();
      replacement = f.panel();
    }, { once: true });
    f.enter();
    f.gpu.lost = true;
    if (kind === 'restored') {
      assert.equal(lossEvent(f), true);
      restoreFixture(f); // The earlier host callback causes loss before the fixture's restore observer.
      assert.ok(replacement);
    }
    assert.equal(lossEvent(f), true);
    assert.ok(replacement);
    assert.ok(f.canvas.hidden);
    assert.deepEqual(contextListeners(f), [0, 0]);
    assert.deepEqual(f.gpu.materials.map(material => material.disposals), [1]);
    assert.deepEqual(f.gpu.geometries.map(geometry => geometry.disposals), [1]);
    assert.equal(f.gpu.disposals, 1);
    restoreFixture(f);
    assert.equal(f.gpu.draws.length, 1);
    assert.equal(f.gpu.requests, 1);
    f.enter();
    assert.equal(f.gpu.draws.length, 2);
    assert.equal(f.gpu.draws.at(-1).opacity, .25);
    replacement.destroy();
  });
}

test('T21 round 3: an already-notified retired loss leaves only cancellation observers until restore settles the cycle', () => {
  const f = fixtureControlsSetup();
  const api = f.panel();
  f.enter();
  f.gpu.lost = true;
  assert.equal(lossEvent(f), true);
  api.destroy();
  assert.deepEqual(f.host.children, [f.canvas]);
  assert.equal(f.gpu.disposals, 1);
  // The lost bit alone cannot distinguish an old notification from a new
  // pending one; passive restore settles that ambiguity without a writer.
  assert.deepEqual(contextListeners(f), [1, 1]);
  assert.equal(lossEvent(f, false), false);
  restoreFixture(f);
  assert.deepEqual(contextListeners(f), [0, 0]);
  assert.equal(f.gpu.draws.length, 1);
  assert.equal(f.gpu.requests, 1);
  assert.ok(f.canvas.hidden);
});

function setup(options = {}) {
  const doc = options.doc ?? new Document();
  const host = doc.createElement('div');
  const sibling = doc.createElement('p');
  sibling.textContent = 'Existing host child';
  host.append(sibling);
  if (options.attached !== false) doc.body.append(host);
  const actions = [];
  const panel = mountAnatomyControls(host, {
    compact: options.compact,
    onAction(action) { actions.push(action); options.onAction?.(action, panel); },
  });
  return { doc, host, sibling, panel, actions };
}

function get(host, tag, name) {
  const nodes = all(host);
  const found = nodes.find(node => node.tag === tag && (
    node.textContent === name || nodes.some(label => label.tag === 'label' && label.textContent === name && (
      label.contains(node) || (node.id && label.htmlFor === node.id)
    ))
  ));
  assert.ok(found, `Expected native ${tag}: ${name}`);
  return found;
}

function status(host) {
  const elements = all(host).filter(node => node.getAttribute('role') === 'status');
  assert.equal(elements.length, 1, 'one semantic status region');
  return elements[0];
}

function visibleText(host, value) {
  // Descendants are later in this traversal; prefer the literal leaf over a wrapper.
  return all(host).findLast(node => node.textContent === value && available(node));
}

const literal = 'Reference <sample> & "notes"';

test('labels render bounded literal strings, never markup or label-derived attributes', () => {
  const doc = new Document();
  const host = doc.createElement('div');
  const edge = '🦴'.repeat(60);
  const numbered = Array.from({ length: 19 }, (_, index) => `Label ${index}`);
  const offered = Object.freeze([null, false, 2, Symbol(), new String('boxed'), {}, '', ' \t ',
    '  Exact whitespace  ', literal, edge + 'x', edge, ...numbered]);
  assert.equal(renderReferenceLabels(host, offered), 16);
  assert.deepEqual(host.children.map(node => node.textContent), [
    '  Exact whitespace  ', literal, edge, ...numbered.slice(0, 13),
  ]);
  for (const label of host.children) {
    assert.equal(label.childElementCount, 0);
    for (const attr of ['id', 'title', 'href', 'tabindex', 'aria-label']) assert.equal(label.getAttribute(attr), null);
  }
  assert.equal(renderReferenceLabels(host, { 0: literal, length: 1 }), 0);
  assert.deepEqual(host.children, []);
  const stale = doc.createElement('button');
  stale.textContent = literal;
  host.append(stale);
  assert.equal(renderReferenceLabels(host, [literal]), 1);
  assert.ok(!host.contains(stale), 'do not preserve a stale focusable child with matching text');
});

test('OFF exposes only explicit opt-in; declining leaves the last host state', () => {
  const { host, panel, actions } = setup();
  const stops = () => all(host).filter(node => ['input', 'select', 'button', 'summary'].includes(node.tag) && available(node));
  const enable = get(host, 'button', 'Enable anatomy controls');
  assert.deepEqual(stops(), [enable]);
  panel.update(active({ enabled: 'true', labels: [literal] }));
  assert.deepEqual(stops(), [enable]);
  assert.equal(visibleText(host, literal), undefined);
  event(enable);
  assert.deepEqual(actions, []);
  press(enable);
  assert.deepEqual(actions, [{ type: 'enable' }]);
  assert.deepEqual(stops(), [enable]);
});

test('native display mode selection rejects Study and waits for host acceptance', () => {
  const { host, panel, actions } = setup();
  panel.update({ enabled: true, mode: 'study' });
  const legend = get(host, 'legend', 'Display mode');
  const motion = get(host, 'input', 'Motion');
  const anatomy = get(host, 'input', 'Anatomy');
  const study = get(host, 'input', 'Study');
  assert.equal(legend.parentElement.tag, 'fieldset');
  for (const radio of [motion, anatomy, study]) {
    assert.equal(radio.type, 'radio');
    assert.equal(radio.name, motion.name);
    assert.ok(legend.parentElement.contains(radio));
  }
  assert.ok(motion.checked);
  assert.ok(study.disabled);
  assert.ok(visibleText(host, 'Study is not available yet.'));
  assert.equal(available(get(host, 'summary', 'Anatomy options')), false);
  change(study, true);
  assert.deepEqual(actions, []);
  assert.equal(study.checked, false);
  assert.ok(motion.checked);
  change(anatomy, true);
  assert.deepEqual(actions, [{ type: 'mode', value: 'anatomy' }]);
  assert.ok(motion.checked);
  assert.equal(anatomy.checked, false);
  panel.update(active());
  assert.ok(anatomy.checked);
  assert.equal(motion.checked, false);
  change(motion, true);
  assert.deepEqual(actions.at(-1), { type: 'mode', value: 'motion' });
  assert.ok(anatomy.checked);
  press(get(host, 'button', 'Disable anatomy controls'));
  assert.deepEqual(actions.at(-1), { type: 'disable' });
  assert.ok(available(anatomy));
});

test('unavailable layers show a readable reason and reject changes', () => {
  const { doc, host, panel, actions } = setup();
  panel.update(active({ layers: { skull: true, eyes: true }, availableLayers: { skull: true, eyes: 1 } }));
  const boxes = names.map(name => get(host, 'input', name));
  assert.deepEqual(boxes.map(box => box.type), layerIds.map(() => 'checkbox'));
  assert.deepEqual(boxes.map(box => box.checked), [true, false, false, false, true, false]);
  assert.deepEqual(boxes.map(box => box.disabled), [false, true, true, true, true, true]);
  for (const box of boxes.slice(1)) {
    const reason = doc.getElementById(box.getAttribute('aria-describedby'));
    assert.ok(reason && available(reason) && /unavailable|not available/i.test(reason.textContent));
    change(box, !box.checked);
  }
  assert.deepEqual(actions, []);
  change(boxes[0], false);
  assert.deepEqual(actions, [{ type: 'layer', layer: 'skull', enabled: false }]);
  assert.equal(boxes[0].checked, true);
  panel.update({ enabled: true, mode: 'motion', availableLayers: { skull: true } });
  assert.equal(available(boxes[0]), false);
  change(boxes[0], true);
  assert.equal(actions.length, 1);
});

test('opacity falls back on invalid host numbers and emits only finite numeric intent', () => {
  const { host, panel, actions } = setup();
  panel.update(active({ opacity: '0.1' }));
  const opacity = get(host, 'input', 'Opacity');
  assert.deepEqual([opacity.type, +opacity.min, +opacity.max, +opacity.step], ['range', 0, 1, .01]);
  for (const invalid of [NaN, Infinity, -.01, 1.01, '0.1', null]) {
    panel.update(active({ opacity: invalid }));
    assert.equal(opacity.valueAsNumber, .5);
  }
  panel.update(active({ opacity: 0 }));
  assert.equal(opacity.valueAsNumber, 0);
  change(opacity, '1');
  assert.deepEqual(actions, [{ type: 'opacity', value: 1 }]);
  assert.equal(opacity.valueAsNumber, 0);
  for (const invalid of ['0.25', NaN, Infinity, 2, -1]) {
    Object.defineProperty(opacity, 'valueAsNumber', { configurable: true, value: invalid });
    event(opacity);
  }
  assert.equal(actions.length, 1);
});

test('split requires active Split with lens off; select changes are requests', () => {
  const { host, panel, actions } = setup();
  panel.update(active({ revealMode: 'mesh', lensMode: 'camera', split: 2 }));
  const reveal = get(host, 'select', 'Reveal mode');
  const lens = get(host, 'select', 'Lens mode');
  const split = get(host, 'input', 'Split position');
  assert.equal(reveal.value, 'xray');
  assert.equal(lens.value, 'off');
  assert.equal(split.valueAsNumber, .5);
  assert.ok(split.disabled);
  change(split, '.7');
  change(reveal, 'mesh');
  change(lens, 'camera');
  assert.deepEqual(actions, []);
  change(reveal, 'split');
  assert.deepEqual(actions, [{ type: 'reveal-mode', value: 'split' }]);
  assert.equal(reveal.value, 'xray');
  assert.ok(split.disabled);
  panel.update(active({ revealMode: 'split', split: .24 }));
  assert.equal(split.disabled, false);
  change(split, '.7');
  assert.deepEqual(actions.at(-1), { type: 'split', value: .7 });
  assert.equal(split.valueAsNumber, .24);
  change(lens, 'manual');
  assert.deepEqual(actions.at(-1), { type: 'lens-mode', value: 'manual' });
  assert.equal(lens.value, 'off');
  for (const lensMode of ['manual', 'fingertip']) {
    panel.update(active({ revealMode: 'split', lensMode }));
    assert.equal(lens.value, lensMode);
    assert.ok(split.disabled);
    change(split, '.7');
  }
  assert.equal(actions.length, 3);
  change(reveal, 'solid');
  assert.deepEqual(actions.at(-1), { type: 'reveal-mode', value: 'solid' });
  change(lens, 'off');
  assert.deepEqual(actions.at(-1), { type: 'lens-mode', value: 'off' });
});

test('manual lens creation is deliberate and clearing sends explicit null', () => {
  const { host, panel, actions } = setup();
  const snapshot = Object.freeze(active({ lensMode: 'manual', manualCenter: null }));
  panel.update(snapshot);
  const x = get(host, 'input', 'Manual lens horizontal');
  const y = get(host, 'input', 'Manual lens vertical');
  const clear = get(host, 'button', 'Clear manual lens');
  assert.deepEqual([x.valueAsNumber, y.valueAsNumber], [.5, .5]);
  assert.ok(clear.disabled);
  panel.update(active({ lensMode: 'manual', status: 'tracking-lost', labels: [literal] }));
  assert.deepEqual(actions, []);
  change(y, '.87');
  assert.deepEqual(actions, [{ type: 'manual-center', value: { x: .5, y: .87 } }]);
  assert.equal(y.valueAsNumber, .5);
  panel.update(active({ lensMode: 'manual', manualCenter: { x: .42, y: .87 } }));
  assert.equal(clear.disabled, false);
  press(clear);
  assert.deepEqual(actions.at(-1), { type: 'manual-center', value: null });
  assert.equal(x.valueAsNumber, .42);
  panel.update(active({ lensMode: 'off' }));
  assert.equal(available(y), false);
  change(x, '.1');
  event(clear, 'click');
  assert.equal(actions.length, 2);
  assert.equal(snapshot.manualCenter, null);
});

test('axis edits preserve the exact other host value, not the snapped DOM value', () => {
  const { host, panel, actions } = setup();
  const point = Object.freeze({ x: .375, y: .625 });
  panel.update(Object.freeze(active({ lensMode: 'fingertip', manualCenter: point })));
  const x = get(host, 'input', 'Manual lens horizontal');
  const y = get(host, 'input', 'Manual lens vertical');
  assert.notEqual(x.valueAsNumber, point.x);
  assert.notEqual(y.valueAsNumber, point.y);
  change(x, '.91');
  change(y, '.16');
  assert.deepEqual(actions, [
    { type: 'manual-center', value: { x: .91, y: .625 } },
    { type: 'manual-center', value: { x: .375, y: .16 } },
  ]);
  assert.deepEqual(point, { x: .375, y: .625 });
  let read = 0;
  for (const invalidPoint of [Object.create({ x: .2, y: .8 }), { x: .2, y: '0.8' },
    { x: -1, y: .2 }, { x: .2, y: Infinity }, { x: .2, get y() { read++; return .8; } }]) {
    panel.update(active({ lensMode: 'fingertip', manualCenter: invalidPoint }));
    assert.deepEqual([x.valueAsNumber, y.valueAsNumber], [.5, .5]);
  }
  assert.equal(read, 0);
  assert.equal(actions.length, 2);
});

test('tracking loss, unavailability and error require an explicit active recovery snapshot with labels', () => {
  const { host, panel, actions } = setup();
  const labels = Object.freeze([literal]);
  panel.update(active({ labels }));
  const first = visibleText(host, literal);
  assert.ok(first, 'active Anatomy displays the provided literal label');
  assert.equal(first.childElementCount, 0);
  for (const problem of ['tracking-lost', 'unavailable', 'error']) {
    panel.update(active({ status: problem, labels }));
    assert.equal(all(host).some(node => node.textContent === literal), false);
    panel.update(active({ status: 'loading', labels }));
    assert.equal(visibleText(host, literal), undefined);
    panel.update(active());
    assert.equal(visibleText(host, literal), undefined);
    panel.update({ enabled: true, mode: 'motion', status: 'ready', labels });
    assert.equal(visibleText(host, literal), undefined);
    // Recovery is an explicit snapshot, not an identity/timestamp comparison.
    panel.update(active({ labels }));
    assert.ok(visibleText(host, literal));
  }
  panel.update(active({ labels: [null, '    '] }));
  assert.equal(visibleText(host, literal), undefined);
  panel.update(active({ labels }));
  panel.update({ enabled: true, mode: 'motion', status: 'ready', labels });
  assert.equal(visibleText(host, literal), undefined);
  assert.deepEqual(actions, []);
});

test('semantic status is polite, stable on frame updates, and Retry is deliberate', () => {
  const { host, panel, actions } = setup({ compact: true });
  panel.update(active({ status: 'unrecognized' }));
  const region = status(host);
  assert.ok(available(region));
  assert.ok([null, 'polite'].includes(region.getAttribute('aria-live')));
  const idle = region.textContent;
  assert.ok(idle.trim());
  panel.update(active({ status: 'idle', frame: 1 }));
  assert.equal(region.textContent, idle);
  panel.update(active({ status: 'loading', message: literal }));
  assert.notEqual(region.textContent, idle);
  assert.ok(!region.textContent.includes(literal));
  const writes = region.textWrites;
  panel.update(active({ status: 'loading', frame: 2, labels: [] }));
  assert.equal(region.textWrites, writes);
  assert.ok(visibleText(host, 'Educational reference only. Not patient anatomy.'));
  const retry = get(host, 'button', 'Retry');
  event(retry, 'click');
  assert.deepEqual(actions, []);
  for (const failure of ['unavailable', 'error']) {
    panel.update(active({ status: failure }));
    assert.ok(available(retry));
    press(retry);
  }
  assert.deepEqual(actions, [{ type: 'retry' }, { type: 'retry' }]);
  panel.update(active({ status: 'tracking-lost' }));
  assert.equal(available(retry), false);
});

test('compact disclosure keeps user expansion over updates and blocks closed controls', () => {
  const { host, panel, actions } = setup({ compact: true });
  panel.update(active());
  const summary = get(host, 'summary', 'Anatomy options');
  const reset = get(host, 'button', 'Reset visual fit');
  assert.equal(summary.parentElement.tag, 'details');
  assert.equal(summary.parentElement.open, false);
  assert.ok(available(summary));
  assert.ok(available(status(host)));
  assert.equal(available(reset), false);
  event(reset, 'click');
  assert.deepEqual(actions, []);
  press(summary);
  panel.update(active({ opacity: .2 }));
  assert.equal(summary.parentElement.open, true);
  assert.ok(available(reset));
  press(reset);
  assert.deepEqual(actions, [{ type: 'reset-fit' }]);
  press(summary);
  panel.update(active({ status: 'ready', opacity: .3 }));
  assert.equal(summary.parentElement.open, false);
  assert.equal(available(reset), false);
});

test('focus stays outside, persists on a usable control and recovers from hidden choices', () => {
  const { doc, host, panel } = setup({ onAction(action, api) {
    if (action.type === 'enable') api.update({ enabled: true });
    if (action.type === 'disable') api.update({ enabled: false });
  } });
  const outside = doc.createElement('button');
  doc.body.append(outside);
  outside.focus();
  panel.update(active());
  assert.equal(doc.activeElement, outside);
  const opacity = get(host, 'input', 'Opacity');
  opacity.focus();
  panel.update(active({ opacity: .25 }));
  assert.equal(doc.activeElement, opacity);
  panel.update({ enabled: true, mode: 'motion' });
  const motion = get(host, 'input', 'Motion');
  assert.equal(doc.activeElement, motion);
  const disable = get(host, 'button', 'Disable anatomy controls');
  disable.focus();
  press(disable);
  const enable = get(host, 'button', 'Enable anatomy controls');
  assert.equal(doc.activeElement, enable);
  press(enable);
  assert.equal(doc.activeElement, motion);
});

test('two mounts keep their native radio groups and all DOM references separate', () => {
  const a = setup({ attached: false });
  const b = setup({ doc: a.doc, attached: false });
  a.doc.body.append(a.host, b.host);
  a.panel.update(active());
  b.panel.update({ enabled: true, mode: 'motion' });
  const allNodes = all(a.doc.body);
  const ids = allNodes.map(node => node.id).filter(Boolean);
  assert.equal(new Set(ids).size, ids.length);
  const entries = allNodes.flatMap(node => ['for', 'aria-labelledby', 'aria-describedby', 'aria-controls'].flatMap(attr => {
    const value = node.getAttribute(attr);
    return value ? value.split(/\s+/) : [];
  }));
  assert.ok(entries.length > 0);
  for (const id of entries) assert.equal(ids.filter(value => value === id).length, 1);
  assert.ok(get(a.host, 'input', 'Anatomy').checked);
  assert.ok(get(b.host, 'input', 'Motion').checked);
  assert.notEqual(get(a.host, 'input', 'Motion').name, get(b.host, 'input', 'Motion').name);
  assert.equal(a.sibling.textContent, 'Existing host child');
  assert.equal(b.sibling.textContent, 'Existing host child');
});

test('destroy retires old listeners without touching host siblings or a later mount', () => {
  const { host, sibling, panel, actions } = setup();
  const old = get(host, 'button', 'Enable anatomy controls');
  press(old);
  assert.deepEqual(actions, [{ type: 'enable' }]);
  host.remove();
  event(old, 'click');
  assert.equal(actions.length, 1, 'detached panel cannot emit intent');
  panel.destroy();
  panel.destroy();
  panel.update(active({ labels: [literal] }));
  assert.deepEqual(host.children, [sibling]);
  host.ownerDocument.body.append(host, old);
  const next = mountAnatomyControls(host, { onAction: action => actions.push(action) });
  event(old, 'click');
  press(get(host, 'button', 'Enable anatomy controls'));
  assert.deepEqual(actions, [{ type: 'enable' }, { type: 'enable' }]);
  next.destroy();
  assert.deepEqual(host.children, [sibling]);
});

test('a synchronous host update wins over the native choice and over later caller mutation', () => {
  const view = active({ opacity: .35, availableLayers: { skull: true } });
  const { host, panel, actions } = setup({ onAction(action, api) {
    if (action.type === 'opacity') api.update(Object.freeze(active({ opacity: .44 })));
  } });
  panel.update(view);
  view.opacity = 1;
  view.availableLayers.skull = false;
  const skull = get(host, 'input', 'Skull');
  change(skull, true);
  assert.deepEqual(actions, [{ type: 'layer', layer: 'skull', enabled: true }]);
  const opacity = get(host, 'input', 'Opacity');
  assert.equal(opacity.valueAsNumber, .35);
  event(opacity, 'input');
  assert.equal(actions.length, 1);
  change(opacity, '.6');
  assert.deepEqual(actions.at(-1), { type: 'opacity', value: .6 });
  assert.equal(opacity.valueAsNumber, .44);
  assert.ok(skull.disabled);
});

test('I2: script-only buttons do not opt in, retry, reset or clear', () => {
  const { host, panel, actions } = setup();
  get(host, 'button', 'Enable anatomy controls').click();
  panel.update(active({ status: 'error', lensMode: 'manual', manualCenter: { x: .3, y: .7 } }));
  for (const name of ['Retry', 'Reset visual fit', 'Clear manual lens', 'Disable anatomy controls']) {
    get(host, 'button', name).click();
  }
  assert.deepEqual(actions, [], 'script-only buttons must not request host action');
});

test('I2: synthetic choice and range events are rejected and restored', () => {
  const { host, panel, actions } = setup();
  panel.update(active({ opacity: .35, availableLayers: { skull: true } }));
  const reveal = get(host, 'select', 'Reveal mode');
  const opacity = get(host, 'input', 'Opacity');
  const skull = get(host, 'input', 'Skull');
  const motion = get(host, 'input', 'Motion');
  reveal.value = 'solid';
  opacity.value = '.77';
  skull.checked = true;
  motion.checked = true;
  event(reveal);
  // Set each mutation right before its event: rollback of another control can
  // legally restore the entire mounted snapshot.
  opacity.value = '.77'; event(opacity);
  skull.checked = true; event(skull);
  motion.checked = true; event(motion);
  assert.deepEqual(actions, [], 'direct synthetic changes must not reach the sink');
  assert.deepEqual([reveal.value, opacity.valueAsNumber, skull.checked, motion.checked], ['xray', .35, false, false]);
  opacity.value = '.91'; event(opacity, 'input');
  assert.equal(opacity.valueAsNumber, .35, 'an untrusted preview does not become displayed state');
});

test('I2: reject trusted toggle changes caused by either kind of script click', async () => {
  const { host, panel, actions } = setup();
  panel.update(active({ availableLayers: { skull: true } }));
  const skull = get(host, 'input', 'Skull');
  const motion = get(host, 'input', 'Motion');
  const anatomy = get(host, 'input', 'Anatomy');
  for (const cancelable of [true, false]) {
    skull.click({ cancelable });
    motion.click({ cancelable });
  }
  skull.checked = true;
  skull.click();
  await Promise.resolve();
  assert.deepEqual(actions, [], 'script clicks must not launder origin through trusted toggle change');
  assert.deepEqual([skull.checked, motion.checked, anatomy.checked], [false, false, true]);
  press(skull);
  press(motion);
  assert.deepEqual(actions, [{ type: 'layer', layer: 'skull', enabled: true }, { type: 'mode', value: 'motion' }]);
});

const pointer = (node, name, pointerId = 4) => event(node, name, true, { pointerId, isPrimary: true, button: 0 });
const preview = (node, value) => { node.value = value; event(node, 'input', true); };
const release = node => { pointer(node, 'pointerup'); event(node, 'change', true); };

for (const [name, initial, passive, shown, expected] of [
  ['Opacity', { opacity: .35 }, {}, .35, { type: 'opacity', value: .83 }],
  ['Split position', { revealMode: 'split', split: .28 }, {}, .28, { type: 'split', value: .83 }],
  ['Manual lens horizontal', { status: 'tracking-lost', lensMode: 'fingertip', manualCenter: { x: .375, y: .61 } },
    { manualCenter: { x: .375, y: .625 } }, .38, { type: 'manual-center', value: { x: .83, y: .625 } }],
  ['Manual lens vertical', { lensMode: 'manual', manualCenter: { x: .37, y: .625 } },
    { manualCenter: { x: .375, y: .625 } }, .63, { type: 'manual-center', value: { x: .375, y: .83 } }],
]) {
  test(`I1: passive snapshot preserves the ${name} native preview`, () => {
    const { host, panel, actions } = setup();
    panel.update(active(initial));
    const input = get(host, 'input', name);
    const visibleValue = input.parentElement.children.at(-1).tag === 'p'
      ? input.parentElement.children.at(-2) : input.parentElement.children.at(-1);
    pointer(input, 'pointerdown');
    preview(input, '.83');
    panel.update(active({ ...initial, ...passive, labels: ['Different label'], frame: 8 }));
    assert.equal(input.valueAsNumber, .83, 'passive host refresh must not rewind a native edit');
    assert.equal(visibleValue.textContent, '0.83');
    assert.deepEqual(actions, []);
    release(input);
    assert.deepEqual(actions, [expected]);
    assert.equal(input.valueAsNumber, shown, 'decline restores the latest committed value');
    assert.equal(visibleValue.textContent, String(shown));
  });
}

test('I1: authoritative change cancels the old edit; a fresh native intent still works', () => {
  const { host, panel, actions } = setup({ onAction(action, api) { api.update(active({ opacity: .44 })); } });
  panel.update(active({ opacity: .35 }));
  const input = get(host, 'input', 'Opacity');
  pointer(input, 'pointerdown');
  preview(input, '.8');
  panel.update(active({ opacity: .41 }));
  assert.equal(input.valueAsNumber, .41);
  preview(input, '.9');
  release(input);
  assert.deepEqual(actions, [], 'continuing the superseded gesture must not commit');
  assert.equal(input.valueAsNumber, .41);
  change(input, '.43');
  assert.deepEqual(actions, [{ type: 'opacity', value: .43 }]);
  assert.equal(input.valueAsNumber, .44, 'synchronous host update wins');
});

test('I1: split unavailability and pointer cancellation do not leave a stale commit', () => {
  const { host, panel, actions } = setup();
  const committed = active({ revealMode: 'split', split: .2 });
  panel.update(committed);
  const input = get(host, 'input', 'Split position');
  pointer(input, 'pointerdown'); preview(input, '.8');
  panel.update({ ...committed, lensMode: 'manual' });
  assert.ok(input.disabled);
  panel.update(committed);
  preview(input, '.9'); release(input);
  assert.deepEqual(actions, [], 'eligibility restored before release must not revive the cancelled preview');
  for (const terminal of ['pointercancel', 'lostpointercapture']) {
    pointer(input, 'pointerdown'); preview(input, '.8');
    pointer(input, terminal);
    assert.equal(input.valueAsNumber, .2);
    preview(input, '.9'); release(input);
    assert.deepEqual(actions, [], 'cancelled pointer cannot authorize a later change');
  }
  pointer(input, 'pointerdown'); preview(input, '.6'); release(input);
  assert.deepEqual(actions, [{ type: 'split', value: .6 }]);
  assert.equal(input.valueAsNumber, .2);
});

test('I1/I2: a synthetic event cannot steal or replace a native preview', () => {
  const { host, panel, actions } = setup();
  panel.update(active({ opacity: .35 }));
  const opacity = get(host, 'input', 'Opacity');
  const reveal = get(host, 'select', 'Reveal mode');
  pointer(opacity, 'pointerdown'); preview(opacity, '.81');
  reveal.value = 'solid'; event(reveal);
  opacity.value = '.93'; event(opacity, 'input');
  opacity.value = '.94'; event(opacity);
  assert.deepEqual(actions, [], 'a live pointer does not authorize synthetic activity');
  assert.deepEqual([opacity.valueAsNumber, reveal.value], [.81, 'xray']);
  release(opacity);
  assert.deepEqual(actions, [{ type: 'opacity', value: .81 }]);
  assert.equal(opacity.valueAsNumber, .35);
});

for (const phase of ['ancestor input capture', 'ancestor pointerup bubble']) {
  test(`R3 I1: ${phase} must preserve the pending native commit`, () => {
    const { host, panel, actions } = setup();
    panel.update(active({ opacity: .35 }));
    const input = get(host, 'input', 'Opacity');
    pointer(input, 'pointerdown');
    input.value = '.83'; // The native thumb value exists before the target hook.
    if (phase === 'ancestor pointerup bubble') {
      event(input, 'input', true);
      pointer(input, 'pointerup');
    }
    panel.update(active({ opacity: .35, labels: ['Frame'] }));
    assert.equal(input.valueAsNumber, .83, 'a passive snapshot must leave the pending native value intact');
    assert.equal(input.parentElement.children.at(-1).textContent, '0.83');
    assert.deepEqual(actions, []);
    if (phase === 'ancestor input capture') {
      event(input, 'input', true);
      pointer(input, 'pointerup');
    }
    event(input, 'change', true);
    assert.deepEqual(actions, [{ type: 'opacity', value: .83 }]);
    assert.equal(input.valueAsNumber, .35);
  });
}

for (const [key, hostValue, staleValue, expected] of [
  ['ArrowRight', .41, '.91', [{ type: 'opacity', value: .42 }]],
  ['Home', 0, '.89', []],
]) {
  test(`R3 I1: ${key} does not revive a still-held superseded pointer`, () => {
    const { host, panel, actions } = setup();
    panel.update(active({ opacity: .35 }));
    const input = get(host, 'input', 'Opacity');
    pointer(input, 'pointerdown'); preview(input, '.83');
    panel.update(active({ opacity: hostValue }));
    if (key === 'ArrowRight') change(input, '.42');
    else {
      event(input, 'keydown', true, { key });
      event(input, 'keyup', true, { key });
    }
    assert.deepEqual(actions, expected, 'only an actual keyboard change is deliberate');
    pointer(input, 'pointermove'); preview(input, staleValue); release(input);
    assert.deepEqual(actions, expected, 'the superseded pointer cannot emit after the key');
    assert.equal(input.valueAsNumber, hostValue);
    pointer(input, 'pointerdown'); preview(input, '.65'); release(input);
    assert.deepEqual(actions, [...expected, { type: 'opacity', value: .65 }]);
  });
}

for (const [name, genuine] of [['Skull', { type: 'layer', layer: 'skull', enabled: true }],
  ['Motion', { type: 'mode', value: 'motion' }]]) {
  test(`R3 I2: ${name} needs an observed native origin, not just trusted default events`, () => {
    const { host, panel, actions } = setup();
    panel.update(active({ availableLayers: { skull: true } }));
    const input = get(host, 'input', name);
    input.click({ stopsBeforeTarget: true });
    assert.deepEqual(actions, [], 'no origin was observed for the browser default input/change');
    assert.equal(input.checked, false);
    assert.ok(get(host, 'input', 'Anatomy').checked);
    press(input);
    assert.deepEqual(actions, [genuine]);
  });
}

test('R3 Q1: a rejected Jaw click cannot turn a genuine Skull selection off', async () => {
  const { host, panel, actions } = setup();
  panel.update(active({ availableLayers: { skull: true, jaw: true } }));
  const skull = get(host, 'input', 'Skull');
  const jaw = get(host, 'input', 'Jaw');
  skull.addEventListener('click', () => jaw.dispatchEvent(modeledEvent('click', false, {}, true)), { once: true });
  skull.checked = true;
  event(skull, 'click', true);
  await Promise.resolve(); // Model Chromium's microtask checkpoint before default input/change.
  event(skull, 'input', true);
  event(skull, 'change', true);
  assert.deepEqual(actions, [{ type: 'layer', layer: 'skull', enabled: true }]);
  assert.equal(skull.checked, false, 'decline restores the host checkbox');
  assert.equal(jaw.checked, false);
});

test('R3 Q1: a rejected Jaw input cannot rewind a genuine Opacity key change', () => {
  const { host, panel, actions } = setup();
  panel.update(active({ opacity: .35, availableLayers: { jaw: true } }));
  const opacity = get(host, 'input', 'Opacity');
  const jaw = get(host, 'input', 'Jaw');
  opacity.addEventListener('input', () => event(jaw, 'input'), { once: true });
  change(opacity, '.36');
  assert.deepEqual(actions, [{ type: 'opacity', value: .36 }]);
  assert.equal(opacity.valueAsNumber, .35, 'only the Opacity commit reprojects its decline');
});

for (const [name, requested] of [
  ['Skull', { type: 'layer', layer: 'skull', enabled: true }],
  ['Motion', { type: 'mode', value: 'motion' }],
]) {
  test(`R4: ${name} returns to the host display after an incomplete change and accepts the next click`, () => {
    const { doc, host, panel, actions } = setup();
    const view = active({ availableLayers: { skull: true } });
    panel.update(view);
    const control = get(host, 'input', name);
    const motion = get(host, 'input', 'Motion');
    const anatomy = get(host, 'input', 'Anatomy');
    const skull = get(host, 'input', 'Skull');
    control.focus();
    control.addEventListener('input', () => {
      panel.update(view);
      assert.ok(control.checked, 'a refresh during native input preserves the pending choice');
    }, { once: true });
    // Model a normal click whose change did not reach this control.
    control.click({ trusted: true, withholdChange: true });
    assert.deepEqual(actions, [], 'no delivered change means no intent');
    doc.paint();
    panel.update({ ...view, labels: ['Passive refresh'] });
    assert.deepEqual([skull.checked, motion.checked, anatomy.checked], [false, false, true],
      'post-interaction snapshot must restore the committed checkbox and radio display');
    assert.ok(visibleText(host, 'Current display mode: Anatomy.'));
    assert.equal(doc.activeElement, control);
    assert.deepEqual(actions, [], 'passive refresh must not emit intent');
    press(control);
    assert.deepEqual(actions, [requested], 'the following click must request the correct selection once');
    assert.deepEqual([skull.checked, motion.checked, anatomy.checked], [false, false, true],
      'declining the fresh choice restores the host display');
    doc.paint();
    assert.deepEqual(actions, [requested]);
  });
}
