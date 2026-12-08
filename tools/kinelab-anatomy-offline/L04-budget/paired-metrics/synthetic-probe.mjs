import assert from 'node:assert/strict';
import { createPerformanceCollector } from './paired-collector.mjs';
import { compareCollectedPair, observeOptionalBudget } from './paired-probe.mjs';
import { createOptionalBudget } from '../input/optional-budget.mjs';
import { selectFrameTime } from '../../../../apps/kinelab-motion/src/tracking/frame-clock.mjs';

const IDENTITY = Object.freeze({
  buildSha256: '1'.repeat(64), coreSettingsSha256: '2'.repeat(64),
  scenario: 'authored-scalar-pair', device: 'fixture-no-device', browser: 'fixture-no-browser',
  source: 'synthetic', width: 640, height: 480, cameraHz: 10,
  model: 'fixture-model', delegate: 'fixture-delegate', sdkVersion: 'fixture-sdk',
});
const CLEANUP = Object.freeze({ cameraTracksOpened: 0, cameraTracksEnded: 0, anatomyLiveResourcesAfterStop: 0, startAvailable: true });
const ORIGIN = 50_000;

// Model only authored scalar events. No app, media, clock, optional request, renderer or track is opened.
export function runSyntheticArm(arm, { clock = 'presentation', callbackFrom = Infinity,
  identityPatch, extraOffKind, noOptional = false, cleanup, limits } = {}) {
  const c = createPerformanceCollector(arm, { ...IDENTITY, ...identityPatch }, limits);
  const enabledArm = arm === 'on' && !noOptional;
  let nowMs = ORIGIN;
  let previousFrame = -Infinity;
  let lastOptionalStart = -Infinity;
  let enabled = false;
  const budget = enabledArm ? observeOptionalBudget(createOptionalBudget(), c, () => nowMs) : null;
  c.start(nowMs, { optionalEnabled: enabled, tracking: null, anatomyWorkObserved: true });
  const note = (kind, elapsed, data) => c.record(kind, ORIGIN + elapsed, data);
  for (let attemptId = 1; attemptId <= 14; attemptId++) {
    const t = attemptId * 100;
    if (attemptId === 1 && arm === 'off' && extraOffKind) note(extraOffKind, 50);
    if (attemptId === 2 && budget) {
      enabled = true;
      note('options', 150, { enabled });
      nowMs = ORIGIN + 150;
      budget.begin(1, 'auto');
      note('anatomy-allocation', 155);
    }
    if (attemptId === 13 && budget) {
      enabled = false;
      note('options', 1250, { enabled });
      nowMs = ORIGIN + 1250;
      budget.stop(1);
    }
    const variant = attemptId >= callbackFrom ? 'callback' : clock;
    const callAt = ORIGIN + t;
    const metadata = variant === 'capture' ? { captureTime: callAt - 7, presentationTime: callAt - 3 } :
      variant === 'presentation' ? { presentationTime: callAt - 3 } : null;
    const frame = selectFrameTime(callAt, metadata, previousFrame);
    previousFrame = frame.timeMs;
    const tracking = attemptId !== 4 && attemptId !== 6;
    note('attempt', t + 10, { attemptId, clock: frame.clock, detectMs: 2 + attemptId % 5,
      landmarksMs: callAt + 6 - frame.timeMs, poseDetected: attemptId !== 4,
      coreFrame: true, usableCore: tracking, tracking });
    note('render-callback', t + 12);
    if (tracking) note('overlay', t + 13, { attemptId, clock: frame.clock, ms: callAt + 13 - frame.timeMs });
    if (enabled && tracking) {
      const policy = budget.current();
      const start = t + 14;
      if (policy.maxPending && start - lastOptionalStart >= policy.intervalMs) {
        lastOptionalStart = start;
        nowMs = ORIGIN + start + 13;
        const after = budget.observe(1, attemptId, 13);
        // Authored post-budget publication, not an assertion about the app's paint routine.
        if (after.maxPending) note('anatomy-draw', start + 13);
      }
    }
  }
  note('render-callback', 1450);
  c.stop(ORIGIN + 1600);
  return c.finish(ORIGIN + 1650, { ...CLEANUP, ...cleanup });
}

function exercise() {
  const off = runSyntheticArm('off');
  const on = runSyntheticArm('on');
  const { summary, exposure } = compareCollectedPair(off, on);
  console.log('synthetic-match', JSON.stringify(summary));
  const work = ({ anatomyRequests, anatomyAllocations, anatomyDraws }) => [anatomyRequests, anatomyAllocations, anatomyDraws];
  console.log('optional-work [requests,allocations,draws]', JSON.stringify({
    off: work(off.observations), on: work(on.observations), exposure,
    transitions: on.events.filter(e => e.kind === 'budget' && e.changed).map(e => [e.atMs, e.tier]),
  }));
  const rejected = (name, a, b, expected, issues = []) => {
    assert.deepEqual([...a.issues, ...b.issues], issues);
    let result;
    try { compareCollectedPair(a, b); } catch (error) { result = error.code; }
    assert.equal(result, expected, name);
    console.log(`${name}: ${result}${issues.length ? ` (${issues.join(', ')})` : ''}`);
  };
  rejected('off-nonzero-work', runSyntheticArm('off', { extraOffKind: 'anatomy-request' }), on, 'OFF_ACTIVITY');
  rejected('on-without-draw', off, runSyntheticArm('on', { noOptional: true }), 'ON_INACTIVE');
  rejected('identity-delegate-change', off, runSyntheticArm('on', { identityPatch: { delegate: 'fixture-alt-delegate' } }), 'UNMATCHED_IDENTITY');
  rejected('between-arm-clocks', off, runSyntheticArm('on', { clock: 'capture' }), 'UNMATCHED_CLOCK');
  rejected('within-arm-mixed-clocks', off, runSyntheticArm('on', { callbackFrom: 8 }), 'INCOMPLETE_RECEIPT', ['MIXED_CLOCK']);
  rejected('incomplete-cleanup', off, runSyntheticArm('on', { cleanup: { anatomyLiveResourcesAfterStop: 1 } }), 'CLEANUP');
  rejected('unobserved-cleanup', off, runSyntheticArm('on', { cleanup: { startAvailable: null } }), 'INCOMPLETE_RECEIPT', ['CLEANUP_UNOBSERVED']);
  rejected('bounded-prefix', runSyntheticArm('off', { limits: { maxEvents: 3 } }), on, 'INCOMPLETE_RECEIPT', ['EVENT_LIMIT']);
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  if (!args.length) exercise();
  else if (args.length === 1 && args[0] === '--receipts') {
    console.log(JSON.stringify({ off: runSyntheticArm('off'), on: runSyntheticArm('on') }, null, 2));
  } else {
    console.error('Usage: node synthetic-probe.mjs [--receipts]');
    process.exitCode = 2;
  }
}
