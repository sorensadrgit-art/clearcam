import { decodeVisualPayload, validBaseId } from './anatomy-session-store.mjs';
import { validCaptureId } from './dev-stock-visual-base.mjs';

const NAME = 'kinelab_motion_stock_visual_replay_v1';
const VERSION = 1;
const STORE = 'sidecars';
const CAPACITY = 20; // Bound orphaned rows, too; never evict another recording's payload for space.
const status = value => ({ status: value });
const failure = error => error?.name === 'QuotaExceededError' ? 'quota' : 'unavailable';
const digest = value => typeof value === 'string' && value.length === 64 && /^[0-9a-f]{64}$/u.test(value);

function identity(row) {
  return !!row && validBaseId(row.baseId) && validCaptureId(row.captureId);
}

function validRow(row) {
  return identity(row) && Object.getPrototypeOf(row) === Object.prototype && Object.keys(row).length === 4 &&
    digest(row.baseDigest) && typeof row.framesJson === 'string';
}

function matches(row, expected) {
  return validRow(row) && row.baseId === expected.baseId && row.captureId === expected.captureId &&
    (expected.baseDigest === undefined || row.baseDigest === expected.baseDigest);
}

function allowed(access) {
  try { return !access?.signal?.aborted && (!access?.allow || access.allow() === true); }
  catch { return false; }
}

function connect(factory, create, access) {
  return new Promise(resolve => {
    let settled = false, absent = false;
    const finish = (value, db) => {
      if (settled) { db?.close(); return; }
      settled = true;
      access?.signal?.removeEventListener('abort', onAbort);
      resolve({ status: value, db });
    };
    const onAbort = () => finish('stale');
    try {
      if (!allowed(access)) return finish('stale');
      const request = factory.open(NAME, VERSION);
      request.onblocked = () => finish('unavailable');
      request.onerror = () => finish(absent ? 'missing' : failure(request.error));
      request.onupgradeneeded = event => {
        try {
          if (settled || !allowed(access) || !create || event.oldVersion !== 0) {
            absent = !create && event.oldVersion === 0;
            request.transaction.abort();
          } else request.result.createObjectStore(STORE, { keyPath: 'captureId' });
        } catch { try { request.transaction.abort(); } catch { /* Already inactive. */ } }
      };
      request.onsuccess = () => {
        const db = request.result;
        if (settled || !allowed(access)) { db.close(); finish('stale'); return; }
        db.onversionchange = () => db.close();
        finish('opened', db);
      };
      access?.signal?.addEventListener('abort', onAbort, { once: true });
      if (!allowed(access)) onAbort();
    } catch (error) { finish(failure(error)); }
  });
}

function transaction(db, mode, access, fn) {
  return new Promise(resolve => {
    let tx, outcome = status('unavailable'), failed = 'unavailable';
    const finish = value => {
      access?.signal?.removeEventListener('abort', onAbort);
      resolve(value);
    };
    const abort = cause => {
      failed = cause;
      try { tx.abort(); } catch { /* A native commit can already have won. */ }
    };
    const onAbort = () => abort('stale');
    function watch(request, next) {
      request.onsuccess = () => {
        if (!allowed(access)) return abort('stale');
        try { next(request.result); } catch (error) { abort(failure(error)); }
      };
      // Uncanceled request errors cause the native transaction to abort.
    }
    try {
      if (!allowed(access)) return finish(status('stale'));
      if (db.version !== VERSION || db.objectStoreNames.length !== 1 || !db.objectStoreNames.contains(STORE)) {
        return finish(outcome);
      }
      tx = mode === 'readwrite' ? db.transaction(STORE, mode, { durability: 'strict' }) : db.transaction(STORE, mode);
      tx.oncomplete = () => finish(outcome); // Request success is not commit.
      tx.onerror = event => { failed = failure(event.target.error); };
      tx.onabort = () => finish(status(allowed(access) ? (tx.error ? failure(tx.error) : failed) : 'stale'));
      access?.signal?.addEventListener('abort', onAbort, { once: true });
      const store = tx.objectStore(STORE);
      if (store.keyPath !== 'captureId' || store.autoIncrement || store.indexNames.length !== 0) return abort('unavailable');
      if (!allowed(access)) return abort('stale');
      fn(store, watch, value => { outcome = value; });
    } catch (error) {
      if (tx) abort(failure(error));
      else finish(status(failure(error)));
    }
  });
}

/** Separate stock visual-only DB. All mutations resolve on native transaction completion. */
export function createStockVisualDb(factory) {
  const available = () => typeof factory?.open === 'function';
  async function run(mode, create, access, fn) {
    if (!available()) return status('unavailable');
    const connection = await connect(factory, create, access);
    if (!connection.db) return status(connection.status);
    try { return await transaction(connection.db, mode, access, fn); }
    finally { connection.db.close(); }
  }

  return {
    available,
    add(row, access) {
      if (!validRow(row) || !decodeVisualPayload(row.framesJson)) return status('invalid');
      return run('readwrite', true, access, (store, watch, result) => watch(store.count(), count => {
        if (count >= CAPACITY) result(status('full'));
        else watch(store.add(row), () => result(status('saved')));
      }));
    },
    read(expected, access) {
      return run('readonly', false, access, (store, watch, result) => watch(store.get(expected.captureId), row => {
        if (row === undefined) result(status('missing'));
        else if (!matches(row, expected)) result(status('mismatch'));
        else {
          const frames = decodeVisualPayload(row.framesJson);
          result(frames ? { status: 'loaded', frames } : status('invalid'));
        }
      }));
    },
    remove(expected, access) {
      if (!identity(expected)) return status('invalid');
      return run('readwrite', false, access, (store, watch, result) => watch(store.get(expected.captureId), row => {
        if (row === undefined) result(status('missing'));
        else if (!matches(row, expected)) result(status('mismatch'));
        else watch(store.delete(expected.captureId), () => result(status('removed')));
      }));
    },
    list() {
      return run('readonly', false, undefined, (store, watch, result) => watch(store.getAll(undefined, CAPACITY + 1), rows => {
        if (rows.length > CAPACITY || !rows.every(validRow)) result(status('invalid'));
        else result({ status: 'loaded', rows: rows.map(({ captureId, baseId, baseDigest }) => ({ captureId, baseId, baseDigest })) });
      }));
    },
  };
}
