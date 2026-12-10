import { createQualifiedLiveScene } from './anatomy/qualified-live-scene.mjs';
import { computeFrameAngles } from './biomechanics/frame-angles.mjs';

const expect = (condition, message) => { if (!condition) throw new Error(message); };
const equal = (actual, wanted, message) => expect(JSON.stringify(actual) === JSON.stringify(wanted),
  `${message}: expected ${JSON.stringify(wanted)}, got ${JSON.stringify(actual)}`);
const deferred = () => Promise.withResolvers();
const bounded = async (promise, label) => {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`Timed out: ${label}`)), 5000);
    })]);
  } finally { clearTimeout(timer); }
};
const event = (element, name) => new Promise(resolve => element.addEventListener(name, resolve, { once: true }));

// Empty invented GLB; the injected decoder returns a procedural marker, never a real mesh.
function emptyGlb() {
  const json = new TextEncoder().encode('{"asset":{"version":"2.0"},"scenes":[{}],"scene":0}');
  const size = Math.ceil(json.length / 4) * 4;
  const bytes = new Uint8Array(20 + size);
  const view = new DataView(bytes.buffer);
  [0x46546c67, 2, bytes.length, size, 0x4e4f534a].forEach((n, i) => view.setUint32(i * 4, n, true));
  bytes.fill(0x20, 20);
  bytes.set(json, 20);
  return bytes;
}

export async function witness() {
  const canvas = document.createElement('canvas');
  canvas.style.width = '40px';
  document.body.append(canvas);
  const gl = canvas.getContext('webgl2', { alpha: true, preserveDrawingBuffer: true });
  if (!gl) return { unavailable: 'WebGL2' };
  const extension = gl.getExtension('WEBGL_lose_context');
  if (!extension) return { unavailable: 'WEBGL_lose_context' };
  const neighbor = document.body.appendChild(document.createElement('canvas')).getContext('2d');
  const landmarks = Array(33).fill(null);
  landmarks[23] = { x: .25, y: .25 };
  landmarks[25] = { x: .25, y: .5 };
  landmarks[27] = { x: .5, y: .5 };
  const frame = { landmarks, width: 320, height: 240, mode: '2d' };
  const stock = computeFrameAngles(frame);
  equal(stock.angles.leftKnee, 90, 'stock reference angle');
  const getContext = HTMLCanvasElement.prototype.getContext;
  const raf = window.requestAnimationFrame;
  const coreFrames = [];
  const borrows = [];
  const resources = [];
  const rendererEvents = [];
  const submissions = [];
  let unsolicitedRaf = 0;
  HTMLCanvasElement.prototype.getContext = function(kind, ...args) {
    const context = getContext.call(this, kind, ...args);
    if (kind.includes('webgl')) borrows.push([this === canvas, kind, args[0]?.alpha, context === gl]);
    return context;
  };
  window.requestAnimationFrame = () => { unsolicitedRaf++; throw new Error('optional surface started a loop'); };
  const coreTick = label => bounded(new Promise((resolve, reject) => raf.call(window, () => {
    try {
      equal(computeFrameAngles(frame), stock, `stock measurement at ${label}`);
      neighbor.fillStyle = 'rgb(11,22,33)';
      neighbor.fillRect(coreFrames.length, 0, 1, 1);
      equal([...neighbor.getImageData(0, 0, 1, 1).data], [11, 22, 33, 255], `neighbor pixels at ${label}`);
      equal([...neighbor.getImageData(coreFrames.length, 0, 1, 1).data], [11, 22, 33, 255], `neighbor paint at ${label}`);
      coreFrames.push(label);
      resolve();
    } catch (error) { reject(error); }
  })), `caller tick: ${label}`);
  function pixel(x, y) {
    const rgba = new Uint8Array(4);
    gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
    equal(gl.getError(), gl.NO_ERROR, 'native pixel read');
    return [...rgba];
  }

  // Test double for only the injected Three-shaped interface. Native WebGL performs
  // allocation, loss/restoration and pixel operations; no Three runtime or shaders.
  class Object3D {
    parent = null;
    children = [];
    visible = true;
    position = { set(x, y) { this.x = x; this.y = y; } };
    matrix = { set(...values) { this.values = values; } };
    scale = { setScalar() {} };
    add(child) { this.children.push(child); child.parent = this; }
    remove(child) { this.children.splice(this.children.indexOf(child), 1); child.parent = null; }
  }
  class Camera extends Object3D { updateProjectionMatrix() {} }
  function threeDouble(generation, rgb) {
    return { REVISION: '160', Object3D, Group: Object3D, Scene: Object3D, OrthographicCamera: Camera,
      WebGLRenderer: class {
        dpr = 1;
        constructor(options) {
          expect(options.canvas === canvas && options.context === gl && options.alpha === true, 'did not receive caller-owned alpha context');
          rendererEvents.push(`open:${generation}`);
          // Exercise reassertion of transparent clear even when an underlying
          // renderer resets its clear state on a real browser restoration.
          this.reset = () => gl.clearColor(0, 0, 0, 1);
          canvas.addEventListener('webglcontextrestored', this.reset);
        }
        setClearColor(color, alpha) { gl.clearColor(0, 0, 0, alpha); }
        setSize(width, height, updateStyle) {
          expect(updateStyle === false, 'optional surface requested a style write');
          this.setDrawingBufferSize(width, height, this.dpr);
        }
        setDrawingBufferSize(width, height, dpr) {
          this.dpr = dpr;
          canvas.width = Math.floor(width * dpr);
          canvas.height = Math.floor(height * dpr);
        }
        clear() { gl.clear(gl.COLOR_BUFFER_BIT); }
        render(scene, camera) {
          const [position] = scene.children;
          const [root] = position.children;
          const [slot] = root.children;
          const marker = slot.children[0].children[0];
          submissions.push([generation, marker.name]);
          expect(!gl.isContextLost(), 'submitted into native loss before the DOM event');
          this.clear();
          if (!position.visible || !slot.visible) return;
          equal([camera.right, -camera.bottom], [canvas.width / this.dpr, canvas.height / this.dpr], 'camera not resized with backing store');
          const x = (position.position.x + slot.matrix.values[3]) * this.dpr;
          const y = (-position.position.y + slot.matrix.values[7]) * this.dpr;
          const previous = gl.getParameter(gl.COLOR_CLEAR_VALUE);
          gl.enable(gl.SCISSOR_TEST);
          gl.scissor(Math.floor(x), Math.floor(y), 2, 2);
          gl.clearColor(...rgb, 1);
          this.clear();
          gl.disable(gl.SCISSOR_TEST);
          gl.clearColor(...previous);
        }
        dispose() {
          canvas.removeEventListener('webglcontextrestored', this.reset);
          rendererEvents.push(`close:${generation}`);
        }
      },
    };
  }

  const bytes = emptyGlb();
  const sha256 = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
    byte => byte.toString(16).padStart(2, '0')).join('');
  const shape = 'synthetic-marker';
  const path = `assets/anatomy/fixture/${shape}.glb`;
  const row = () => ({ id: shape, path, sha256, bytes: bytes.length, metersPerUnit: 1,
    side: 'midline', parent: null, lod: 0,
    source: { url: 'https://metadata.example.test/procedural', version: 'test-1', assetId: shape, path: `${shape}.glb` },
    license: { id: 'CC0-1.0', attribution: 'Invented marker fixture', changes: 'None' },
  });
  const decodeEntered = deferred(), allowLateDecode = deferred(), latePackStarted = deferred();
  const finishLateClose = deferred(), bindingClosed = deferred();
  const cancelled = new AbortController();
  function open(generation, rgb) {
    const three = threeDouble(generation, rgb);
    const isPending = generation === 'pending';
    return createQualifiedLiveScene({ enabled: true, canvas, origin: location.origin,
      assetIds: [shape], manifest: { version: 1, assets: [row()] }, reviewedAssets: [row()],
      cancellation: isPending ? {
        get aborted() { return cancelled.signal.aborted; },
        onAbort(callback) {
          cancelled.signal.addEventListener('abort', callback);
          return () => cancelled.signal.removeEventListener('abort', callback);
        },
      } : undefined,
      fetch(url) {
        equal(url, `${location.origin}/${path}`, 'unexpected fixture byte request');
        return Object.defineProperty(new Response(bytes), 'url', { value: url });
      },
      createThree() { return { three,
        decodeGlb() {
          const root = new three.Object3D();
          root.name = generation;
          const pack = { root, dispose() {
            resources.push(`pack:${generation}`);
            if (isPending) {
              latePackStarted.resolve();
              return finishLateClose.promise.then(() => resources.push('pack:pending:finished'));
            }
          } };
          if (!isPending) return pack;
          decodeEntered.resolve();
          return allowLateDecode.promise.then(() => pack);
        },
        dispose() {
          resources.push(`binding:${generation}`);
          if (isPending) bindingClosed.resolve();
        },
      }; },
    });
  }
  const placement = x => [{ id: shape, matrix: [1, 0, 0, x, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] }];
  const transparent = [0, 0, 0, 0];
  const red = [255, 0, 0, 255], green = [0, 255, 0, 255];
  const size = () => [gl.drawingBufferWidth, gl.drawingBufferHeight];
  const backing = () => [canvas.width, canvas.height];
  let original, replacement;
  let ownerRestores = 0;
  canvas.addEventListener('webglcontextrestored', () => ownerRestores++);
  async function beginLoss(scene) {
    const lost = event(canvas, 'webglcontextlost');
    extension.loseContext();
    expect(gl.isContextLost(), 'native context did not lose synchronously');
    equal(scene.status, 'ready', 'loss DOM event unexpectedly ran synchronously');
    const before = submissions.length;
    equal(scene.draw(placement(0)), false, 'optional draw accepted before loss event');
    equal(submissions.length, before, 'native submission escaped before the loss event');
    const receipt = await bounded(lost, 'webglcontextlost');
    expect(receipt.isTrusted && receipt.defaultPrevented, 'native loss event was not cancelled for restoration');
    equal(scene.status, 'context-lost', 'scene loss status');
  }
  async function restore() {
    const restored = event(canvas, 'webglcontextrestored');
    extension.restoreContext();
    const receipt = await bounded(restored, 'webglcontextrestored');
    expect(receipt.isTrusted && !gl.isContextLost(), 'native restoration missing');
  }
  try {
    original = await bounded(open('original', [1, 0, 0]), 'open original');
    expect(original?.resize({ width: 40, height: 24 }) && original.draw(placement(-8)), 'initial draw');
    equal(pixel(12, 12), red, 'original marker');
    equal(pixel(0, 0), transparent, 'original background');
    await coreTick('ready');

    await beginLoss(original);
    expect(original.resize({ width: 44, height: 26, dpr: 1 }), 'first lost viewport rejected');
    expect(original.resize({ width: 50, height: 30, dpr: 3 }), 'latest lost viewport rejected');
    equal(backing(), [40, 24], 'lost resize allocated early');
    equal(original.draw(placement(-8)), false, 'accepted a placement while lost');
    await coreTick('lost');
    await restore();
    equal(original.status, 'ready', 'restored scene status');
    await coreTick('restored but not drawn');
    equal(size(), [40, 24], 'restore resized without a caller tick');
    equal(submissions.length, 1, 'restore replayed a placement');
    equal(pixel(12, 12), transparent, 'old marker reappeared at restoration');
    expect(original.draw(placement(8)), 'fresh caller draw after restoration');
    equal(size(), [100, 60], 'first caller draw did not use latest capped viewport');
    equal(canvas.style.width, '40px', 'optional surface changed caller CSS');
    equal(pixel(66, 30), red, 'fresh marker missing after restore');
    equal(pixel(0, 0), transparent, 'restore draw did not reassert alpha');
    equal(pixel(34, 30), transparent, 'stale placement replayed');

    await beginLoss(original);
    const pending = open('pending', [0, 0, 1]);
    await bounded(decodeEntered.promise, 'pending decoder entry');
    cancelled.abort();
    equal(await bounded(pending, 'withdraw pending scene without decoder settlement'), null, 'pending scene escaped withdrawal');
    original.dispose();
    original.dispose();
    equal(original.status, 'disposed', 'lost scene was not terminally retired');
    await coreTick('retired while lost');
    equal(resources, ['pack:original', 'binding:original'], 'retired the wrong lease or retired a pending decoder');
    await restore();
    equal(ownerRestores, 2, 'renderer disturbed the caller restoration listener');
    equal(original.status, 'disposed', 'retired scene revived on caller context restore');
    equal(original.draw(placement(0)), false, 'retired scene can still submit');

    replacement = await bounded(open('replacement', [0, 1, 0]), 'open replacement');
    expect(replacement?.resize({ width: 20, height: 16 }) && replacement.draw(placement(0)), 'replacement draw');
    equal(pixel(10, 8), green, 'replacement marker not on borrowed GL');
    allowLateDecode.resolve();
    await bounded(latePackStarted.promise, 'withdrawn late pack cleanup');
    await coreTick('successor with stale cleanup pending');
    equal(resources, ['pack:original', 'binding:original', 'pack:pending'], 'pending binding closed before late pack cleanup drained');
    finishLateClose.resolve();
    await bounded(bindingClosed.promise, 'late binding cleanup');
    equal(pixel(10, 8), green, 'late retirement touched the successor bitmap');
    equal(rendererEvents, ['open:original', 'close:original', 'open:replacement'], 'withdrawn generation opened or closed a renderer');
    equal(borrows, [[true, 'webgl2', true, true], [true, 'webgl2', true, true]], 'extra or changed native context acquisition');
    equal(submissions, [['original', 'original'], ['original', 'original'], ['replacement', 'replacement']], 'unexpected paint');
    expect(replacement.clear(), 'replacement could not clear');
    equal(pixel(10, 8), transparent, 'replacement failed to clear its marker');
    replacement.dispose();
    await coreTick('successor retired');
    equal(resources, ['pack:original', 'binding:original', 'pack:pending', 'pack:pending:finished', 'binding:pending',
      'pack:replacement', 'binding:replacement'], 'lease/disposer count or order');
    equal(rendererEvents, ['open:original', 'close:original', 'open:replacement', 'close:replacement'], 'renderer dispose count');
    expect(!gl.isContextLost() && gl.getContextAttributes()?.alpha && unsolicitedRaf === 0, 'borrowed GL or caller loop compromised');
    return { nativeRestores: ownerRestores, latestBacking: [100, 60], coreFrames, stockKnee: stock.angles.leftKnee,
      borrows: borrows.length, rendererEvents, submissions, resources, unsolicitedRaf };
  } finally {
    cancelled.abort();
    allowLateDecode.resolve();
    finishLateClose.resolve();
    original?.dispose();
    replacement?.dispose();
    HTMLCanvasElement.prototype.getContext = getContext;
    window.requestAnimationFrame = raf;
  }
}
