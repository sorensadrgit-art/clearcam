// Offline native-open witness; reuse the fixture in the retained stock suite.
// KINELAB_NODE_PLAYWRIGHT=<cached package dir> node native-journal.cjs Chrome|Edge
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require(process.env.KINELAB_NODE_PLAYWRIGHT);
const app = path.resolve(__dirname, '../../../apps/kinelab-motion');
const origin = 'http://127.0.0.1:45832';
const label = process.argv[2];
const executablePath = {
  Chrome: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  Edge: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
}[label];
assert.ok(executablePath, 'specify Chrome or Edge');

async function main() {
  const python = await readFile(path.join(app, 'tests/test_anatomy_development_stock_visual_browser.py'), 'utf8');
  const extract = name => {
    const match = python.match(new RegExp(`^${name} = '''([\\s\\S]+?)'''`, 'm'));
    assert.ok(match, `retained fixture ${name}`);
    return match[1];
  };
  const document = extract('DOCUMENT'), fixture = extract('FIXTURE');
  const browser = await chromium.launch({ executablePath, chromiumSandbox: true, headless: true, timeout: 15000,
    args: ['--disable-background-networking', '--disable-component-update', '--disable-sync',
      '--proxy-server=http://127.0.0.1:9', '--proxy-bypass-list=<-loopback>', '--host-resolver-rules=MAP * ~NOTFOUND'],
  });
  let failures = 0;
  try {
    console.log(JSON.stringify({ browser: label, version: browser.version() }));
    async function witness(name, run) {
      const context = await browser.newContext({ serviceWorkers: 'block', permissions: [], acceptDownloads: false });
      const errors = [], blocked = [], participants = [];
      await context.addInitScript(() => {
        const open = IDBFactory.prototype.open;
        window.nativeOpens = [];
        IDBFactory.prototype.open = function(name, ...args) {
          window.nativeOpens.push([name, window.fixture?.recorder.isRecording ?? false]);
          return open.call(this, name, ...args);
        };
      });
      await context.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (route.request().method() === 'GET' && url.origin === origin) {
          if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: document });
          if (url.pathname === '/fixture.mjs') return route.fulfill({ contentType: 'text/javascript', body: fixture });
          if (/^\/src\/[a-z0-9/-]+\.mjs$/u.test(url.pathname)) {
            return route.fulfill({ contentType: 'text/javascript', body: await readFile(path.join(app, url.pathname)) });
          }
        }
        blocked.push(route.request().url());
        return route.abort();
      });
      async function page() {
        const p = await context.newPage();
        participants.push(p);
        p.setDefaultTimeout(5000);
        p.on('pageerror', error => errors.push(String(error)));
        await p.goto(origin, { waitUntil: 'load' });
        assert.equal(await p.evaluate(() => Boolean(window.fixture)), true);
        return p;
      }
      try {
        await run(await page(), page, context);
        assert.deepEqual(errors, []);
        assert.deepEqual(blocked, []);
        console.log(JSON.stringify({ case: name, verdict: 'pass' }));
      } catch (error) {
        failures++;
        console.error(JSON.stringify({ case: name, verdict: 'fail', error: String(error), stack: error.stack }));
      } finally {
        const opens = await Promise.all(participants.filter(p => !p.isClosed()).map(p => p.evaluate(() => window.nativeOpens)));
        console.log(JSON.stringify({ case: name, opens, errors, blocked }));
        await context.close();
      }
    }

    await witness('pre-start arm, disposal and denied/ignored intent are memory-only', async (p, newPage) => {
      const peer = await newPage();
      const observed = await p.evaluate(async () => {
        const f = fixture;
        const arm = await f.prepare();
        const ignored = f.visual.start(Object.create({ manualRecording: true, consent: true }));
        const denied = await f.visual.prepare({ consent: 'true' });
        f.visual.dispose();
        await navigator.locks.request(f.stockLock, () => {});
        return [arm.status, ignored.status, denied.status, f.recorder.isRecording,
          (await indexedDB.databases()).map(db => db.name), nativeOpens];
      });
      const other = await peer.evaluate(async () => {
        await navigator.locks.request(fixture.stockLock, () => {});
        return [(await indexedDB.databases()).map(db => db.name), nativeOpens];
      });
      assert.deepEqual([observed, other], [['ready', 'skipped', 'skipped', false, [], []], [[], []]]);
    });

    await witness('fresh native stock save/select/delete/clear/sweep never opens IDB', async (p, newPage) => {
      const peer = await newPage();
      const saved = await p.evaluate(async () => {
        const f = fixture, { id, status, visualStatus, offered } = await f.capture({ consent: false });
        const stock = f.stock.getSession(id);
        return { id, status, visualStatus, offered, raw: localStorage.getItem(f.key(id)), index: localStorage.getItem(f.idx),
          csv: f.exportToCSV(stock), json: f.exportToJSON(stock), opens: nativeOpens };
      });
      const data = await peer.evaluate(async id => {
        const f = fixture, selection = await f.visual.select(id);
        const miss = await f.visual.erase({ confirmed: true, baseRecord: selection.baseRecord });
        const gone = await f.visual.deleteSession(id);
        const cleaned = await f.visual.clearSessions();
        return [selection.status, f.exportToCSV(selection.baseRecord), f.exportToJSON(selection.baseRecord),
          miss, gone.status, (await gone.completion).cleanupStatus, cleaned.status, (await cleaned.completion).cleanupStatus,
          await f.visual.sweep(), f.stock.getIndex(), (await indexedDB.databases()).map(db => db.name), nativeOpens];
      }, saved.id);
      assert.deepEqual([saved.status, saved.visualStatus, saved.offered], ['saved', 'skipped', ['stale', 'stale', 'stale']]);
      assert.equal(JSON.parse(saved.raw).finalReps, 4);
      assert.equal(JSON.parse(saved.index)[0].id, saved.id);
      assert.match(saved.csv, /180,0\.180,"tracking","active",2,92,/);
      assert.deepEqual(data, ['unbound', saved.csv, saved.json, 'unbound', 'removed', 'clean', 'removed', 'clean', 'clean', [], [], []]);
      assert.deepEqual(saved.opens, []);
    });

    await witness('exact manual REC and grant permit the first open and confirmed replay', async (p, newPage) => {
      const peer = await newPage();
      const captured = await p.evaluate(async () => {
        const f = fixture;
        await f.prepare();
        await navigator.locks.request(f.stockLock, () => {});
        const before = nativeOpens.slice(), s = f.start();
        let calls = 0;
        const foreign = f.visual.offer({}, 10, () => { calls++; return f.data(10); });
        const early = f.visual.offer(s.receipt, 10, () => { calls++; return f.data(10); });
        const ready = await s.visualReady;
        const offered = await f.offers(s);
        const ended = await f.visual.finish(s.receipt);
        return [before, foreign, early, calls, ready, offered, ended.status, (await ended.completion).visualStatus,
          ended.sessionData.id, nativeOpens[0]];
      });
      assert.deepEqual(captured, [[], 'stale', 'stale', 0, 'ready', ['accepted', 'accepted', 'accepted'],
        'saved', 'saved', 'session_1700000000000', ['kinelab_motion_stock_visual_authority_v1', true]]);
      assert.deepEqual(await peer.evaluate(async id => {
        const f = fixture, opened = await f.open(id);
        return [opened.status, (await f.visual.seek(opened.lease, 10))?.timeMs];
      }, captured[8]), ['loaded', 10]);
    });

    await witness('revoked/stopped/disposed queued REC does not open after cancellation', async p => {
      const observed = await p.evaluate(async () => {
        const f = fixture, statuses = [];
        for (const [ms, action] of [[0, 'revoke'], [1, 'stop'], [2, 'dispose']]) {
          await f.prepare();
          let entered, release;
          const held = new Promise(resolve => { entered = resolve; });
          const blocker = navigator.locks.request(f.stockLock, () => new Promise(resolve => { release = resolve; entered(); }));
          await held;
          const s = f.start({ ms });
          if (action === 'revoke') f.visual.revoke(s.receipt);
          if (action === 'dispose') f.visual.dispose();
          const ending = f.visual.finish(s.receipt);
          release(); await blocker;
          const ended = await ending;
          statuses.push([ended.status, (await ended.completion).visualStatus, f.stock.getSession(ended.sessionData.id).finalReps]);
        }
        return [statuses, (await indexedDB.databases()).map(db => db.name), nativeOpens];
      });
      assert.deepEqual(observed, [Array(3).fill(['saved', 'video-unproven', 4]), [], []]);
    });

    await witness('late enumeration cannot reopen or enroll a revoked receipt', async p => {
      const observed = await p.evaluate(async () => {
        const f = fixture, enumerate = IDBFactory.prototype.databases;
        let entered, release, completed;
        const barrier = new Promise(resolve => { entered = resolve; });
        IDBFactory.prototype.databases = function() {
          IDBFactory.prototype.databases = enumerate;
          return new Promise(resolve => {
            release = async () => { resolve(await enumerate.call(this)); completed = true; };
            entered();
          });
        };
        await f.prepare();
        const s = f.start();
        await barrier;
        const revoked = f.visual.revoke(s.receipt);
        const ended = await f.visual.finish(s.receipt);
        const beforeRelease = [ended.status, (await ended.completion).visualStatus, nativeOpens.slice()];
        await release();
        await navigator.locks.request(f.stockLock, () => {});
        const afterRelease = [(await indexedDB.databases()).map(db => db.name), nativeOpens.slice()];
        const next = await f.capture({ ms: 1 });
        return [revoked, beforeRelease, completed, afterRelease, next.visualStatus, (await f.rows()).map(row => row.baseId)];
      });
      assert.deepEqual(observed, ['revoked', ['saved', 'video-unproven', []], true, [[], []], 'saved', ['session_1700000000001']]);
    });

    await witness('a navigated writer cannot enroll once the peer lock releases', async (p, newPage) => {
      const peer = await newPage();
      await peer.evaluate(async () => {
        const f = fixture;
        await new Promise(entered => {
          f.blocking = navigator.locks.request(f.stockLock, () => new Promise(resolve => { f.release = resolve; entered(); }));
        });
      });
      assert.deepEqual(await p.evaluate(async () => {
        const f = fixture;
        await f.prepare();
        const s = f.start();
        const pending = (await navigator.locks.query()).pending.some(lock => lock.name === f.stockLock);
        return [s.status, pending, nativeOpens];
      }), ['started', true, []]);
      await p.reload({ waitUntil: 'load' });
      assert.deepEqual(await peer.evaluate(async () => {
        const f = fixture;
        f.release();
        await f.blocking;
        await navigator.locks.request(f.stockLock, () => {});
        return [f.stock.getIndex(), (await indexedDB.databases()).map(db => db.name), nativeOpens];
      }), [[], [], []]);
      assert.deepEqual(await p.evaluate(() => nativeOpens), []);
    });

    await witness('unavailable or failed enumeration is not permission to bypass the existing catalog', async (p, newPage) => {
      const peer = await newPage();
      const first = await p.evaluate(() => fixture.capture());
      assert.equal(first.visualStatus, 'saved');
      const denied = await peer.evaluate(async id => {
        const f = fixture;
        const unavailable = await f.adapter({ locks: null }).clearSessions();
        const real = IDBFactory.prototype.databases;
        let unknown, broken;
        try {
          IDBFactory.prototype.databases = undefined;
          unknown = await f.visual.deleteSession(id);
          IDBFactory.prototype.databases = () => Promise.reject(new DOMException('fixture denied', 'SecurityError'));
          broken = await f.capture({ ms: 1, consent: false });
        } finally { IDBFactory.prototype.databases = real; }
        return [unavailable.status, unknown.status, (await unknown.completion).cleanupStatus, broken.status,
          nativeOpens.slice(), f.stock.getIndex().map(row => row.id), (await f.open(id)).status];
      }, first.id);
      assert.deepEqual(denied, ['authority-unavailable', 'authority-unavailable', 'pending', 'authority-unavailable', [], [first.id], 'loaded']);
    });

    for (const scenario of ['late event', 'late descriptor', 'reentrant start', 'revoked arm', 'disposed arm']) {
      await witness(`REC admission: ${scenario}`, async p => {
        const observed = await p.evaluate(async scenario => {
          const f = fixture, recorder = f.recorder, nativeStart = recorder.start;
          await f.prepare();
          const click = { manualRecording: true };
          const observations = [];
          if (!scenario.startsWith('late')) click.consent = true;
          if (scenario === 'late event') window.addEventListener('fixture-grant', () => {
            observations.push([Object.hasOwn(click, 'consent'), recorder.isRecording]);
            click.consent = true;
          }, { once: true });
          const options = new Proxy(click, { getOwnPropertyDescriptor(target, key) {
            if (scenario === 'late descriptor' && key === 'consent') {
              observations.push([Object.hasOwn(target, key), recorder.isRecording]);
              if (recorder.isRecording) Object.defineProperty(target, key, { value: true, configurable: true });
            }
            if (scenario === 'reentrant start' && key === 'mediaStream') {
              observations.push(f.visual.start({ manualRecording: true, consent: false }).status);
            }
            return Reflect.getOwnPropertyDescriptor(target, key);
          } });
          if (scenario !== 'late descriptor') recorder.start = function(args) {
            nativeStart.call(this, args);
            if (scenario === 'late event') window.dispatchEvent(new Event('fixture-grant'));
            if (scenario === 'revoked arm') f.visual.revoke();
            if (scenario === 'disposed arm') f.visual.dispose();
          };
          let s;
          try { s = f.visual.start(options); } finally { recorder.start = nativeStart; }
          for (const ms of [0, 180, 400]) recorder.recordFrame({ timestampMs: s.startTimeMs + ms, reps: 4 });
          const ready = await s.visualReady;
          let calls = 0;
          const offered = f.visual.offer(s.receipt, 10, () => { calls++; return f.data(10); });
          const ended = await f.visual.finish(s.receipt);
          const { visualStatus } = await ended.completion;
          return { observations, start: s.status, ready: ready ?? null, offered, calls, saved: ended.status,
            visualStatus, frameCount: f.stock.getSession(ended.sessionData.id)?.frameCount,
            opens: nativeOpens.slice(), rows: (await f.rows()).length };
        }, scenario);
        const expected = {
          'late event': [[[false, true]], null, 'stale', 0, 'skipped', 0],
          'late descriptor': [[[false, false]], null, 'stale', 0, 'skipped', 0],
          'reentrant start': [['busy'], 'ready', 'accepted', 1, 'saved', 1],
          'revoked arm': [[], null, 'stale', 0, 'unarmed', 0],
          'disposed arm': [[], null, 'stale', 0, 'unavailable', 0],
        }[scenario];
        console.log(JSON.stringify({ case: `REC admission: ${scenario}`, observed }));
        assert.deepEqual([observed.start, observed.saved, observed.frameCount], ['started', 'saved', 3]);
        assert.deepEqual([observed.observations, observed.ready, observed.offered, observed.calls,
          observed.visualStatus, observed.rows], expected);
        if (scenario === 'reentrant start') {
          assert.deepEqual(observed.opens[0], ['kinelab_motion_stock_visual_authority_v1', true]);
        } else assert.deepEqual(observed.opens, []);
      });
    }

    for (const caseName of ['confirmed absent', 'returned present', 'listing rejects', 'generic native abort']) {
      await witness(`raced catalog: ${caseName}`, async (p, newPage) => {
        const authority = 'kinelab_motion_stock_visual_authority_v1';
        const first = await p.evaluate(() => fixture.capture());
        assert.equal(first.visualStatus, 'saved');
        const peer = await newPage();
        const observed = await peer.evaluate(async ({ authority, caseName, id }) => {
          const f = fixture, proto = IDBFactory.prototype, open = proto.open, enumerate = proto.databases;
          const stale = (await f.visual.select(id)).baseRecord;
          const [orphan] = await f.rows();
          const opensAt = nativeOpens.length;
          const lifecycle = [];
          let deletion, recreation, listing = 0, ran = false;
          proto.databases = async function() {
            if (++listing === 2) {
              const { held } = await navigator.locks.query();
              lifecycle.push(['recheck', held.some(lock => lock.name === f.stockLock && lock.mode === 'exclusive')]);
              if (caseName === 'listing rejects') throw new DOMException('fixture denied', 'UnknownError');
              if (caseName === 'returned present') await recreation;
            }
            return enumerate.call(this);
          };
          proto.open = function(name, ...args) {
            if (name !== authority || ran) return open.call(this, name, ...args);
            ran = true;
            deletion = new Promise((resolve, reject) => {
              const request = this.deleteDatabase(authority);
              request.onsuccess = resolve;
              request.onerror = () => reject(request.error);
            });
            const request = open.call(this, name, ...args);
            request.addEventListener('upgradeneeded', event => {
              lifecycle.push(['upgrade', event.oldVersion, event.isTrusted]);
              if (caseName === 'generic native abort') request.transaction.abort();
            });
            request.addEventListener('error', event => {
              lifecycle.push(['error', request.error.name, event.isTrusted]);
              if (caseName === 'returned present') recreation = new Promise((resolve, reject) => {
                // A fixture actor restores the catalog name before it is re-listed.
                const other = open.call(this, authority, 1);
                other.onsuccess = () => { other.result.close(); resolve(); };
                other.onerror = () => reject(other.error);
              });
            });
            return request;
          };
          let ended;
          try { ended = await f.visual.finish(f.start({ ms: 1, consent: false }).receipt); }
          finally { proto.open = open; proto.databases = enumerate; }
          await deletion;
          const persisted = localStorage.getItem(f.key(ended.sessionData.id));
          const { videoBlob, ...expected } = ended.sessionData;
          const baseBytes = persisted === JSON.stringify(expected);
          const catalog = (await indexedDB.databases()).some(db => db.name === authority);
          const openCount = nativeOpens.slice(opensAt).filter(([name]) => name === authority).length;
          const completion = await ended.completion;
          let recovered;
          if (caseName === 'confirmed absent') {
            const old = await f.visual.select(id);
            const deleted = await f.visual.deleteSession(id);
            const cleaned = await deleted.completion;
            const successor = await f.capture(); // same stock id and bytes as the deleted generation
            const staleDelete = await f.visual.deleteSession(id, { baseRecord: stale });
            const staleErase = await f.visual.erase({ confirmed: true, baseRecord: stale });
            const swept = await f.visual.sweep();
            const rows = await f.rows();
            recovered = [old.status, cleaned.cleanupStatus, successor.visualStatus, staleDelete.status, staleErase,
              swept, rows.length, rows[0]?.captureId !== orphan.captureId, (await f.open(id)).status];
          }
          return { status: ended.status, completion, baseBytes, catalog, openCount, lifecycle, recovered };
        }, { authority, caseName, id: first.id });
        console.log(JSON.stringify({ case: `raced catalog: ${caseName}`, observed }));
        assert.equal(observed.openCount, caseName === 'returned present' ? 2 : 1); // extra open is fixture recreation only
        assert.deepEqual(observed.lifecycle.slice(0, 2), [['upgrade', 0, true], ['error', 'AbortError', true]]);
        assert.deepEqual(observed.lifecycle.slice(2), caseName === 'generic native abort' ? [] : [['recheck', true]]);
        assert.equal(observed.catalog, caseName === 'returned present');
        if (caseName === 'confirmed absent') {
          assert.deepEqual([observed.status, observed.baseBytes, observed.completion.visualStatus], ['saved', true, 'skipped']);
          assert.deepEqual(observed.recovered, ['unbound', 'clean', 'saved', 'stale', 'unbound', 'clean', 1, true, 'loaded']);
        } else {
          assert.deepEqual([observed.status, observed.baseBytes, observed.completion.cleanupStatus],
            ['authority-unavailable', false, 'pending']);
        }
      });
    }
  } finally { await browser.close(); }
  process.exitCode = failures ? 1 : 0;
}
main().catch(error => { console.error(error); process.exitCode = 1; });
