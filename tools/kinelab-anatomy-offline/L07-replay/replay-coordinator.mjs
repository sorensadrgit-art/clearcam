function optedIn(options) {
  try {
    if (!options || typeof options !== 'object') return false;
    const flag = (key) => {
      const d = Object.getOwnPropertyDescriptor(options, key);
      return d && Object.hasOwn(d, 'value') && d.value === true;
    };
    return flag('consent') && flag('manualRecording');
  } catch {
    return false;
  }
}

// Match the pinned store's key rule before ever invoking a frame producer.
function validId(id) {
  return typeof id === 'string' && id.length > 0 && id.length <= 64 &&
    !/[^a-z0-9-]/u.test(id) && !id.startsWith('-') && !id.endsWith('-');
}

/**
 * Single-owner write lane for the pinned sidecar store. Route all mutations
 * through one instance; the adapter must settle writes at commit or abort.
 * begin() selects a generation; it does not read, record, or delete anything.
 * save() takes a lazy sync/async producer of encoded frames, not an eager array.
 */
export function createReplayCoordinator({ store }) {
  let active;

  function begin(sessionId, options) {
    if (!validId(sessionId)) return { status: 'invalid' };
    let allowed = optedIn(options);
    if (active?.running) return { status: 'busy' };
    const generation = { running: false };
    active = generation;
    let queued = null;
    let removal = null;

    function closeSaveGate() {
      allowed = false;
      const dropped = queued;
      queued = null;
      dropped?.resolve('skipped');
    }

    async function persist(readFrames) {
      if (!allowed) return 'skipped';
      let frames;
      try { frames = await readFrames(); }
      catch { return allowed ? 'invalid' : 'skipped'; }
      if (!allowed) return 'skipped'; // Revocation/removal may occur during the producer.
      try {
        return await store.save({ sessionId, consent: true, manualRecording: true, frames });
      } catch {
        return 'unavailable';
      }
    }

    async function drain() {
      if (generation.running) return;
      generation.running = true;
      try {
        while (queued || removal) {
          if (removal) {
            // An admitted put has settled by here, even if it committed late.
            let status;
            try { status = await store.remove(sessionId); }
            catch { status = 'unavailable'; }
            const done = removal;
            removal = null;
            done.resolve(status);
          } else {
            const job = queued;
            queued = null;
            job.resolve(await persist(job.readFrames));
          }
        }
      } finally {
        generation.running = false;
      }
    }

    const recording = {
      save(readFrames) {
        if (generation !== active) return Promise.resolve('stale');
        if (!allowed) return Promise.resolve('skipped');
        if (typeof readFrames !== 'function') return Promise.resolve('invalid');
        if (queued) return Promise.resolve('busy');
        return new Promise(resolve => {
          queued = { readFrames, resolve };
          void drain();
        });
      },
      revoke() {
        if (generation !== active) return 'stale';
        closeSaveGate(); // A put already in the adapter may still commit; do not erase it here.
        return 'revoked';
      },
      remove() {
        if (generation !== active) return Promise.resolve('stale');
        closeSaveGate();
        if (removal) return removal.promise;
        let resolve;
        const promise = new Promise(done => { resolve = done; });
        removal = { promise, resolve };
        void drain();
        return promise;
      },
    };
    return { status: 'ready', recording };
  }
  return { begin };
}
