// Negative test control, not historical app code: direct pinned store calls,
// with a caller-side save queue that captures opt-in only at admission.
export function createReplayCoordinator({ store }) {
  return {
    begin(sessionId, { consent, manualRecording } = {}) {
      let allowed = consent === true && manualRecording === true;
      let tail = Promise.resolve();
      return { status: 'ready', recording: {
        save(readFrames) {
          if (!allowed) return Promise.resolve('skipped');
          const save = tail.then(async () => store.save({
            sessionId, consent: true, manualRecording: true, frames: await readFrames(),
          }));
          tail = save.catch(() => {});
          return save;
        },
        revoke() { allowed = false; return 'revoked'; },
        remove() { return store.remove(sessionId); },
      } };
    },
  };
}
