import { createHandPoseLease, isHandPoseLeaseWinner } from './dev-hand-pose-lease.mjs';
import { selectFingertipLens } from './fingertip-lens.mjs';
import { createProjection } from './projection.mjs';
import { dataList, ownData } from './qualified-resources.mjs';

const MAX_AGE_MS = 250; // The T16 observation window.
const FRAME = ['sessionToken', 'poseGeneration', 'frameId', 'timeMs'];
const brokers = new WeakMap();
const performanceNow = globalThis.performance?.now.bind(globalThis.performance);
const integer = value => Number.isSafeInteger(value) && value >= 0;
const unit = value => Number.isFinite(value) && value >= 0 && value <= 1;
const own = (value, key) => value == null ? undefined : ownData(value, key);

function startTick() {
  try { return performanceNow?.(); } catch { return NaN; }
}

function matchesStamp(a, b) {
  return a != null && b != null && a.frameId === b.frameId && a.timeMs === b.timeMs;
}

function orderedAfter(previous, frame) {
  return !previous || matchesStamp(previous, frame) ||
    frame.frameId > previous.frameId && frame.timeMs > previous.timeMs;
}

// The strongest valid age bound belongs to the admitted stamp, not its
// newest claim. Retain one anchor without repeatedly rounding its elapsed sum.
function advanceLifetime(lifetime, clock, callerAge = -Infinity) {
  if (lifetime.expired || !Number.isFinite(clock) || clock < lifetime.lastClock) return false;
  lifetime.lastClock = clock;
  const anchor = lifetime.anchor;
  const elapsedAge = anchor ? anchor.age + (clock - anchor.at) : -Infinity;
  if (Math.max(elapsedAge, callerAge) > MAX_AGE_MS) {
    lifetime.expired = true;
    return false;
  }
  if (callerAge > elapsedAge) lifetime.anchor = { at: clock, age: callerAge };
  return true;
}

function sampleLifetime(binding, lifetime) {
  const clock = startTick();
  // The sampled deadline still applies after a same-stamp replacement, but
  // must never be written to a newer stamp admitted by a reentrant callback.
  return binding.lifetime === lifetime && advanceLifetime(lifetime, clock);
}

function brokerPort(broker, owner, video, sessionToken, poseGeneration) {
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
    brokers.set(broker, { port, inFlight, owner, video, sessionToken, poseGeneration, admitted: null, lifetime: null });
  }
  const binding = brokers.get(broker);
  return binding.owner === owner && binding.video === video && binding.sessionToken === sessionToken &&
    binding.poseGeneration === poseGeneration ? binding : null;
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
  const binding = brokerPort(broker, captureOwner, video, sessionToken, poseGeneration);
  if (!binding) return null;
  const { port, inFlight } = binding;
  let latest = null, lastFrame = null;
  let epoch = Symbol();
  const owns = claim => latest === claim && binding.admitted === claim.frame;
  const liveClaim = claim => owns(claim) && !binding.lifetime.expired;

  function frameFor(input) {
    if (own(input, 'captureOwner') !== captureOwner) return null;
    const frame = Object.fromEntries(FRAME.map(key => [key, own(input, key)]));
    if (frame.sessionToken !== sessionToken || frame.poseGeneration !== poseGeneration || !integer(frame.frameId) ||
        !Number.isFinite(frame.timeMs) || frame.timeMs < 0) return null;
    return frame;
  }

  async function observe(input) {
    const admitted = binding.admitted, beganIn = epoch;
    const unchanged = () => binding.admitted === admitted && epoch === beganIn;
    let claim;
    try {
      const frame = frameFor(input);
      if (!frame || !unchanged() || !ready() || !unchanged() ||
          !orderedAfter(admitted, frame) || !orderedAfter(lastFrame, frame)) return false;
      const lifetime = binding.lifetime;
      if (matchesStamp(lifetime?.frame, frame)) {
        if (lifetime.expired || lifetime.anchor && !sampleLifetime(binding, lifetime) || !unchanged()) return false;
      } else binding.lifetime = { frame, anchor: null, lastClock: 0, callerNow: frame.timeMs, expired: false };
      // The winner changes even at an equal stamp; its capture deadline does
      // not. Rejected packets never enter T16 or take staging ownership.
      binding.admitted = lastFrame = frame;
      claim = latest = { frame };
      const identity = Object.freeze({ sessionToken, frameId: frame.frameId });
      const adapter = createHandPoseLease({ broker: port, tracker: {
        detect(args, timeMs) {
          const stamp = claim.stamp;
          if (!liveClaim(claim) || !FRAME.every(key => own(stamp, key) === frame[key]) ||
              !liveClaim(claim) || !ready() || !liveClaim(claim)) return null;
          claim.body = args.body;
          return tracker.detect(args, timeMs);
        },
        handsFor(observation) {
          // Use exactly these bounded candidates both for T16's election and
          // for the shared fingertip mapper, never a second provider lookup.
          if (!liveClaim(claim)) return null;
          return claim.candidates = dataList(tracker.handsFor(observation), 2);
        },
      } });
      inFlight.set(identity, claim);
      let pending;
      try { pending = adapter.detectForVideo(video, frame.timeMs, identity); }
      finally { inFlight.delete(identity); claim.stamp = null; }
      const result = await pending;
      if (!liveClaim(claim) || !result.association || !ready() || !liveClaim(claim)) return false;
      const currentLifetime = binding.lifetime;
      if (currentLifetime.anchor && (!sampleLifetime(binding, currentLifetime) || !liveClaim(claim))) return false;
      claim.result = result;
      return true;
    } catch { return false; }
    finally { if (claim && latest === claim && !claim.result) latest = null; }
  }

  function invalidate() { latest = null; epoch = Symbol(); }

  function draw(input, viewport, started, paint) {
    if (!viewport || !ready()) { invalidate(); return false; }
    const claim = latest, admitted = binding.admitted, lifetime = binding.lifetime, beganIn = epoch;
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
        if (latest === claim && epoch === beganIn && binding.admitted === admitted && frame &&
            orderedAfter(lastFrame, frame) && Number.isFinite(nowMs) && nowMs >= frame.timeMs) {
          lastFrame = frame;
          if (matchesStamp(lifetime?.frame, frame) && nowMs >= lifetime.callerNow) {
            const age = nowMs - frame.timeMs;
            // Caller-stamped expiry is sufficient even if the monotonic
            // sample is unusable. A failed sample cannot advance a live bound.
            if (age > MAX_AGE_MS) lifetime.expired = true;
            else if (advanceLifetime(lifetime, started, age)) {
              lifetime.callerNow = nowMs;
              sameFrame = matchesStamp(claim?.frame, frame);
            }
          }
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
    const current = () => liveClaim(claim) && lifetime.callerNow === nowMs &&
      isHandPoseLeaseWinner(result, side, observation);
    if (!result || !current()) return manual();
    const fresh = () => {
      if (sampleLifetime(binding, lifetime)) return true;
      if (owns(claim)) invalidate();
      return false;
    };
    const selected = selectFingertipLens(observation, { mode, view, radius,
      hand: { side, candidates: claim.candidates, nowMs }, body: { observation: claim.body, subjectCount: 1 } });
    if (!selected || !current() || !fresh()) return manual();
    if (!stage(selected.lens)) return false;

    // T11 calls this after the last readiness/preparation operation, not at
    // entry to its draw. It must not call back into renderer readiness again.
    let submitted = false;
    const painted = paint(() => submitted = current() && fresh() && current());
    if (submitted) return painted && current(); // Clear on invalidation inside the real render, never render twice.
    // T19 has finished rollback before the manual fallback can take a loan.
    return !current() || !fresh() ? manual() : false;
  }

  return { observe, draw, invalidate, startTick };
}
