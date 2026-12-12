"""Native stock replay effects; isolated Chromium, generated data, no live assets.

Run: python -B apps/kinelab-motion/tests/test_anatomy_development_stock_visual_browser.py -v
Optional: KINELAB_FIXTURE_CHROME points to an installed Chromium executable.
"""
import sys
import os
from pathlib import Path
import unittest
from urllib.parse import urlsplit

from playwright.sync_api import TimeoutError as PlaywrightTimeout, sync_playwright
# The browser suites import their shared launch policy by module name.
# This directory must be importable however the suite is started.
# The browser suites import shared modules by name (the launch policy and
# the lifecycle fixtures). This directory must be importable however the
# suite is started.
sys.path.insert(0, str(Path(__file__).resolve().parent))
from browser_launch import chromium_launch_args, chromium_sandbox_enabled

APP = Path(__file__).resolve().parents[1]
ORIGIN = 'http://127.0.0.1:45832'
DOCUMENT = '''<!doctype html><meta charset=utf-8><title>Stock visual fixture</title>
<script type=module src="/fixture.mjs"></script>'''
FIXTURE = '''
import { createDevStockVisualReplay } from '/src/anatomy/dev-stock-visual-replay.mjs';
import { createStockVisualAuthority } from '/src/anatomy/dev-stock-visual-authority.mjs';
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
const ports = { localPreview: true, cooperatingRealm: true, coordinatingMedia: true, recorder, storage: localStorage, locks: navigator.locks,
  indexedDB, crypto, videoStore:video, eventTarget: window, onInvalidate() { invalidations++; } };
const visual = createDevStockVisualReplay(ports);
const idx = 'kinelab_sessions_index_v1';
const key = id => 'kinelab_session_data_' + id;
const marker = id => 'kinelab_motion_stock_visual_binding_v1_' + id;
const dbName = 'kinelab_motion_stock_visual_replay_v1';
const idbStore = 'sidecars';
const stockLock = 'kinelab-motion-stock-visual-v1';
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
async function offers(recording) {
  await recording.visualReady;
  return [visual.offer(recording.receipt, 10, () => data(10)),
    visual.offer(recording.receipt, 120, () => data(120, 'lost')),
    visual.offer(recording.receipt, 180, () => data(180))];
}
const prepare = () => visual.prepare({consent:true});
async function capture(options = {}) {
  if (options.consent !== false) await prepare();
  const recording = start(options);
  const offered = await offers(recording);
  const result = await visual.finish(recording.receipt);
  return { status:result.status, ...await result.completion, offered, id:result.sessionData?.id };
}
async function rows() {
  if (!(await IDBFactory.prototype.databases.call(indexedDB)).some(db => db.name === dbName)) return [];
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
const select = async id => (await visual.select(id)).baseRecord;
async function open(id, attached = false) {
  const baseRecord = await select(id), player = new TimelinePlayer();
  player.loadSession(baseRecord);
  if (attached) player.attachVideoElement(document.createElement('video'));
  return visual.open({consent:true, telemetryOnly:true, baseRecord, player});
}
const erase = async id => visual.erase({ confirmed:true, baseRecord:await select(id) });
window.fixture = { stock, recorder, video, visual, key, marker, idx, dbName, idbStore,
  stockLock, authority: () => createStockVisualAuthority(indexedDB, () => crypto.randomUUID()),
  adapter: options => createDevStockVisualReplay({...ports, ...options}),
  start, data, offers, prepare, capture, rows, select, open, erase, exportToCSV, exportToJSON, TimelinePlayer,
  invalidations: () => invalidations };
'''


class StockVisualBrowser(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        pw = sync_playwright().start()
        cls.addClassCleanup(pw.stop)
        cls.browser = pw.chromium.launch(
            executable_path=os.environ.get('KINELAB_FIXTURE_CHROME') or None,
            chromium_sandbox=chromium_sandbox_enabled(), headless=True,
            args=['--disable-background-networking', '--disable-component-update', '--disable-sync',
                  '--proxy-server=http://127.0.0.1:9', '--proxy-bypass-list=<-loopback>',
                  '--host-resolver-rules=MAP * ~NOTFOUND'],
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
          const f = fixture, baseRecord = await f.select(a);
          const forged = await f.visual.open({consent:true, baseRecord:structuredClone(baseRecord)});
          const skipped = await f.visual.open({consent:'true', baseRecord});
          const p = new f.TimelinePlayer();
          p.loadSession(baseRecord);
          const { status, lease } = await f.visual.open({consent:true, telemetryOnly:true, baseRecord, player:p});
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

    def test_native_view_keeps_peer_seekable_after_scoped_erase(self):
        result = self.page.evaluate('''async () => {
          const { createDevNativeReplayView } = await import('/src/anatomy/dev-native-replay-view.mjs');
          const f = fixture, target = await f.capture();
          const prepared = (await f.prepare()).status;
          const peer = f.start({ms:1});
          const ready = await peer.visualReady;
          const offered = [[0, -1], [180, 1]].map(([timeMs, x]) =>
            f.visual.offer(peer.receipt, timeMs, () => ({ timeMs, quality:'good',
              rigTransforms:[{id:'left-shank', translation:[x,0,0], rotation:[0,0,0,1]}] })));
          const stopped = await f.visual.finish(peer.receipt);
          const peerVisual = (await stopped.completion).visualStatus;
          const ids = [target.id, stopped.sessionData.id];
          const exportSnapshot = () => ids.map(id => {
            const row = f.stock.getSession(id);
            return [f.exportToJSON(row), f.exportToCSV(row)];
          });
          const keys = [f.idx, ...ids.map(f.key)];
          const stockSnapshot = () => keys.map(key => localStorage.getItem(key));
          const exportsBefore = exportSnapshot(), stockBefore = stockSnapshot();

          const canvas = document.createElement('canvas');
          canvas.width = 320; canvas.height = 240;
          const view = createDevNativeReplayView({ canvas, stock: {
            cooperatingRealm:true, coordinatingMedia:true, storage:localStorage,
            indexedDB, locks:navigator.locks, crypto, videoStore:f.video, eventTarget:window,
          } });
          try {
            const grant = {localPreview:true, consent:true, telemetryOnly:true};
            const selected = await view.select(ids[1], grant);
            const player = new f.TimelinePlayer();
            player.loadSession(selected.baseRecord);
            const opened = await view.open(selected, {...grant, player});
            const ctx = canvas.getContext('2d');
            const hasInk = (x, width) => ctx.getImageData(x, 0, width, 240).data
              .some((value, index) => index % 4 === 3 && value !== 0);
            const snapshot = () => {
              const {angles, reps} = player.getCurrentFrame();
              return [canvas.hidden, hasInk(0, 160), hasInk(160, 160), angles.leftKnee, reps];
            };
            player.seek(0);
            await view.tick();
            const initial = snapshot();
            const erasedTarget = await f.erase(ids[0]);
            const remaining = (await f.rows()).map(row => row.baseId);
            player.seek(2);
            await view.tick();
            const afterTarget = snapshot();
            const erasedPeer = await f.erase(ids[1]);
            player.seek(0);
            await view.tick();
            return { prepared, ready, offered, saved:[target.visualStatus, peerVisual], opened,
              initial, erasedTarget, peerOnly:remaining.length === 1 && remaining[0] === ids[1], afterTarget,
              erasedPeer, afterPeer:snapshot(), remaining:(await f.rows()).length,
              stockUnchanged:JSON.stringify(stockBefore) === JSON.stringify(stockSnapshot()),
              exportsUnchanged:JSON.stringify(exportsBefore) === JSON.stringify(exportSnapshot()) };
          } finally { view.dispose(); }
        }''')
        self.assertEqual(result, {
            'prepared': 'ready', 'ready': 'ready', 'offered': ['accepted', 'accepted'],
            'saved': ['saved', 'saved'], 'opened': 'loaded',
            'initial': [False, True, False, 90, 0],
            'erasedTarget': 'removed', 'peerOnly': True, 'afterTarget': [False, False, True, 92, 2],
            'erasedPeer': 'removed', 'afterPeer': [True, False, False, 90, 0], 'remaining': 0,
            'stockUnchanged': True, 'exportsUnchanged': True,
        })

    def test_cooperative_identical_replacement_fences_across_tabs(self):
        self.page.evaluate('''async () => { await fixture.prepare(); fixture.recording = fixture.start(); return fixture.offers(fixture.recording); }''')
        other = self.fixture_page()
        self.assertEqual(other.evaluate('''async () => {
          await fixture.prepare();
          fixture.recording = fixture.start(); return fixture.offers(fixture.recording);
        }'''), ['accepted'] * 3)
        first = self.page.evaluate('''async () => {
          const f = fixture, outcome = await f.visual.finish(f.recording.receipt);
          const { id } = outcome.sessionData, { visualStatus } = await outcome.completion;
          f.selection = (await f.open(id)).lease;
          f.old = await f.select(id);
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

    def test_changed_stock_bytes_deny_release_but_do_not_supply_erasure_authority(self):
        observed = self.page.evaluate('''async () => {
          const f = fixture, {id} = await f.capture(), peer=await f.capture({ms:1}), {lease} = await f.open(id);
          const rawKey = f.key(id), replacement = JSON.parse(localStorage.getItem(rawKey));
          replacement.frames[2].angles.leftKnee = 12;
          localStorage.setItem(rawKey, JSON.stringify(replacement));
          const stale = await f.visual.seek(lease, 180);
          const rejected = (await f.open(id)).status;
          const swept = await f.visual.sweep();
          const retained=(await f.rows()).length, angle=f.stock.getSession(id).frames[2].angles.leftKnee;
          const removed=await f.visual.deleteSession(id);
          return {stale, rejected, swept, retained, angle, cleanup:(await removed.completion).cleanupStatus,
            removed:removed.status, remaining:(await f.rows()).map(row=>row.baseId), peer:(await f.open(peer.id)).status};
        }''')
        self.assertEqual(observed, {'stale': None, 'rejected': 'mismatch', 'swept': 'clean',
                                    'retained': 2, 'angle': 12, 'removed': 'removed', 'cleanup': 'clean',
                                    'remaining': ['session_1700000000001'], 'peer': 'loaded'})

    def test_base_clear_fences_paused_digest_without_waiting_for_optional_work(self):
        other = self.fixture_page()
        base = self.page.evaluate('''async () => {
          const f = fixture, native = SubtleCrypto.prototype.digest;
          SubtleCrypto.prototype.digest = function(...args) {
            const generated = native.apply(this, args);
            return new Promise(resolve => {
              f.releaseDigest = () => { SubtleCrypto.prototype.digest = native; resolve(generated); };
            });
          };
          await f.prepare();
          const started = f.start(); await f.offers(started);
          const result = await f.visual.finish(started.receipt);
          f.completion = result.completion;
          return [result.status, result.sessionData.id];
        }''')
        self.assertEqual(base[0], 'saved')
        self.page.wait_for_function('Boolean(fixture.releaseDigest)')
        self.assertEqual(other.evaluate('''async id => {
          localStorage.setItem('fixture_settings', 'keep');
          const before = fixture.stock.getSession(id)?.finalReps;
          const cleared = await fixture.visual.clearSessions();
          return [before, cleared.status, (await cleared.completion).cleanupStatus, fixture.stock.getSession(id)];
        }''', base[1]), [4, 'removed', 'pending', None])
        self.assertEqual(self.page.evaluate('fixture.rows()'), [])
        self.page.evaluate('fixture.releaseDigest()')
        self.assertEqual(self.page.evaluate('fixture.completion.then(x => x.visualStatus)'), 'stale')
        self.assertEqual(other.evaluate('''async () => [await fixture.visual.sweep(),
          (await fixture.rows()).length, localStorage.getItem('fixture_settings')]'''), ['clean', 0, 'keep'])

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
            await f.prepare();
            const started = f.start({ms}); await f.offers(started);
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
        self.assertEqual(outcome[:6], [True, 'pending', 'unbound', None, 2, 'clean'])
        self.assertEqual(outcome[6:], [[outcome[7]], outcome[7], 4])

    def test_revoke_while_media_finishes_never_restores_visual_collection(self):
        actual = self.page.evaluate('''async () => {
          const f = fixture, media = {defer:true}; await f.prepare();
          const started = f.start({mediaStream:media});
          const offered = await f.offers(started);
          const pending = f.visual.finish(started.receipt);
          const before = f.visual.offer(started.receipt, 200, () => { throw Error('must not run'); });
          const revoke = f.visual.revoke(started.receipt);
          const late = f.visual.offer(started.receipt, 200, () => { throw Error('must not run'); });
          media.complete();
          const result = await pending, {visualStatus} = await result.completion;
          const session = result.sessionData;
          return [offered, before, revoke, late, result.status, visualStatus, session.videoBlob.size,
            f.stock.getSession(session.id).finalReps, (await f.rows()).length];
        }''')
        self.assertEqual(actual, [['stale']*3, 'stale', 'stale', 'stale', 'saved', 'video-unproven', 5, 4, 0])

    def test_native_confirmation_abort_rolls_back_only_optional_payload(self):
        actual = self.page.evaluate('''async () => {
          const f = fixture, put = IDBObjectStore.prototype.put;
          let observed = false;
          IDBObjectStore.prototype.put = function(value, ...args) {
            const request = put.call(this, value, ...args);
            if (this.transaction.db.name === 'kinelab_motion_stock_visual_authority_v1' &&
                value.active.some(slot=>slot.phase==='confirmed')) request.addEventListener('success', () => {
              observed = true; this.transaction.abort();
            }, {once:true});
            return request;
          };
          try {
            const {id, status, visualStatus} = await f.capture();
            return [observed, status, visualStatus, (await f.rows()).length, (await f.open(id)).status,
              f.stock.getSession(id).finalReps];
          } finally { IDBObjectStore.prototype.put = put; }
        }''')
        self.assertEqual(actual, [True, 'saved', 'unavailable', 0, 'unbound', 4])

    def test_only_recent_bounded_valid_frames_can_be_persisted(self):
        actual = self.page.evaluate('''async () => {
          const f = fixture; await f.prepare();
          const started = f.start(), offer = (now, fn) => f.visual.offer(started.receipt, now, fn);
          await started.visualReady;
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
          await f.prepare();
          const started = f.start({mediaStream:{}}); const offered = await f.offers(started);
          const ended = await f.visual.finish(started.receipt);
          const session = ended.sessionData, visual = (await ended.completion).visualStatus;
          await f.visual.saveVideo(session.id, session.videoBlob);
          const storedVideo = await f.video.getVideo(session.id);
          const sidecar = await f.capture({ms:1}), legacy=await f.capture({ms:2,consent:false});
          const rowsBefore=(await f.rows()).map(row=>row.baseId);
          localStorage.setItem('fixture_settings', 'keep');
          const erased = await f.visual.deleteSession(session.id);
          const deletedSidecar=await f.visual.deleteSession(sidecar.id);
          return { visual, offered, hasVideo:session.hasVideo, videoBytes:[...new Uint8Array(await storedVideo.arrayBuffer())],
            videoStillNative:(await f.video.getVideo(session.id))?.size > 0, status:erased.status,
            cleanup:(await erased.completion).cleanupStatus, rowsBefore,
            sidecarCleanup:[deletedSidecar.status,(await deletedSidecar.completion).cleanupStatus],
            legacy:(await f.open(legacy.id)).status, reps:f.stock.getSession(legacy.id).finalReps,
            stockDeleted:f.stock.getSession(session.id) === null,
            settings:localStorage.getItem('fixture_settings'), rows:(await f.rows()).length };
        }''')
        self.assertEqual(result, {'visual': 'video-unproven', 'offered': ['stale']*3, 'hasVideo': True,
                                 'videoBytes': [26, 69, 223, 163, 42], 'videoStillNative': True,
                                 'status': 'removed', 'cleanup': 'clean', 'legacy': 'unbound', 'reps': 4,
                                 'rowsBefore': ['session_1700000000001'], 'sidecarCleanup': ['removed','clean'],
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

    def test_round1_clear_with_stale_marker_lookups_and_healthy_idb(self):
        other = self.fixture_page()
        for size in (1, 3):
            with self.subTest(size=size):
                ids = self.page.evaluate('''async n => {
                  const f = fixture, ids = [];
                  for (let i=0;i<n;i++) ids.push((await f.capture({ms:n*10+i})).id);
                  if ((await f.rows()).length !== n) throw Error('Missing native publication before clear');
                  return ids;
                }''', size)
                actual = other.evaluate('''async ids => {
                  const f = fixture, get = Storage.prototype.getItem;
                  let missedLookups = 0;
                  Storage.prototype.getItem = function(key) {
                    if (ids.some(id=>key===f.marker(id))) { missedLookups++; return null; }
                    return get.call(this,key);
                  };
                  try {
                    const stock = await f.visual.clearSessions();
                    return [stock.status, (await stock.completion).cleanupStatus,
                      ids.map(id=>f.stock.getSession(id)), (await f.rows()).length, missedLookups];
                  } finally { Storage.prototype.getItem = get; }
                }''', ids)
                # Isolate the second variation even when the first exposes an orphan.
                self.page.evaluate('fixture.visual.sweep()')
                self.assertEqual(actual[:4], ['removed', 'clean', [None] * size, 0], actual)

    def test_round1_opt_in_history_does_not_change_stock_quota_threshold(self):
        actual = self.page.evaluate('''async () => {
          const f = fixture, set = Storage.prototype.setItem;
          const units = () => Object.entries(localStorage).reduce((v,[k,x])=>v+k.length+x.length,0);
          await f.capture({consent:false});
          const control = await f.capture({ms:1,consent:false});
          const cap = units();
          const controlRaw = localStorage.getItem(f.key(control.id));
          await (await f.visual.clearSessions()).completion;
          const opted = await f.capture();
          const nativeBefore = (await f.rows()).length;
          const evicted = [];
          let over = 0;
          Storage.prototype.setItem = function(key,value) {
            const before = this.getItem(key);
            if (this === localStorage && units() - (before===null?0:key.length+before.length) + key.length+value.length > cap) {
              over++; throw new DOMException('synthetic per-origin threshold','QuotaExceededError');
            }
            return set.call(this,key,value);
          };
          try {
            const started=f.start({ms:1,consent:false});
            const next=await f.visual.finish(started.receipt,{onEvict:id=>evicted.push(id)});
            await next.completion;
            return [opted.visualStatus,nativeBefore,next.status,evicted,over,
              localStorage.getItem(f.key(control.id))===controlRaw,
              f.stock.getIndex().length,(await f.rows()).length,units()===cap];
          } finally { Storage.prototype.setItem=set; }
        }''')
        self.assertEqual(actual, ['saved', 1, 'saved', [], 0, True, 2, 1, True])

    def test_round1_plain_saves_and_new_rec_are_independent_of_paused_digest(self):
        other = self.fixture_page()
        self.page.evaluate('''async () => {
          const f=fixture,native=SubtleCrypto.prototype.digest;
          SubtleCrypto.prototype.digest=function(...args) {
            const data=native.apply(this,args);
            return new Promise(resolve=>{
              f.releaseDigest=()=>{SubtleCrypto.prototype.digest=native;resolve(data);};
            });
          };
          await f.prepare();
          const started=f.start(); await f.offers(started);
          f.first=await f.visual.finish(started.receipt);
        }''')
        self.page.wait_for_function('Boolean(fixture.releaseDigest)')
        other.evaluate('''() => {
          const f=fixture, s=f.start({ms:1,consent:false});
          f.ordinary=f.visual.finish(s.receipt).then(x=>{f.baseFinished=x.status;return x;});
        }''')
        self.page.evaluate('''() => {
          const f=fixture, s=f.start({ms:2,consent:false});
          f.ordinary=f.visual.finish(s.receipt).then(x=>{f.baseFinished=x.status;return x;});
        }''')
        finished_while_paused = []
        for page in (self.page, other):
            try:
                page.wait_for_function('fixture.baseFinished === "saved"', timeout=1000)
                finished_while_paused.append(True)
            except PlaywrightTimeout:
                finished_while_paused.append(False)
        self.page.evaluate('fixture.releaseDigest()')
        outcome = self.page.evaluate('''async () => {
          const f=fixture, first=await f.first.completion;
          return [first.visualStatus,(await f.ordinary).status,(await f.rows()).map(row=>row.baseId)];
        }''')
        self.assertEqual([finished_while_paused, outcome],
                         [[True, True], ['saved', 'saved', ['session_1700000000000']]])

    def test_round1_clear_does_not_change_stock_video_still_finishing(self):
        other = self.fixture_page()
        self.assertEqual(self.page.evaluate('''async () => {
          const f=fixture; await f.prepare();
          f.media={defer:true}; const started=f.start({mediaStream:f.media});
          const samples=await f.offers(started); f.finishing=f.visual.finish(started.receipt);
          return [samples, Boolean(f.media.complete)];
        }'''), [['stale'] * 3, True])
        cleared = other.evaluate('''async () => {
          const c=await fixture.visual.clearSessions();
          return [c.status,(await c.completion).cleanupStatus,(await fixture.rows()).length];
        }''')
        actual = self.page.evaluate('''async () => {
          const f=fixture; f.media.complete(); const r=await f.finishing;
          return [r.status,(await r.completion).visualStatus,r.sessionData.videoBlob.size,
            f.stock.getSession(r.sessionData.id).finalReps,(await f.rows()).length];
        }''')
        self.assertEqual([cleared, actual], [['removed', 'clean', 0], ['saved', 'video-unproven', 5, 4, 0]])

    def test_round1_clear_cuts_off_preclear_receipt_waiting_for_stop(self):
        other = self.fixture_page()
        self.assertEqual(self.page.evaluate('''async () => {
          const f=fixture; await f.prepare();
          const started=f.start(), samples=await f.offers(started), native=f.recorder.stop.bind(f.recorder);
          f.recorder.stop=()=>{ const data=native(); return new Promise(resolve=>{f.resumeStop=()=>resolve(data);}); };
          f.finishing=f.visual.finish(started.receipt);
          return [samples, Boolean(f.resumeStop)];
        }'''), [['accepted'] * 3, True])
        cleared = other.evaluate('''async () => {
          const c=await fixture.visual.clearSessions();
          return [c.status,(await c.completion).cleanupStatus,(await fixture.rows()).length];
        }''')
        actual = self.page.evaluate('''async () => {
          const f=fixture; f.resumeStop(); const r=await f.finishing;
          return [r.status,(await r.completion).visualStatus,r.sessionData.videoBlob,
            f.stock.getSession(r.sessionData.id).finalReps,(await f.rows()).length];
        }''')
        self.assertEqual([cleared, actual], [['removed', 'clean', 0], ['saved', 'stale', None, 4, 0]])

    def test_round1_erase_abort_then_clear_retries_exact_native_orphan_with_consent_off(self):
        actual = self.page.evaluate('''async () => {
          const f=fixture,a=await f.capture(),b=await f.capture({ms:1});
          const del=IDBObjectStore.prototype.delete;
          let aborted=false, erased;
          IDBObjectStore.prototype.delete=function(...args) {
            const req=del.apply(this,args);
            if (this.transaction.db.name===f.dbName) req.addEventListener('success',()=>{
              aborted=true;this.transaction.abort();
            },{once:true});
            return req;
          };
          f.visual.revoke();
          try { erased=await f.erase(a.id); }
          finally { IDBObjectStore.prototype.delete=del; }
          const still=(await f.rows()).map(row=>row.baseId).sort();
          const other=(await f.open(b.id)).status;
          f.visual.revoke();
          const deleting=await f.visual.deleteSession(a.id);
          const firstCleanup=(await deleting.completion).cleanupStatus;
          const left=(await f.rows()).map(row=>row.baseId);
          const cleared=await f.visual.clearSessions();
          return [aborted,erased,still,other,deleting.status,firstCleanup,left,
            cleared.status,(await cleared.completion).cleanupStatus,(await f.rows()).length];
        }''')
        self.assertEqual(actual, [True, 'pending', ['session_1700000000000', 'session_1700000000001'], 'loaded',
                                  'removed', 'clean', ['session_1700000000001'], 'removed', 'clean', 0])

    def test_round1_marker_only_residue_reconciles_without_unknown_edits(self):
        result = self.page.evaluate('''async () => {
          const f=fixture,id='session_1700000000000', malformed=f.marker('session_1');
          localStorage.setItem(f.marker(id),'00000000-0000-4000-8000-000000000001');
          localStorage.setItem(malformed,'unknown');
          localStorage.setItem('fixture_settings','keep');
          f.visual.revoke();
          return [await f.visual.sweep(), localStorage.getItem(f.marker(id)),
            localStorage.getItem(malformed),localStorage.getItem('fixture_settings'),(await f.rows()).length];
        }''')
        self.assertEqual(result, ['clean', None, 'unknown', 'keep', 0])

    def test_round1_requires_explicit_telemetry_selection_and_rejects_attached_or_associated_video(self):
        result = self.page.evaluate('''async () => {
          const f=fixture,{id}=await f.capture(), baseRecord=await f.select(id);
          const implicit=(await f.visual.open({consent:true,baseRecord})).status;
          const initial=(await f.open(id)).status;
          const attached=(await f.open(id,true)).status;
          await f.visual.saveVideo(id,new Blob(['separate video'],{type:'video/webm'}));
          const associated=(await f.open(id)).status;
          return [implicit,initial,attached,associated,f.stock.getSession(id).hasVideo,
            (await f.video.getVideo(id)).size,(await f.rows()).length];
        }''')
        self.assertEqual(result, ['video-unproven', 'loaded', 'video-unproven', 'video-unproven', False, 14, 1])

    def test_round1_aborted_authority_defers_mutation_instead_of_bypassing_fence(self):
        actual = self.page.evaluate('''async () => {
          const f=fixture,a=await f.capture(), native=IDBDatabase.prototype.transaction;
          let attempted=false, clear;
          IDBDatabase.prototype.transaction=function(...args) {
            const tx=native.apply(this,args);
            if (this.name==='kinelab_motion_stock_visual_authority_v1' && args[1]==='readwrite') {
              attempted=true; tx.abort();
            }
            return tx;
          };
          try { clear=await f.visual.clearSessions(); await clear.completion; }
          finally { IDBDatabase.prototype.transaction=native; }
          return [attempted,clear.status,(await clear.completion).cleanupStatus,
            f.stock.getSession(a.id)?.finalReps,(await f.open(a.id)).status,(await f.rows()).length];
        }''')
        self.assertEqual(actual, [True, 'authority-unavailable', 'pending', 4, 'loaded', 1])

    def test_round1_plain_save_is_independent_of_a_live_native_payload_transaction(self):
        other = self.fixture_page()
        self.assertEqual(self.page.evaluate('fixture.capture().then(r=>r.visualStatus)'), 'saved')
        self.page.evaluate('''async () => {
          const f=fixture;
          await new Promise((done,failed)=>{
            const r=indexedDB.open(f.dbName);
            r.onerror=()=>failed(r.error);
            r.onsuccess=()=>{
              const db=r.result, tx=db.transaction(f.idbStore,'readwrite'), store=tx.objectStore(f.idbStore);
              let running=true;
              f.unblockPayload=()=>{running=false;};
              tx.oncomplete=()=>db.close();
              function keepAlive() { if (running) store.count().onsuccess=keepAlive; }
              store.count().onsuccess=()=>{keepAlive();done();};
            };
          });
          const s=f.start({ms:1}); await f.offers(s); f.staging=await f.visual.finish(s.receipt);
        }''')
        other.evaluate('''() => {
          const f=fixture,s=f.start({ms:2,consent:false});
          f.plain=f.visual.finish(s.receipt).then(r=>{f.result=r.status;return r;});
        }''')
        try:
            other.wait_for_function('fixture.result === "saved"', timeout=1000)
            unblocked = True
        except PlaywrightTimeout:
            unblocked = False
        finally:
            self.page.evaluate('fixture.unblockPayload()')
        self.assertEqual([unblocked, self.page.evaluate('fixture.staging.completion.then(x=>x.visualStatus)'),
                          other.evaluate('fixture.plain.then(x=>x.status)')], [True, 'saved', 'saved'])

    def test_round1_retired_native_generation_denies_seek_with_stale_stock_cache_and_no_hints(self):
        first = self.page.evaluate('''async () => {
          const f=fixture, {id}=await f.capture(), quiet=f.adapter({eventTarget:null});
          const {baseRecord}=await quiet.select(id), p=new f.TimelinePlayer();
          p.loadSession(baseRecord);
          const opened=await quiet.open({consent:true,telemetryOnly:true,baseRecord,player:p});
          const key=f.key(id), values=new Map([key,f.idx,f.marker(id)].map(key=>[key,localStorage.getItem(key)]));
          const get=Storage.prototype.getItem;
          Storage.prototype.getItem=function(key) { return values.has(key)?values.get(key):get.call(this,key); };
          f.stale=async()=>{
            try { return [localStorage.getItem(key)===values.get(key),await quiet.seek(opened.lease,180),(await f.rows()).length]; }
            finally { Storage.prototype.getItem=get; quiet.dispose(); }
          };
          return [id,opened.status,(await quiet.seek(opened.lease,180))?.timeMs];
        }''')
        self.assertEqual(first[1:], ['loaded', 180])
        other = self.fixture_page()
        self.assertEqual(other.evaluate('''async id => {
          const f=fixture, del=IDBObjectStore.prototype.delete;
          IDBObjectStore.prototype.delete=function(...args) {
            const req=del.apply(this,args);
            if (this.transaction.db.name===f.dbName) req.addEventListener('success',()=>this.transaction.abort(),{once:true});
            return req;
          };
          try {
            const deleted=await f.visual.deleteSession(id);
            return [deleted.status,(await deleted.completion).cleanupStatus,f.stock.getSession(id)];
          } finally { IDBObjectStore.prototype.delete=del; }
        }''', first[0]), ['removed', 'pending', None])
        self.assertEqual(self.page.evaluate('fixture.stale()'), [True, None, 1])
        self.assertEqual(other.evaluate('fixture.visual.sweep()'), 'clean')
        self.assertEqual(other.evaluate('fixture.rows()'), [])

    def test_round1_stale_selection_cannot_delete_byte_identical_later_generation(self):
        actual = self.page.evaluate('''async () => {
          const f=fixture,a=await f.capture(), old=await f.select(a.id), raw=localStorage.getItem(f.key(a.id));
          const [previous]=await f.rows();
          const removed=await f.visual.deleteSession(a.id,{baseRecord:old});
          const earlierCleanup=(await removed.completion).cleanupStatus;
          const b=await f.capture(), [current]=await f.rows();
          const staleDelete=await f.visual.deleteSession(b.id,{baseRecord:old});
          const staleErase=await f.visual.erase({confirmed:true,baseRecord:old});
          return [removed.status,earlierCleanup,b.visualStatus,raw===localStorage.getItem(f.key(b.id)),
            previous.captureId!==current.captureId,staleDelete.status,staleErase,(await f.open(b.id)).status,(await f.rows()).length];
        }''')
        self.assertEqual(actual, ['removed','clean','saved',True,True,'stale','unbound','loaded',1])

    def test_round1_interrupted_fence_stays_closed_until_native_recovery(self):
        actual = self.page.evaluate('''async () => {
          const f=fixture,a=await f.capture(),put=IDBObjectStore.prototype.put;
          let observed=false, next;
          IDBObjectStore.prototype.put=function(value,...args) {
            const request=put.call(this,value,...args);
            if (this.transaction.db.name==='kinelab_motion_stock_visual_authority_v1' && value.journal===null) {
              request.addEventListener('success',()=>{observed=true;this.transaction.abort();},{once:true});
            }
            return request;
          };
          try { next=await f.capture({ms:1,consent:false}); }
          finally { IDBObjectStore.prototype.put=put; }
          const prior=(await f.open(a.id)).status, before=(await f.rows()).length;
          const recovery=await f.visual.sweep(), after=(await f.rows()).length;
          const fresh=await f.capture({ms:2}), retained=f.stock.getSession(a.id)?.finalReps;
          const stockCount=f.stock.getIndex().length;
          const deletion=await f.visual.deleteSession(a.id);
          return [observed,next.status,next.cleanupStatus,stockCount,prior,before,recovery,after,fresh.visualStatus,retained,
            (await deletion.completion).cleanupStatus,(await f.rows()).map(row=>row.baseId)];
        }''')
        self.assertEqual(actual, [True,'saved','pending',3,'unbound',1,'pending',1,'saved',4,'clean',['session_1700000000002']])

    def test_round1_sweep_reconciles_owned_catalog_without_payload_store(self):
        actual = self.page.evaluate('''async () => {
          const f=fixture,a=await f.capture(), pinned=await f.select(a.id);
          const present=(await f.open(a.id)).status;
          f.visual.revoke();
          await new Promise((resolve,reject)=>{
            const req=indexedDB.deleteDatabase(f.dbName);
            req.onsuccess=resolve; req.onerror=()=>reject(req.error);
          });
          const before=(await f.visual.select(a.id)).status, cleanup=await f.visual.sweep();
          return [present,before,cleanup,(await f.visual.select(a.id)).status,
            f.stock.getSession(a.id).finalReps,await f.visual.erase({baseRecord:pinned,confirmed:true}),(await f.rows()).length];
        }''')
        self.assertEqual(actual, ['loaded','selected','clean','unbound',4,'unbound',0])

    def test_round1_late_arm_does_not_adopt_an_already_started_rec(self):
        actual = self.page.evaluate('''async () => {
          const f=fixture,s=f.start();
          const early=f.recorder.isRecording, armed=await f.prepare();
          const samples=await f.offers(s), r=await f.visual.finish(s.receipt);
          const before=(await f.rows()).length, next=await f.capture({ms:1});
          return [s.visualStatus,early,armed.status,samples,r.status,(await r.completion).visualStatus,before,next.visualStatus];
        }''')
        self.assertEqual(actual, ['unarmed',True,'ready',['stale']*3,'saved','unarmed',0,'saved'])

    def test_round2_unavailable_index_before_any_write_preserves_unrelated_exact_owner(self):
        actual = self.page.evaluate('''async () => {
          const f=fixture,a=await f.capture(),k=f.key(a.id), before=[localStorage.getItem(f.idx),localStorage.getItem(k)];
          const get=Storage.prototype.getItem, set=Storage.prototype.setItem, rm=Storage.prototype.removeItem;
          let writes=0, result;
          Storage.prototype.getItem=function(key) {
            if (key===f.idx) throw Error('fixture index unavailable');
            return get.call(this,key);
          };
          Storage.prototype.setItem=function(...args) {writes++;return set.apply(this,args);};
          Storage.prototype.removeItem=function(...args) {writes++;return rm.apply(this,args);};
          try { result=await f.capture({ms:1,consent:false}); }
          finally { Storage.prototype.getItem=get; Storage.prototype.setItem=set; Storage.prototype.removeItem=rm; }
          const replay=await f.open(a.id);
          return [result.status,result.cleanupStatus,writes,before.join('')===[localStorage.getItem(f.idx),localStorage.getItem(k)].join(''),
            replay.status,(await f.visual.seek(replay.lease,10))?.timeMs,(await f.rows()).map(row=>row.baseId),await f.visual.sweep()];
        }''')
        self.assertEqual(actual, ['base-unsaved','pending',0,True,'loaded',10,['session_1700000000000'],'clean'])

    def test_round2_stale_index_clear_does_not_erase_then_verified_clear_does(self):
        actual = self.page.evaluate('''async () => {
          const f=fixture,a=await f.capture(),k=f.key(a.id), index=localStorage.getItem(f.idx), raw=localStorage.getItem(k);
          const get=Storage.prototype.getItem;
          let uncertain, status;
          Storage.prototype.getItem=function(key) {return key===f.idx?null:get.call(this,key);};
          try { uncertain=await f.visual.clearSessions(); status=(await uncertain.completion).cleanupStatus; }
          finally { Storage.prototype.getItem=get; }
          const preserved=[localStorage.getItem(f.idx)===index,localStorage.getItem(k)===raw,
            (await f.open(a.id)).status,(await f.rows()).length];
          const clear=await f.visual.clearSessions();
          return [uncertain.status,status,preserved,clear.status,(await clear.completion).cleanupStatus,
            localStorage.getItem(k),(await f.rows()).length];
        }''')
        self.assertEqual(actual, ['unavailable','pending',[True,True,'loaded',1],'removed','clean',None,0])

    def test_round2_unverified_index_after_real_same_id_write_quarantines_only_touched_owner(self):
        actual = self.page.evaluate('''async () => {
          const f=fixture,a=await f.capture(),b=await f.capture({ms:1}), key=f.key(b.id), prior=localStorage.getItem(key);
          const aRaw=localStorage.getItem(f.key(a.id)), get=Storage.prototype.getItem, set=Storage.prototype.setItem;
          let wrote=false, outcome;
          Storage.prototype.setItem=function(key,value) {
            const ret=set.call(this,key,value); if (key===f.idx) wrote=true; return ret;
          };
          Storage.prototype.getItem=function(key) {return wrote&&key===f.idx?'[]':get.call(this,key);};
          try { outcome=await f.capture({ms:1,consent:false}); }
          finally { Storage.prototype.getItem=get; Storage.prototype.setItem=set; }
          const old=(await f.visual.select(b.id)).status, same=localStorage.getItem(key)===prior;
          const pending=await f.visual.sweep(), nativeBefore=(await f.rows()).map(row=>row.baseId).sort();
          const peer=(await f.open(a.id)).status; f.visual.revoke();
          const retry=await f.visual.deleteSession(b.id);
          return [wrote,outcome.status,outcome.cleanupStatus,old,same,pending,nativeBefore,peer,
            retry.status,(await retry.completion).cleanupStatus,(await f.rows()).map(row=>row.baseId),
            aRaw===localStorage.getItem(f.key(a.id))];
        }''')
        self.assertEqual(actual, [True,'saved','pending','unbound',True,'pending',
                                  ['session_1700000000000','session_1700000000001'],'loaded',
                                  'removed','clean',['session_1700000000000'],True])

    def test_round2_uncoordinated_same_id_native_video_race_is_denied(self):
        actual = self.page.evaluate('''async () => {
          const f=fixture,{id}=await f.capture(), unqualified=f.adapter({coordinatingMedia:false,eventTarget:null});
          // Create the real native store with an unrelated generated Blob so count(id) is exercised.
          await f.video.saveVideo('fixture-control',new Blob(['control']));
          const {baseRecord}=await unqualified.select(id), player=new f.TimelinePlayer();
          player.loadSession(baseRecord);
          const opened=await unqualified.open({consent:true,telemetryOnly:true,baseRecord,player});
          let first=null, seen, associated;
          if (opened.lease) {
            const count=IDBObjectStore.prototype.count;
            const probed=new Promise(resolve=>{seen=resolve;});
            IDBObjectStore.prototype.count=function(key) {
              const r=count.apply(this,arguments);
              if (this.transaction.db.name==='kinelab_motion_media_v1' && key===id) {
                r.addEventListener('success',()=>seen(r.result),{once:true});
              }
              return r;
            };
            let seeking, release;
            const entered=new Promise(resolve=>{release=resolve;});
            let exit;
            const held=navigator.locks.request(f.stockLock,()=>new Promise(resolve=>{exit=resolve;release();}));
            try {
              await entered;
              seeking=unqualified.seek(opened.lease,10);
              const n=await Promise.race([probed,new Promise(resolve=>setTimeout(()=>resolve('no-probe'),500))]);
              if (n!==0) throw Error(`Expected the round-1 unlocked zero-key probe, got ${n}`);
              await f.video.saveVideo(id,new Blob(['generated']));
              associated=await f.video.hasVideo(id); // A new native transaction orders after the put.
            } finally { exit(); await held; IDBObjectStore.prototype.count=count; }
            first=(await seeking)?.timeMs ?? null;
          } else {
            await f.video.saveVideo(id,new Blob(['generated']));
            associated=await f.video.hasVideo(id);
          }
          return [opened.status,first,associated,await unqualified.seek(opened.lease,10)];
        }''')
        self.assertEqual(actual, ['video-unproven',None,True,None])

    def test_round2_video_backed_rec_never_calls_visual_producer_or_persists(self):
        actual = self.page.evaluate('''async () => {
          const f=fixture; await f.prepare();
          const s=f.start({mediaStream:{}}); let calls=0;
          const offered=f.visual.offer(s.receipt,10,()=>{calls++;return f.data(10);});
          const immediate=f.recorder.isRecording;
          const r=await f.visual.finish(s.receipt), c=await r.completion;
          return [immediate,s.visualStatus,offered,calls,r.status,c.visualStatus,r.sessionData.hasVideo,
            [...new Uint8Array(await r.sessionData.videoBlob.arrayBuffer())],(await f.rows()).length];
        }''')
        self.assertEqual(actual, [True,'video-unproven','stale',0,'saved','video-unproven',True,[26,69,223,163,42],0])

    def test_round2_participating_same_id_native_put_waits_for_release_but_other_id_does_not(self):
        writer = self.fixture_page()
        opened = self.page.evaluate('''async () => {
          const f=fixture,a=await f.capture(), other='session_1700000000001';
          if (!await f.visual.saveVideo('session_9',new Blob(['control']))) throw Error('Native control write failed');
          const quiet=f.adapter({eventTarget:null}), {baseRecord}=await quiet.select(a.id), player=new f.TimelinePlayer();
          player.loadSession(baseRecord);
          const opened=await quiet.open({consent:true,telemetryOnly:true,baseRecord,player});
          const count=IDBObjectStore.prototype.count;
          IDBObjectStore.prototype.count=function(key) {
            const r=count.apply(this,arguments);
            if (this.transaction.db.name==='kinelab_motion_media_v1' && key===a.id) {
              r.addEventListener('success',()=>{ f.probed=r.result; },{once:true});
            }
            return r;
          };
          const entered=new Promise(resolve=>{ f.stockHeld=resolve; });
          f.stockTask=navigator.locks.request(f.stockLock,()=>new Promise(resolve=>{f.releaseStock=resolve;f.stockHeld();}));
          await entered;
          f.seeking=quiet.seek(opened.lease,10);
          f.nextSeek=()=>{ IDBObjectStore.prototype.count=count; return quiet.seek(opened.lease,10); };
          return [opened.status,a.id,other];
        }''')
        self.assertEqual(opened[0], 'loaded')
        try:
            self.page.wait_for_function('fixture.probed === 0')
            before = writer.evaluate('''async ([id,other]) => {
              const f=fixture;
              f.writing=f.visual.saveVideo(id,new Blob(['same id']));
              const independent=await f.visual.saveVideo(other,new Blob(['different id']));
              const {pending}=await navigator.locks.query();
              return [pending.some(lock=>lock.name===`${f.stockLock}:media:${id}`&&lock.mode==='exclusive'),
                await f.video.hasVideo(id),independent,await f.video.hasVideo(other)];
            }''', opened[1:])
        finally:
            self.page.evaluate('fixture.releaseStock()')
        self.assertEqual(before, [True, False, True, True])
        self.assertEqual(self.page.evaluate('fixture.seeking.then(frame=>frame?.timeMs)'), 10)
        self.assertEqual(writer.evaluate('''async id=>[await fixture.writing,await fixture.video.hasVideo(id)]''', opened[1]),
                         [True, True])
        self.assertIsNone(self.page.evaluate('fixture.nextSeek()'))
        # The different id was video-associated before REC; offer must never call its producer.
        self.assertEqual(self.page.evaluate('''async () => {
          const f=fixture; await f.prepare(); const s=f.start({ms:1});
          let calls=0; const offer=()=>f.visual.offer(s.receipt,10,()=>{calls++;return f.data(10);});
          const early=offer(), ready=await s.visualReady, late=offer(), ended=await f.visual.finish(s.receipt);
          return [early,ready,late,calls,ended.status,(await ended.completion).visualStatus,
            f.stock.getSession(ended.sessionData.id).finalReps,(await f.rows()).map(row=>row.baseId)];
        }'''), ['stale','video-unproven','stale',0,'saved','video-unproven',4,[opened[1]]])

    def test_round2_pending_media_proof_does_not_delay_immediate_rec_or_plain_base_save(self):
        actual = self.page.evaluate('''async () => {
          const f=fixture; await f.prepare();
          let enter, release;
          const entered=new Promise(resolve=>{enter=resolve;});
          const held=navigator.locks.request(`${f.stockLock}:media:session_1700000000000`,()=>new Promise(resolve=>{
            release=resolve; enter();
          }));
          try {
            await entered;
            const s=f.start(), immediate=f.recorder.isRecording;
            let calls=0; const offered=f.visual.offer(s.receipt,10,()=>{calls++;return f.data(10);});
            const stopped=await f.visual.finish(s.receipt);
            return [immediate,s.visualStatus,offered,calls,stopped.status,stopped.sessionData.finalReps,
              (await stopped.completion).visualStatus,(await f.rows()).length];
          } finally { release(); await held; }
        }''')
        self.assertEqual(actual, [True,'checking-media','stale',0,'saved',4,'video-unproven',0])

    def test_round2_unavailable_native_media_and_local_fallback_never_collect(self):
        actual = self.page.evaluate('''async () => {
          const f=fixture;
          const control=await f.capture();
          const mediaDB='kinelab_motion_media_v1';
          const initiallyMissing=!(await IDBFactory.prototype.databases.call(indexedDB)).some(db=>db.name===mediaDB);
          await f.visual.saveVideo('session_9',new Blob(['create native media store']));
          const transaction=IDBDatabase.prototype.transaction;
          let aborted=false, unavailable;
          IDBDatabase.prototype.transaction=function(...args) {
            const tx=transaction.apply(this,args);
            if (this.name===mediaDB && args[1]==='readonly') { aborted=true; tx.abort(); }
            return tx;
          };
          try { unavailable=await f.capture({ms:1}); }
          finally { IDBDatabase.prototype.transaction=transaction; }
          f.video.useMemoryFallback=true;
          await f.visual.saveVideo(control.id,new Blob(['fixture fallback']));
          const fallback=await f.capture({ms:2});
          return [initiallyMissing,aborted,unavailable.status,unavailable.visualStatus,unavailable.offered,
            fallback.status,fallback.visualStatus,fallback.offered,(await f.open(control.id)).status,
            (await f.rows()).map(row=>row.baseId)];
        }''')
        self.assertEqual(actual, [True,True,'saved','video-unproven',['stale']*3,
                                  'saved','video-unproven',['stale']*3,'video-unproven',['session_1700000000000']])

    def test_round2_abandoned_committed_bound_recovers_without_erasing_stock_or_another_owner(self):
        actual = self.page.evaluate('''async () => {
          const f=fixture,a=await f.capture(), b=await f.capture({ms:1,consent:false}), auth=f.authority();
          const before=localStorage.getItem(f.key(b.id)), captureId=crypto.randomUUID();
          const bound=await navigator.locks.request(f.stockLock,async()=>{
            const fence=await auth.begin({});
            return auth.end(fence,{candidate:{baseId:b.id,captureId,epoch:fence.epoch}});
          });
          // Deliberately omit scheduling the finishing lane after durable end, as on owner exit.
          const active=async()=> (await auth.catalog()).state.active.find(x=>x.captureId===captureId)?.phase ?? null;
          const phase=await active(), swept=await f.visual.sweep();
          return [bound.status,phase,swept,await active(),localStorage.getItem(f.key(b.id))===before,
            (await f.rows()).map(row=>row.baseId),(await f.open(a.id)).status];
        }''')
        self.assertEqual(actual, ['committed','bound','clean',None,True,['session_1700000000000'],'loaded'])

    def test_round2_live_bound_recovery_reports_pending_then_finishes(self):
        actual = self.page.evaluate('''async () => {
          const f=fixture,auth=f.authority(), digest=SubtleCrypto.prototype.digest;
          let enter, leave;
          const entered=new Promise(resolve=>{enter=resolve;});
          SubtleCrypto.prototype.digest=function(...args) {
            const hash=digest.apply(this,args);
            return new Promise(resolve=>{leave=()=>resolve(hash);enter();});
          };
          try {
            await f.prepare(); const s=f.start(); await f.offers(s);
            const stopped=await f.visual.finish(s.receipt);
            await entered;
            const active=async()=>(await auth.catalog()).state.active.find(x=>x.baseId===stopped.sessionData.id)?.phase;
            const before=await active(), swept=await f.visual.sweep(), after=await active();
            leave();
            return [before,swept,after,(await stopped.completion).visualStatus,await active(),await f.visual.sweep()];
          } finally {SubtleCrypto.prototype.digest=digest;leave?.();}
        }''')
        self.assertEqual(actual, ['bound','pending','bound','saved','confirmed','clean'])

    def test_round2_real_page_exit_releases_finishing_lock_after_durable_end(self):
        owner = self.fixture_page()
        bound = owner.evaluate('''async () => {
          const f=fixture, put=IDBObjectStore.prototype.put;
          let liveness;
          IDBObjectStore.prototype.put=function(value,...args) {
            if (this.transaction.db.name==='kinelab_motion_stock_visual_authority_v1') {
              const slot=value.active.find(ref=>ref.phase==='bound');
              if (slot && !liveness) liveness=navigator.locks.query().then(({held})=>held.some(
                lock=>lock.name===`${f.stockLock}:generation:${slot.captureId}`&&lock.mode==='exclusive'));
            }
            return put.call(this,value,...args);
          };
          SubtleCrypto.prototype.digest=()=>new Promise(()=>{}); // paused optional work, not a hung native store
          await f.prepare(); const s=f.start(); await f.offers(s);
          const ended=await f.visual.finish(s.receipt);
          return [ended.status,ended.sessionData.id,await liveness];
        }''')
        before = self.page.evaluate('''async id=>{
          const f=fixture, state=(await f.authority().catalog()).state;
          const ref=state.active.find(ref=>ref.baseId===id);
          return [state.journal,ref?.phase,await f.visual.sweep(),(await f.rows()).length,ref?.captureId];
        }''', bound[1])
        owner.close()
        after = self.page.evaluate('''async ([id,captureId])=>{
          const f=fixture;
          // Page close may be acknowledged before the browser lock manager tears
          // down the renderer. Wait on the exact native lock, not elapsed time.
          await navigator.locks.request(`${f.stockLock}:generation:${captureId}`,{signal:AbortSignal.timeout(3000)},()=>{});
          const outcome=await f.visual.sweep(), state=(await f.authority().catalog()).state;
          return [outcome,state.active.some(ref=>ref.baseId===id),(await f.rows()).length,f.stock.getSession(id)?.finalReps];
        }''', [bound[1],before[4]])
        self.assertEqual([bound[0],bound[2],before[:4],after],
                         ['saved',True,[None,'bound','pending',0],['clean',False,0,4]])

    def test_round2_abandoned_id_delete_journal_does_not_retire_or_quarantine_other_owner(self):
        actual = self.page.evaluate('''async () => {
          const f=fixture,a=await f.capture(), b=await f.capture({ms:1}), auth=f.authority();
          await navigator.locks.request(f.stockLock,async()=>{
            const fence=await auth.begin({target:a.id});
            if (fence.status!=='fenced' || !f.stock.deleteSession(a.id)) throw Error('Could not stage stock delete');
            // Simulate interruption before the native end records the positive stock outcome.
          });
          const pending=await f.visual.sweep(), exact=(await f.open(b.id)).status, before=(await f.rows()).length;
          const erased=await f.visual.deleteSession(a.id);
          return [pending,exact,before,erased.status,(await erased.completion).cleanupStatus,
            (await f.rows()).map(row=>row.baseId),(await f.open(b.id)).status];
        }''')
        self.assertEqual(actual, ['pending','loaded',2,'removed','clean',['session_1700000000001'],'loaded'])


if __name__ == '__main__':
    unittest.main()
