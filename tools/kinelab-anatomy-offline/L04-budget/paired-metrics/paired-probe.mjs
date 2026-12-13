import { RECEIPT_SCHEMA } from './paired-collector.mjs';
import { comparePerformancePair } from '../input/paired-performance.mjs';

function scalarExposure(x) {
  const keys = ['enabledMs', 'trackedWhileEnabledMs', 'lostWhileEnabledMs', 'unknownTrackingWhileEnabledMs',
    'drawsWhileDisabled', 'drawsWhileTrackingLost'];
  const invalid = () => {
    throw Object.assign(new Error('Expected only finite scalar exposure observations.'), { code: 'INVALID_EXPOSURE' });
  };
  if (x === null || typeof x !== 'object' || Reflect.ownKeys(x).length !== keys.length) invalid();
  return Object.freeze(Object.fromEntries(keys.map(key => {
    const value = Object.getOwnPropertyDescriptor(x, key)?.value;
    if (!Number.isFinite(value) || value < 0 || (key.startsWith('draws') && !Number.isSafeInteger(value))) invalid();
    return [key, value];
  })));
}

export function compareCollectedPair(off, on) {
  for (const r of [off, on]) {
    if (r?.schema !== RECEIPT_SCHEMA || r.formalAcceptance !== false ||
        !Array.isArray(r.issues) || r.issues.length || !r.window) {
      throw Object.assign(new Error('Inspect both sealed receipts; one has no comparable v1 window.'), { code: 'INCOMPLETE_RECEIPT' });
    }
  }
  return {
    summary: comparePerformancePair(off.window, on.window),
    exposure: { off: scalarExposure(off.exposure), on: scalarExposure(on.exposure) },
  };
}

/** Observe the real T33 policy instance. Do not start, admit, allocate, draw, or dispose anything here. */
export function observeOptionalBudget(budget, collector, readNowMs) {
  if (!['begin', 'observe', 'stop', 'current'].every(name => typeof budget?.[name] === 'function') ||
      typeof collector?.record !== 'function' || typeof readNowMs !== 'function') {
    throw new TypeError('Supply a T33 policy, scalar collector, and measurement clock.');
  }
  function note(action, prior, policy, frameId = null, elapsedMs = null) {
    let atMs;
    try { atMs = readNowMs(); } catch { atMs = Number.NaN; } // Missing audit clock invalidates the receipt, not the real policy call.
    collector.record('budget', atMs, {
      action, changed: prior !== policy,
      frameId: Number.isSafeInteger(frameId) && frameId >= 0 ? frameId : null,
      costMs: Number.isFinite(elapsedMs) && elapsedMs >= 0 && Number.isFinite(elapsedMs * 10) ? elapsedMs : null,
      tier: policy.tier, intervalMs: policy.intervalMs, maxDpr: policy.maxDpr,
      maxSceneItems: policy.maxSceneItems, maxPending: policy.maxPending,
    });
    return policy;
  }
  return Object.freeze({
    current: () => budget.current(),
    snapshot() {
      const policy = budget.current();
      return note('snapshot', policy, policy);
    },
    begin(token, preference) { return note('begin', budget.current(), budget.begin(token, preference)); },
    observe(token, frameId, elapsedMs) {
      return note('observe', budget.current(), budget.observe(token, frameId, elapsedMs), frameId, elapsedMs);
    },
    stop(token) { return note('stop', budget.current(), budget.stop(token)); },
  });
}
