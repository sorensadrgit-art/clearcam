import {
  RUNTIME_TIMING_MAX_EVENTS, RUNTIME_TIMING_MS, RUNTIME_TIMING_SCHEMA, runtimeTimingEventFields, runtimeTimingIdentity,
} from '../../../../apps/kinelab-motion/src/anatomy/dev-runtime-timing.mjs';
import { createPerformanceCollector, readExactRecord } from './paired-collector.mjs';
import { compareCollectedPair } from './paired-probe.mjs';

const ARM_INPUT = ['trace', 'pin', 'teardown', 'teardownAtMs'];
const PIN = ['buildSha256', 'coreSettingsSha256', 'scenario', 'device', 'browser', 'source'];
const RUNTIME = ['width', 'height', 'cameraHz', 'model', 'delegate', 'sdkVersion'];

function fail(code, message) { throw Object.assign(new Error(message), { code }); }

/** Verify trace shape, not device authenticity. Pin and teardown must be observed separately. */
export function sealRuntimeArm(arm, input) {
  const envelope = readExactRecord(input, ARM_INPUT, ['windowMetrics']);
  if (!envelope) fail('INVALID_ARM_INPUT', 'Supply only the trace, pin, teardown and its timestamp, and optional windowMetrics.');
  const { trace, pin, teardown, teardownAtMs, windowMetrics } = envelope;
  if (Object.hasOwn(envelope, 'windowMetrics') && windowMetrics === undefined) {
    fail('INVALID_WINDOW_METRICS', 'Omit unobserved windowMetrics rather than supplying an undefined record.');
  }
  const raw = readExactRecord(trace, ['schema', 'formalAcceptance', 'identity', 'initialOptionalEnabled', 'durationMs', 'issues', 'events']);
  if (!raw || raw.schema !== RUNTIME_TIMING_SCHEMA || raw.formalAcceptance !== false ||
      raw.initialOptionalEnabled !== (arm === 'on') || !Number.isFinite(raw.durationMs) ||
      raw.durationMs <= 0 || raw.durationMs > RUNTIME_TIMING_MS || !Array.isArray(raw.issues) || raw.issues.length ||
      Reflect.ownKeys(raw.issues).length !== 1 || !Array.isArray(raw.events) ||
      !raw.events.length || raw.events.length > RUNTIME_TIMING_MAX_EVENTS) {
    fail('INCOMPLETE_TRACE', 'Use a finished, intact sample with the correct initial arm state.');
  }
  const casePin = readExactRecord(pin, PIN);
  const observed = readExactRecord(raw.identity, RUNTIME);
  if (!casePin || !observed) fail('UNPINNED_TRACE', 'Supply only the explicit case pin and observed runtime identity.');
  if (Object.values(runtimeTimingIdentity(observed)).includes(null)) {
    fail('INVALID_IDENTITY', 'Comparison needs the complete observed browser runtime identity.');
  }
  const collector = createPerformanceCollector(arm, { ...casePin, ...observed },
    { maxEvents: RUNTIME_TIMING_MAX_EVENTS, maxDurationMs: RUNTIME_TIMING_MS });
  collector.start(0, { optionalEnabled: raw.initialOptionalEnabled, tracking: null, anatomyWorkObserved: true });
  if (Reflect.ownKeys(raw.events).length !== raw.events.length + 1) {
    fail('INVALID_TRACE_EVENT', 'Expected a dense list containing only browser event rows.');
  }
  for (let i = 0; i < raw.events.length; i++) {
    const event = Object.getOwnPropertyDescriptor(raw.events, i)?.value;
    const line = readExactRecord(event, ['kind', 'atMs', 'data']);
    const keys = runtimeTimingEventFields(line?.kind);
    const data = keys && readExactRecord(line.data, keys);
    // Without a detected image pose, Motion tracking is lost or still unknown.
    if (!data || (line.kind === 'attempt' && data.tracking === true && data.poseDetected === false) ||
        !Number.isFinite(line.atMs) || line.atMs > raw.durationMs || !collector.record(line.kind, line.atMs, data)) {
      fail('INVALID_TRACE_EVENT', 'A timing sample could not be bound to its window and source attempt.');
    }
    if (arm === 'off' && line.kind === 'options' && data.enabled === true) {
      fail('OFF_ACTIVITY', 'Optional work was enabled during the OFF window.');
    }
  }
  collector.stop(raw.durationMs, windowMetrics);
  return collector.finish(teardownAtMs, teardown);
}

export function compareRuntimePair(off, on) {
  return compareCollectedPair(sealRuntimeArm('off', off), sealRuntimeArm('on', on));
}
