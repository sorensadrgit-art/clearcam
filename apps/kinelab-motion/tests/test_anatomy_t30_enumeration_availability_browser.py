"""T30 availability: ordinary stock writes when native IndexedDB enumeration is unusable.

Native Chromium-family browser, isolated offline origin, generated data only.
Reuses the stock visual fixture harness without re-running its cases.

Run: python -B apps/kinelab-motion/tests/test_anatomy_t30_enumeration_availability_browser.py -v
Optional: KINELAB_FIXTURE_CHROME points to an installed Chrome or Edge executable.
"""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import test_anatomy_development_stock_visual_browser as harness  # noqa: E402

_BASE = harness.StockVisualBrowser.__dict__

# Shadows only this realm's factory method; restore() reinstates the native one.
ENUMERATION = '''
window.enumeration = mode => {
  if (mode === 'native') { delete indexedDB.databases; return; }
  const value = mode === 'missing' ? undefined
    : () => Promise.reject(new DOMException('fixture enumeration rejected', 'UnknownError'));
  Object.defineProperty(indexedDB, 'databases', { value, configurable: true });
};
window.MARKER = 'kinelab-motion-stock-visual-authority-present-v1';
window.visualDatabases = async () => (await IDBFactory.prototype.databases.call(indexedDB))
  .map(db => db.name).filter(name => name.startsWith('kinelab_motion_stock_visual')).sort();
'''


class T30EnumerationAvailability(unittest.TestCase):
    setUpClass = _BASE['setUpClass']
    fixture_page = _BASE['fixture_page']

    def setUp(self):
        _BASE['setUp'](self)
        self.page.evaluate(ENUMERATION)

    def plain_save(self, mode):
        return self.page.evaluate('''async mode => {
          const f = fixture;
          enumeration(mode);
          let result;
          try { result = await f.capture({ consent:false }); } finally { enumeration('native'); }
          return { status:result.status, stored:result.id ? localStorage.getItem(f.key(result.id)) !== null : false,
            databases:await visualDatabases() };
        }''', mode)

    def test_fresh_origin_missing_enumeration_saves_stock_without_creating_journal(self):
        self.assertEqual(self.plain_save('missing'), {'status': 'saved', 'stored': True, 'databases': []})

    def test_fresh_origin_rejected_enumeration_saves_stock_without_creating_journal(self):
        self.assertEqual(self.plain_save('rejected'), {'status': 'saved', 'stored': True, 'databases': []})

    def test_populated_origin_rejected_enumeration_keeps_existing_owner_fenced(self):
        actual = self.page.evaluate('''async () => {
          const f = fixture, a = await f.capture();
          enumeration('rejected');
          let b, removed;
          try {
            b = await f.capture({ ms:1, consent:false });
            const replay = await f.open(a.id);
            removed = { replay:replay.status, seek:(await f.visual.seek(replay.lease, 10))?.timeMs };
            const deleted = await f.visual.deleteSession(a.id);
            removed.deleted = deleted.status;
            removed.cleanup = (await deleted.completion).cleanupStatus;
          } finally { enumeration('native'); }
          return { a:a.visualStatus, b:b.status, bStored:localStorage.getItem(f.key(b.id)) !== null,
            aStored:localStorage.getItem(f.key(a.id)) !== null, ...removed,
            sweep:await f.visual.sweep(), rows:(await f.rows()).map(row => row.baseId),
            databases:await visualDatabases() };
        }''')
        self.assertEqual(actual, {
            'a': 'saved', 'b': 'saved', 'bStored': True, 'aStored': False,
            # Documented limitation: telemetry-only replay still needs listing to
            # prove that no stock video exists, so visuals fail closed here.
            'replay': 'video-unproven', 'seek': None, 'deleted': 'removed', 'cleanup': 'clean',
            'sweep': 'clean', 'rows': [],
            'databases': ['kinelab_motion_stock_visual_authority_v1', 'kinelab_motion_stock_visual_replay_v1'],
        })

    def test_fresh_origin_without_listing_or_open_saves_with_zero_opens(self):
        actual = self.page.evaluate('''async () => {
          const f = fixture, open = IDBFactory.prototype.open;
          let opens = 0, result;
          enumeration('rejected');
          IDBFactory.prototype.open = function () { opens++; throw new DOMException('fixture open blocked', 'UnknownError'); };
          try { result = f.start({ consent:false }); result = await f.visual.finish(result.receipt); }
          finally { IDBFactory.prototype.open = open; enumeration('native'); }
          return { status:result.status, opens, stored:localStorage.getItem(f.key(result.sessionData.id)) !== null,
            databases:await visualDatabases() };
        }''')
        self.assertEqual(actual, {'status': 'saved', 'opens': 0, 'stored': True, 'databases': []})

    def test_enrolled_origin_with_unusable_native_storage_still_fails_closed(self):
        # With an authority marker, neither listing nor open can establish the
        # fence; stock must not be written and the fence must not be bypassed.
        actual = self.page.evaluate('''async () => {
          const f = fixture, a = await f.capture(), open = IDBFactory.prototype.open;
          const before = JSON.stringify(Object.entries(localStorage).sort());
          enumeration('rejected');
          IDBFactory.prototype.open = function () { throw new DOMException('fixture open blocked', 'UnknownError'); };
          let result;
          try { result = f.start({ ms:1, consent:false }); result = await f.visual.finish(result.receipt); }
          finally { IDBFactory.prototype.open = open; enumeration('native'); }
          return { a:a.visualStatus, status:result.status, unchanged:before === JSON.stringify(Object.entries(localStorage).sort()),
            replay:(await f.open(a.id)).status };
        }''')
        self.assertEqual(actual, {'a': 'saved', 'status': 'authority-unavailable', 'unchanged': True, 'replay': 'loaded'})

    def test_unusable_cache_storage_without_listing_fails_closed(self):
        actual = self.page.evaluate('''async () => {
          const f = fixture, has = CacheStorage.prototype.has;
          enumeration('missing');
          CacheStorage.prototype.has = function () { return Promise.reject(new DOMException('fixture', 'SecurityError')); };
          let result;
          try { result = f.start({ consent:false }); result = await f.visual.finish(result.receipt); }
          finally { CacheStorage.prototype.has = has; enumeration('native'); }
          return { status:result.status, keys:Object.keys(localStorage).filter(k => k.startsWith('kinelab_session_data_')).length };
        }''')
        self.assertEqual(actual, {'status': 'authority-unavailable', 'keys': 0})

    def test_marker_uses_no_stock_local_storage(self):
        actual = self.page.evaluate('''async () => {
          const f = fixture, a = await f.capture();
          return { a:a.visualStatus, marker:await caches.has(MARKER),
            foreign:Object.keys(localStorage).filter(k => k !== f.idx && !k.startsWith('kinelab_session_data_')) };
        }''')
        self.assertEqual(actual, {'a': 'saved', 'marker': True, 'foreign': []})

    def test_legacy_authority_without_marker_is_backfilled_by_listed_operation_only(self):
        # Simulates an origin enrolled by a pre-marker build. Backfill creates one
        # empty named Cache and changes no stock key, payload row or catalog entry.
        actual = self.page.evaluate('''async () => {
          const f = fixture, a = await f.capture();
          await caches.delete(MARKER);
          const stock = () => JSON.stringify(Object.entries(localStorage).sort());
          const before = [stock(), JSON.stringify(await f.rows())];
          enumeration('rejected');
          let unlisted;
          try { unlisted = [await f.visual.sweep(), await caches.has(MARKER)]; } finally { enumeration('native'); }
          const listed = [await f.visual.sweep(), await caches.has(MARKER)];
          const kept = [before[0] === stock(), before[1] === JSON.stringify(await f.rows()),
            (await (await caches.open(MARKER)).keys()).length];
          enumeration('rejected');
          let fenced;
          try { const b = await f.capture({ ms:1, consent:false }), d = await f.visual.deleteSession(a.id);
            fenced = [b.status, d.status, (await d.completion).cleanupStatus]; }
          finally { enumeration('native'); }
          return { a:a.visualStatus, unlisted, listed, kept,
            fenced, sweep:await f.visual.sweep(), rows:(await f.rows()).length };
        }''')
        self.assertEqual(actual['a'], 'saved')
        self.assertEqual(actual['unlisted'][1], False, 'no marker is invented without a listing')
        self.assertEqual(actual['listed'], ['clean', True], 'a listing that finds the store backfills the marker')
        self.assertEqual(actual['kept'], [True, True, 0], 'backfill touches nothing else and stores no entries')
        self.assertEqual(actual['fenced'], ['saved', 'removed', 'clean'])
        self.assertEqual([actual['sweep'], actual['rows']], ['clean', 0])


if __name__ == '__main__':
    unittest.main()
