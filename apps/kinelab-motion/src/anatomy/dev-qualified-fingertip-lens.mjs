import { createHandPoseLease, isHandPoseLeaseWinner } from './dev-hand-pose-lease.mjs';
import { selectFingertipLens } from './fingertip-lens.mjs';
import { createProjection } from './projection.mjs';
import { dataList, ownData } from './qualified-resources.mjs';

const MAX_AGE_MS = 250; // The T16 observation window.
const FRAME = ['sessionToken', 'poseGeneration', 'frameId', 'timeMs'];
const brokers = new WeakMap();
const integer = value => Number.isSafeInteger(value) && value >= 0;
const unit = value => Number.isFinite(value) && value >= 0 && value <= 1;
const own = (value, key) => value == null ? undefined : ownData(value, key);

function brokerPort(broker, owner, sessionToken, poseGeneration) {
  if (!brokers.has(broker)) {
    const inFlight = new WeakMap();
    // T16 keys its replacement fence by broker identity. All qualified
    // attachments borrowing this capture input use the very same port.
    const port = Object.freeze({ detectForVideo(video, timeMs, identity) {
      const result = broker.detectForVideo(video, timeMs, identity);
      const claim = inFlight.get(identity);
      // Do not intercept ownership: T16 must still receive/dispose the exact
      // returned frame even if an untrusted stamp descriptor throws.
      try { if (claim) claim.stamp = own(own(result, 'lease'), 'stamp'); } catch { /* No provenance. */ }
      return result;
    } });
    brokers.set(broker, { port, inFlight, owner, sessionToken, poseGeneration });
  }
  const binding = brokers.get(broker);
  return binding.owner === owner && binding.sessionToken === sessionToken && binding.poseGeneration === poseGeneration
    ? binding : null;
}

/**
 * One detached qualified attachment. The trusted fixture caller dedicates an
 * existing synthetic B1 input to this lane and supplies its capture identity,
 * session and runner generation. The port only runs on explicit observe calls;
 * it never starts media, owns a tracker, or admits caller-supplied Hand outcomes.
 * `draw` receives the caller's current frame stamp and clock on every tick.
 */
export function createQualifiedFingertipLens(config, reveal, ready) {
  const captureOwner = own(config, 'captureOwner'), video = own(config, 'video');
  const sessionToken = own(config, 'sessionToken'), poseGeneration = own(config, 'poseGeneration');
  const broker = own(config, 'broker'), tracker = own(config, 'tracker');
  if (!captureOwner || typeof captureOwner !== 'object' || !video || typeof video !== 'object' ||
      !integer(sessionToken) || !integer(poseGeneration) || typeof broker?.detectForVideo !== 'function' ||
      typeof tracker?.detect !== 'function' || typeof tracker.handsFor !== 'function') return null;
  const binding = brokerPort(broker, captureOwner, sessionToken, poseGeneration);
  if (!binding) return null;
  const { port, inFlight } = binding;
  let latest = null;
  let lastFrameId = -1, lastTimeMs = -1, lastNowMs = -1;

  function frameFor(input) {
    if (own(input, 'captureOwner') !== captureOwner) return null;
    const frame = Object.fromEntries(FRAME.map(key => [key, own(input, key)]));
    if (frame.sessionToken !== sessionToken || frame.poseGeneration !== poseGeneration || !integer(frame.frameId) ||
        !Number.isFinite(frame.timeMs) || frame.timeMs < 0) return null;
    return frame;
  }

  function advance({ frameId, timeMs }) {
    if (frameId === lastFrameId && timeMs === lastTimeMs) return true;
    if (frameId <= lastFrameId || timeMs <= lastTimeMs) return false;
    lastFrameId = frameId;
    lastTimeMs = timeMs;
    return true;
  }

  async function observe(input) {
    const claim = latest = {};
    try {
      const frame = frameFor(input);
      if (latest !== claim || !frame || !ready() || latest !== claim ||
          !advance(frame) || lastNowMs - frame.timeMs > MAX_AGE_MS) return false;
      claim.frame = frame;
      const identity = Object.freeze({ sessionToken, frameId: frame.frameId });
      const adapter = createHandPoseLease({ broker: port, tracker: {
        detect(args, timeMs) {
          const stamp = claim.stamp;
          if (!FRAME.every(key => own(stamp, key) === frame[key]) ||
              latest !== claim || !ready() || latest !== claim) return null;
          claim.body = args.body;
          return tracker.detect(args, timeMs);
        },
        handsFor(observation) {
          // Use exactly these bounded candidates both for T16's election and
          // for the shared fingertip mapper, never a second provider lookup.
          return claim.candidates = dataList(tracker.handsFor(observation), 2);
        },
      } });
      inFlight.set(identity, claim);
      let pending;
      try { pending = adapter.detectForVideo(video, frame.timeMs, identity); }
      finally { inFlight.delete(identity); claim.stamp = null; }
      const result = await pending;
      if (latest !== claim || !result.association || !ready() || latest !== claim) return false;
      claim.result = result;
      return true;
    } catch { return false; }
    finally { if (latest === claim && !claim.result) latest = null; }
  }

  function invalidate() { latest = null; }

  function draw(input, viewport, paint) {
    if (!viewport || !ready()) { invalidate(); return false; }
    const claim = latest;
    let mode, manualCenter, view, radius, shaderProof, opacity, side, nowMs, sameFrame = false;
    try {
      mode = own(input, 'mode');
      if (mode !== 'fingertip') invalidate();
      if (mode !== 'fingertip' && mode !== 'manual') return false;
      const { width, height, ...source } = viewport; // The scene's single qualified view.
      view = { ...source, viewportWidth: width, viewportHeight: height };
      radius = own(input, 'radius');
      shaderProof = own(input, 'shaderProof');
      opacity = own(input, 'opacity');
      const manual = own(input, 'manualCenter');
      const x = own(manual, 'x'), y = own(manual, 'y');
      if (unit(x) && unit(y) && Number.isFinite(radius) && radius > 0 && radius <= 0.5) manualCenter = { x, y };
      if (mode === 'fingertip') {
        const frame = frameFor(own(input, 'frame'));
        nowMs = own(input, 'nowMs');
        side = own(input, 'side');
        if (latest === claim && frame && advance(frame) && Number.isFinite(nowMs) && nowMs >= frame.timeMs) {
          lastNowMs = Math.max(lastNowMs, nowMs);
          sameFrame = nowMs === lastNowMs && nowMs - frame.timeMs <= MAX_AGE_MS &&
            FRAME.every(key => frame[key] === claim?.frame?.[key]);
        }
        if (!sameFrame && latest === claim) invalidate();
      }
    } catch { if (latest === claim) invalidate(); return false; }

    const stage = lens => reveal.update(lens ? { mode: 'lens', lens, opacity, shaderProof } : { mode: 'solid', opacity });
    const manual = () => {
      if (!manualCenter || !ready()) return false;
      // Drag/keyboard coordinates already live in the (possibly mirrored)
      // viewport. Invert once for T19's image-space input. Letterbox-only
      // points can't be represented by T19 and use unmasked solid instead.
      const image = createProjection(view)?.displayToImage({
        x: manualCenter.x * view.viewportWidth, y: manualCenter.y * view.viewportHeight,
      });
      const selection = selectFingertipLens(null, { mode: 'manual', view, radius, manualCenter: image });
      return stage(selection?.lens) && ready() && paint();
    };
    const result = sameFrame ? claim?.result : null;
    const observation = side === 'left' || side === 'right' ? result?.association?.[side]?.observation : null;
    const current = () => latest === claim && ready() && latest === claim &&
      isHandPoseLeaseWinner(result, side, observation);
    if (!result || !current()) return manual();
    const selected = selectFingertipLens(observation, { mode, view, radius,
      hand: { side, candidates: claim.candidates, nowMs }, body: { observation: claim.body, subjectCount: 1 } });
    if (!selected || !current()) return manual();
    if (!stage(selected.lens)) return false;

    // Keep the fence at T19's submission seam, after construction, exact
    // proof, preflight and material borrowing. A pre-submit replacement may
    // select manual only after T19 has rolled the first borrow back. Once a
    // submission starts, fail closed and clear rather than submitting twice.
    let submitted = false, superseded = false;
    const painted = paint(submit => {
      if (!current()) { superseded = true; return false; }
      submitted = true;
      return submit() && current();
    });
    if (submitted) return painted && current();
    return superseded || !current() ? manual() : false;
  }

  return { observe, draw, invalidate };
}
