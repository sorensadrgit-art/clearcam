export function zoomRange(track) {
  try {
    const {min,max,step} = track.getCapabilities().zoom;
    const initial = track.getSettings().zoom;
    if (typeof track.applyConstraints !== 'function' || ![min,max,initial].every(Number.isFinite)
        || min <= 0 || max <= min || initial < min || initial > max) return null;
    return {min,max,initial,step:Number.isFinite(step) && step > 0 ? step : .1};
  } catch { return null; }
}

export function zoomRequest(track,zoom) {
  const {advanced=[],zoom:old,...basic} = track.getConstraints?.() ?? {};
  const retained = advanced.map(({zoom:prior,...other})=>other).filter(c=>Object.keys(c).length);
  return {...basic,advanced:[...retained,{zoom}]};
}

export function mountZoom(layer, changed, exposure) {
  const panel = document.getElementById('camera-zoom');
  const controls = [...panel.querySelectorAll('button')];
  const label = panel.querySelector('output');
  const hint = panel.querySelector('small');
  let session;
  function render(message) {
    const {range,value,auto,busy} = session;
    const min = range?.min ?? 1, max = range?.max ?? 3;
    layer.style.transform = range || value === 1 ? '' : 'scale('+value+')';
    label.textContent = (range ? 'Camera ' : 'Preview ') + Number(value.toFixed(2)) + '×';
    for (const button of controls) {
      const action = button.dataset.zoom;
      button.disabled = busy || (action === 'out' && !auto && value <= min) ||
        (action === 'in' && value >= max);
      if (action === 'auto') button.setAttribute('aria-pressed',String(auto));
    }
    hint.textContent = message || (auto ? 'Auto follows your movement. Choose Widest for tight spaces.' :
      value === min ? 'Full camera view. If you still do not fit, try the rear camera or turn the phone sideways.' :
      range ? 'Camera zoom changes the captured view.' : 'Preview only. Tracking uses the full camera image.');
  }
  async function adjust(action) {
    const s = session;
    if (!s || s.busy) return;
    const {track,range,value} = s;
    const min = range?.min ?? 1, max = range?.max ?? 3;
    const step = range?.step ?? .1;
    const delta = Math.max(step,Math.round(.25/step)*step);
    const requested = action === 'auto' ? range?.initial ?? 1 : action === 'wide' ? min :
      Math.min(max,Math.max(min,Number((value+(action==='out'?-delta:delta)).toFixed(5))));
    s.auto = action === 'auto';
    if (!range || requested === value) {
      s.value = requested;
      render();
      return;
    }
    s.busy = true;
    render('Adjusting camera…');
    let message;
    try {
      for (let i=0;exposure.busy && i<20;i++) await new Promise(resolve=>setTimeout(resolve,25));
      if (s !== session) return;
      if (exposure.busy) throw Error();
      await track.applyConstraints(zoomRequest(track,requested));
      if (s !== session) return;
      const actual = track.getSettings().zoom;
      if (!Number.isFinite(actual) || actual < min || actual > max) throw Error();
      s.value = actual;
      if (actual !== value) changed();
      else throw Error();
    } catch {
      s.auto = false;
      message = 'Camera zoom unavailable. Auto framing is off. Try switching cameras.';
    } finally {
      s.busy = false;
      if (s === session) render(message);
    }
  }
  controls.forEach(button=>button.addEventListener('click',()=>adjust(button.dataset.zoom)));
  return {
    get manual() { return session && (!session.auto || session.busy); },
    get busy() { return !!session?.busy; },
    restore() {
      if (session && !session.auto) render();
      else layer.style.transform = '';
    },
    start(track) {
      const range = zoomRange(track);
      session = {track,range,value:range?.initial ?? 1,auto:true,busy:false};
      panel.hidden = false;
      render();
    },
    stop() { session = null; panel.hidden = true; layer.style.transform = ''; }
  };
}
