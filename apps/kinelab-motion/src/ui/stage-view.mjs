/** What the camera area shows when there is no picture, and the page state the layout follows. Presentation only. */
const COPY = {
  idle: ['Set up your camera', 'Prop it up, step back, then press Start ROM session.'],
  starting: ['Starting your camera', 'Allow camera access if your browser asks.'],
  loading: ['Loading the movement tracker', 'The first start takes longest. Keep this page open.'],
  blocked: ['Camera access is blocked'],
  missing: ['No camera found', 'Connect a camera, then press Start ROM session.'],
  disconnected: ['Camera disconnected', 'Reconnect it, then press Start ROM session.'],
  unsupported: ['This page cannot use the camera'],
  failed: ['The camera did not start'],
};

/** Names the kind of camera error, so the camera area can say it in plain words. */
export const cameraErrorKind = name => name === 'NotAllowedError' || name === 'PermissionDeniedError' ? 'blocked'
  : name === 'NotFoundError' ? 'missing' : 'failed';

export class StageView {
  constructor(document) {
    this.root = document.documentElement;
    this.panel = document.querySelector('.capture-panel');
    this.empty = document.getElementById('stage-empty');
    this.title = document.getElementById('stage-title');
    this.caption = document.getElementById('stage-caption');
  }

  /** session: 'idle', 'starting' or 'live'. */
  setSession(session) {
    this.root.dataset.session = session;
    if (session !== 'live') this.show(session, session);
  }

  /** The tracker download is the longest wait, so it gets its own words. */
  loadStatus(status) {
    if (/^Downloading/.test(status)) this.show('starting', 'loading');
  }

  /** message is used when the kind has no advice of its own. */
  error(kind, message = '') { this.show('error', kind, COPY[kind][1] ?? message); }

  show(state, kind, caption = COPY[kind][1]) {
    this.empty.dataset.state = state;
    this.title.textContent = COPY[kind][0];
    this.caption.textContent = caption;
  }

  /** Brings the whole panel up, not only the picture, so Stop, Record and the recording light stay in view. */
  reveal(reducedMotion) {
    this.panel.scrollIntoView({ block: 'start', behavior: reducedMotion ? 'auto' : 'smooth' });
  }
}
