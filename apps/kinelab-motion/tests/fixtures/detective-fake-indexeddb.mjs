// The few parts of IndexedDB the detective's case store uses, for Node tests. Not a general fake.
// Data outlives open(), like a page reload. Writes commit together when the transaction ends, or not at all.
// The real browser database is covered by tests/test_detective_live_browser.py.
export function fakeIndexedDB({ blocked = false } = {}) {
  const databases = new Map();
  const error = name => Object.assign(new Error(name), { name });
  const settle = (request, work) => queueMicrotask(() => {
    try { request.result = work(); request.onsuccess?.({ target: request }); }
    catch (problem) { request.error = problem; request.onerror?.({ target: request }); }
  });

  function connection(stores) {
    return {
      close() {},
      createObjectStore(name, { keyPath }) {
        const store = { keyPath, rows: new Map(), indexes: new Map() };
        stores.set(name, store);
        return { createIndex(index, path) { store.indexes.set(index, path); } };
      },
      transaction(names, mode = 'readonly') {
        const drafts = new Map();
        const draft = name => drafts.get(name) ?? drafts.set(name, new Map(stores.get(name).rows)).get(name);
        const tx = { error: null, objectStore(name) {
          if (![names].flat().includes(name)) throw error('NotFoundError');
          const { keyPath, indexes } = stores.get(name), request = work => { const r = {}; settle(r, work); return r; };
          const change = work => { if (mode !== 'readwrite') throw error('ReadOnlyError'); return request(work); };
          return {
            put: value => { const row = structuredClone(value); return change(() => { draft(name).set(row[keyPath], row); return row[keyPath]; }); },
            delete: key => change(() => { draft(name).delete(key); }),
            get: key => request(() => structuredClone(draft(name).get(key))),
            getAll: () => request(() => structuredClone([...draft(name).values()])),
            getAllKeys: () => request(() => [...draft(name).keys()]),
            index: index => ({ getAllKeys: value => request(() => [...draft(name).values()].filter(row => row[indexes.get(index)] === value).map(row => row[keyPath])) }),
          };
        } };
        setTimeout(() => {   // after every request made in this turn and its callbacks
          if (mode === 'readwrite' && fake.failWrites) { tx.error = error('QuotaExceededError'); tx.onabort?.({ target: tx }); return; }
          for (const [name, rows] of drafts) stores.get(name).rows = rows;
          tx.oncomplete?.({ target: tx });
        }, 0);
        return tx;
      },
    };
  }

  const fake = {
    failWrites: false,
    open(name) {
      const request = {};
      queueMicrotask(() => {
        if (blocked) { request.error = error('SecurityError'); request.onerror?.({ target: request }); return; }
        const isNew = !databases.has(name);
        if (isNew) databases.set(name, new Map());
        request.result = connection(databases.get(name));
        if (isNew) request.onupgradeneeded?.({ target: request });
        request.onsuccess?.({ target: request });
      });
      return request;
    },
  };
  return fake;
}
