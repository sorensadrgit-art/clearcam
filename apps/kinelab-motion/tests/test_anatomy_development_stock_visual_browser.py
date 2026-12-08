"""Native stock replay effects; isolated Chromium, generated data, no live assets.

Run: python -B apps/kinelab-motion/tests/test_anatomy_development_stock_visual_browser.py -v
Optional: KINELAB_FIXTURE_CHROME points to an installed Chromium executable.
"""
import os
from pathlib import Path
import unittest
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

APP = Path(__file__).resolve().parents[1]
ORIGIN = 'http://127.0.0.1:45832'
DOCUMENT = '''<!doctype html><meta charset=utf-8><title>Stock visual fixture</title>
<script type=module src="/fixture.mjs"></script>'''
FIXTURE = '''
import { createDevStockVisualReplay } from '/src/anatomy/dev-stock-visual-replay.mjs';
import { SessionRecorder } from '/src/sessions/session-recorder.mjs';
import { SessionStorage } from '/src/sessions/session-storage.mjs';
import { VideoStore } from '/src/sessions/video-store.mjs';
import { TimelinePlayer } from '/src/sessions/timeline-player.mjs';
import { exportToCSV, exportToJSON } from '/src/sessions/export-helpers.mjs';
const clock = Date;
let date = 1700000000000;
window.Date = class extends clock {
  constructor(...args) { super(...(args.length ? args : [date])); }
  static now() { return date; }
};
let invalidations = 0;
const stock = new SessionStorage();
// Drive the real recorder's async media branch without requiring a device or
// platform encoder. The bytes are an intentionally synthetic opaque Blob.
class GeneratedMediaRecorder {
  static isTypeSupported() { return true; }
  state = 'inactive';
  constructor(source) { this.source = source; }
  start() { this.state = 'recording'; }
  stop() {
    this.state = 'inactive';
    const finish = () => {
      this.ondataavailable({data:new Blob([Uint8Array.of(26,69,223,163,42)], {type:'video/webm'})});
      this.onstop();
    };
    if (this.source.defer) this.source.complete = finish;
    else queueMicrotask(finish);
  }
}
const recorder = new SessionRecorder({MediaRecorderClass:GeneratedMediaRecorder});
const video = new VideoStore();
const ports = { localPreview: true, recorder, storage: localStorage, locks: navigator.locks,
  indexedDB, crypto, eventTarget: window, onInvalidate() { invalidations++; } };
const visual = createDevStockVisualReplay(ports);
const idx = 'kinelab_sessions_index_v1';
const key = id => 'kinelab_session_data_' + id;
const marker = id => 'kinelab_motion_stock_visual_binding_v1_' + id;
const dbName = 'kinelab_motion_stock_visual_replay_v1';
const idbStore = 'sidecars';
const data = (timeMs, quality = 'good') => ({ timeMs, quality, rigTransforms: quality === 'lost' ? [] : [
  {id:'left-shank', translation:[1,2,3], rotation:[0,0,0,1]},
], rawHandLandmarks: [{xyz:[.1,.2,.3]}] });
function start({ ms = 0, consent = true, mediaStream } = {}) {
  date = 1700000000000 + ms;
  const result = visual.start({ manualRecording: true, consent, exerciseId: 'squat', mediaStream });
  if (result.status !== 'started') throw Error(`Stock start failed: ${result.status}`);
  for (const [i, timeMs] of [0, 120, 180, 400, 800].entries()) {
    recorder.recordFrame({ timestampMs: result.startTimeMs + timeMs,
      landmarks: [{x:.5,y:.3,visibility:1}], angles:{leftKnee:90+i}, rawAngles:{leftKnee:100+i}, reps:i });
  }
  return result;
}
function offers(recording) {
  return [visual.offer(recording.receipt, 10, () => data(10)),
    visual.offer(recording.receipt, 120, () => data(120, 'lost')),
    visual.offer(recording.receipt, 180, () => data(180))];
}
async function capture(options = {}) {
  const recording = start(options);
  const offered = offers(recording);
  const result = await visual.finish(recording.receipt);
  return { status:result.status, ...await result.completion, offered, id:result.sessionData?.id };
}
async function rows() {
  if (!(await indexedDB.databases()).some(db => db.name === dbName)) return [];
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(dbName);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction(idbStore);
      const query = tx.objectStore(idbStore).getAll();
      tx.oncomplete = () => { db.close(); resolve(query.result); };
      tx.onabort = () => { db.close(); reject(tx.error); };
    };
  });
}
const open = id => visual.open({ consent:true, baseRecord:visual.getSession(id) });
const erase = id => visual.erase({ confirmed:true, baseRecord:visual.getSession(id) });
window.fixture = { stock, recorder, video, visual, ports, key, marker, idx, dbName, idbStore,
  start, data, offers, capture, rows, open, erase, exportToCSV, exportToJSON, TimelinePlayer,
  invalidations: () => invalidations };
'''


class StockVisualBrowser(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        pw = sync_playwright().start()
        cls.addClassCleanup(pw.stop)
        cls.browser = pw.chromium.launch(
            executable_path=os.environ.get('KINELAB_FIXTURE_CHROME') or None,
            chromium_sandbox=True, headless=True,
            args=['--disable-background-networking', '--proxy-server=http://127.0.0.1:9',
                  '--proxy-bypass-list=<-loopback>'],
        )
        cls.addClassCleanup(cls.browser.close)
        print(f'Chromium {cls.browser.version}; offline, isolated, native IDB', flush=True)

    def setUp(self):
        self.context = self.browser.new_context(service_workers='block', permissions=[])
        self.addCleanup(self.context.close)
        errors, blocked = [], []
        self.errors, self.blocked = errors, blocked
        self.addCleanup(lambda: self.assertEqual(blocked, [], 'unfulfilled request'))
        self.addCleanup(lambda: self.assertEqual(errors, [], 'uncaught browser error'))

        def route_asset(route):
            url = urlsplit(route.request.url)
            if route.request.method == 'GET' and f'{url.scheme}://{url.netloc}' == ORIGIN:
                if url.path == '/':
                    return route.fulfill(body=DOCUMENT, content_type='text/html')
                if url.path == '/fixture.mjs':
                    return route.fulfill(body=FIXTURE, content_type='text/javascript')
                target = (APP / url.path.lstrip('/')).resolve()
                if url.path.startswith('/src/') and target.is_relative_to(APP / 'src') and target.suffix == '.mjs' and target.is_file():
                    return route.fulfill(body=target.read_bytes(), content_type='text/javascript')
            blocked.append(route.request.url)
            return route.abort()

        self.context.route('**/*', route_asset)
        self.page = self.fixture_page()

    def fixture_page(self):
        page = self.context.new_page()
        page.set_default_timeout(4000)
        page.on('pageerror', lambda error: self.errors.append(str(error)))
        page.goto(ORIGIN, wait_until='load')
        self.assertTrue(page.evaluate('Boolean(window.fixture)'), 'stock visual module unavailable')
        return page

    def test_create_recover_seek_revoke_and_individual_erase(self):
        result = self.page.evaluate('''async () => {
          const f = fixture;
          const a = await f.capture();
          const b = await f.capture({ms:1});
          const rows = await f.rows();
          return { a, b, keys: rows.map(row => Object.keys(row).sort()),
            frames:JSON.parse(rows.find(row => row.baseId === a.id).framesJson),
            native:f.stock.getSession(a.id), export:f.exportToCSV(f.stock.getSession(a.id)) };
        }''')
        a, b = result['a'], result['b']
        self.assertEqual([a['status'], a['visualStatus'], b['visualStatus']], ['saved', 'saved', 'saved'])
        self.assertEqual(a['offered'], ['accepted'] * 3)
        self.assertEqual(result['keys'], [['baseDigest', 'baseId', 'captureId', 'framesJson']] * 2)
        self.assertEqual(result['frames'], [
            {'version': 1, 'timeMs': t, 'quality': q, 'rigTransforms': (
                [] if q == 'lost' else [{'id': 'left-shank', 'translation': [1, 2, 3], 'rotation': [0, 0, 0, 1]}]
            )} for t, q in [(10, 'good'), (120, 'lost'), (180, 'good')]
        ])
        self.assertEqual(result['native']['frames'][2]['angles'], {'leftKnee': 92})
        self.assertIn('180,0.180,"tracking","active",2,92,', result['export'])
        self.page.reload(wait_until='load')
        recovered = self.page.evaluate('''async ([a,b]) => {
          const f = fixture, baseRecord = f.visual.getSession(a);
          const forged = await f.visual.open({consent:true, baseRecord:structuredClone(baseRecord)});
          const skipped = await f.visual.open({consent:'true', baseRecord});
          const { status, lease } = await f.open(a);
          const p = new f.TimelinePlayer();
          p.loadSession(baseRecord);
          let now = 0, tick;
          performance.now = () => now;
          window.requestAnimationFrame = next => (tick = next, 1);
          window.cancelAnimationFrame = () => {};
          const seek = () => f.visual.seek(lease, p.playbackTimeMs);
          p.setSpeed(.5); p.play(); now = 120; tick();
          const slow = (await seek())?.timeMs;
          p.setSpeed(2); now = 160; tick();
          const lost = await seek();
          p.step(1);
          const stepped = (await seek())?.timeMs;
          p.seek(4);
          const stale = await seek();
          const pending = f.visual.seek(lease, 180);
          const revocation = f.visual.revoke(lease);
          const revoked = await pending;
          const before = [f.exportToJSON(baseRecord), f.exportToCSV(baseRecord)];
          const notConfirmed = await f.visual.erase({confirmed:1, baseRecord});
          const erased = await f.erase(a);
          const after = [(await f.open(a)).status, (await f.open(b)).status];
          return { forged:forged.status, skipped:skipped.status, status, slow, lost, stepped, stale,
            revocation, revoked, notConfirmed, erased, after,
            untouched:before.join('') === [f.exportToJSON(f.stock.getSession(a)), f.exportToCSV(f.stock.getSession(a))].join(''),
            remaining:(await f.rows()).map(row => row.baseId) };
        }''', [a['id'], b['id']])
        self.assertEqual(recovered, {'forged': 'unbound', 'skipped': 'skipped', 'status': 'loaded',
                                    'slow': 10, 'lost': None, 'stepped': 180, 'stale': None,
                                    'revocation': 'revoked', 'revoked': None, 'notConfirmed': 'skipped',
                                    'erased': 'removed', 'after': ['unbound', 'loaded'], 'untouched': True,
                                    'remaining': [b['id']]})

    def test_cooperative_identical_replacement_fences_across_tabs(self):
        self.page.evaluate('''() => { fixture.recording = fixture.start(); fixture.offers(fixture.recording); }''')
        other = self.fixture_page()
        self.assertEqual(other.evaluate('''() => {
          fixture.recording = fixture.start(); return fixture.offers(fixture.recording);
        }'''), ['accepted'] * 3)
        first = self.page.evaluate('''async () => {
          const f = fixture, outcome = await f.visual.finish(f.recording.receipt);
          const { id } = outcome.sessionData, { visualStatus } = await outcome.completion;
          f.selection = (await f.open(id)).lease;
          f.old = f.visual.getSession(id);
          return { id, visualStatus, raw:localStorage.getItem(f.key(id)) };
        }''')
        self.assertEqual(first['visualStatus'], 'saved')
        replaced = other.evaluate('''async () => {
          const f = fixture, replaced = await f.visual.finish(f.recording.receipt);
          return { status:replaced.status, ...await replaced.completion,
            raw:localStorage.getItem(f.key(replaced.sessionData.id)), nativeCount:(await f.rows()).length };
        }''')
        self.assertEqual(replaced['raw'], first['raw'], 'test must reproduce byte-identical stock replacement')
        self.assertEqual([replaced['status'], replaced['visualStatus'], replaced['nativeCount']], ['saved', 'collision', 0])
        self.page.wait_for_function('fixture.invalidations() > 0')
        self.assertEqual(self.page.evaluate('''async id => {
          const f = fixture;
          return [await f.visual.seek(f.selection, 180), (await f.open(id)).status,
            await f.visual.erase({confirmed:true, baseRecord:f.old})];
        }''', first['id']), [None, 'unbound', 'unbound'])

    def test_changed_bytes_cannot_be_adopted_and_orphan_can_be_swept(self):
        observed = self.page.evaluate('''async () => {
          const f = fixture, {id} = await f.capture(), {lease} = await f.open(id);
          const rawKey = f.key(id), replacement = JSON.parse(localStorage.getItem(rawKey));
          replacement.frames[2].angles.leftKnee = 12;
          localStorage.setItem(rawKey, JSON.stringify(replacement));
          const stale = await f.visual.seek(lease, 180);
          const rejected = (await f.open(id)).status;
          const swept = await f.visual.sweep();
          return {stale, rejected, swept, rows:(await f.rows()).length,
            angle:f.stock.getSession(id).frames[2].angles.leftKnee, marker:localStorage.getItem(f.marker(id))};
        }''')
        self.assertEqual(observed, {'stale': None, 'rejected': 'mismatch', 'swept': 'clean',
                                    'rows': 0, 'angle': 12, 'marker': None})

    def test_base_clear_in_another_tab_serializes_with_pending_visual_commit(self):
        other = self.fixture_page()
        base = self.page.evaluate('''async () => {
          const f = fixture, native = SubtleCrypto.prototype.digest;
          SubtleCrypto.prototype.digest = function(...args) {
            const generated = native.apply(this, args);
            return new Promise(resolve => {
              f.releaseDigest = () => { SubtleCrypto.prototype.digest = native; resolve(generated); };
            });
          };
          const started = f.start(); f.offers(started);
          const result = await f.visual.finish(started.receipt);
          f.completion = result.completion;
          return [result.status, result.sessionData.id];
        }''')
        self.assertEqual(base[0], 'saved')
        self.page.wait_for_function('Boolean(fixture.releaseDigest)')
        self.assertEqual(other.evaluate('''id => {
          localStorage.setItem('fixture_settings', 'keep');
          fixture.cleared = fixture.visual.clearSessions();
          return fixture.stock.getSession(id)?.finalReps;
        }''', base[1]), 4)
        other.wait_for_function('navigator.locks.query().then(x => x.pending.some(l => l.name === "kinelab-motion-stock-visual-v1"))')
        self.assertEqual(self.page.evaluate('fixture.rows()'), [])
        self.page.evaluate('fixture.releaseDigest()')
        self.assertEqual(self.page.evaluate('fixture.completion.then(x => x.visualStatus)'), 'saved')
        self.assertEqual(other.evaluate('''async id => {
          const f = fixture, cleared = await f.cleared;
          return [cleared.status, (await cleared.completion).cleanupStatus, f.stock.getSession(id),
            (await f.rows()).length, localStorage.getItem('fixture_settings')];
        }''', base[1]), ['removed', 'clean', None, 0, 'keep'])

    def test_native_quota_abort_does_not_affect_stock_base(self):
        # Override before the first native IDB write: Chromium can cache a
        # previous origin allowance across commits on the same connection.
        existing = self.page.evaluate('fixture.capture({consent:false})')
        self.assertEqual(existing['visualStatus'], 'skipped')
        cdp = self.context.new_cdp_session(self.page)
        cdp.send('Storage.overrideQuotaForOrigin', {'origin': ORIGIN, 'quotaSize': 1})
        quota = cdp.send('Storage.getUsageAndQuota', {'origin': ORIGIN})
        self.assertEqual([quota['overrideActive'], quota['quota']], [True, 1])
        actual = self.page.evaluate('''async () => {
          const f = fixture, result = await f.capture({ms:1});
          return { ...result, reps:f.stock.getSession(result.id).finalReps,
            marker:localStorage.getItem(f.marker(result.id)), nativeCount:(await f.rows()).length,
            ids:f.stock.getIndex().map(row=>row.id) };
        }''')
        self.assertEqual([actual['status'], actual['visualStatus'], actual['reps'], actual['marker'],
                          actual['nativeCount'], actual['ids']], ['saved', 'quota', 4, None, 0, [actual['id'], existing['id']]])

    def test_revoke_after_native_add_and_after_native_completion(self):
        actual = self.page.evaluate('''async () => {
          const f = fixture, native = IDBDatabase.prototype.transaction, outcomes = [];
          for (const [ms, boundary] of [[0,'success'], [1,'complete'], [2,'replacement']]) {
            const started = f.start({ms}); f.offers(started);
            let observed = false;
            const trigger = () => {
              observed = true;
              if (boundary !== 'replacement') f.visual.revoke(started.receipt);
              else {
                const key = f.key(f.recorder.sessionId), replacement = JSON.parse(localStorage.getItem(key));
                replacement.frames[2].angles.leftKnee = 17;
                localStorage.setItem(key, JSON.stringify(replacement));
              }
            };
            IDBDatabase.prototype.transaction = function(...args) {
              const tx = native.apply(this, args);
              if (this.name !== f.dbName || args[1] !== 'readwrite' || observed) return tx;
              if (boundary !== 'success') tx.addEventListener('complete', trigger, {once:true});
              else {
                const getStore = tx.objectStore;
                tx.objectStore = function(name) {
                  const store = getStore.call(this, name), add = store.add;
                  store.add = function(...params) {
                    const request = add.apply(this, params);
                    request.addEventListener('success', trigger, {once:true});
                    return request;
                  };
                  return store;
                };
              }
              return tx;
            };
            try {
              const result = await f.visual.finish(started.receipt);
              const outcome = await result.completion;
              const id = result.sessionData.id;
              outcomes.push([observed, result.status, outcome.visualStatus,
                f.stock.getSession(id).frames[2].angles.leftKnee, (await f.open(id)).status,
                localStorage.getItem(f.marker(id)), (await f.rows()).length]);
            } finally { IDBDatabase.prototype.transaction = native; }
          }
          return outcomes;
        }''')
        self.assertEqual(actual, [[True, 'saved', 'stale', 92, 'unbound', None, 0]] * 2 +
                                 [[True, 'saved', 'stale', 17, 'unbound', None, 0]])

    def test_erase_aborted_by_idb_hides_data_and_sweeps_exact_orphan(self):
        outcome = self.page.evaluate('''async () => {
          const f = fixture, a = await f.capture(), b = await f.capture({ms:1});
          const {lease} = await f.open(a.id);
          const native = IDBObjectStore.prototype.delete;
          let aborted = false, erased;
          IDBObjectStore.prototype.delete = function(...args) {
            const req = native.apply(this, args);
            if (this.transaction.db.name === f.dbName) req.addEventListener('success', () => {
              aborted = true; this.transaction.abort();
            }, {once:true});
            return req;
          };
          try { erased = await f.erase(a.id); }
          finally { IDBObjectStore.prototype.delete = native; }
          const hidden = (await f.open(a.id)).status;
          const before = (await f.rows()).length;
          const swept = await f.visual.sweep();
          return [aborted, erased, hidden, await f.visual.seek(lease, 180), before,
            swept, (await f.rows()).map(row=>row.baseId), b.id, f.stock.getSession(a.id).finalReps];
        }''')
        self.assertEqual(outcome[:6], [True, 'cleanup-unavailable', 'unbound', None, 2, 'clean'])
        self.assertEqual(outcome[6:], [[outcome[7]], outcome[7], 4])

    def test_revoke_while_media_finishes_never_restores_visual_collection(self):
        actual = self.page.evaluate('''async () => {
          const f = fixture, media = {defer:true}, started = f.start({mediaStream:media});
          f.offers(started);
          const pending = f.visual.finish(started.receipt);
          const before = f.visual.offer(started.receipt, 200, () => { throw Error('must not run'); });
          const revoke = f.visual.revoke(started.receipt);
          const late = f.visual.offer(started.receipt, 200, () => { throw Error('must not run'); });
          media.complete();
          const result = await pending, {visualStatus} = await result.completion;
          const session = result.sessionData;
          return [before, revoke, late, result.status, visualStatus, session.videoBlob.size,
            f.stock.getSession(session.id).finalReps, (await f.rows()).length];
        }''')
        self.assertEqual(actual, ['stale', 'revoked', 'stale', 'saved', 'stale', 5, 4, 0])

    def test_marker_quota_failure_rolls_back_only_optional_native_payload(self):
        actual = self.page.evaluate('''async () => {
          const f = fixture, set = Storage.prototype.setItem;
          let observed = false;
          Storage.prototype.setItem = function(key, value) {
            if (key === f.marker(f.recorder.sessionId)) {
              observed = true;
              throw new DOMException('fixture marker quota', 'QuotaExceededError');
            }
            return set.call(this, key, value);
          };
          try {
            const {id, status, visualStatus} = await f.capture();
            return [observed, status, visualStatus, (await f.rows()).length, (await f.open(id)).status,
              f.stock.getSession(id).finalReps];
          } finally { Storage.prototype.setItem = set; }
        }''')
        self.assertEqual(actual, [True, 'saved', 'quota', 0, 'unbound', 4])

    def test_only_recent_bounded_valid_frames_can_be_persisted(self):
        actual = self.page.evaluate('''async () => {
          const f = fixture, started = f.start(), offer = (now, fn) => f.visual.offer(started.receipt, now, fn);
          const bad = [offer(4, () => f.data(7)), offer(400, () => f.data(1)),
            offer(9, () => { const s = f.data(9); s.rigTransforms[0].rotation[0] = NaN; return s; }),
            offer(9, () => { const s = f.data(9); s.rigTransforms[0].faceLandmarks = []; return s; })];
          for (let timeMs=10;timeMs<=120;timeMs+=10) offer(timeMs, () => f.data(timeMs, timeMs===120?'lost':'good'));
          const result = await f.visual.finish(started.receipt);
          const {visualStatus} = await result.completion;
          const [row] = await f.rows(), frames = JSON.parse(row.framesJson);
          const {lease} = await f.open(result.sessionData.id);
          const first = f.visual.seek(lease, 100);
          const second = f.visual.seek(lease, 120);
          return [bad, visualStatus, frames.map(x=>x.timeMs), frames.at(-1).quality,
            await first, await second];
        }''')
        self.assertEqual(actual, [['invalid'] * 4, 'saved', [50, 60, 70, 80, 90, 100, 110, 120], 'lost', None, None])

    def test_real_stock_compact_save_and_failed_base_have_distinct_effects(self):
        result = self.page.evaluate('''async () => {
          const f = fixture, native = Storage.prototype.setItem;
          let failures = 0;
          Storage.prototype.setItem = function(key, value) {
            if (key === f.key('session_1700000000001') ||
                (key === f.key('session_1700000000000') && value.includes('rawAngles'))) {
              failures++;
              throw new DOMException('fixture localStorage pressure', 'QuotaExceededError');
            }
            return native.call(this, key, value);
          };
          try {
            const compact = await f.capture();
            const failed = await f.capture({ms:1});
            return [compact, failed, failures, Boolean(f.stock.getSession(compact.id).frames[0].rawAngles),
              (await f.open(compact.id)).status, f.stock.getIndex().length, (await f.rows()).length];
          } finally { Storage.prototype.setItem = native; }
        }''')
        compact, failed, failures, has_raw, opened, stock_count, row_count = result
        self.assertEqual([compact['status'], compact['visualStatus'], failed['status'], failed['visualStatus']],
                         ['saved', 'saved', 'base-unsaved', 'base-unsaved'])
        self.assertGreaterEqual(failures, 2)
        self.assertEqual([has_raw, opened, stock_count, row_count], [False, 'loaded', 1, 1])

    def test_stock_video_and_legacy_are_unchanged_and_delete_clears_payload(self):
        result = self.page.evaluate('''async () => {
          const f = fixture;
          const started = f.start({mediaStream:{}}); f.offers(started);
          const ended = await f.visual.finish(started.receipt);
          const session = ended.sessionData, visual = (await ended.completion).visualStatus;
          await f.video.saveVideo(session.id, session.videoBlob);
          const storedVideo = await f.video.getVideo(session.id);
          const legacy = {...f.stock.getSession(session.id), id:'session_1700000000100'};
          f.stock.saveSession(legacy);
          localStorage.setItem('fixture_settings', 'keep');
          const erased = await f.visual.deleteSession(session.id);
          return { visual, hasVideo:session.hasVideo, videoBytes:[...new Uint8Array(await storedVideo.arrayBuffer())],
            videoStillNative:(await f.video.getVideo(session.id))?.size > 0, status:erased.status,
            cleanup:(await erased.completion).cleanupStatus,
            legacy:(await f.open(legacy.id)).status, reps:f.stock.getSession(legacy.id).finalReps,
            stockDeleted:f.stock.getSession(session.id) === null,
            settings:localStorage.getItem('fixture_settings'), rows:(await f.rows()).length };
        }''')
        self.assertEqual(result, {'visual': 'saved', 'hasVideo': True, 'videoBytes': [26, 69, 223, 163, 42], 'videoStillNative': True,
                                 'status': 'removed', 'cleanup': 'clean', 'legacy': 'unbound', 'reps': 4,
                                 'stockDeleted': True, 'settings': 'keep', 'rows': 0})

    def test_stock_eviction_keeps_stock_callback_and_erases_only_evicted_payload(self):
        actual = self.page.evaluate('''async () => {
          const f = fixture, evicted = await f.capture(), retained = await f.capture({ms:1});
          const stock = f.stock.getSession(evicted.id), discarded = [];
          for (let i=2;i<20;i++) {
            f.stock.saveSession({...stock,id:`session_${1700000000000+i}`});
          }
          const started = f.start({ms:20,consent:false});
          const written = await f.visual.finish(started.receipt, {onEvict:id=>discarded.push(id)});
          const { cleanupStatus, visualStatus } = await written.completion;
          return [evicted.id, retained.id, discarded, written.status, cleanupStatus, visualStatus,
            f.stock.getIndex().length, f.stock.getSession(evicted.id), (await f.rows()).map(row=>row.baseId)];
        }''')
        evicted_id, retained_id = actual[:2]
        self.assertEqual(actual[2:], [[evicted_id], 'saved', 'clean', 'skipped', 20, None, [retained_id]])


if __name__ == '__main__':
    unittest.main()
