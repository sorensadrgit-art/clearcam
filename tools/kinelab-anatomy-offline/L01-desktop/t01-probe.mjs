// T01-only observer. Stock KineLab modules remain byte-for-byte pinned.
import { PerformanceMonitor, percentile } from '/src/tracking/performance-monitor.mjs';
import { MediaPipeRunner, SDK_VERSION } from '/src/tracking/mediapipe-runner.mjs';
import { defaultExerciseRegistry } from '/src/exercises/exercise-registry.mjs';
import { ANGLE_DEFINITIONS, reliable } from '/src/biomechanics/angle-calculations.mjs';
import { JOINTS } from '/src/biomechanics/landmark-indices.mjs';
import { defaultSettingsManager as settings } from '/src/settings/settings-manager.mjs';

const $ = id => document.getElementById(id);
const data = $('t01-probe').dataset;
const replay = data.smoke === '1';
const android = /Android/i.test(navigator.userAgent);
const timeMs = Number(data.seconds) * 1000;
const ua = navigator.userAgent;
const angleKeys = ANGLE_DEFINITIONS.map(x => x.key);
const isChrome = /\bChrome\//.test(ua) && !/(?:EdgA?|OPR|Electron|Hermes|SamsungBrowser)\/|;\s+wv\)/.test(ua);
const diagnosticAngles = ['leftShoulder', 'rightShoulder', 'leftElbow', 'rightElbow'];
const diagnosticPoints = [...diagnosticAngles, 'leftHip', 'rightHip', 'leftWrist', 'rightWrist'];
const MAX = 2400;
const blocked = new Set();
let stream, clip, requestVideo, runtime, generation = 0, modelEpoch = 0, stableSince = Infinity;
let lastPose = -Infinity, frameClock = null, run, receipt, device = {};

const panel = document.createElement('section');
panel.id = 't01-panel';
panel.style.cssText = 'box-sizing:border-box;max-width:100%;padding:10px 16px;position:relative;z-index:5;background:#172334;color:#fff;font:inherit;display:flex;gap:10px 14px;align-items:center;flex-wrap:wrap';
function element(tag, text, id) {
  const e = document.createElement(tag);
  e.textContent = text;
  if (id) e.id = id;
  return e;
}
const title = element('strong', replay ? 'T01 replay smoke · not a hardware result' : 'T01 private Motion camera probe');
const consent = element('input', '', 't01-consent'); consent.type = 'checkbox';
const label = element('label', '', 't01-consent-label');
label.style.cssText = 'max-width:100%;min-height:44px;display:flex;gap:8px;align-items:center';
label.append(consent, document.createTextNode(replay ? 'Use the pinned test clip (no camera)' : 'I have consent or an approved fixture, and will use a physical camera.'));
const measure = element('button', `Measure ${data.seconds} s & stop`, 't01-measure');
const download = element('button', 'Download metrics JSON', 't01-download');
for (const btn of [measure, download]) {
  btn.type = 'button'; btn.disabled = true;
  btn.style.cssText = 'min-height:44px;padding:0 10px;border-radius:6px;color:#fff;background:#324662;border:1px solid #8297b8;';
}
const status = element('span', '', 't01-status'); status.setAttribute('role', 'status');
const say = text => { status.textContent = text; };
panel.append(title, label, measure, download, status);
document.body.prepend(panel);
const initial = !isSecureContext ? 'Stop: Chrome needs a secure context. Do not bypass certificate errors.'
  : android && location.protocol !== 'https:' ? 'USB loopback preflight only unless the owner accepts it for T01.'
  : 'No footage or raw landmarks are saved. Confirm consent, then use Start camera.';
say(initial);

function live() { return stream?.getVideoTracks().filter(t => t.readyState === 'live') ?? []; }
function negotiated(t) {
  const s = t?.getSettings() ?? {};
  return Object.fromEntries(['width','height','frameRate','facingMode','resizeMode','aspectRatio'].filter(k => k in s).map(k => [k, s[k]]));
}
function effectiveSettings() {
  const { version, camera, tracking, overlays, exercise, privacy } = settings.get();
  return { version, camera: { ...camera }, tracking: { ...tracking }, overlays: { ...overlays },
    exercise: { activeExercise:exercise.activeExercise,sensitivity:exercise.sensitivity,audioCues:exercise.audioCues,voiceCoach:exercise.voiceCoach },
    privacy: { ...privacy } };
}
settings.subscribe(current => {
  if (!run || run.settingsChanged || JSON.stringify(current) === run.settingsAtStart) return;
  run.settingsChanged = true;
  say('Settings changed during measurement. This run will not qualify for T01.');
});
function startFreeTrackingDiagnostic(r) {
  // Pinned app builds the angle rows in ANGLE_DEFINITIONS order; no extra inference.
  const values = Array.from($('angle-list')?.querySelectorAll('.angle-value') ?? []);
  r.freeAngleValues = values.length === angleKeys.length
    ? Object.fromEntries(diagnosticAngles.map(key => [key, values[angleKeys.indexOf(key)]])) : null;
  r.freeTracking = {
    rawImagePoseSamples: 0,
    imagePointsAboveThreshold: Object.fromEntries(diagnosticPoints.map(key => [key, 0])),
    overlaySnapshots: 0,
    displayedAngles: Object.fromEntries(diagnosticAngles.map(key => [key, {count:0, minDeg:null, maxDeg:null}])),
  };
}
function recordFreeImagePoints(r, landmarks) {
  ++r.freeTracking.rawImagePoseSamples;
  for (const key of diagnosticPoints) {
    if (reliable(landmarks[JOINTS[key]], r.cfg.tracking.confidenceThreshold)) {
      ++r.freeTracking.imagePointsAboveThreshold[key];
    }
  }
}
function recordFreeAngleSnapshot(r) {
  if (!r.freeAngleValues) return;
  ++r.freeTracking.overlaySnapshots;
  for (const key of diagnosticAngles) {
    const match = /^(\d{1,3})°$/.exec(r.freeAngleValues[key]?.textContent ?? '');
    if (!match || Number(match[1]) > 180) continue;
    const degrees = Number(match[1]);
    const stats = r.freeTracking.displayedAngles[key];
    ++stats.count;
    stats.minDeg = stats.minDeg === null ? degrees : Math.min(stats.minDeg, degrees);
    stats.maxDeg = stats.maxDeg === null ? degrees : Math.max(stats.maxDeg, degrees);
  }
}
function freeTrackingSummary({displayedAngles: a, overlaySnapshots: n}) {
  if (!n) return 'No Joint angles panel snapshots were available.';
  return `Shoulder readings L ${a.leftShoulder.count}/${n}, R ${a.rightShoulder.count}/${n}; ` +
    `elbow readings L ${a.leftElbow.count}/${n}, R ${a.rightElbow.count}/${n}.`;
}
function ready() {
  const now = performance.now();
  return !run && consent.checked && isSecureContext && live().length === 1 && runtime &&
    !$('stop-button').disabled && now - stableSince >= 1200 && now - lastPose < 1400;
}
const refresh = () => { measure.disabled = !ready(); };
let timer = setInterval(() => { if (!run) refresh(); }, 300);
addEventListener('pagehide', () => { clearInterval(timer); timer = null; });
addEventListener('pageshow', () => { if (timer === null) timer = setInterval(() => { if (!run) refresh(); }, 300); });

const media = navigator.mediaDevices;
if (media?.getUserMedia) {
  const nativeCamera = media.getUserMedia.bind(media);
  media.getUserMedia = async constraints => {
    if (!consent.checked) {
      say('Confirm consent in the T01 panel before starting the camera.');
      throw new DOMException('T01 consent is required.', 'NotAllowedError');
    }
    if (constraints?.audio !== false || !constraints?.video) throw new Error('Only video is allowed in T01.');
    const thisRun = ++generation;
    if (run) void finish('The capture request changed.');
    const input = constraints.video;
    requestVideo = Object.fromEntries(['width','height','frameRate','facingMode'].filter(k=>k in input).map(k=>[k,input[k]]));
    lastPose = -Infinity; runtime = null;
    try {
      let candidate;
      if (replay) {
        clip = document.createElement('video');
        clip.src = '/__t01__/smoke.mp4'; clip.muted = true; clip.loop = true; clip.playsInline = true;
        await clip.play();
        const feed = clip.captureStream(); feed.getAudioTracks().forEach(t => t.stop());
        candidate = new MediaStream(feed.getVideoTracks());
      } else candidate = await nativeCamera(constraints);
      if (!consent.checked || thisRun !== generation || candidate.getVideoTracks().length !== 1 || candidate.getAudioTracks().length) {
        candidate.getTracks().forEach(t => t.stop());
        throw new DOMException('Expected consent and exactly one video track.', 'NotAllowedError');
      }
      stream = candidate;
      say('One video track started. Wait for tracking and model warm-up.');
      void navigator.userAgentData?.getHighEntropyValues(['model','platformVersion','fullVersionList'])
        .then(info => { device = { model:info.model || null, platformVersion:info.platformVersion || null,
          chrome:info.fullVersionList?.find(x=>x.brand==='Google Chrome')?.version || null }; }).catch(() => {});
      return candidate;
    } catch (e) {
      say('Camera or replay could not start. Check consent, browser permissions and the secure origin.');
      throw e;
    }
  };
}
consent.addEventListener('change', () => {
  if (!consent.checked) {
    ++generation;
    if (run) void finish('Consent withdrawn.');
    else if (!$('stop-button').disabled) $('stop-button').click();
    receipt = null; download.disabled = true; say('Consent withdrawn; no metrics retained for download.');
  } else say('Use the stock Start camera button.');
  refresh();
});
document.addEventListener('click', e => {
  if (e.target.closest?.('#record-button')) {
    e.preventDefault(); e.stopImmediatePropagation(); say('Session recording is disabled in this probe.');
  }
}, true);
document.addEventListener('securitypolicyviolation', e => {
  let where = e.blockedURI;
  try { where = new URL(where).origin; } catch { where = String(where).slice(0, 24); }
  if (blocked.size < 24) blocked.add(`${e.effectiveDirective}: ${where}`);
});

const init = MediaPipeRunner.prototype.initialize, infer = MediaPipeRunner.prototype.detectForVideo;
MediaPipeRunner.prototype.initialize = async function (...args) {
  const result = await init.apply(this, args);
  if (result?.success && result.model && result.delegate) {
    runtime = { model: result.model, delegate: result.delegate };
    stableSince = performance.now(); ++modelEpoch;
    if (run) run.modelChanged = true;
  }
  return result;
};
MediaPipeRunner.prototype.detectForVideo = function (...args) {
  const result = infer.apply(this, args);
  const detected = result?.landmarks?.length === 33;
  if (detected) lastPose = performance.now();
  if (run) {
    ++run.attempts;
    if (detected) {
      ++run.detected;
      if (run.freeTracking && !run.settingsChanged) recordFreeImagePoints(run, result.landmarks);
    }
  }
  return result;
};
function watch(obj, name, f) {
  const original = obj[name];
  obj[name] = function (...args) {
    const result = original.apply(this, args);
    f(this, args, result);
    return result;
  };
}
function onSample(stage, ms, clock) {
  if (!run || !Number.isFinite(ms) || ms < 0) return false;
  if (run.samples.length >= MAX) { run.overflow = true; return false; }
  run.samples.push({stage, ms, clock});
  return true;
}
const perf = PerformanceMonitor.prototype;
watch(perf, 'endInference', (self) => onSample('detectForVideo',self.lastLatencyMs,'interval'));
watch(perf, 'recordPipelineLatency', (_, [stage, ms, clock]) => {
  if (stage === 'landmarks') frameClock = clock;
  if (onSample(stage, ms, clock) && stage === 'overlay' && run?.freeTracking && !run.settingsChanged) {
    recordFreeAngleSnapshot(run);
  }
});
watch(perf, 'recordRenderFrame', () => { if (run) ++run.renderCallbacks; });
watch(perf, 'recordDroppedFrame', (_, [n = 1]) => { if (run && n > 0) run.callbackGaps += n; });
const wrapped = new WeakSet();
watch(defaultExerciseRegistry, 'get', (_, __, exercise) => {
  if (!exercise || wrapped.has(exercise)) return;
  wrapped.add(exercise);
  watch(exercise, 'update', (_, [old, input], result) => {
    if (!run || run.settingsChanged || !Number.isFinite(input?.timestampMs)) return;
    if (run.motionFrames.length >= MAX) { run.overflow = true; return; }
    const angles = Object.fromEntries(angleKeys.map(k => [k, Number.isFinite(input.angles?.[k]) ? input.angles[k] : null]));
    run.motionFrames.push({index:run.motionFrames.length, timestampMs:input.timestampMs, clock:frameClock,
      angles, quality:input.trackingQuality, reps:result?.reps ?? null, phase:result?.phase ?? null});
  });
});

function summarize(samples) {
  const groups = new Map();
  for (const {stage, ms, clock} of samples) {
    const key = `${stage}:${clock}`;
    if (!groups.has(key)) groups.set(key, {stage, clock, values:[]});
    groups.get(key).values.push(ms);
  }
  return [...groups.values()].map(({stage,clock,values}) => ({stage,clock,n:values.length,p50Ms:percentile(values,50),p95Ms:percentile(values,95)}));
}
measure.addEventListener('click', () => {
  if (!ready() || document.visibilityState !== 'visible' || !document.hasFocus()) {
    say('Keep this tab visible and focused. Wait for stable tracking.'); return;
  }
  receipt = null; download.disabled = true;
  const cfg = effectiveSettings();
  const {width,height} = negotiated(live()[0]);
  run = { start:performance.now(), cfg, settingsAtStart:JSON.stringify(settings.get()), settingsChanged:false,
    track:live()[0], stream, runtime:{...runtime}, generation, modelEpoch,
    requestVideo, trackBefore:negotiated(live()[0]), dimensions:[width,height], viewport:[innerWidth,innerHeight,devicePixelRatio],
    samples:[], motionFrames:[], renderCallbacks:0, callbackGaps:0, attempts:0, detected:0 };
  if (cfg.exercise.activeExercise === 'free') startFreeTrackingDiagnostic(run);
  refresh();
  run.timer = setTimeout(() => void finish(), timeMs);
  say(`Measuring for ${data.seconds} seconds. Keep the tab focused and avoid changing settings or camera.`);
});
async function finish(early) {
  if (!run) return;
  const r = run; run = null; clearTimeout(r.timer);
  const durationMs = performance.now() - r.start;
  const trackEnd = negotiated(r.track);
  const reasons = [];
  if (early) reasons.push(early);
  if (durationMs < timeMs - 100) reasons.push('Measurement stopped before the full window.');
  if (r.modelChanged || r.modelEpoch !== modelEpoch) reasons.push('Model or delegate changed during the window.');
  if (r.generation !== generation || live().length !== 1 || live()[0] !== r.track) reasons.push('Capture session or track changed.');
  if (r.dimensions[0] !== trackEnd.width || r.dimensions[1] !== trackEnd.height ||
      r.trackBefore.facingMode !== trackEnd.facingMode || JSON.stringify(r.viewport) !== JSON.stringify([innerWidth,innerHeight,devicePixelRatio])) reasons.push('Camera geometry or viewport changed.');
  const settingsChanged = r.settingsChanged || JSON.stringify(settings.get()) !== r.settingsAtStart;
  if (settingsChanged) reasons.push('Motion settings changed during the window.');
  if (r.freeTracking) reasons.push('Free Tracking diagnostic only; use Squat for the T01 baseline.');
  else if (r.cfg.exercise.activeExercise !== 'squat') reasons.push('Expected the baseline squat exercise.');
  if (r.cfg.exercise.activeExercise === 'squat' && r.cfg.tracking.angleDimension !== 'auto') {
    reasons.push('Use the default AUTO angle source for the T01 baseline.');
  }
  const hasMotionEvidence = r.freeTracking ? r.freeTracking.overlaySnapshots > 0 : r.motionFrames.length > 0;
  if (!hasMotionEvidence || !r.detected || !r.samples.some(x=>x.stage==='overlay')) reasons.push('Insufficient pose or overlay evidence.');
  if (r.overflow) reasons.push('Measurement buffer limit exceeded.');
  if (document.visibilityState !== 'visible' || !document.hasFocus()) reasons.push('Measurement did not finish in a visible focused tab.');
  const measured = summarize(r.samples);
  if (new Set(measured.filter(x=>x.stage==='overlay').map(x=>x.clock)).size>1) reasons.push('Overlay clock changed; review each clock separately.');
  if (replay) reasons.push('Replay smoke, not hardware evidence.');
  if (!isChrome) reasons.push('Use standalone Google Chrome for T01; embedded and headless browsers do not qualify.');
  if (android && location.protocol !== 'https:') reasons.push('Android HTTPS was not used; no automatic gate credit.');
  if (!$('stop-button').disabled) $('stop-button').click();
  clip?.pause();
  await new Promise(resolve => setTimeout(resolve, 120));
  const cleanup = {allTracksEnded:r.stream.getTracks().every(t=>t.readyState==='ended'),startAvailable:!$('start-button').disabled};
  if (!cleanup.allTracksEnded) {
    r.stream.getTracks().forEach(t=>t.stop());
    reasons.push('Stock Stop did not end every track; the probe requested cleanup.');
  }
  if (!cleanup.startAvailable) reasons.push('Start was not available after Stop.');
  // Re-consent or a new capture cannot restore a receipt from an older generation.
  if (!consent.checked || r.generation !== generation) return;
  const valid = r.motionFrames.filter(f=>f.quality==='good' || f.quality==='partial').length;
  receipt = {format:'kinelab-t01-device-probe/1',gitBase:data.base,source:replay?'replay-smoke':'camera-request',
    hardwareEligible:reasons.length===0, qualifications:reasons, recordedAt:new Date().toISOString(),
    environment:{ua,device,android,secureContext:isSecureContext,protocol:location.protocol,viewport:r.viewport},
    runtime:{...r.runtime,sdkVersion:SDK_VERSION}, settings:r.cfg,
    camera:{requested:r.requestVideo,negotiated:r.trackBefore,trackCount:r.stream.getVideoTracks().length},
    durationMs,inference:{attempts:r.attempts,detected33:r.detected}, motionCoverage:{valid,total:r.motionFrames.length},
    renderLoopCallbacks:r.renderCallbacks,replayOrCameraCallbackGapFrames:r.callbackGaps,
    stages:measured, samples:r.samples,motionFrames:r.motionFrames,cleanup,cspObservations:[...blocked]};
  if (r.freeTracking && !settingsChanged) receipt.freeTracking = r.freeTracking;
  download.disabled = false;
  let summary = '';
  if (r.freeTracking) summary = settingsChanged ? ' Free Tracking readings were discarded.' : ' ' + freeTrackingSummary(r.freeTracking);
  say(receipt.hardwareEligible ? 'Track stopped. Download the metrics for T01 review.'
    : 'Track stopped. Not a qualifying T01 result. ' + reasons.join(' ') + summary);
  refresh();
}
for (const name of ['visibilitychange','blur']) {
  (name==='blur'?window:document).addEventListener(name, () => {
    if (run && (name==='blur' || document.visibilityState !== 'visible')) void finish('Tab lost focus or visibility.');
  });
}
download.addEventListener('click', () => {
  if (!receipt) return;
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([JSON.stringify(receipt, null, 2)], {type:'application/json'}));
  link.download = `kinelab-t01-${replay?'replay-smoke':android?'android':'desktop'}-${receipt.recordedAt.replace(/[:.]/g,'-')}.json`;
  document.body.append(link); link.click(); link.remove(); setTimeout(()=>URL.revokeObjectURL(link.href),1500);
});

await import('/src/app.mjs?v=2.6');
