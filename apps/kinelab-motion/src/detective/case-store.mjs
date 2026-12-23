// The detective's own database. It never evicts, never falls back to memory, and never writes to KineLab's session list.
// Every failure carries one code from the plan's state table: storage_blocked, storage_full, import_broken.
export const DB_NAME = 'kinelab_detective';
export const DB_VERSION = 1;
export const EXPORT_FORMAT = 'kinelab-detective.cases/1';

export class StoreError extends Error {
  constructor(code, cause) { super(code, { cause }); this.name = 'StoreError'; this.code = code; }
}

const settled = request => new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
const finished = tx => new Promise((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onabort = tx.onerror = () => reject(tx.error); });
const hasId = row => typeof row?.id === 'string' && row.id !== '';

// Frame arrays travel as base64 so an export is one JSON file. Both ends are little-endian, as every browser KineLab runs on is.
const KINDS = [['$f64', Float64Array], ['$f32', Float32Array]];
function toBase64(array) {
  const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}
const pack = (key, value) => { for (const [tag, Kind] of KINDS) if (value instanceof Kind) return { [tag]: toBase64(value) }; return value; };
const unpack = (key, value) => {
  for (const [tag, Kind] of KINDS) if (typeof value?.[tag] === 'string') return new Kind(Uint8Array.from(atob(value[tag]), c => c.charCodeAt(0)).buffer);
  return value;
};

/** Works without the database, so an open case can still be exported when a save has failed. */
export function exportText({ cases, captures }) {
  return JSON.stringify({ format: EXPORT_FORMAT, cases, captures }, pack);
}

function parseImport(text) {
  let data;
  try { data = JSON.parse(String(text), unpack); } catch (problem) { throw new StoreError('import_broken', problem); }
  const unique = rows => new Set(rows.map(row => row.id)).size === rows.length;
  const sound = data?.format === EXPORT_FORMAT && Array.isArray(data.cases) && Array.isArray(data.captures)
    && data.cases.every(hasId) && data.captures.every(row => hasId(row) && typeof row.caseId === 'string')
    && unique(data.cases) && unique(data.captures);
  if (!sound) throw new StoreError('import_broken');
  return data;
}

export function openCaseStore(idb = globalThis.indexedDB) {
  return new Promise((resolve, reject) => {
    const blocked = cause => reject(new StoreError('storage_blocked', cause));
    let request;
    try { request = idb.open(DB_NAME, DB_VERSION); } catch (problem) { blocked(problem); return; }
    request.onupgradeneeded = () => {
      request.result.createObjectStore('cases', { keyPath: 'id' });
      request.result.createObjectStore('captures', { keyPath: 'id' }).createIndex('caseId', 'caseId');
    };
    request.onerror = request.onblocked = () => blocked(request.error);
    request.onsuccess = () => resolve(caseStore(request.result));
  });
}

function caseStore(db) {
  const read = (name, ask) => settled(ask(db.transaction(name, 'readonly').objectStore(name)));

  /** All of `change` is saved, or none of it. */
  async function write(change) {
    try {
      const tx = db.transaction(['cases', 'captures'], 'readwrite'), done = finished(tx);
      done.catch(() => {});   // if `change` throws, the failure below is the one reported
      change(tx.objectStore('cases'), tx.objectStore('captures'));
      await done;
    } catch (problem) { throw new StoreError('storage_full', problem); }
  }
  const save = pick => async row => {
    if (!hasId(row)) throw new TypeError('A case or capture needs an id before it can be saved');
    await write((cases, captures) => pick(cases, captures).put(row));
  };

  return {
    saveCase: save(cases => cases),
    saveCapture: save((cases, captures) => captures),
    getCase: id => read('cases', store => store.get(id)),
    getCapture: id => read('captures', store => store.get(id)),
    listCases: () => read('cases', store => store.getAll()),

    /** The caller asks the person to confirm first. Nothing else in this file deletes. */
    async deleteCase(id) {
      const captureIds = await read('captures', store => store.index('caseId').getAllKeys(id));
      await write((cases, captures) => { cases.delete(id); for (const captureId of captureIds) captures.delete(captureId); });
    },

    async exportAll() {
      return exportText({ cases: await read('cases', store => store.getAll()), captures: await read('captures', store => store.getAll()) });
    },

    /** Refuses a broken file whole. An id that already exists is kept beside the old one under a new id; the import never wins. */
    async importAll(text) {
      const data = parseImport(text);
      const haveCases = new Set(await read('cases', store => store.getAllKeys()));
      const haveCaptures = new Set(await read('captures', store => store.getAllKeys()));
      const newCase = new Map(), newCapture = new Map(), at = Date.now();
      for (const row of data.cases) if (haveCases.has(row.id)) newCase.set(row.id, crypto.randomUUID());
      for (const row of data.captures) if (haveCaptures.has(row.id) || newCase.has(row.caseId)) newCapture.set(row.id, crypto.randomUUID());
      const moved = id => newCapture.get(id) ?? id;
      const cases = data.cases.map(row => !newCase.has(row.id) && !newCapture.size ? row : {
        ...row, id: newCase.get(row.id) ?? row.id,
        captures: Object.fromEntries(Object.entries(row.captures ?? {}).map(([name, id]) => [name, moved(id)])),
        results: (row.results ?? []).map(result => (result.captureId ? { ...result, captureId: moved(result.captureId) } : result)),
        log: newCase.has(row.id) ? [...(row.log ?? []), { at, code: 'import_duplicate' }] : row.log ?? [],
      });
      const captures = data.captures.map(row => ({ ...row, id: moved(row.id), caseId: newCase.get(row.caseId) ?? row.caseId }));
      await write((caseRows, captureRows) => { for (const row of cases) caseRows.put(row); for (const row of captures) captureRows.put(row); });
      return { cases: cases.length, captures: captures.length, renamed: [...newCase.values()] };
    },
  };
}
