import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// T35 settings-only witness. Exact module bytes; metadata is the public gate-state subset.
// The pinned inputs are never written. No deploy/rollback action exists here.
const BASE_REF = '4480b94da7a7dbcea053188f4d3674e4540b5989';
const KEY = 'kinelab_motion_settings_v2';
const PINS = Object.freeze({
  'stock/settings-manager.mjs': '9296b0b356a44cabe02d46518d62b7f4b00633363d68a0b0106325d73f674d9f',
  'stock/settings-schema.mjs': '878dc9aa3cc52bff2b7e7696b88d9a5b2cd34546231f31d836b5af2424519fb1',
  'current/settings-manager.mjs': '7371593ea844b408568e56f23e4a87a4571d48bdee79dd8030830a3daccba06b',
  'current/settings-schema.mjs': 'c17a8c550a491ee3886dab0beddcce2462b8387293b57fbdc069f211c2a9c89b',
  'formal-ledger.json': '6f2e8fab97b9410f78629d02e2ac0707da54737653531f612459b7206ac01487',
  'T21-final-verification.json': 'ace7aa78c361470d154abe39977d15c2f9b434976dfb7c6bba2197aff9eec508',
});
const SYNTHETIC_SESSION_CANARIES = Object.freeze([
  Object.freeze(['fixture:recorded-session-metadata', 'opaque metadata sentinel\r\n']),
  Object.freeze(['fixture:recorded-session-video-index', 'opaque index sentinel\u0000']),
]);
const LEGACY = {
  version: 4,
  camera: { facingMode: 'user', mirroring: 'off', resolution: '1080p' },
  tracking: { model: 'heavy', autoFallback: false, smoothing: 'high', confidenceThreshold: 0.78,
    angleDimension: '3d', levelGuidance: false, tiltCorrection: true },
  overlays: { showSkeleton: false, showJointMarkers: false, showDegreeLabels: false, showAngleArcs: false,
    showMotionTrails: true, showDirection: true, showSymmetryHUD: false, showGhost: true,
    predictiveOverlay: false, angleConvention: 'interior' },
  exercise: { activeExercise: 'single_leg_balance', sensitivity: 'strict', audioCues: false,
    voiceCoach: true, baseline: { standingKneeDeg: 172, standingHipDeg: 165 } },
  privacy: { localProcessingOnly: true, recordingMode: 'off' },
};
const DEFAULT_STOCK = {
  version: 4,
  camera: { facingMode: 'environment', mirroring: 'auto', resolution: '720p' },
  tracking: { model: 'auto', autoFallback: true, smoothing: 'medium', confidenceThreshold: 0.55,
    angleDimension: 'auto', levelGuidance: true, tiltCorrection: false },
  overlays: { showSkeleton: true, showJointMarkers: true, showDegreeLabels: true, showAngleArcs: true,
    showMotionTrails: false, showDirection: false, showSymmetryHUD: true, showGhost: false,
    predictiveOverlay: true, angleConvention: 'clinical' },
  exercise: { activeExercise: 'squat', sensitivity: 'normal', audioCues: true, voiceCoach: false, baseline: null },
  privacy: { localProcessingOnly: true, recordingMode: 'manual' },
};
const OFF_DEFAULT = { enabled: false, mode: 'motion', replayConsent: false, style: 'xray', opacity: 0.5,
  layers: { skull: true, jaw: false, brain: false, facialMuscles: false, eyes: false, hands: true } };
const ON = { enabled: true, mode: 'anatomy', replayConsent: true, style: 'solid', opacity: 0.81,
  layers: { skull: false, jaw: true, brain: true, facialMuscles: true, eyes: true, hands: false } };
const LEGACY_FIELDS = {
  camera: ['facingMode', 'mirroring', 'resolution'],
  tracking: ['model', 'autoFallback', 'smoothing', 'confidenceThreshold', 'angleDimension', 'levelGuidance', 'tiltCorrection'],
  overlays: ['showSkeleton', 'showJointMarkers', 'showDegreeLabels', 'showAngleArcs', 'showMotionTrails',
    'showDirection', 'showSymmetryHUD', 'showGhost', 'predictiveOverlay', 'angleConvention'],
  exercise: ['activeExercise', 'sensitivity', 'audioCues', 'voiceCoach'],
  privacy: ['localProcessingOnly', 'recordingMode'],
};

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const fromVM = value => structuredClone(value);
const v5 = (legacy, anatomy = OFF_DEFAULT) => ({ ...legacy, version: 5, anatomy });
const diagnostics = [];
const stores = [];

function verifyInputs(ref, inputs) {
  assert.ok(ref?.length === 40 && /^[a-f0-9]{40}$/.test(ref), 'a full lowercase 40-hex --known-good-ref is required');
  assert.equal(ref, BASE_REF, 'known-good source ref does not match the pin');
  for (const [path, digest] of Object.entries(PINS)) {
    assert.ok(inputs.has(path), `missing pinned input: ${path}`);
    assert.equal(sha256(inputs.get(path)), digest, `SHA-256 mismatch: ${path}`);
  }
  const ledger = JSON.parse(inputs.get('formal-ledger.json'));
  const t21 = JSON.parse(inputs.get('T21-final-verification.json'));
  assert.equal(ledger.base, ref);
  assert.deepEqual(ledger.latest_main_ref_read, { base_matches: true, checked: true, exit: 0, pin: ref });
  assert.equal(t21.head, ref);
  assert.equal(ledger.deployed, false);
  assert.equal(t21.release_authorized, false);
  const t35 = ledger.tasks.find(entry => entry.id === 'T35');
  assert.equal(t35?.release_accepted, false);
  const prerequisites = Object.fromEntries(t35.depends_on.map(id => [id,
    ledger.tasks.find(entry => entry.id === id)?.release_accepted]));
  for (const accepted of Object.values(prerequisites)) assert.equal(accepted, false);
  return { prerequisites_release_accepted: prerequisites, missing_base_gates: t35.missing_base_gate_ids };
}

async function loadExact(tag, inputs) {
  assert.equal(typeof vm.SourceTextModule, 'function', 'run Node with --experimental-vm-modules');
  // No browser/global stores, media, SDK, network or timers are supplied to these contexts.
  const logger = level => (message, error) => diagnostics.push({ tag, level, message, error: error?.message });
  const context = vm.createContext({ console: Object.freeze({ warn: logger('warn'), error: logger('error') }) });
  const source = kind => {
    const identifier = `${tag}/settings-${kind}.mjs`;
    return new vm.SourceTextModule(inputs.get(identifier).toString('utf8'), { context, identifier });
  };
  const schema = source('schema');
  const manager = source('manager');
  await manager.link(specifier => {
    assert.equal(specifier, './settings-schema.mjs', `unexpected ${tag} dependency`);
    return schema;
  });
  await manager.evaluate();
  assert.equal(manager.namespace.defaultSettingsManager.storage, null);
  return { Manager: manager.namespace.SettingsManager, schema: schema.namespace };
}

class MemorySettings {
  #items = new Map(SYNTHETIC_SESSION_CANARIES);
  #denyWrites;
  calls = [];
  constructor(label, bytes = null, denyWrites = false) {
    this.label = label;
    this.#denyWrites = denyWrites;
    if (bytes !== null) this.#items.set(KEY, bytes);
    stores.push(this);
  }
  bytes() { return this.#items.get(KEY) ?? null; }
  sessionCanaries() { return [...this.#items].filter(([key]) => key !== KEY); }
  getItem(key) {
    this.calls.push(['get', key]);
    return this.#items.get(key) ?? null;
  }
  setItem(key, value) {
    this.calls.push(['set', key]);
    if (this.#denyWrites) throw new Error('fixture settings write denied');
    this.#items.set(key, String(value));
  }
  removeItem(key) { this.calls.push(['remove', key]); this.#items.delete(key); }
  clear() { this.calls.push(['clear']); this.#items.clear(); }
}

function optedInBytes(current) {
  const storage = new MemorySettings('v4 to opted-in v5', JSON.stringify(LEGACY));
  const live = new current.Manager({ storage });
  live.update({ anatomy: ON });
  assert.deepEqual(fromVM(new current.Manager({ storage }).get()), v5(LEGACY, ON));
  assert.deepEqual(JSON.parse(storage.bytes()), v5(LEGACY, ON));
  assert.deepEqual(storage.calls, [['get', KEY], ['set', KEY], ['get', KEY]]);
  return storage.bytes();
}

function addUnknownOptional(raw) {
  return { ...raw, futureOptional: { fixture: 'ignored' },
    camera: { ...raw.camera, optionalFraming: { fixture: true } },
    tracking: { ...raw.tracking, optionalFilter: 'fixture' },
    overlays: { ...raw.overlays, optionalOverlay: true },
    exercise: { ...raw.exercise, optionalExercise: true,
      baseline: { ...raw.exercise.baseline, optionalBaselineNote: 'fixture' } },
    privacy: { ...raw.privacy, optionalPrivacy: false },
    anatomy: { ...raw.anatomy, optionalAnatomy: 'fixture', layers: { ...raw.anatomy.layers, optionalLayer: true } },
  };
}

function rawLoadObservation(stock, current, original) {
  const storage = new MemorySettings('unprojected v5 read by stock', JSON.stringify(addUnknownOptional(JSON.parse(original))));
  const rawBefore = storage.bytes();
  const old = new stock.Manager({ storage });
  assert.deepEqual(fromVM(old.get()), LEGACY);
  assert.equal(Object.hasOwn(old.get(), 'anatomy'), false);
  assert.deepEqual(storage.calls, [['get', KEY]]);
  assert.equal(storage.bytes(), rawBefore, 'stock load must not write');
  const reentered = new current.Manager({ storage }).get();
  return { storage, old, enabledAfterCurrentReload: reentered.anatomy.enabled };
}

function rawLoaderControl(stock, current) {
  const { enabledAfterCurrentReload } = rawLoadObservation(stock, current, optedInBytes(current));
  assert.equal(enabledAfterCurrentReload, false,
    'loader-only fallback did not persist OFF: current reload revived the v5 opt-in');
}

function assertV5Off(value) {
  assert.equal(value?.version, 5, 'projection requires persisted v5 settings');
  assert.equal(value?.anatomy?.enabled, false, 'projection requires explicit Anatomy OFF');
  assert.equal(value.anatomy.mode, 'motion', 'projection requires Motion mode');
  assert.equal(value.anatomy.replayConsent, false, 'projection requires replay consent OFF');
}

function persistOffAndReadBack(current, storage) {
  const live = new current.Manager({ storage });
  assert.equal(live.get().anatomy.enabled, true, 'fixture must start opted in after reload');
  const off = live.update({ anatomy: { enabled: false } });
  assertV5Off(off);
  const saved = storage.getItem(KEY);
  assert.equal(saved, JSON.stringify(off), 'OFF did not persist: read-back mismatch');
  assertV5Off(new current.Manager({ storage }).get());
  return saved;
}

function projectOffToStock(current, bytes) {
  const raw = JSON.parse(bytes);
  assertV5Off(raw); // Check raw state before validation has a chance to default it to OFF.
  const normalized = current.schema.validateSettings(raw);
  const pick = (section, keys) => Object.fromEntries(keys.map(key => [key, section[key]]));
  const legacy = { version: 4 };
  for (const [section, keys] of Object.entries(LEGACY_FIELDS)) legacy[section] = pick(normalized[section], keys);
  const { baseline } = normalized.exercise;
  legacy.exercise.baseline = baseline === null ? null : pick(baseline, ['standingKneeDeg', 'standingHipDeg']);
  return JSON.stringify(legacy);
}

async function scopeChecks(stock, current, ref, inputs) {
  await check('reject_missing_or_changed_pinned_input', () => {
    const cases = [];
    for (const [path, bytes] of inputs) {
      const changed = new Map(inputs).set(path, Buffer.concat([bytes, Buffer.from('\n')]));
      assert.throws(() => verifyInputs(ref, changed), error => error.code === 'ERR_ASSERTION' &&
        error.message.split('\n')[0] === `SHA-256 mismatch: ${path}`);
      const missing = new Map(inputs);
      missing.delete(path);
      assert.throws(() => verifyInputs(ref, missing), { code: 'ERR_ASSERTION', message: `missing pinned input: ${path}` });
      cases.push(path);
    }
    return { modified_and_missing_rejected_for_each: cases };
  });

  await check('settings_contract_identity', () => {
    assert.equal(stock.schema.STORAGE_KEY, KEY);
    assert.equal(current.schema.STORAGE_KEY, KEY);
    assert.equal(stock.schema.SETTINGS_VERSION, 4);
    assert.equal(current.schema.SETTINGS_VERSION, 5);
    return { stock_version: 4, current_version: 5, storage_key: KEY, ambient_storage: false };
  });

  await check('fresh_motion_and_pose_defaults_match', () => {
    const oldMem = new MemorySettings('stock fresh');
    const newMem = new MemorySettings('current fresh');
    const old = new stock.Manager({ storage: oldMem }).get();
    const now = new current.Manager({ storage: newMem }).get();
    assert.deepEqual(fromVM(old), DEFAULT_STOCK);
    assert.deepEqual(fromVM(now), v5(DEFAULT_STOCK));
    assert.equal(oldMem.bytes(), null);
    assert.equal(newMem.bytes(), null);
    return { actual_tracking: fromVM(now.tracking), actual_overlays: fromVM(now.overlays),
      anatomy_enabled: now.anatomy.enabled, anatomy_mode: now.anatomy.mode };
  });

  for (const [version, model, dimension] of [[2, 'auto', 'auto'], [3, 'auto', '3d'], [4, 'heavy', '3d']]) {
    await check(`legacy_v${version}_motion_parity`, () => {
      const bytes = JSON.stringify({ ...LEGACY, version });
      const oldMem = new MemorySettings(`stock v${version}`, bytes);
      const newMem = new MemorySettings(`current v${version}`, bytes);
      const expected = { ...LEGACY, tracking: { ...LEGACY.tracking, model, angleDimension: dimension } };
      assert.deepEqual(fromVM(new stock.Manager({ storage: oldMem }).get()), expected);
      assert.deepEqual(fromVM(new current.Manager({ storage: newMem }).get()), v5(expected));
      assert.equal(oldMem.bytes(), bytes);
      assert.equal(newMem.bytes(), bytes);
      return { full_preference_match: true, tracking_model: model, angle_dimension: dimension };
    });
  }

  await check('pre_v4_explicit_full_lite_choices_survive', () => {
    for (const model of ['full', 'lite']) {
      const raw = { ...LEGACY, version: 2, tracking: { ...LEGACY.tracking, model, angleDimension: '2d' } };
      const expected = { ...raw, version: 4 };
      assert.deepEqual(fromVM(new stock.Manager({ storage: new MemorySettings(`stock explicit ${model}`, JSON.stringify(raw)) }).get()), expected);
      assert.deepEqual(fromVM(new current.Manager({ storage: new MemorySettings(`current explicit ${model}`, JSON.stringify(raw)) }).get()), v5(expected));
    }
    return { preserved: ['full', 'lite'], angle_dimension: '2d' };
  });

  await check('missing_legacy_future_or_non_boolean_opt_in_cannot_enable', () => {
    const cases = [[undefined, true], [4, true], [99, true], ['5', true], [5, 'true']];
    for (const [version, enabled] of cases) {
      const raw = { ...LEGACY, version, anatomy: { ...ON, enabled } };
      const result = new current.Manager({ storage: new MemorySettings('unrecognized opt-in', JSON.stringify(raw)) }).get();
      assertV5Off(result);
      assert.deepEqual(fromVM(result.tracking), version === undefined
        ? { ...LEGACY.tracking, model: 'auto', angleDimension: 'auto' } : LEGACY.tracking);
    }
    return { rejected_versions_or_types: ['missing', 4, 99, '5', 'v5/string true'] };
  });

  let onBytes;
  await check('unprojected_stock_load_filters_output_but_leaves_opt_in_bytes', () => {
    onBytes = optedInBytes(current);
    const { enabledAfterCurrentReload } = rawLoadObservation(stock, current, onBytes);
    assert.equal(enabledAfterCurrentReload, true);
    return { stock_contains_anatomy: false, raw_v5_bytes_unchanged: true, current_enabled_after_reload: true };
  });

  await check('stock_save_replaces_bytes_with_clean_v4', () => {
    const { storage, old } = rawLoadObservation(stock, current, onBytes);
    old.save();
    assert.deepEqual(JSON.parse(storage.bytes()), LEGACY);
    assert.deepEqual(fromVM(new current.Manager({ storage }).get()), v5(LEGACY));
    return { version: 4, current_enabled_after_reload: false };
  });

  let offBytes, offStorage;
  await check('explicit_off_persists_and_keeps_all_motion_preferences', () => {
    offStorage = new MemorySettings('explicit v5 OFF, read-back and v4 handoff', onBytes);
    offBytes = persistOffAndReadBack(current, offStorage);
    const after = JSON.parse(offBytes);
    assert.deepEqual(after, v5(LEGACY, { ...ON, enabled: false, mode: 'motion', replayConsent: false }));
    assert.deepEqual(offStorage.calls, [['get', KEY], ['set', KEY], ['get', KEY], ['get', KEY]]);
    return { version: 5, actual_persisted_anatomy: after.anatomy, motion_preferences_unchanged: true };
  });

  await check('projected_stock_input_excludes_optional_state_before_load', () => {
    const decorated = JSON.stringify(addUnknownOptional(JSON.parse(offBytes)));
    const clean = projectOffToStock(current, decorated);
    assert.equal(clean, projectOffToStock(current, offBytes));
    assert.deepEqual(JSON.parse(clean), LEGACY); // Inspect the wire bytes before stock sees them.
    assert.equal(offStorage.bytes(), offBytes);
    offStorage.setItem(KEY, clean); // Simulated swap on the same in-memory origin, never a browser write.
    assert.equal(offStorage.bytes(), clean);
    assert.deepEqual(fromVM(new stock.Manager({ storage: offStorage }).get()), LEGACY);
    assert.equal(offStorage.bytes(), clean);
    assert.deepEqual(fromVM(new current.Manager({ storage: offStorage }).get()), v5(LEGACY));
    return { stock_input_version: 4, stock_input_top_level_keys: Object.keys(JSON.parse(clean)),
      stock_input_sha256: sha256(clean), unknown_top_level_and_nested_fields_absent: true,
      current_enabled_after_reload: false };
  });

  await check('default_pose_preferences_survive_projected_roundtrip', () => {
    const storage = new MemorySettings('default pose preferences through v4 projection');
    new current.Manager({ storage }).update({ anatomy: ON });
    storage.setItem(KEY, projectOffToStock(current, persistOffAndReadBack(current, storage)));
    assert.deepEqual(JSON.parse(storage.bytes()), DEFAULT_STOCK);
    assert.deepEqual(fromVM(new stock.Manager({ storage }).get()), DEFAULT_STOCK);
    assert.deepEqual(fromVM(new current.Manager({ storage }).get()), v5(DEFAULT_STOCK));
    return { motion_defaults_unchanged: true, standing_baseline: null, current_enabled_after_reload: false };
  });

  await check('projection_refuses_unproven_off_state', () => {
    const off = JSON.parse(offBytes);
    assert.throws(() => projectOffToStock(current, onBytes), /requires explicit Anatomy OFF/);
    assert.throws(() => projectOffToStock(current, JSON.stringify({ ...off, version: 99 })), /requires persisted v5/);
    assert.throws(() => projectOffToStock(current, JSON.stringify({ ...off, anatomy: undefined })), /requires explicit Anatomy OFF/);
    assert.throws(() => projectOffToStock(current, JSON.stringify({ ...off, anatomy: { ...off.anatomy, mode: 'study' } })), /requires Motion mode/);
    assert.throws(() => projectOffToStock(current, JSON.stringify({ ...off, anatomy: { ...off.anatomy, replayConsent: true } })), /requires replay consent OFF/);
    assert.throws(() => projectOffToStock(current, '{'), SyntaxError);
    return { rejected: ['opted_in', 'future_version', 'missing_opt_out', 'non_motion_mode', 'consent_on', 'malformed_json'] };
  });

  await check('write_denial_fails_closed_despite_update_returning_off', () => {
    const storage = new MemorySettings('denied settings write', onBytes, true);
    assert.throws(() => persistOffAndReadBack(current, storage), /OFF did not persist: read-back mismatch/);
    assert.equal(storage.bytes(), onBytes);
    const reentered = new current.Manager({ storage }).get();
    assert.equal(reentered.anatomy.enabled, true);
    assert.deepEqual(diagnostics.splice(0), [{ tag: 'current', level: 'warn',
      message: 'Failed to persist settings:', error: 'fixture settings write denied' }]);
    return { read_back_rejected: true, old_opt_in_unchanged: true, current_enabled_after_reload: true };
  });

  await check('reset_is_not_a_preference_preserving_off_switch', () => {
    const storage = new MemorySettings('reset loses custom preferences', onBytes);
    new current.Manager({ storage }).reset();
    assert.deepEqual(JSON.parse(storage.bytes()), v5(DEFAULT_STOCK));
    assert.notDeepEqual(fromVM(new stock.Manager({ storage }).get()), LEGACY);
    assertV5Off(new current.Manager({ storage }).get());
    return { current_enabled_after_reload: false, custom_motion_preferences_preserved: false };
  });

  await check('only_settings_key_accessed_recorded_session_canaries_unchanged', () => {
    const counts = { get: 0, set: 0 };
    for (const storage of stores) {
      assert.deepEqual(storage.sessionCanaries(), SYNTHETIC_SESSION_CANARIES, storage.label);
      for (const call of storage.calls) {
        assert.ok(call.length === 2 && ['get', 'set'].includes(call[0]) && call[1] === KEY,
          `${storage.label}: unexpected storage operation ${JSON.stringify(call)}`);
        counts[call[0]]++;
      }
    }
    assert.deepEqual(diagnostics, []);
    return { in_memory_stores_checked: stores.length, synthetic_canaries_per_store: SYNTHETIC_SESSION_CANARIES.length,
      settings_only_operations: counts, actual_session_stores_opened: false };
  });
}

const receipt = {
  schema: 'kinelab.t35.offline-settings-rollback-witness.v1',
  task: 'T35',
  status: 'FAIL_CLOSED',
  scope: 'settings-only simulated fallback; no release action',
  node: process.version,
  known_good_source_ref: null,
  release: { disposition: 'HOLD', authorized: false, deployment_rollback: 'NOT_RUN',
    previous_deployment_id: null, previous_artifact_sha256: null },
  checks: [],
};
let checkName = 'invocation_and_pins';
async function check(name, run) {
  checkName = name;
  receipt.checks.push({ name, status: 'PASS', evidence: await run() });
}

try {
  const [arg, ref, control, ...extra] = process.argv.slice(2);
  assert.ok(arg === '--known-good-ref' && extra.length === 0 &&
    (control === undefined || control === '--raw-loader-control'),
  'usage: node --experimental-vm-modules rollback-witness.mjs --known-good-ref <full-ref> [--raw-loader-control]');
  receipt.mode = control ? 'intentional-red-control' : 'offline-witness';
  const inputs = new Map(Object.keys(PINS).map(path => [path, readFileSync(new URL(`./input/${path}`, import.meta.url))]));
  await check('invocation_and_pins', () => verifyInputs(ref, inputs));
  receipt.known_good_source_ref = BASE_REF;
  receipt.source_ref_basis = 'supplied stock evidence; pinned ledger base/main pin and T21 head; not a deployed target';
  receipt.input_sha256 = PINS;
  checkName = 'load_exact_pinned_modules';
  const stock = await loadExact('stock', inputs);
  const current = await loadExact('current', inputs);
  if (control) {
    await check('reload_after_unprojected_stock_load_must_stay_off', () => rawLoaderControl(stock, current));
    checkName = 'red_control_integrity';
    assert.fail('RED control unexpectedly passed');
  }
  await scopeChecks(stock, current, ref, inputs);
  receipt.status = 'PASS_OFFLINE_ONLY';
} catch (error) {
  receipt.failure = { check: checkName, code: error.code ?? error.name, message: error.message,
    ...(error.actual === undefined ? {} : { actual: error.actual, expected: error.expected }) };
  process.exitCode = 1;
}
process.stdout.write(`${JSON.stringify(receipt, null, 2)}\n`);
