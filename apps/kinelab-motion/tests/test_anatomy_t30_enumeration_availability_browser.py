"""T30 availability under owner decision D-1 option B1: bounded IndexedDB probing.

When native IndexedDB listing is missing, rejected or malformed, the stock
visual stores fall back to one non-creating probe open. Native Chromium-family
browser, isolated offline origin, generated data only. Reuses the stock visual
fixture harness; `RetainedStockVisualWithoutListing` re-runs every retained
stock visual case with listing rejected.

Run: python -B apps/kinelab-motion/tests/test_anatomy_t30_enumeration_availability_browser.py -v
Optional: KINELAB_FIXTURE_CHROME points to an installed Chrome or Edge executable.
"""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import test_anatomy_development_stock_visual_browser as harness  # noqa: E402

_BASE = harness.StockVisualBrowser.__dict__

# Shadows only this realm's factory method; enumeration('native') restores it.
# countOpens() records every native IDBFactory.open by name until stopped.
ENUMERATION = '''
window.enumeration = mode => {
  if (mode === 'native') { delete indexedDB.databases; return; }
  const value = mode === 'missing' ? undefined
    : mode === 'malformed' ? () => Promise.resolve([{ name: 7, version: 'x' }])
    : mode === 'incomplete' ? () => Promise.resolve(Array(1))
    : () => Promise.reject(new DOMException('fixture enumeration rejected', 'UnknownError'));
  Object.defineProperty(indexedDB, 'databases', { value, configurable: true });
};
window.countOpens = () => {
  const open = IDBFactory.prototype.open, names = [];
  IDBFactory.prototype.open = function (name, ...rest) { names.push(name); return open.call(this, name, ...rest); };
  return () => { IDBFactory.prototype.open = open; return names; };
};
window.visualDatabases = async () => (await IDBFactory.prototype.databases.call(indexedDB))
  .map(db => db.name).filter(name => name.startsWith('kinelab_motion_stock_visual')).sort();
'''
REJECT_LISTING = '''Object.defineProperty(indexedDB, 'databases', { configurable: true,
  value: () => Promise.reject(new DOMException('fixture enumeration rejected', 'UnknownError')) });'''
AUTHORITY = 'kinelab_motion_stock_visual_authority_v1'
PAYLOAD = 'kinelab_motion_stock_visual_replay_v1'


class T30EnumerationAvailability(unittest.TestCase):
    setUpClass = _BASE['setUpClass']

    def fixture_page(self):
        page = _BASE['fixture_page'](self)
        page.evaluate(ENUMERATION)
        return page

    def setUp(self):
        _BASE['setUp'](self)

    def fresh_origin(self):
        # A new context is a new, empty storage partition for the same origin.
        self.context.close()
        _BASE['setUp'](self)

    def stock_ops(self, mode):
        """Plain save, id delete, save and clear with consent OFF on a fresh origin."""
        return self.page.evaluate('''async mode => {
          const f = fixture, done = countOpens(), steps = [];
          enumeration(mode);
          try {
            const saved = await f.capture({ consent:false });
            steps.push(saved.status);
            const del = await f.visual.deleteSession(saved.id);
            steps.push(del.status, (await del.completion).cleanupStatus);
            await f.capture({ ms:1, consent:false });
            const clear = await f.visual.clearSessions();
            steps.push(clear.status, (await clear.completion).cleanupStatus);
          } finally { enumeration('native'); }
          return { steps, opens:done(), databases:await visualDatabases(), caches:await caches.keys(),
            stock:Object.keys(localStorage).filter(k => k.startsWith('kinelab_session_data_')).length };
        }''', mode)

    def test_listing_available_fresh_origin_has_zero_opens(self):
        actual = self.stock_ops('native')
        self.assertEqual(actual['opens'], [], 'no IndexedDB open while a native listing proves absence')
        self.assertEqual(actual['steps'][:1] + actual['steps'][1::2], ['saved', 'removed', 'removed'])
        self.assertEqual([actual['databases'], actual['caches'], actual['stock']], [[], [], 0])

    def test_listing_unusable_fresh_origin_bounded_aborted_probes_commit_no_database(self):
        for mode in ('missing', 'rejected', 'malformed', 'incomplete'):
            with self.subTest(mode=mode):
                self.fresh_origin()
                actual = self.stock_ops(mode)
                self.assertEqual(actual['steps'][:1] + actual['steps'][1::2], ['saved', 'removed', 'removed'])
                self.assertEqual(actual['opens'], EXPECTED_PROBES, 'bounded probes, never a create')
                self.assertEqual([actual['databases'], actual['caches'], actual['stock']], [[], [], 0])

    def test_startup_and_consent_only_preparation_never_open(self):
        actual = self.page.evaluate('''async () => {
          const f = fixture, done = countOpens();
          enumeration('rejected');
          let prepared, skipped;
          try {
            const adapter = f.adapter({});
            prepared = (await adapter.prepare({ consent:true })).status;
            skipped = adapter.start({ consent:true }).status;
            adapter.dispose();
          } finally { enumeration('native'); }
          return { prepared, skipped, opens:done(), databases:await visualDatabases() };
        }''')
        self.assertEqual(actual, {'prepared': 'ready', 'skipped': 'skipped', 'opens': [], 'databases': []})

    def test_populated_origin_without_listing_stays_fenced_and_deletes_exactly(self):
        actual = self.page.evaluate('''async () => {
          const f = fixture, a = await f.capture(), peer = await f.capture({ ms:2 });
          enumeration('rejected');
          let out;
          try {
            const b = await f.capture({ ms:1, consent:false });
            const del = await f.visual.deleteSession(a.id);
            out = { b:b.status, deleted:del.status, cleanup:(await del.completion).cleanupStatus };
          } finally { enumeration('native'); }
          const replay = await f.open(peer.id);
          return { a:a.visualStatus, peer:peer.visualStatus, ...out, aStored:localStorage.getItem(f.key(a.id)) !== null,
            rows:(await f.rows()).map(row => row.baseId), peerReplay:replay.status,
            peerSeek:(await f.visual.seek(replay.lease, 10))?.timeMs, sweep:await f.visual.sweep(),
            databases:await visualDatabases(), caches:await caches.keys() };
        }''')
        self.assertEqual(actual, {'a': 'saved', 'peer': 'saved', 'b': 'saved', 'deleted': 'removed', 'cleanup': 'clean',
                                  'aStored': False, 'rows': ['session_1700000000002'], 'peerReplay': 'loaded',
                                  'peerSeek': 10, 'sweep': 'clean', 'databases': [AUTHORITY, PAYLOAD], 'caches': []})

    def test_enrollment_without_listing_creates_only_after_manual_consented_rec(self):
        actual = self.page.evaluate('''async () => {
          const f = fixture;
          enumeration('missing');
          let a, replay;
          try { a = await f.capture(); replay = await f.open(a.id); } finally { enumeration('native'); }
          return { a:a.visualStatus, replay:replay.status, databases:await visualDatabases() };
        }''')
        self.assertEqual(actual['a'], 'saved')
        self.assertEqual(actual['databases'], [AUTHORITY, PAYLOAD])
        self.assertIn(actual['replay'], ('loaded', 'video-unproven'))

    def failed_probe(self, sabotage, populated):
        return self.page.evaluate('''async ([sabotage, populated]) => {
          const f = fixture, a = populated ? await f.capture() : null, open = IDBFactory.prototype.open;
          const before = JSON.stringify(Object.entries(localStorage).sort());
          enumeration('rejected');
          (new Function(sabotage))();
          let result;
          try { result = f.start({ ms:1, consent:false }); result = await f.visual.finish(result.receipt); }
          finally { IDBFactory.prototype.open = open; enumeration('native'); }
          return { status:result.status, unchanged:before === JSON.stringify(Object.entries(localStorage).sort()),
            replay:a ? (await f.open(a.id)).status : null, databases:await visualDatabases() };
        }''', [sabotage, populated])

    def test_failed_blocked_or_untrusted_probe_fails_closed(self):
        sabotage = {
            'throws': "IDBFactory.prototype.open = () => { throw new DOMException('fixture', 'UnknownError'); };",
            'untrusted-error': '''IDBFactory.prototype.open = function () {
                const request = new EventTarget();
                setTimeout(() => request.onerror?.({ isTrusted:false, target:request }));
                return request; };''',
            'blocked': '''IDBFactory.prototype.open = function () {
                const request = new EventTarget();
                setTimeout(() => request.onblocked?.());
                return request; };''',
        }
        for name, script in sabotage.items():
            for populated in (False, True):
                with self.subTest(probe=name, populated=populated):
                    self.fresh_origin()
                    actual = self.failed_probe(script, populated)
                    self.assertEqual(actual['status'], 'authority-unavailable')
                    self.assertTrue(actual['unchanged'], 'no stock mutation without established authority')
                    self.assertEqual(actual['replay'], 'loaded' if populated else None)
                    self.assertEqual(actual['databases'], [AUTHORITY, PAYLOAD] if populated else [])

    def test_foreign_store_with_unexpected_version_fails_closed(self):
        actual = self.page.evaluate('''async () => {
          await new Promise((resolve, reject) => {
            const request = indexedDB.open('kinelab_motion_stock_visual_authority_v1', 2);
            request.onsuccess = () => { request.result.close(); resolve(); };
            request.onerror = () => reject(request.error);
          });
          const f = fixture;
          enumeration('rejected');
          let result;
          try { result = f.start({ consent:false }); result = await f.visual.finish(result.receipt); }
          finally { enumeration('native'); }
          return { status:result.status, stored:Object.keys(localStorage).filter(k => k.startsWith('kinelab_session_data_')).length };
        }''')
        self.assertEqual(actual, {'status': 'authority-unavailable', 'stored': 0})

    def test_two_tabs_without_listing_share_one_fence(self):
        other = self.fixture_page()
        self.page.evaluate("async () => { fixture.a = await fixture.capture(); }")
        for page in (self.page, other):
            page.evaluate("enumeration('rejected')")
        try:
            other.evaluate("() => { fixture.r = fixture.start({ ms:5, consent:false }); }")
            pending = self.page.evaluate('''() => { fixture.d = fixture.visual.deleteSession(fixture.a.id); }''')
            theirs = other.evaluate("async () => (await fixture.visual.finish(fixture.r.receipt)).status")
            mine = self.page.evaluate('''async () => {
              const d = await fixture.d; return [d.status, (await d.completion).cleanupStatus]; }''')
        finally:
            for page in (self.page, other):
                page.evaluate("enumeration('native')")
        state = self.page.evaluate('''async () => ({ rows:(await fixture.rows()).length,
          stock:Object.keys(localStorage).filter(k => k.startsWith('kinelab_session_data_')).length,
          sweep:await fixture.visual.sweep(), after:(await fixture.rows()).length })''')
        self.assertIsNone(pending)
        self.assertEqual([mine[0], theirs, state['stock']], ['removed', 'saved', 1])
        # A delete racing another tab's save may defer cleanup (provisional
        # 'pending', same as with native listing); 'clean' must mean no row.
        self.assertIn(mine[1], ('clean', 'pending'))
        if mine[1] == 'clean':
            self.assertEqual(state['rows'], 0)
        self.assertEqual([state['sweep'], state['after']], ['clean', 0])

    # Reviewer P2 reproductions (deleg_bfde78bf). They state the invariant, not a
    # mechanism: a reported successful delete never leaves the deleted session's
    # sidecar or confirmed authority behind, whatever Cache Storage contains.
    def deleted_state(self, script):
        return self.page.evaluate('''async ([script]) => {
          const f = fixture;
          const id = await (new Function('f', 'return (async () => {' + script + '})()'))(f);
          enumeration('rejected');
          let d, cleanup;
          try { d = await f.visual.deleteSession(id); cleanup = (await d.completion).cleanupStatus; }
          finally { enumeration('native'); }
          const catalog = await f.authority().catalog();
          return { deleted:d.status, cleanup, stock:localStorage.getItem(f.key(id)) !== null,
            rows:(await f.rows()).map(row => row.baseId), confirmed:(catalog.state?.active ?? [])
              .filter(slot => slot.baseId === id).map(slot => slot.phase) };
        }''', [script])

    def test_p2_cache_loss_independent_of_idb_cannot_bypass_fence(self):
        actual = self.deleted_state('''
          const a = await f.capture();
          for (const name of await caches.keys()) await caches.delete(name);
          return a.id;''')
        self.assertEqual(actual, {'deleted': 'removed', 'cleanup': 'clean', 'stock': False, 'rows': [], 'confirmed': []})

    def test_p2_writer_without_caches_port_cannot_leave_unfenced_authority(self):
        actual = self.deleted_state('''
          const w = f.adapter({ caches: undefined });
          await w.prepare({ consent:true });
          const r = w.start({ manualRecording:true, consent:true, exerciseId:'squat' });
          for (const [i, t] of [0, 120, 180, 400, 800].entries()) f.recorder.recordFrame({ timestampMs:r.startTimeMs + t,
            landmarks:[{x:.5,y:.3,visibility:1}], angles:{leftKnee:90+i}, rawAngles:{leftKnee:100+i}, reps:i });
          await r.visualReady;
          w.offer(r.receipt, 10, () => f.data(10));
          const done = await w.finish(r.receipt);
          if ((await done.completion).visualStatus !== 'saved') throw Error('fixture enrollment failed');
          return done.sessionData.id;''')
        self.assertEqual(actual, {'deleted': 'removed', 'cleanup': 'clean', 'stock': False, 'rows': [], 'confirmed': []})


# Measured on Chrome 158 / Edge 158 for stock_ops(): save -> 1 authority probe
# (fence); delete -> 1 authority probe (fence) + cleanup reads of the catalog and
# payload stores (1 probe each); save -> 1; clear -> 1 + 2. One aborted probe per
# store access, never a create, nothing persisted.
EXPECTED_PROBES = [AUTHORITY, AUTHORITY, AUTHORITY, PAYLOAD, AUTHORITY, AUTHORITY, AUTHORITY, PAYLOAD]


class RetainedStockVisualWithoutListing(harness.StockVisualBrowser):
    """Every retained stock visual case, with native listing rejected in every tab."""

    def fixture_page(self):
        page = super().fixture_page()
        page.evaluate(REJECT_LISTING)
        return page


del harness  # keep the loader from collecting the base class a second time here

if __name__ == '__main__':
    unittest.main()
