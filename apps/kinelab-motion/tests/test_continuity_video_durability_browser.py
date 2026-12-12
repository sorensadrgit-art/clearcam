"""Synthetic continuity ZIPs and native IndexedDB in an isolated Chromium context."""
import os
from pathlib import Path
import unittest
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

APP = Path(__file__).resolve().parents[1]
ORIGIN = 'http://127.0.0.1:45881'
SETUP = '''async (options) => {
  const hasFrames = options?.hasFrames ?? true;
  const { VideoStore } = await import('/src/sessions/video-store.mjs');
  const { SessionStorage } = await import('/src/sessions/session-storage.mjs');
  const { buildBundle, bundleToBlob, parseBundleFile, importBundle, describeImportSummary } =
    await import('/src/sessions/continuity-bundle.mjs');
  const id = 'synthetic-video';
  const session = { id, recordedAt: '2026-12-01T00:00:00Z', exerciseId: 'squat',
    frameCount: Number(hasFrames), durationMs: hasFrames ? 500 : 0, finalReps: 0,
    hasVideo: true, frames: hasFrames ? [{ timeMs: 0 }] : [] };
  const blob = new Blob(['bundled-video-fixture'], { type: 'video/webm' });
  const source = new VideoStore({ useMemoryFallback: true });
  await source.saveVideo(id, blob);
  const { bundle, videoBlobs } = await buildBundle({
    sessionStorage: { getIndex: () => [session], getSession: () => session },
    videoStore: source, includeVideos: true,
  });
  const original = await bundleToBlob(bundle, videoBlobs);
  const videoStore = new VideoStore();
  const sessionStorage = new SessionStorage({ storage: localStorage });
  window.fixture = { id, session, blob, videoStore, sessionStorage, describeImportSummary,
    async bounded(promise) {
      let timer;
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Video operation did not settle')), 5000);
      });
      try { return await Promise.race([promise, timeout]); }
      finally { clearTimeout(timer); }
    },
    async restore() {
      return this.bounded(importBundle({ ...await parseBundleFile(original), sessionStorage, videoStore }));
    },
    async stored() {
      return { video: (await (await videoStore.getVideo(id))?.text()) ?? null,
        flag: sessionStorage.getSession(id)?.hasVideo,
        indexFlag: sessionStorage.getIndex().find(item => item.id === id)?.hasVideo };
    },
  };
}'''


class ContinuityVideoDurabilityBrowserTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        pw = sync_playwright().start()
        cls.addClassCleanup(pw.stop)
        cls.browser = pw.chromium.launch(executable_path=os.environ.get('KINELAB_FIXTURE_CHROME') or None)
        cls.addClassCleanup(cls.browser.close)

    def setUp(self):
        context = self.browser.new_context()
        self.addCleanup(context.close)
        context.route('**/*', self.serve_fixture)
        self.page = context.new_page()
        self.page.goto(ORIGIN)
        self.page.evaluate(SETUP)

    @staticmethod
    def serve_fixture(route):
        url = urlsplit(route.request.url)
        if f'{url.scheme}://{url.netloc}' == ORIGIN:
            if url.path == '/':
                return route.fulfill(body='<!doctype html><title>Synthetic continuity fixture</title>',
                                     content_type='text/html')
            target = (APP / url.path.lstrip('/')).resolve()
            if target.is_relative_to(APP / 'src') and target.suffix == '.mjs' and target.is_file():
                return route.fulfill(body=target.read_bytes(), content_type='text/javascript')
        return route.abort()

    def test_abort_after_request_success_leaves_original_zip_retryable(self):
        result = self.page.evaluate('''async () => {
          const proto = IDBObjectStore.prototype;
          const methods = { add: proto.add, put: proto.put };
          const events = [];
          for (const [name, write] of Object.entries(methods)) {
            proto[name] = function (...args) {
              const tx = this.transaction;
              tx.addEventListener('abort', () => events.push('abort'), { once: true });
              const request = write.apply(this, args);
              request.addEventListener('success', () => {
                events.push('request success');
                tx.abort();
              }, { once: true });
              return request;
            };
          }
          let failed;
          try { failed = await fixture.restore(); }
          finally { Object.assign(proto, methods); }
          const afterAbort = await fixture.stored();
          const retried = await fixture.restore();
          return { failed, afterAbort, events, retried, message: fixture.describeImportSummary(failed) };
        }''')
        self.assertEqual(result['events'], ['request success', 'abort'])
        self.assertEqual(result['failed']['imported'], ['synthetic-video'])
        self.assertEqual(result['failed']['videosRestored'], [])
        self.assertEqual(result['failed']['videosMissing'], ['synthetic-video'])
        self.assertEqual(result['afterAbort'], {'video': None, 'flag': False, 'indexFlag': False})
        self.assertEqual(result['retried']['skippedDuplicates'], ['synthetic-video'])
        self.assertEqual(result['retried']['videosRestored'], ['synthetic-video'])
        self.page.reload()
        self.page.evaluate(SETUP)
        self.assertEqual(self.page.evaluate('fixture.stored()'),
                         {'video': 'bundled-video-fixture', 'flag': True, 'indexFlag': True})
        self.assertRegex(result['message'], r'1 videos? not restored.*[Kk]eep the original bundle.*retry')

    def test_restore_does_not_overwrite_video_added_after_presence_read(self):
        result = self.page.evaluate('''async () => {
          const { id, session, sessionStorage, videoStore } = fixture;
          sessionStorage.saveSession({ ...session, hasVideo: false });
          const hasVideo = videoStore.hasVideo.bind(videoStore);
          videoStore.hasVideo = async key => {
            const wasPresent = await hasVideo(key);
            videoStore.hasVideo = hasVideo;
            await new videoStore.constructor().saveVideo(key, new Blob(['local-bytes']));
            return wasPresent;
          };
          return { summary: await fixture.restore(), stored: await fixture.stored() };
        }''')
        self.assertEqual(result['stored'], {'video': 'local-bytes', 'flag': False, 'indexFlag': False})
        self.assertEqual(result['summary']['videosRestored'], [])
        self.assertEqual(result['summary']['videosMissing'], ['synthetic-video'])

    def test_retry_after_index_write_failure_updates_only_metadata(self):
        result = self.page.evaluate('''async () => {
          const { id, session, sessionStorage } = fixture;
          sessionStorage.saveSession({ ...session, hasVideo: false });
          const indexKey = 'kinelab_sessions_index_v1';
          const dataKey = `kinelab_session_data_${id}`;
          const set = Storage.prototype.setItem;
          Storage.prototype.setItem = function (key, value) {
            if (key === indexKey) throw new DOMException('index failed', 'QuotaExceededError');
            return set.call(this, key, value);
          };
          let failed;
          try { failed = await fixture.restore(); }
          finally { Storage.prototype.setItem = set; }
          const before = await fixture.stored();
          // Keep an index-only field and a full library to detect rebuilding or eviction.
          for (let i = 0; i < 19; i++) sessionStorage.saveSession({ ...session, id: `local-${i}` });
          const index = sessionStorage.getIndex();
          index.find(item => item.id === id).localNote = 'keep';
          localStorage.setItem(indexKey, JSON.stringify(index));
          const expected = { ...localStorage,
            [dataKey]: JSON.stringify({ ...sessionStorage.getSession(id), hasVideo: true }),
            [indexKey]: JSON.stringify(index.map(item => item.id === id ? { ...item, hasVideo: true } : item)),
          };
          const tx = IDBDatabase.prototype.transaction;
          let mediaWrites = 0;
          IDBDatabase.prototype.transaction = function (names, mode, ...args) {
            if (mode === 'readwrite') mediaWrites++;
            return tx.call(this, names, mode, ...args);
          };
          const sessionWrites = [];
          Storage.prototype.setItem = function (key, value) {
            sessionWrites.push(key);
            return set.call(this, key, value);
          };
          let retried, duplicate, retryWriteCount;
          try {
            retried = await fixture.restore();
            retryWriteCount = sessionWrites.length;
            duplicate = await fixture.restore();
          } finally {
            IDBDatabase.prototype.transaction = tx;
            Storage.prototype.setItem = set;
          }
          return { id, failed, before, retried, duplicate, mediaWrites, sessionWrites, retryWriteCount,
            expected, actual: { ...localStorage }, stored: await fixture.stored() };
        }''')
        video_id = result['id']
        self.assertEqual(result['failed']['videosRestored'], [])
        self.assertRegex(' '.join(result['failed']['warnings']), r'could not be marked')
        self.assertEqual(result['before'], {'video': 'bundled-video-fixture', 'flag': False, 'indexFlag': False})
        self.assertEqual(result['retried']['skippedDuplicates'], [video_id])
        self.assertEqual(result['retried']['videosRestored'], [video_id])
        self.assertEqual(result['retried']['evicted'], [])
        self.assertEqual(result['actual'], result['expected'])
        self.assertEqual(result['stored'], {'video': 'bundled-video-fixture', 'flag': True, 'indexFlag': True})
        self.assertEqual(result['mediaWrites'], 0)
        self.assertEqual(result['sessionWrites'][result['retryWriteCount']:], [])
        self.assertEqual(result['duplicate']['skippedDuplicates'], [video_id])
        self.assertEqual(result['duplicate']['videosRestored'], [])
        self.assertEqual(result['duplicate']['videosMissing'], [])

    def test_retry_repairs_a_stale_index_without_writing_the_already_marked_record(self):
        result = self.page.evaluate('''async () => {
          const { id, session, videoStore, sessionStorage, blob } = fixture;
          sessionStorage.saveSession(session);
          await videoStore.saveImportedVideo(id, blob);
          const indexKey = 'kinelab_sessions_index_v1';
          const index = sessionStorage.getIndex();
          localStorage.setItem(indexKey, JSON.stringify([{ ...index[0], hasVideo: false }]));
          const set = Storage.prototype.setItem;
          const writes = [];
          Storage.prototype.setItem = function (key, value) {
            writes.push(key);
            return set.call(this, key, value);
          };
          try {
            const summary = await fixture.restore();
            return { summary, writes, index: sessionStorage.getIndex(), expected: index, indexKey };
          } finally { Storage.prototype.setItem = set; }
        }''')
        self.assertEqual(result['summary']['videosRestored'], ['synthetic-video'])
        self.assertEqual(result['writes'], [result['indexKey']])
        self.assertEqual(result['index'], result['expected'])

    def test_exact_frameless_record_can_repair_existing_media_flags_but_not_attach_new_media(self):
        self.page.evaluate(SETUP, {'hasFrames': False})
        result = self.page.evaluate('''async () => {
          const { id, session, videoStore, sessionStorage, blob } = fixture;
          sessionStorage.saveSession({ ...session, hasVideo: false });
          const absent = await fixture.restore();
          const before = await fixture.stored();
          await videoStore.saveImportedVideo(id, blob);
          return { absent, before, repaired: await fixture.restore(), after: await fixture.stored() };
        }''')
        self.assertEqual(result['absent']['videosMissing'], ['synthetic-video'])
        self.assertEqual(result['before'], {'video': None, 'flag': False, 'indexFlag': False})
        self.assertEqual(result['repaired']['videosRestored'], ['synthetic-video'])
        self.assertEqual(result['after'], {'video': 'bundled-video-fixture', 'flag': True, 'indexFlag': True})

    def test_retry_preserves_mismatches_and_uncertain_media(self):
        for case in ('different bytes', 'memory only', 'shadowed native', 'aborted read', 'different recording'):
            with self.subTest(case=case):
                self.page.reload()
                self.page.evaluate(SETUP)
                result = self.page.evaluate('''async (kind) => {
                  const { id, session, blob, videoStore, sessionStorage } = fixture;
                  await videoStore.clearAll();
                  sessionStorage.saveSession({ ...session, hasVideo: false,
                    frames: kind === 'different recording' ? [{ timeMs: 1 }] : session.frames });
                  const different = new Blob(['Bundled-video-fixture'], { type: blob.type });
                  if (kind !== 'memory only') {
                    await videoStore.saveImportedVideo(id, ['different bytes', 'shadowed native'].includes(kind)
                      ? different : blob);
                  }
                  if (kind === 'memory only' || kind === 'shadowed native') videoStore.memoryStore.set(id, blob);
                  const before = await fixture.stored();
                  const beforeStorage = { ...localStorage };
                  const get = IDBObjectStore.prototype.get;
                  if (kind === 'aborted read') IDBObjectStore.prototype.get = function (...args) {
                    const request = get.apply(this, args);
                    request.addEventListener('success', () => this.transaction.abort());
                    return request;
                  };
                  let summary;
                  try { summary = await fixture.restore(); }
                  finally { IDBObjectStore.prototype.get = get; }
                  return { summary, before, after: await fixture.stored(),
                    beforeStorage, afterStorage: { ...localStorage },
                    native: await (await new videoStore.constructor().getVideo(id))?.text() ?? null };
                }''', case)
                self.assertEqual(result['summary']['videosRestored'], [])
                report_key = 'conflicts' if case == 'different recording' else 'videosMissing'
                self.assertTrue(result['summary'][report_key])
                self.assertEqual(result['before'], result['after'])
                self.assertEqual(result['beforeStorage'], result['afterStorage'])
                self.assertFalse(result['after']['flag'])
                self.assertFalse(result['after']['indexFlag'])
                expected_native = {
                    'different bytes': 'Bundled-video-fixture', 'shadowed native': 'Bundled-video-fixture',
                    'memory only': None,
                }.get(case, 'bundled-video-fixture')
                self.assertEqual(result['native'], expected_native)

    def test_retry_does_not_recreate_an_index_removed_during_verification(self):
        result = self.page.evaluate('''async () => {
          const { id, session, blob, videoStore, sessionStorage } = fixture;
          sessionStorage.saveSession({ ...session, hasVideo: false });
          await videoStore.saveImportedVideo(id, blob);
          const dataKey = `kinelab_session_data_${id}`;
          const raw = localStorage.getItem(dataKey);
          const read = IDBObjectStore.prototype.get;
          IDBObjectStore.prototype.get = function (...args) {
            const request = read.apply(this, args);
            request.addEventListener('success', () => localStorage.removeItem('kinelab_sessions_index_v1'));
            return request;
          };
          try {
            return { summary: await fixture.restore(), raw, current: localStorage.getItem(dataKey),
              index: localStorage.getItem('kinelab_sessions_index_v1') };
          } finally { IDBObjectStore.prototype.get = read; }
        }''')
        self.assertEqual(result['summary']['videosRestored'], [])
        self.assertEqual(result['summary']['videosMissing'], ['synthetic-video'])
        self.assertEqual(result['raw'], result['current'])
        self.assertIsNone(result['index'])

    def test_import_write_resolves_after_native_transaction_completes(self):
        result = self.page.evaluate('''async () => {
          const proto = IDBDatabase.prototype;
          const transaction = proto.transaction;
          let completed = false;
          proto.transaction = function (...args) {
            const tx = transaction.apply(this, args);
            if (tx.mode === 'readwrite') tx.addEventListener('complete', () => { completed = true; });
            return tx;
          };
          try {
            const { id, blob, videoStore } = fixture;
            const write = videoStore.saveImportedVideo ?? videoStore.saveVideo;
            return { saved: await fixture.bounded(write.call(videoStore, id, blob)), completed };
          } finally { proto.transaction = transaction; }
        }''')
        self.assertEqual(result, {'saved': True, 'completed': True})
