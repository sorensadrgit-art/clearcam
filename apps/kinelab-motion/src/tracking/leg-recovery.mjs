import { ANGLE_DEFINITIONS, observedChain, angleAt } from '../biomechanics/angle-calculations.mjs';
import { formatAngle } from '../biomechanics/angle-convention.mjs';
import { CDN_BASE, MODEL_URLS } from './mediapipe-runner.mjs';

export const legChains = ANGLE_DEFINITIONS.filter(d => /Knee|Hip/.test(d.key));
export const alternate = model => model === 'heavy' ? 'full' : model === 'full' ? 'heavy' : null;

// Missing angles can mask later integrity checks in the stabilizer. Check
// simultaneous faults independently before permitting a visibility retry.
export function recoveryBlocks(guarded, validity, locks, risks = []) {
  return legChains.filter(d => {
    const key = d.key;
    if (validity?.swapped || validity?.subjectLost || risks.includes(key) || locks[key]?.inconsistent) return true;
    if (guarded.rejectedKeys.includes(key) &&
        !['missing-angle','landmark-unavailable'].includes(guarded.reasons?.[key])) return true;
    const side = key.startsWith('left') ? 'left' : 'right';
    if (validity?.limbChanges?.includes(side+'Thigh') ||
        (key.endsWith('Knee') && validity?.limbChanges?.includes(side+'Shank'))) return true;
    return [d.from,d.joint,d.to].some(i => {
      const state = validity?.landmarks?.[i];
      return validity?.jumps?.includes(i) || (state?.valid === false && state.reason !== 'occluded');
    });
  }).map(d => d.key);
}

export function candidate(d, points) {
  if (!legChains.includes(d) || observedChain(d, points)) return false;
  return [d.from, d.joint, d.to].every(i => {
    const p = points?.[i];
    return p && Number.isFinite(p.visibility) && p.visibility >= .3 && p.visibility <= 1 &&
      (p.presence === undefined || (Number.isFinite(p.presence) && p.presence >= .7)) &&
      p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1 && Number.isFinite(p.x) && Number.isFinite(p.y) &&
      !p.held && !p.isHeld && !p.predicted && !p.isPredicted && !p.isStale && !p.displayOnly &&
      !p.wasOutlier && p.observed !== false && p.isReliable !== false;
  });
}

// Compare the same side in the same image. The weaker chain only corroborates
// geometry. Only the alternate model supplies the displayed pixel angle.
export function recoverAngle(d, points, second, width, height) {
  if (!candidate(d, points) || !observedChain(d, second)) return null;
  const ids = [d.from, d.joint, d.to];
  const a = ids.map(i => points[i]), b = ids.map(i => second[i]);
  if (b.some(p => !Number.isFinite(p.visibility) || p.visibility < .8 || p.wasOutlier)) return null;
  const first = angleAt(...a, width, height, .3);
  const next = angleAt(...b, width, height, .7);
  if (first === null || next === null || Math.abs(first - next) > 10) return null;
  const dist = (p, q) => Math.hypot((p.x - q.x) * width, (p.y - q.y) * height);
  const shortest = Math.min(...[a,b].flatMap(([x,y,z]) => [dist(x,y), dist(y,z)]));
  if (shortest < .05 * Math.max(width,height) || a.some((p,i) => dist(p,b[i]) > .15 * shortest)) return null;
  return next;
}

export function mountRecovery(runner, video) {
  const toggle = document.getElementById('leg-recovery');
  const output = document.getElementById('leg-reading');
  let displayed = [], engine, variant, generation = 0, last = -Infinity, timer;
  function clear() {
    displayed = [];
    clearTimeout(timer);
    output.textContent = '';
  }
  function reset() {
    generation++;
    clear();
    engine?.close();
    engine = variant = null;
    last = -Infinity;
  }
  function fail() {
    reset();
    toggle.checked = false;
    output.textContent = 'Second model unavailable. Standard tracking continues.';
  }
  async function load(model) {
    const token = ++generation;
    variant = model;
    output.textContent = 'Loading second model…';
    try {
      const { FilesetResolver, PoseLandmarker } = await runner.loadVision();
      const files = await FilesetResolver.forVisionTasks(CDN_BASE + '/wasm');
      if (generation !== token) return;
      const loaded = await PoseLandmarker.createFromOptions(files, {
        baseOptions: {modelAssetPath: MODEL_URLS[model], delegate:'CPU'},
        runningMode:'IMAGE', numPoses:1, minPoseDetectionConfidence:.55, minPosePresenceConfidence:.55,
      });
      if (generation !== token) { loaded.close(); return; }
      engine = loaded;
      clear();
    } catch { if (generation === token) fail(); }
  }
  toggle.addEventListener('change', reset);
  window.addEventListener('pagehide', reset);
  return { reset, get enabled() { return toggle.checked; }, update(points, time, blocked) {
    if (!toggle.checked) return;
    const model = alternate(runner.activeModel);
    if (variant !== model) reset();
    if (!model) { output.textContent = 'Choose Heavy or Full for recovery.'; return; }
    if (!variant) { void load(model); return; }
    if (!engine) return;

    const targets = legChains.filter(d => !blocked.includes(d.key) && candidate(d,points));
    if (displayed.some(d => !targets.includes(d))) clear();
    if (!targets.length || time - last < 200 || performance.now() - time > 150) return;
    clear();
    last = time;
    try {
      const second = engine.detect(video).landmarks[0];
      const values = [];
      for (const d of targets) {
        const value = recoverAngle(d,points,second,video.videoWidth,video.videoHeight);
        if (value !== null) {
          displayed.push(d);
          values.push(d.label + ' ' + formatAngle(d.key,value));
        }
      }
      const remaining = 300 - (performance.now() - time);
      if (remaining > 0 && values.length) {
        output.textContent = 'Recovered 2D · ' + values.join(' · ');
        timer = setTimeout(clear,remaining);
      }
    } catch { fail(); }
  }};
}
