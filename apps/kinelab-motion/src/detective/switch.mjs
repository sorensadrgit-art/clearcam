// The only detective file that loads while the detective is off.
export const DETECTIVE_KEY = 'kinelab_detective_on';

/** ?detective=on and ?detective=off are remembered. ?detective=lab lasts for one visit. Works on a phone, where there is no console. */
export function detectiveEnabled(win = globalThis) {
  try {
    const ask = new URLSearchParams(win.location?.search ?? '').get('detective');
    if (ask === 'lab') return true;
    if (ask === 'on') win.localStorage.setItem(DETECTIVE_KEY, '1');
    if (ask === 'off') win.localStorage.removeItem(DETECTIVE_KEY);
    return win.localStorage.getItem(DETECTIVE_KEY) === '1';
  } catch {
    return false; // storage is blocked: stay off
  }
}
