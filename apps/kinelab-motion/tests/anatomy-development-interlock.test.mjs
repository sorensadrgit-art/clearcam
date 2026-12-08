import assert from 'node:assert/strict';
import test from 'node:test';
import { createStudyInterlock } from '../src/anatomy/dev-study-interlock.mjs';

function rig(initialState, onStop) {
  let state = initialState;
  let stops = 0;
  let interlock;
  const setState = next => { state = next; };
  interlock = createStudyInterlock({
    cameraState: () => state,
    stopLive() {
      stops++;
      assert.equal(interlock.blocksCamera, true, 'lock camera before releasing a live stream');
      assert.equal(interlock.tryEnter(), null, 'reentrant Study activation is refused');
      if (onStop) onStop(setState);
      else setState('idle');
    },
  });
  return { interlock, setState, get stops() { return stops; } };
}

test('no ownership is granted while permission is pending or state is unknown', () => {
  for (const state of ['pending', 'lost-state', null, undefined, true]) {
    const x = rig(state);
    assert.equal(x.interlock.tryEnter(), null);
    assert.equal(x.interlock.blocksCamera, false);
    assert.equal(x.stops, 0);
  }
});

test('entering Study locks Start before releasing live capture and never restarts it', () => {
  const x = rig('live');
  const lease = x.interlock.tryEnter();
  assert.equal(x.stops, 1);
  assert.ok(lease);
  assert.equal(lease.ready(), true);
  assert.equal(x.interlock.blocksCamera, true);
  assert.equal(x.interlock.tryEnter(), null);
  assert.equal(lease.release(), true);
  assert.equal(x.interlock.blocksCamera, false);
  assert.equal(x.stops, 1);
});

test('idle camera enters without running the live teardown; an old lease cannot reopen or unlock', () => {
  const x = rig('idle');
  const first = x.interlock.tryEnter();
  first.release();
  const second = x.interlock.tryEnter();
  assert.equal(first.ready(), false);
  assert.equal(first.release(), false);
  assert.equal(x.interlock.blocksCamera, true);
  assert.equal(second.ready(), true);
  assert.equal(x.stops, 0);
  x.setState('live');
  assert.equal(second.ready(), false, 'recheck clearance after a lazy import');
  assert.equal(second.release(), true);
});

test('failed teardown or a track still live cannot grant Study ownership', () => {
  const x = rig('live', () => {});
  assert.equal(x.interlock.tryEnter(), null);
  assert.equal(x.stops, 1);
  assert.equal(x.interlock.blocksCamera, false);
  const fault = new Error('teardown');
  const y = rig('live', () => { throw fault; });
  assert.throws(() => y.interlock.tryEnter(), error => error === fault);
  assert.equal(y.interlock.blocksCamera, false);
});
