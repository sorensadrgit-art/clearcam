import { createVisionRuntime } from '../src/anatomy/vision-runtime.mjs';

const root = '/__anatomy_sdk_test__';
const mode = window.__anatomyBenchMode;
const receipt = { imports: 0, filesets: 0, sharedRuntime: false, tasks: {} };
const output = document.getElementById('receipt');

const specs = [
  ['face', 'FaceLandmarker', { outputFaceBlendshapes: true, outputFacialTransformationMatrixes: true },
    ['faceLandmarks', 'faceBlendshapes', 'facialTransformationMatrixes']],
  ['hand', 'HandLandmarker', {}, ['landmarks', 'worldLandmarks', 'handedness']],
  ['pose', 'PoseLandmarker', {}, ['landmarks', 'worldLandmarks']],
];
const blank = document.createElement('canvas');
blank.width = blank.height = 256;
blank.getContext('2d').fillRect(0, 0, 256, 256);

async function fixture(path) {
  const image = new Image();
  image.src = path;
  await image.decode();
  const scale = Math.min(1, 768 / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(image.naturalWidth * scale);
  canvas.height = Math.round(image.naturalHeight * scale);
  canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
}

const validLandmarks = points => Array.isArray(points) && points.length > 0
  && points.every(p => [p.x, p.y, p.z].every(Number.isFinite));
const categories = list => Array.isArray(list) && list.length > 0
  && list.every(item => Number.isFinite(item.score) && typeof item.categoryName === 'string');

function checkFace(result) {
  const points = result.faceLandmarks?.[0];
  const blends = result.faceBlendshapes?.[0]?.categories;
  const matrix = result.facialTransformationMatrixes?.[0];
  return result.faceLandmarks?.length === 1 && points?.length === 478 && validLandmarks(points)
    && blends?.length === 52 && categories(blends) && matrix?.rows === 4 && matrix.columns === 4
    && matrix.data?.length === 16 && Array.prototype.every.call(matrix.data, Number.isFinite);
}

function checkHand(result) {
  const points = result.landmarks?.[0];
  const world = result.worldLandmarks?.[0];
  const side = result.handedness?.[0];
  return result.landmarks?.length === 1 && points?.length === 21 && validLandmarks(points)
    && world?.length === 21 && validLandmarks(world)
    && categories(side) && side.some(item => ['Left', 'Right'].includes(item.categoryName));
}

const runtime = createVisionRuntime({
  loadModule: () => { receipt.imports++; return import('/__anatomy_sdk_test__/vision.mjs'); },
  resolveFileset: module => { receipt.filesets++; return module.FilesetResolver.forVisionTasks(`${root}/wasm`); },
});

const open = [];
try {
  if (!['cpu', 'gpu', 'fallback'].includes(mode)) throw new Error('Launch with the pinned test harness');
  const pending = [runtime.load(), runtime.load(), runtime.load()];
  receipt.sharedRuntime = pending.every(promise => promise === pending[0]);
  const [{ module, fileset }] = await Promise.all(pending);
  const delegates = mode === 'fallback' ? ['GPU', 'CPU'] : [mode.toUpperCase()];
  for (const [id, api, extra, arrays] of specs) {
    const state = receipt.tasks[id] = { attempts: [], closed: false };
    let task;
    for (const delegate of delegates) {
      const attempt = { delegate, initialized: false };
      state.attempts.push(attempt);
      const options = {};
      if (mode === 'fallback' && delegate === 'GPU') {
        // A canvas already bound to 2D cannot initialize the SDK's GPU WebGL context.
        const canvas = document.createElement('canvas');
        if (!canvas.getContext('2d')) { attempt.errorCode = 'gpu_fixture_failed'; continue; }
        options.canvas = canvas;
      }
      try {
        task = await module[api].createFromOptions(fileset, {
          baseOptions: { modelAssetPath: `${root}/models/${id}.task`, delegate }, runningMode: 'VIDEO', ...extra, ...options,
        });
        attempt.initialized = true;
        open.push({ task, state });
        break;
      } catch (error) {
        // Classify only errors from construction, and never emit SDK diagnostic text.
        attempt.errorCode = delegate === 'GPU' && /\bkGpuService\b/.test(String(error?.message ?? error))
          ? 'sdk_gpu_service' : 'task_init_failed';
      }
    }
    if (!task) continue;
    try {
      const result = task.detectForVideo(blank, 1);
      state.blankCheck = arrays.every(name => Array.isArray(result?.[name]) && result[name].length === 0);
    } catch {
      state.errorCode = 'blank_inference_failed';
    }
  }
  // Keep all three tasks open together while exercising positive Face/Hand results.
  for (const [id, check] of [['face', checkFace], ['hand', checkHand]]) {
    const state = receipt.tasks[id];
    const task = open.find(record => record.state === state)?.task;
    if (!task || state.errorCode) continue;
    try {
      const image = await fixture(`${root}/fixtures/${id}.jpg`);
      const result = task.detectForVideo(image, 34);
      state.positiveCheck = check(result);
    } catch {
      state.errorCode = 'positive_inference_failed';
    }
  }
} catch {
  receipt.errorCode = 'bootstrap_failed';
} finally {
  for (const { task, state } of open.reverse()) {
    try { task.close(); state.closed = true; }
    catch { state.closeErrorCode = 'task_close_failed'; }
  }
  runtime.reset();
  receipt.cameraCalls = window.__anatomyCameraCalls;
  output.textContent = JSON.stringify(receipt, null, 2);
  output.dataset.ready = 'true';
}
