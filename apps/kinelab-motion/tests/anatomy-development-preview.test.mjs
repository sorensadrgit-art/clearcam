import assert from 'node:assert/strict';
import test from 'node:test';
import { mountDevelopmentPreview } from '../src/anatomy/dev-preview.mjs';
import { createDevelopmentBodySurface } from '../src/anatomy/dev-body-surface.mjs';
import { createDevelopmentLiveBridge } from '../src/anatomy/dev-live-bridge.mjs';
import { mountDevelopmentStudy } from '../src/anatomy/dev-study-panel.mjs';

function documentFixture() {
  class Node extends EventTarget {
    constructor(doc) { super(); this.ownerDocument = doc; this.children = []; }
    append(...children) { this.children.push(...children); for (const node of children) node.parent = this; }
    replaceChildren(...children) { this.children = []; this.append(...children); }
    before(node) { this.parent.append(node); }
    remove() { if (this.parent) this.parent.children = this.parent.children.filter(node => node !== this); }
    setAttribute(key, value) { (this.attributes ??= {})[key] = value; }
    getAttribute(key) { return this.attributes?.[key] ?? null; }
    get isConnected() { return this.ownerDocument.body.contains(this); }
    contains(node) { return node === this || this.children.some(child => child.contains(node)); }
    focus() { this.ownerDocument.activeElement = this; }
    showModal() { this.open = true; }
    close() { this.open = false; }
  }
  const doc = new EventTarget();
  doc.visibilityState = 'visible';
  doc.defaultView = new EventTarget();
  doc.createElement = tag => Object.assign(new Node(doc), { tagName: tag.toUpperCase(), localName: tag });
  doc.createElementNS = (ns, tag) => {
    assert.equal(ns, 'http://www.w3.org/2000/svg');
    return doc.createElement(tag);
  };
  doc.head = doc.createElement('head');
  doc.body = doc.createElement('body');
  const find = (node, by) => by(node) ? node : node.children.map(child => find(child, by)).find(Boolean);
  return { doc, find: by => find(doc.body, by) };
}

function rig({ initialState = 'idle', loadStudy = null } = {}) {
  const { doc, find } = documentFixture();
  const anchor = doc.createElement('div');
  doc.body.append(anchor);
  let camera = initialState;
  let readOptions;
  const events = [];
  const preview = mountDevelopmentPreview({
    anchor, canvas: {}, video: { style: { transform: 'scaleX(-1)' } }, cameraState: () => camera,
    stopLive() { events.push(['stop']); camera = 'idle'; },
    loadStudy: loadStudy ? () => loadStudy(events) : async () => {
      events.push(['study-import', camera]);
      return {
        mountDevelopmentStudy({ stopLive, onReturn }) {
          events.push(['study-mount', camera]);
          return {
            async open() { await stopLive(); events.push(['study-open', camera, preview.blocksCamera]); return true; },
            dispose() { events.push(['study-dispose']); },
            onReturn,
          };
        },
      };
    },
    makeLiveBridge(options) {
      readOptions = options.readOptions;
      return {
        ready: true,
        async sync(packet) { events.push(['sync', packet]); return packet.active && packet.config.enabled; },
        offerBody(frame) { events.push(['offer', frame]); },
        render(time) { events.push(['render', time]); },
        dispose() { events.push(['live-dispose']); },
      };
    },
  });
  return { preview, events, doc, find, readOptions, setCamera: value => { camera = value; } };
}

const task = () => new Promise(resolve => setImmediate(resolve));
const click = node => node.dispatchEvent(new Event('click'));
const change = node => node.dispatchEvent(new Event('change'));

test('the marked local page can be mounted without enabling an overlay; explicit opt-in respects visibility', async () => {
  const { preview, doc, find, events, readOptions } = rig();
  await preview.sync({ active: true, sessionToken: 3 });
  assert.equal(events.at(-1)[1].config.enabled, false);
  const toggle = find(node => node.id === 'anatomy-dev-body');
  toggle.checked = true;
  change(toggle);
  await task();
  assert.equal(events.at(-1)[1].config.enabled, true);
  assert.equal(readOptions().mirrored, true);
  doc.visibilityState = 'hidden';
  doc.dispatchEvent(new Event('visibilitychange'));
  await task();
  assert.equal(events.at(-1)[1].active, false);
  preview.dispose();
  assert.equal(events.at(-1)[0], 'live-dispose');
  assert.equal(find(node => node.id === 'anatomy-dev-body'), undefined);
});

test('opening Study releases a live camera before importing; returning disposes without starting', async () => {
  const { preview, find, events, doc } = rig({ initialState: 'live' });
  const study = find(node => node.textContent === 'Open Study');
  click(study);
  await task();
  assert.equal(preview.blocksCamera, true);
  assert.deepEqual(events.filter(([type]) => type !== 'sync'), [
    ['stop'], ['study-import', 'idle'], ['study-mount', 'idle'], ['study-open', 'idle', true],
  ]);
  click(find(node => node.textContent === 'Close Study'));
  await task();
  assert.equal(preview.blocksCamera, false);
  assert.equal(doc.activeElement, study);
  assert.equal(events.filter(([type]) => type === 'stop').length, 1);
  assert.ok(events.some(([type]) => type === 'study-dispose'));
  preview.dispose();
});

test('an outstanding permission request cannot load Study and a closed pending import cannot mount late', async () => {
  let send;
  const pending = new Promise(resolve => { send = resolve; });
  const { preview, find, events, setCamera } = rig({
    initialState: 'pending', loadStudy: seen => { seen.push(['study-import']); return pending; },
  });
  const study = find(node => node.textContent === 'Open Study');
  click(study);
  assert.equal(preview.blocksCamera, false);
  assert.ok(!events.some(([type]) => type === 'study-import'));
  setCamera('idle');
  click(study);
  assert.equal(preview.blocksCamera, true);
  click(find(node => node.textContent === 'Close Study'));
  let mounted = 0;
  send({ mountDevelopmentStudy() { mounted++; throw new Error('a closed import mounted Study'); } });
  await task();
  assert.equal(mounted, 0);
  assert.equal(preview.blocksCamera, false);
  preview.dispose();
});

test('the parent preview connects real Body drawing, camera-free Study, and a practical without capture', async () => {
  const { doc, find } = documentFixture();
  const anchor = doc.createElement('div');
  doc.body.append(anchor);
  let camera = 'live', stops = 0, contexts = 0, strokes = 0, preview;
  const context = Object.fromEntries([
    'save', 'restore', 'setTransform', 'clearRect', 'beginPath', 'rect', 'clip', 'moveTo', 'lineTo',
    'closePath', 'arc', 'quadraticCurveTo', 'fill', 'fillText',
  ].map(name => [name, () => {}]));
  context.stroke = () => { strokes++; };
  const canvas = { width: 320, height: 240, hidden: true, getContext(kind) {
    assert.equal(kind, '2d');
    contexts++;
    return context;
  } };
  const video = { videoWidth: 1280, videoHeight: 720, clientWidth: 320, clientHeight: 240, style: {} };
  const errors = [];
  preview = mountDevelopmentPreview({
    anchor, canvas, video, cameraState: () => camera,
    stopLive() {
      stops++;
      camera = 'idle';
      void preview.sync({ active: false, sessionToken: 8 });
    },
    onError: error => errors.push(error),
    makeLiveBridge: options => createDevelopmentLiveBridge({ ...options, clock: () => 120,
      loadSurface: async () => createDevelopmentBodySurface }),
    loadStudy: async () => ({ mountDevelopmentStudy }),
  });
  const live = { active: true, sessionToken: 7 };
  assert.equal(await preview.sync(live), false);
  assert.equal(contexts, 0);
  const enabled = find(node => node.id === 'anatomy-dev-body');
  enabled.checked = true;
  change(enabled);
  assert.equal(await preview.sync(live), true);
  const image = Array(33).fill(null);
  image[11] = { x: .25, y: .21, z: 0 };
  image[13] = { x: .3, y: .45, z: 0 };
  preview.offerBody({ sessionToken: 7, timeMs: 100, width: 1280, height: 720,
    quality: 'partial', image, world: null });
  preview.render(120);
  assert.equal(contexts, 1);
  assert.ok(strokes > 0);
  assert.equal(canvas.hidden, false);

  const study = find(node => node.textContent === 'Open Study');
  click(study);
  await task();
  assert.equal(stops, 1);
  assert.equal(canvas.hidden, true);
  assert.equal(camera, 'idle');
  assert.equal(preview.blocksCamera, true);
  assert.ok(find(node => node.localName === 'svg'));
  assert.ok(find(node => /Licensed anatomical references.*unavailable/.test(node.textContent)));
  click(find(node => node.textContent === 'Start practical'));
  assert.ok(find(node => node.textContent === 'Submit answer'));
  click(find(node => node.textContent === 'Return to Motion'));
  assert.equal(preview.blocksCamera, false);
  assert.equal(doc.activeElement, study);
  assert.equal(stops, 1);
  assert.equal(canvas.hidden, true);
  assert.deepEqual(errors, []);
  preview.dispose();
});

test('optional overload stops sampling and survives tab visibility until the operator resumes', async () => {
  const { doc, find } = documentFixture();
  const anchor = doc.createElement('div');
  doc.body.append(anchor);
  let clock = 0, contexts = 0, paints = 0, layouts = 0;
  const context = Object.fromEntries([
    'save', 'restore', 'setTransform', 'clearRect', 'beginPath', 'rect', 'clip', 'moveTo', 'lineTo',
    'closePath', 'arc', 'quadraticCurveTo', 'fill', 'fillText',
  ].map(name => [name, () => {}]));
  context.stroke = () => { paints++; clock += 14; };
  const canvas = { width: 320, height: 240, hidden: true, getContext() { contexts++; return context; } };
  const video = { videoWidth: 1280, videoHeight: 720, get clientWidth() { layouts++; return 320; }, clientHeight: 240, style: {} };
  const preview = mountDevelopmentPreview({
    anchor, canvas, video, cameraState: () => 'live', stopLive() { assert.fail('budget must not touch Motion'); },
    makeLiveBridge: options => createDevelopmentLiveBridge({ ...options, clock: () => clock,
      loadSurface: async () => createDevelopmentBodySurface }),
  });
  const state = { active: true, sessionToken: 4 };
  const toggle = find(node => node.id === 'anatomy-dev-body');
  toggle.checked = true;
  change(toggle);
  assert.equal(await preview.sync(state), true);
  const image = Array(33).fill(null);
  image[11] = { x: 0.25, y: 0.21, z: 0 };
  image[13] = { x: 0.30, y: 0.45, z: 0 };
  function tick(time) {
    clock = time;
    preview.offerBody({ sessionToken: state.sessionToken, timeMs: time, width: 1280, height: 720,
      quality: 'partial', image, world: null });
    preview.render(time);
  }
  for (const time of [100, 220, 340, 560, 780, 1000]) tick(time);
  assert.equal(canvas.hidden, true);
  assert.equal(preview.ready, false, 'overload must stop upstream optional sampling');
  const after = [contexts, paints, layouts];
  preview.offerBody({ get sessionToken() { assert.fail('suspended bridge read a Motion sample'); } });
  tick(1200);
  doc.visibilityState = 'hidden';
  doc.dispatchEvent(new Event('visibilitychange'));
  doc.visibilityState = 'visible';
  doc.dispatchEvent(new Event('visibilitychange'));
  assert.equal(await preview.sync(state), false);
  tick(1400);
  assert.deepEqual([contexts, paints, layouts], after);
  assert.equal(find(node => node.textContent === 'Resume Body reference').hidden, false);
  click(find(node => node.textContent === 'Resume Body reference'));
  assert.equal(await preview.sync(state), true);
  tick(1600);
  assert.equal(canvas.hidden, false);
  assert.ok(paints > after[1]);
  assert.equal(find(node => node.textContent === 'Resume Body reference').hidden, true);
  preview.dispose();
});
