/** Separate, lazy Face/Hand SDK compatibility boundary. Not wired into Motion. */
const REQUIRED_TASKS = ['FaceLandmarker', 'HandLandmarker'];

/**
 * Both dependencies are supplied by trusted application/bench code. This
 * module never imports a remote module or reads a URL from the page/settings.
 * It caches the SDK/fileset, not task instances. Task owners close their tasks.
 * Reset rejects pending loads, not fulfilled ones. Consumers own stale-render guards.
 */
export function createVisionRuntime({ loadModule, resolveFileset }) {
  if (typeof loadModule !== 'function' || typeof resolveFileset !== 'function') {
    throw new TypeError('Anatomy Vision requires explicit SDK and fileset loaders');
  }
  let current = null;

  function load() {
    if (current) return current.promise;
    let resolve, reject;
    const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
    const entry = { promise, reject };
    current = entry;
    // Publish first to keep the load lazy and single-flight, including on reentry.
    queueMicrotask(async () => {
      if (current !== entry) return;
      try {
        const module = await loadModule();
        if (current !== entry) return;
        for (const task of REQUIRED_TASKS) {
          if (typeof module?.[task]?.createFromOptions !== 'function') {
            throw new TypeError(`Pinned SDK does not expose ${task}.createFromOptions`);
          }
        }
        if (current !== entry) return;
        const fileset = await resolveFileset(module);
        if (current !== entry) return;
        if (!fileset || typeof fileset !== 'object' || Array.isArray(fileset)) {
          throw new TypeError('Pinned SDK did not resolve a vision fileset');
        }
        // Settle the public promise directly; no adoption microtask after the check.
        entry.reject = null;
        resolve(Object.freeze({ module, fileset }));
      } catch (error) {
        if (current !== entry) return;
        reject(error);
        current = null;
      }
    });
    return promise;
  }

  function reset() {
    const cancel = current?.reject;
    current = null;
    if (cancel) {
      const error = new Error('Anatomy Vision runtime load was reset');
      error.name = 'AbortError';
      cancel(error);
    }
  }

  return Object.freeze({ load, reset });
}
