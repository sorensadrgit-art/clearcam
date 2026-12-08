import { RUNTIME_TIMING_MS, RUNTIME_TIMING_SCHEMA } from '../../../../apps/kinelab-motion/src/anatomy/dev-runtime-timing.mjs';
import { createPerformanceCollector } from './paired-collector.mjs';
import { compareCollectedPair } from './paired-probe.mjs';

const PIN = ['buildSha256', 'coreSettingsSha256', 'scenario', 'device', 'browser', 'source'];
const RUNTIME = ['width', 'height', 'cameraHz', 'model', 'delegate', 'sdkVersion'];

function fail(code, message) { throw Object.assign(new Error(message), { code }); }

function exactRecord(input, keys) {
  if (input == null || typeof input !== 'object' || Reflect.ownKeys(input).length !== keys.length) return null;
  const out = {};
  for (const key of keys) {
    const desc = Object.getOwnPropertyDescriptor(input, key);
    if (!desc || !Object.hasOwn(desc, 'value')) return null;
    out[key] = desc.value;
  }
  return out;
}

/** Verify trace shape, not device authenticity. Pin and teardown must be observed separately. */
export function sealRuntimeArm(arm, { trace, pin, teardown, teardownAtMs, windowMetrics } = {}) {
  const raw = exactRecord(trace, ['schema', 'formalAcceptance', 'identity', 'initialOptionalEnabled', 'durationMs', 'issues', 'events']);
  if (!raw || raw.schema !== RUNTIME_TIMING_SCHEMA || raw.formalAcceptance !== false ||
      raw.initialOptionalEnabled !== (arm === 'on') || !Number.isFinite(raw.durationMs) ||
      raw.durationMs <= 0 || raw.durationMs > RUNTIME_TIMING_MS || !Array.isArray(raw.issues) || raw.issues.length ||
      !Array.isArray(raw.events) || !raw.events.length || raw.events.length > 4096) {
    fail('INCOMPLETE_TRACE', 'Use a finished, intact sample with the correct initial arm state.');
  }
  const casePin = exactRecord(pin, PIN);
  const observed = exactRecord(raw.identity, RUNTIME);
  if (!casePin || !observed) fail('UNPINNED_TRACE', 'Supply only the explicit case pin and observed runtime identity.');
  const collector = createPerformanceCollector(arm, { ...casePin, ...observed }, { maxEvents: 4096, maxDurationMs: RUNTIME_TIMING_MS });
  collector.start(0, { optionalEnabled: raw.initialOptionalEnabled, tracking: null, anatomyWorkObserved: true });
  for (const event of raw.events) {
    const line = exactRecord(event, ['kind', 'atMs', 'data']);
    if (!line || line.atMs > raw.durationMs || !collector.record(line.kind, line.atMs, line.data)) {
      fail('INVALID_TRACE_EVENT', 'A timing sample could not be bound to its window and source attempt.');
    }
    if (arm === 'off' && line.kind === 'options' && line.data.enabled === true) {
      fail('OFF_ACTIVITY', 'Optional work was enabled during the OFF window.');
    }
  }
  collector.stop(raw.durationMs, windowMetrics);
  return collector.finish(teardownAtMs, teardown);
}

export function compareRuntimePair(off, on) {
  return compareCollectedPair(sealRuntimeArm('off', off), sealRuntimeArm('on', on));
}
