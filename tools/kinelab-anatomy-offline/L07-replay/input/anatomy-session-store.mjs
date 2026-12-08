import { decodeVisualFrame } from './visual-frame.mjs';

const MAX_ID_LENGTH = 64;
const MAX_FRAMES = 8;
const MAX_BYTES = 4096;

function ownData(object, key) {
  const descriptor = Object.getOwnPropertyDescriptor(object, key);
  return descriptor && Object.hasOwn(descriptor, 'value') ? descriptor : undefined;
}

function optedIn(request) {
  try {
    return request !== null && typeof request === 'object' &&
      ownData(request, 'consent')?.value === true &&
      ownData(request, 'manualRecording')?.value === true;
  } catch {
    return false;
  }
}

function validId(id) {
  return typeof id === 'string' && id.length > 0 && id.length <= MAX_ID_LENGTH &&
    !/[^a-z0-9-]/u.test(id) && !id.startsWith('-') && !id.endsWith('-');
}

function checkedFrames(source) {
  try {
    if (!Array.isArray(source)) return null;
    // Reject oversized input before enumerating keys or reading any frame.
    const length = ownData(source, 'length')?.value;
    if (!Number.isInteger(length) || length < 1 || length > MAX_FRAMES) return null;
    if (Object.getPrototypeOf(source) !== Array.prototype ||
        Reflect.ownKeys(source).length !== length + 1) return null;

    const frames = [];
    let previousTimeMs = -Infinity;
    for (let i = 0; i < length; i++) {
      const slot = ownData(source, i);
      if (!slot?.enumerable) return null;
      const frame = decodeVisualFrame(slot.value);
      if (!frame || frame.timeMs <= previousTimeMs) return null;
      frames.push(frame);
      previousTimeMs = frame.timeMs;
    }
    // The pinned v1 codec produces detached, frozen frames with ASCII JSON.
    return JSON.stringify(frames).length <= MAX_BYTES ? Object.freeze(frames) : null;
  } catch {
    return null;
  }
}

/** A sidecar-only store. The injected adapter owns atomic keyed put/get/delete. */
export function createAnatomySessionStore({ db }) {
  async function save(request) {
    if (!optedIn(request)) return 'skipped';

    let sessionId, frames;
    try {
      sessionId = ownData(request, 'sessionId')?.value;
      if (!validId(sessionId)) return 'invalid';
      frames = checkedFrames(ownData(request, 'frames')?.value);
    } catch {
      return 'invalid';
    }
    if (!frames) return 'invalid';

    try {
      await db.put(sessionId, frames);
      return 'saved';
    } catch {
      return 'unavailable';
    }
  }

  async function load(sessionId) {
    if (!validId(sessionId)) return { status: 'invalid', frames: null };

    let stored;
    try {
      stored = await db.get(sessionId);
    } catch {
      return { status: 'unavailable', frames: null };
    }
    if (stored === undefined) return { status: 'missing', frames: null };
    const frames = checkedFrames(stored);
    return { status: frames ? 'loaded' : 'invalid', frames };
  }

  async function remove(sessionId) {
    if (!validId(sessionId)) return 'invalid';
    try {
      await db.delete(sessionId);
      return 'removed';
    } catch {
      return 'unavailable';
    }
  }

  return { save, load, remove };
}
