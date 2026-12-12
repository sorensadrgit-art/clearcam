import * as Three from '/three.mjs';
import { createObservation } from '/anatomy/observation.mjs';
import { createQualifiedPlacementSurface } from '/anatomy/qualified-placement.mjs';
import { createQualifiedLiveScene } from '/anatomy/qualified-live-scene.mjs';

const view = { width: 128, height: 128, sourceWidth: 128, sourceHeight: 128, dpr: 1, fit: 'contain', mirrored: false };
const token = 7, axes = 'x-right-y-up-z-toward-viewer';
const point = (x, y = .5) => ({ x, y, z: 0, visibility: 1 });
const bytes = new Uint8Array(48).fill(32);
[0x46546c67, 2, 48, 28, 0x4e4f534a].forEach((x, i) => new DataView(bytes.buffer).setUint32(i * 4, x, true));
bytes.set(new TextEncoder().encode('{"asset":{"version":"2.0"}}'), 20);
const sha256 = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(x => x.toString(16).padStart(2, '0')).join('');
const pose = { inputConvention: `authored-row-major-${axes}`, matrix: [1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1], jawOpen: 0 };
const matrix = pose.matrix;
const trace = { attempts: 0, contexts: 0, renders: 0, liveRenderers: 0, maxRenderers: 0, reads: 0, disposals: 0, broker: [], raf: 0, listeners: 0 };
const captureOwner = {}, video = {}, sessionToken = token, poseGeneration = 3;
const frame = (frameId, timeMs = 99 + frameId) => ({ captureOwner, sessionToken, poseGeneration, frameId, timeMs });
const media = () => { throw Error('Real media requested'); };
Object.defineProperty(navigator, 'mediaDevices', { get: media });
const raf = window.requestAnimationFrame;
window.requestAnimationFrame = (...args) => { trace.raf++; return raf(...args); };
let heldHand;
const fixtureFingertipLens = { captureOwner, video, sessionToken, poseGeneration,
  broker: { detectForVideo(source, timeMs, identity) {
    if (source !== video) throw Error('Wrong synthetic token');
    trace.broker.push(identity.frameId);
    const landmarks = Array.from({ length: 33 }, () => point(.5));
    landmarks[15] = point(.25); landmarks[16] = point(.75);
    return { result: { landmarks }, lease: { frame: {}, stamp: { ...identity, timeMs,
      poseGeneration, sourceWidth: 128, sourceHeight: 128 } } };
  } },
  tracker: { detect({ body }) {
    const row = createObservation({ ...body, source: 'hand', landmarks: { image: Array.from({ length: 21 }, () => point(.25)) } });
    if (heldHand?.id !== body.frameId) return row;
    return new Promise(resolve => { heldHand.release = () => resolve(row); });
  }, handsFor(observation) { return [Object.freeze({ observation, handedness: 'left', score: 1 })]; } },
};

export async function install(kind, enabled, options = {}) {
  const host = document.querySelector('main');
  const canvas = host.querySelector('canvas');
  const contexts = canvas.getContext.bind(canvas);
  const add = canvas.addEventListener.bind(canvas), remove = canvas.removeEventListener.bind(canvas);
  canvas.getContext = (kind, attributes) => {
    trace.contexts++;
    return contexts(kind, { ...attributes, preserveDrawingBuffer: true, antialias: false });
  };
  let gl, lossExtension, owner, pause, resume, fail = options.fail, controls;
  const listeners = new Set();
  canvas.addEventListener = (type, fn, ...args) => { listeners.add(fn); trace.listeners = listeners.size; return add(type, fn, ...args); };
  canvas.removeEventListener = (type, fn, ...args) => { listeners.delete(fn); trace.listeners = listeners.size; return remove(type, fn, ...args); };
  if (options.delay) pause = new Promise(resolve => { resume = resolve; });
  // Only the synthetic capture clock is fixed here. Rendering/readback is native.
  if (kind === 'fingertip') Object.defineProperty(performance, 'now', { value: () => 1000 });
  const parent = new AbortController();
  let oldTicket, deliverQueued;
  const ids = kind === 'placement' ? ['synthetic-skull', 'synthetic-jaw'] : ['synthetic-panel'];
  const inventory = () => ids.map(id => ({ id, path: `assets/anatomy/fixture/${id}.glb`, bytes: bytes.length,
    sha256, metersPerUnit: 1, side: 'midline', parent: null, lod: 0,
    source: { url: 'https://provenance.example.test/procedural', version: 'test', assetId: id, path: `${id}.glb` },
    license: { id: 'CC0-1.0', attribution: 'Invented fixture', changes: 'None' } }));
  const layers = { skull: true, jaw: true };
  const config = { enabled: true, mode: 'anatomy', style: 'solid', opacity: 1, layers };
  const receipt = [];
  let onRender;
  const three = { ...Three, WebGLRenderer: class extends Three.WebGLRenderer {
    constructor(input) {
      super(input);
      trace.liveRenderers++;
      trace.maxRenderers = Math.max(trace.liveRenderers, trace.maxRenderers);
      gl = this.getContext();
      const render = this.render, dispose = this.dispose;
      this.render = (...args) => { trace.renders++; onRender?.(); return render.apply(this, args); };
      this.dispose = () => { trace.liveRenderers--; return dispose(); };
      this.debug.onShaderError = (_gl, program) => { throw Error(gl.getProgramInfoLog(program)); };
    }
  } };
  async function open(cancellation) {
    trace.attempts++;
    if (fail) { fail = false; throw Error('Synthetic factory failure'); }
    const settings = { origin: location.origin, manifest: { version: 1, assets: inventory() }, reviewedAssets: inventory(),
      fetch(url) {
        if (!inventory().some(row => `${location.origin}/${row.path}` === url)) throw Error('Non-fixture request');
        trace.reads++;
        return Object.defineProperty(new Response(bytes), 'url', { value: url });
      }, createThree() { return { three, decodeGlb(_input, { id }) {
        const placement = kind === 'placement';
        const material = new Three.MeshBasicMaterial({ color: id.endsWith('jaw') ? 0x00ff00 : 0xff0000, toneMapped: false });
        const mesh = new Three.Mesh(new Three.PlaneGeometry(placement ? .1 : 120, placement ? .1 : 120), material);
        if (id.endsWith('jaw')) mesh.position.x = .25;
        return { root: mesh, dispose() {
          receipt.push(mesh.material === material);
          mesh.geometry.dispose(); material.dispose(); trace.disposals++;
        } };
      } }; } };
    owner = kind === 'placement' ? await createQualifiedPlacementSurface({ canvas, sessionToken: token, cancellation }, {
      config, mappings: [{ layer: 'skull', assetId: ids[0] }, { layer: 'jaw', assetId: ids[1] }], scene: settings,
      fitCameraKey: 'synthetic-only', readViewport: () => view, subjectCountFor: () => 1,
      head: { fit: { inputConvention: pose.inputConvention, model: { unit: 'm', axes, pivot: [0,0,0], spanM: .25 },
        anchorIndex: 0, spanIndices: [1,2] }, authoredPoseFor: () => pose,
        jaw: { unit: 'm', axes, pivot: [0,0,0], maxOpenRadians: 1 } },
    }) : await createQualifiedLiveScene({ ...settings, enabled: true, canvas, cancellation, assetIds: ids, fixtureReveal: true,
      ...(kind === 'fingertip' ? { fixtureFingertipLens } : {}) });
    if (pause) { await pause; pause = null; }
    return owner && { kind, surface: owner, context: options.noProof ? null : gl, availableLayers: layers,
      labels: ['<img src=x onerror=alert(1)>', 'Synthetic reference'] };
  }
  let adapter;
  try { adapter = await import('/anatomy/dev-qualified-controls.mjs'); }
  catch (error) { if (!/Failed to fetch dynamically imported module/.test(error.message)) throw error; }
  const mount = () => adapter?.mountDevelopmentQualifiedControls(host, { localPreview: enabled, canvas, signal: parent.signal, open });
  controls = mount();
  function tick({ stale = false, frameId = 1, nowMs = 101, old = false } = {}) {
    const body = Array(33).fill(null); body[15] = point(.25); body[16] = point(.75);
    const stamp = { sessionToken: token, frameId, timeMs: 100, width: 128, height: 128, quality: 'good' };
    const observations = [createObservation({ ...stamp, source: 'body', landmarks: { image: body } }),
      createObservation({ ...stamp, source: 'face', landmarks: { image: [point(.25), point(.25), point(.5)] } })];
    const input = { nowMs: stale ? frame(frameId).timeMs + 251 : nowMs, observations, viewport: view,
      placements: [{ id: ids[0], matrix }], frame: frame(frameId), side: 'left' };
    return controls?.tick(old ? oldTicket : controls.attachment(), input) ?? false;
  }
  function pixel(x,y) {
    if (!gl || gl.isContextLost()) return null;
    const bytes = new Uint8Array(4);
    gl.readPixels(x, gl.drawingBufferHeight - 1 - y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
    if (gl.getError()) throw Error('Fixture render GL error');
    return [...bytes];
  }
  return { tick, pixel, trace, receipt, mount, abort: () => parent.abort(), finish: () => resume?.(),
    destroy: () => controls?.destroy(),
    checkpoint: () => { oldTicket = controls?.attachment?.(); },
    observe: id => controls?.observe(controls.attachment(), frame(id)) ?? false,
    queueObservation(id) {
      // Capture both the attachment authority and evidence at issuance, not at delivery.
      const ticket = controls.attachment(), evidence = frame(id);
      deliverQueued = () => controls.observe(ticket, evidence);
    },
    deliverQueued: () => deliverQueued(),
    holdObservation(id) {
      heldHand = { id };
      heldHand.outcome = this.observe(id);
      return typeof heldHand.release === 'function';
    },
    settleObservation() {
      const pending = heldHand;
      heldHand = undefined;
      pending.release();
      return pending.outcome;
    },
    abortDuringObserve(id) {
      const read = gl.isContextLost;
      gl.isContextLost = () => {
        gl.isContextLost = read;
        parent.abort();
        return read.call(gl);
      };
      return this.observe(id);
    },
    armAbort: () => { onRender = () => parent.abort(); }, acquired: () => !!owner,
    remount: () => { controls = mount(); return !!controls; },
    resetWitness() {
      const ticket = owner.fit.ticket();
      return owner.fit.apply('head', { scale: 1, offsetXCssPx: 21, offsetYCssPx: 0 }, ticket) &&
        { ticketCurrent: () => owner.fit.ticket() === ticket };
    },
    setFitted() { this.fit = this.resetWitness(); return !!this.fit; },
    fitTicketCurrent() { return this.fit.ticketCurrent(); },
    loss: () => { lossExtension = gl.getExtension('WEBGL_lose_context'); lossExtension.loseContext(); },
    restore: () => lossExtension.restoreContext(),
    presentation: () => owner?.reveal?.presentation ?? null,
  };
}
