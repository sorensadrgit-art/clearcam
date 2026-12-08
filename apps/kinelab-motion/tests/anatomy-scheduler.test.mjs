import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as turn } from 'node:timers/promises';
import { createObservation } from '../src/anatomy/observation.mjs';
import { createScheduler } from '../src/anatomy/inference-scheduler.mjs';

const FACE = { face: true };
const BOTH = { face: true, hand: true };

function snapshot(source, frameId, timeMs, sessionToken = 7, quality = 'good') {
  const observation = createObservation({ source, frameId, timeMs, sessionToken, quality,
    width: 640, height: 480, landmarks: { image: [{ x: 0.5, y: 0.5, z: 0 }] } });
  assert.ok(observation);
  return observation;
}

function input(frameId, timeMs, sessionToken, quality) {
  return { body: snapshot('body', frameId, timeMs, sessionToken, quality), frame: { frameId } };
}

function matching(source, body) {
  return snapshot(source, body.frameId, body.timeMs, body.sessionToken);
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function harness({ start = 0, run = () => null, disposeFrame, onObservation, onError } = {}) {
  let now = start;
  const calls = [];
  const closed = [];
  const published = [];
  const errors = [];
  const scheduler = createScheduler({
    clock: () => now,
    run(source, packet) {
      const { body, frame } = packet;
      calls.push({ source, body, frame, now });
      return run(source, packet);
    },
    disposeFrame(frame) { closed.push(frame); return disposeFrame?.(frame); },
    onObservation(value) { published.push(value); return onObservation?.(value); },
    onError(error) { errors.push(error); return onError?.(error); },
  });
  return { scheduler, calls, closed, published, errors, at: value => { now = value; } };
}

function admit(scheduler, packet) {
  assert.equal(scheduler.offer(packet), true, 'a current body and distinct frame should be admitted');
}

test('admission requires a bound camera and own literal demand; core loss still counts as body-first', async () => {
  const { scheduler, calls, closed, published } = harness({ run: (source, { body }) => matching(source, body) });
  const rejected = [input(1, 0), input(1, 0), input(1, 0), input(1, 0)];
  scheduler.tick(FACE);
  assert.equal(scheduler.offer(rejected[0]), false);
  scheduler.reset('7');
  scheduler.tick(FACE);
  assert.equal(scheduler.offer(rejected[1]), false);
  scheduler.reset(7);
  assert.equal(scheduler.offer(rejected[2]), false);
  scheduler.tick(Object.assign(Object.create(FACE), { hand: 1, body: true }));
  assert.equal(scheduler.offer(rejected[3]), false);
  assert.deepEqual(closed, rejected.map(({ frame }) => frame));

  const flags = { face: true, hand: 'true', body: true };
  scheduler.tick(flags);
  const lostBody = input(1, 0, 7, 'lost');
  admit(scheduler, lostBody);
  await turn();
  assert.deepEqual(calls, [], 'offer cannot invoke inference');
  scheduler.tick(flags);
  assert.deepEqual(calls, [], 'tick must return before inference begins');
  await turn();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].source, 'face');
  assert.equal(calls[0].body, lostBody.body);
  assert.equal(calls[0].frame, lostBody.frame);
  assert.equal(published[0].quality, 'good');
  assert.equal(closed.at(-1), lostBody.frame);
});

test('adapter receives the frozen packet with original body and a mutable frame', async () => {
  let received;
  const { scheduler, closed } = harness({
    run(_source, packet) { received = packet; return null; },
    disposeFrame(frame) { frame.closed = true; },
  });
  scheduler.reset(7);
  scheduler.tick(FACE);
  const offered = input(1, 0);
  admit(scheduler, offered);
  scheduler.tick(FACE);
  await turn();

  assert.ok(received);
  assert.equal(Object.isFrozen(received), true);
  assert.equal(received.body, offered.body);
  assert.equal(received.frame, offered.frame);
  assert.equal(closed.length, 1);
  assert.equal(closed[0], offered.frame);
  assert.equal(offered.frame.closed, true);
});

test('100 offers during one deferred run keep only the newest pending resource', async () => {
  const gate = deferred();
  const { scheduler, at, calls, closed, published } = harness({
    run: (source, { body }) => body.frameId === 1 ? gate.promise : matching(source, body),
  });
  scheduler.reset(7);
  scheduler.tick(FACE);
  const first = input(1, 0);
  admit(scheduler, first);
  scheduler.tick(FACE);
  await turn();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].frame, first.frame);

  const offered = Array.from({ length: 100 }, (_, i) => input(i + 2, i + 1));
  for (const [i, packet] of offered.entries()) {
    at(packet.body.timeMs);
    admit(scheduler, packet);
    scheduler.tick(FACE);
    assert.equal(closed.length, i, 'each superseded pending frame closes immediately');
  }
  const latest = offered.at(-1);
  assert.equal(scheduler.offer(first), false);
  assert.equal(scheduler.offer({ body: snapshot('body', 102, 100), frame: latest.frame }), false);
  await turn();
  assert.equal(calls.length, 1);
  assert.deepEqual(closed, offered.slice(0, -1).map(({ frame }) => frame));
  const firstResult = matching('face', first.body);
  gate.resolve(firstResult);
  await turn();
  assert.equal(published.length, 1);
  assert.equal(published[0], firstResult);
  assert.equal(closed.at(-1), first.frame);
  assert.equal(calls.length, 1, 'settlement must not pump the pending slot');

  scheduler.tick(FACE);
  await turn();
  assert.deepEqual(calls.map(call => [call.source, call.body.frameId]), [['face', 1], ['face', 101]]);
  assert.equal(calls[1].frame, latest.frame);
  assert.equal(scheduler.offer(latest), false);
  scheduler.dispose();
  assert.equal(closed.at(-1), latest.frame);
  assert.equal(closed.length, 101);
  assert.equal(new Set(closed).size, 101);
});

test('face and hand cadence is independent, inclusive at 100 ms, and measured at the actual start', async () => {
  const { scheduler, at, calls, closed } = harness();
  scheduler.reset(7);
  scheduler.tick(FACE);
  admit(scheduler, input(1, 0));
  scheduler.tick(FACE);
  at(40);
  await turn();
  at(60);
  scheduler.tick(BOTH);
  admit(scheduler, input(2, 60));
  scheduler.tick(BOTH);
  await turn();

  at(139);
  admit(scheduler, input(3, 139));
  scheduler.tick(BOTH);
  await turn();
  assert.equal(closed.length, 2, 'a fresh non-due frame stays pending');
  at(140);
  scheduler.tick(BOTH);
  await turn();
  at(159);
  admit(scheduler, input(4, 159));
  scheduler.tick(BOTH);
  await turn();
  assert.equal(closed.length, 3);
  at(160);
  scheduler.tick(BOTH);
  await turn();
  assert.deepEqual(calls.map(call => [call.source, call.body.frameId, call.now]), [
    ['face', 1, 40], ['hand', 2, 60], ['face', 3, 140], ['hand', 4, 160],
  ]);
});

test('an expired queued frame cannot start, but the T05 250 ms boundary is current', async () => {
  const { scheduler, at, calls, closed } = harness();
  scheduler.reset(7);
  scheduler.tick(FACE);
  const old = input(1, 0);
  admit(scheduler, old);
  scheduler.tick(FACE);
  at(251);
  await turn();
  assert.deepEqual(calls, []);
  assert.deepEqual(closed, [old.frame]);

  at(300);
  const atBoundary = input(2, 50);
  admit(scheduler, atBoundary);
  scheduler.tick(FACE);
  await turn();
  assert.deepEqual(calls.map(call => call.body.frameId), [2]);
  assert.deepEqual(closed, [old.frame, atBoundary.frame]);
});

test('a tick serializes both due sources over the same frame before releasing it', async () => {
  const gate = deferred();
  const { scheduler, at, calls, closed, published } = harness({
    run: (source, { body }) => source === 'face' ? gate.promise : matching(source, body),
  });
  scheduler.reset(7);
  scheduler.tick(BOTH);
  const first = input(1, 0);
  admit(scheduler, first);
  scheduler.tick(BOTH);
  await turn();
  assert.deepEqual(calls.map(({ source }) => source), ['face']);
  at(125);
  const queued = input(2, 125);
  admit(scheduler, queued);
  scheduler.tick(BOTH);
  await turn();
  assert.equal(calls.length, 1);
  assert.deepEqual(closed, []);
  gate.resolve(matching('face', first.body));
  await turn();
  assert.deepEqual(calls.map(({ source }) => source), ['face', 'hand']);
  assert.equal(calls[1].body, first.body);
  assert.equal(calls[1].frame, first.frame);
  assert.deepEqual(published.map(value => value.source), ['face', 'hand']);
  assert.deepEqual(closed, [first.frame]);
  scheduler.dispose();
  assert.deepEqual(closed, [first.frame, queued.frame]);
});

test('a frame pending for hand cannot start face after a hide and re-show', async () => {
  const { scheduler, at, calls, closed } = harness();
  scheduler.reset(7);
  scheduler.tick(BOTH);
  const first = input(1, 0);
  admit(scheduler, first);
  scheduler.tick({ hand: true });
  scheduler.tick(BOTH);
  assert.deepEqual(closed, []);
  await turn();
  assert.deepEqual(calls.map(({ source }) => source), ['hand']);
  at(100);
  admit(scheduler, input(2, 100));
  scheduler.tick(BOTH);
  await turn();
  assert.deepEqual(calls.map(call => [call.source, call.body.frameId]), [['hand', 1], ['face', 2], ['hand', 2]]);
});

test('hide and re-show invalidate an active result and an unstarted sibling; hiding does not reset cadence', async () => {
  const gate = deferred();
  const { scheduler, at, calls, closed, published } = harness({
    run: (source, { body }) => body.frameId === 1 ? gate.promise : matching(source, body),
  });
  scheduler.reset(7);
  scheduler.tick(BOTH);
  const first = input(1, 0);
  admit(scheduler, first);
  scheduler.tick(BOTH);
  await turn();
  scheduler.tick();
  scheduler.tick(BOTH);
  at(80);
  const next = input(2, 80);
  admit(scheduler, next);
  scheduler.tick(BOTH);
  assert.deepEqual(closed, []);
  gate.resolve(matching('face', first.body));
  await turn();
  assert.deepEqual(published, []);
  assert.deepEqual(calls.map(({ source }) => source), ['face']);
  assert.deepEqual(closed, [first.frame]);

  scheduler.tick(BOTH);
  await turn();
  assert.deepEqual(calls.map(call => [call.source, call.body.frameId]), [['face', 1], ['hand', 2]]);
  at(100);
  admit(scheduler, input(3, 100));
  scheduler.tick(BOTH);
  await turn();
  assert.deepEqual(calls.map(call => [call.source, call.body.frameId]), [['face', 1], ['hand', 2], ['face', 3]]);
  assert.deepEqual(published.map(value => value.frameId), [2, 3]);
});

test('disable closes unstarted input immediately; a new tick takes the latest eligible frame', async () => {
  const { scheduler, at, calls, closed } = harness();
  scheduler.reset(7);
  scheduler.tick(FACE);
  const old = input(1, 0);
  admit(scheduler, old);
  scheduler.tick(FACE);
  scheduler.tick();
  assert.deepEqual(closed, [old.frame]);
  scheduler.tick(FACE);
  at(1);
  const next = input(2, 1);
  admit(scheduler, next);
  await turn();
  assert.deepEqual(calls, [], 'a request from an old activation must not survive disable');

  scheduler.tick(FACE);
  at(2);
  const latest = input(3, 2);
  admit(scheduler, latest);
  assert.deepEqual(closed, [old.frame, next.frame]);
  await turn();
  assert.deepEqual(calls.map(({ body }) => body.frameId), [3]);
  assert.equal(closed.at(-1), latest.frame);
});

test('admission rejects malformed, wrong-camera, stale, future and non-advancing input exactly once', async () => {
  const { scheduler, at, closed, calls } = harness({ start: 500 });
  scheduler.reset(7);
  scheduler.tick(FACE);
  assert.equal(scheduler.offer(null), false);
  assert.equal(scheduler.offer({ body: snapshot('body', 1, 450), frame: null }), false);
  assert.equal(scheduler.offer({ body: snapshot('body', 1, 450), frame: 1 }), false);
  const future = input(4, 501);
  const bad = [
    { body: null, frame: {} },
    { body: { ...snapshot('body', 1, 450) }, frame: {} },
    { body: snapshot('face', 1, 450), frame: {} },
    input(2, 450, 8), input(3, 249), future,
  ];
  for (const packet of bad) assert.equal(scheduler.offer(packet), false);
  assert.deepEqual(closed, bad.map(({ frame }) => frame));
  at(501);
  assert.equal(scheduler.offer(future), false, 'a rejected object must not be taken later');

  const first = input(10, 450);
  admit(scheduler, first);
  const outOfOrder = [input(10, 451), input(11, 450), input(9, 499), input(11, 449)];
  for (const packet of outOfOrder) assert.equal(scheduler.offer(packet), false);
  const latest = input(11, 451);
  admit(scheduler, latest);
  assert.deepEqual(closed, [...bad, ...outOfOrder, first].map(({ frame }) => frame));
  scheduler.tick(FACE);
  await turn();
  assert.deepEqual(calls.map(({ body }) => body.frameId), [11]);
  assert.equal(closed.at(-1), latest.frame);
});

test('only matching branded results publish; a genuine loss marker is not filtered out', async () => {
  const raw = { get source() { throw new Error('raw output was inspected'); } };
  let loss;
  const responses = [
    () => null,
    () => raw,
    body => ({ ...matching('face', body) }),
    body => matching('hand', body),
    body => snapshot('face', body.frameId, body.timeMs, 8),
    body => snapshot('face', body.frameId + 1, body.timeMs),
    body => snapshot('face', body.frameId, body.timeMs + 1),
    body => (loss = snapshot('face', body.frameId, body.timeMs, 7, 'lost')),
  ];
  const { scheduler, at, calls, closed, published, errors } = harness({
    run: (_source, { body }) => responses[body.frameId - 1](body),
  });
  scheduler.reset(7);
  scheduler.tick(FACE);
  for (let id = 1; id <= responses.length; id++) {
    const now = id * 100;
    at(now);
    admit(scheduler, input(id, now - 20));
    scheduler.tick(FACE);
    await turn();
  }
  assert.equal(calls.length, responses.length);
  assert.equal(closed.length, responses.length);
  assert.deepEqual(errors, []);
  assert.equal(published.length, 1);
  assert.equal(published[0], loss);
});

test('a result that aged out while awaiting cannot publish or start the sibling call', async () => {
  const gate = deferred();
  const { scheduler, at, calls, closed, published } = harness({ run: () => gate.promise });
  scheduler.reset(7);
  scheduler.tick(BOTH);
  const first = input(1, 0);
  admit(scheduler, first);
  scheduler.tick(BOTH);
  await turn();
  at(251);
  gate.resolve(matching('face', first.body));
  await turn();
  assert.deepEqual(calls.map(({ source }) => source), ['face']);
  assert.deepEqual(published, []);
  assert.deepEqual(closed, [first.frame]);
});

test('same-token reset clears demand and queued work but preserves both ordering and cadence', async () => {
  const gate = deferred();
  const { scheduler, at, calls, closed, published } = harness({
    run: (source, { body }) => body.frameId === 1 ? gate.promise : matching(source, body),
  });
  scheduler.reset(7);
  scheduler.tick(FACE);
  const first = input(1, 0);
  admit(scheduler, first);
  scheduler.tick(FACE);
  await turn();
  at(10);
  const queued = input(2, 10);
  admit(scheduler, queued);
  scheduler.reset(7);
  assert.deepEqual(closed, [queued.frame]);
  at(15);
  const inactive = input(4, 15);
  assert.equal(scheduler.offer(inactive), false);
  scheduler.tick(FACE);
  const replayId = input(2, 11);
  const replayTime = input(3, 10);
  assert.equal(scheduler.offer(replayId), false);
  assert.equal(scheduler.offer(replayTime), false);
  const next = input(3, 11);
  admit(scheduler, next);
  scheduler.tick(FACE);
  await turn();
  assert.equal(calls.length, 1);
  assert.deepEqual(closed, [queued, inactive, replayId, replayTime].map(({ frame }) => frame));

  gate.resolve(matching('face', first.body));
  await turn();
  assert.deepEqual(published, []);
  assert.equal(closed.at(-1), first.frame);
  at(99);
  scheduler.tick(FACE);
  await turn();
  assert.equal(calls.length, 1);
  at(100);
  scheduler.tick(FACE);
  await turn();
  assert.deepEqual(calls.map(call => [call.body.frameId, call.now]), [[1, 0], [3, 100]]);
  assert.deepEqual(published.map(value => value.frameId), [3]);
  assert.equal(closed.at(-1), next.frame);
});

test('a newer camera restarts order and cadence without overlapping; lower and malformed resets are ignored', async () => {
  const gate = deferred();
  const { scheduler, at, calls, closed, published } = harness({ start: 1000,
    run: (source, { body }) => body.sessionToken === 7 ? gate.promise : matching(source, body),
  });
  scheduler.reset(7);
  scheduler.tick(FACE);
  const old = input(20, 1000);
  admit(scheduler, old);
  scheduler.tick(FACE);
  await turn();
  at(1010);
  scheduler.reset(8);
  scheduler.tick(FACE);
  const next = input(0, 990, 8);
  admit(scheduler, next);
  for (const token of [7, -1, NaN, '8', Number.MAX_SAFE_INTEGER + 1]) scheduler.reset(token);
  scheduler.tick(FACE);
  await turn();
  assert.equal(calls.length, 1);
  assert.deepEqual(closed, []);
  gate.resolve(matching('face', old.body));
  await turn();
  assert.deepEqual(published, []);
  assert.deepEqual(closed, [old.frame]);
  assert.equal(calls.length, 1);
  scheduler.tick(FACE);
  await turn();
  assert.deepEqual(calls.map(call => [call.body.sessionToken, call.now]), [[7, 1000], [8, 1010]]);
  assert.deepEqual(published.map(value => value.sessionToken), [8]);
  assert.deepEqual(closed, [old.frame, next.frame]);
});

test('dispose is permanent, releases pending immediately, and leaves a deferred frame live until settlement', async () => {
  const gate = deferred();
  const { scheduler, at, calls, closed, published } = harness({ run: () => gate.promise });
  scheduler.reset(7);
  scheduler.tick(BOTH);
  const first = input(1, 0);
  admit(scheduler, first);
  scheduler.tick(BOTH);
  await turn();
  at(100);
  const pending = input(2, 100);
  admit(scheduler, pending);
  scheduler.dispose();
  scheduler.dispose();
  assert.deepEqual(closed, [pending.frame]);
  scheduler.reset(9);
  scheduler.tick(BOTH);
  const later = input(1, 100, 9);
  assert.equal(scheduler.offer(later), false);
  assert.equal(scheduler.offer(first), false);
  assert.deepEqual(closed, [pending.frame, later.frame]);
  gate.resolve(matching('face', first.body));
  await turn();
  scheduler.tick(BOTH);
  assert.deepEqual(calls.map(({ source }) => source), ['face']);
  assert.deepEqual(published, []);
  assert.deepEqual(closed, [pending.frame, later.frame, first.frame]);
});

test('sync and rejected detector, disposer, and publication failures are isolated under strict rejection handling', async () => {
  const syncRun = new Error('sync detector');
  const asyncRun = new Error('async detector');
  const syncDispose = new Error('sync disposer');
  const asyncDispose = new Error('async disposer');
  const syncPublish = new Error('sync publication');
  const asyncPublish = new Error('async publication');
  const { scheduler, at, calls, closed, errors } = harness({
    run(source, { body }) {
      if (body.frameId === 2) return matching(source, body);
      if (source === 'face') throw syncRun;
      return Promise.reject(asyncRun);
    },
    disposeFrame(frame) {
      if (frame.frameId === 1) throw syncDispose;
      return Promise.reject(asyncDispose);
    },
    onObservation(value) {
      if (value.source === 'face') throw syncPublish;
      return Promise.reject(asyncPublish);
    },
    onError(error) {
      if (error === syncRun) throw new Error('sync diagnostic');
      return Promise.reject(new Error('async diagnostic'));
    },
  });
  scheduler.reset(7);
  scheduler.tick(BOTH);
  const one = input(1, 0);
  admit(scheduler, one);
  scheduler.tick(BOTH);
  await turn();
  at(100);
  const two = input(2, 100);
  admit(scheduler, two);
  scheduler.tick(BOTH);
  await turn();
  assert.deepEqual(calls.map(({ source }) => source), ['face', 'hand', 'face', 'hand']);
  assert.deepEqual(closed, [one.frame, two.frame]);
  assert.equal(errors.length, 6);
  assert.deepEqual(new Set(errors), new Set([syncRun, asyncRun, syncDispose, asyncDispose, syncPublish, asyncPublish]));
});

test('hook promise with a shadowed catch reports the original rejection', async () => {
  const marker = new Error('shadowed publication rejection');
  const { scheduler, closed, errors } = harness({
    run: (source, { body }) => matching(source, body),
    onObservation() {
      return Object.defineProperty(Promise.reject(marker), 'catch', { value: undefined });
    },
  });
  scheduler.reset(7);
  scheduler.tick(FACE);
  const packet = input(1, 0);
  admit(scheduler, packet);
  scheduler.tick(FACE);
  await turn();
  scheduler.dispose();

  assert.equal(errors.length, 1);
  assert.equal(errors[0], marker);
  assert.equal(closed.length, 1);
  assert.equal(closed[0], packet.frame);
});

test('a publication callback can disable a sibling synchronously and diagnostic promises do not hold the lane', async () => {
  const hanging = deferred();
  const { scheduler, at, calls, closed, errors } = harness({
    run: (source, { body }) => matching(source, body),
    disposeFrame: frame => frame.frameId === 1 ? hanging.promise : Promise.reject(new Error('close')),
    onObservation(value) {
      if (value.frameId === 1) scheduler.tick(FACE);
      return hanging.promise;
    },
    onError: () => hanging.promise,
  });
  scheduler.reset(7);
  scheduler.tick(BOTH);
  admit(scheduler, input(1, 0));
  scheduler.tick(BOTH);
  await turn();
  assert.deepEqual(calls.map(({ source }) => source), ['face']);
  assert.equal(closed.length, 1);

  scheduler.tick(BOTH);
  for (const [id, now] of [[2, 100], [3, 200]]) {
    at(now);
    admit(scheduler, input(id, now));
    scheduler.tick(BOTH);
    await turn();
  }
  assert.deepEqual(calls.map(({ source }) => source), ['face', 'face', 'hand', 'face', 'hand']);
  assert.equal(closed.length, 3);
  assert.equal(errors.length, 2);
});

test('a busy tick expires only the pending frame and requires another tick after settlement', async () => {
  const gate = deferred();
  const { scheduler, at, calls, closed, published } = harness({
    run: (source, { body }) => body.frameId === 1 ? gate.promise : matching(source, body),
  });
  scheduler.reset(7);
  scheduler.tick(FACE);
  const borrowed = input(1, 0);
  admit(scheduler, borrowed);
  scheduler.tick(FACE);
  await turn();
  assert.deepEqual(calls.map(({ frame }) => frame), [borrowed.frame]);

  at(15);
  const expiring = input(2, 15);
  admit(scheduler, expiring);
  at(265);
  scheduler.tick(FACE);
  assert.deepEqual(closed, [], 'the pending frame is still current at the freshness boundary');
  at(266);
  scheduler.tick(FACE);
  assert.deepEqual(closed, [expiring.frame], 'a busy tick immediately closes the expired pending frame only');

  const fresh = input(3, 266);
  admit(scheduler, fresh);
  scheduler.tick(FACE);
  await turn();
  assert.equal(calls.length, 1);
  gate.resolve(matching('face', borrowed.body));
  await turn();
  assert.equal(calls.length, 1, 'settlement does not start queued work');
  assert.deepEqual(closed, [expiring.frame, borrowed.frame]);
  assert.deepEqual(published, []);
  scheduler.tick(FACE);
  await turn();
  assert.deepEqual(calls.map(({ frame }) => frame), [borrowed.frame, fresh.frame]);
  assert.deepEqual(closed, [expiring.frame, borrowed.frame, fresh.frame]);
  assert.deepEqual(published.map(value => value.frameId), [3]);
});

for (const [trigger, invalidate] of [
  ['new-camera reset', scheduler => { scheduler.reset(8); scheduler.tick(FACE); }],
  ['same-token reset', scheduler => { scheduler.reset(7); scheduler.tick(FACE); }],
  ['hide and re-show', scheduler => { scheduler.tick(); scheduler.tick(FACE); }],
  ['disposal', scheduler => scheduler.dispose()],
]) {
  test(`a detector rejection after ${trigger} is silenced but cleanup errors still report`, async () => {
    const running = deferred();
    const cleanupError = new Error('failed to dispose borrowed frame');
    const { scheduler, calls, closed, errors } = harness({
      run: () => running.promise,
      disposeFrame: () => Promise.reject(cleanupError),
    });
    scheduler.reset(7);
    scheduler.tick(FACE);
    const borrowed = input(1, 0);
    admit(scheduler, borrowed);
    scheduler.tick(FACE);
    await turn();
    assert.deepEqual(calls.map(({ frame }) => frame), [borrowed.frame]);

    invalidate(scheduler);
    assert.deepEqual(closed, []);
    running.reject(new Error('invalidated detector failure'));
    await turn();
    assert.deepEqual(closed, [borrowed.frame]);
    assert.deepEqual(errors.map(error => error.message), [cleanupError.message]);
  });
}

test('a publication rejection is scoped to its own activation, not the other source', async () => {
  const face = deferred();
  const hand = deferred();
  const handError = new Error('current hand publication failure');
  const { scheduler, closed, published, errors } = harness({
    run: (source, { body }) => matching(source, body),
    onObservation: value => value.source === 'face' ? face.promise : hand.promise,
  });
  scheduler.reset(7);
  scheduler.tick(BOTH);
  const packet = input(1, 0);
  admit(scheduler, packet);
  scheduler.tick(BOTH);
  await turn();
  assert.deepEqual(published.map(({ source }) => source), ['face', 'hand']);
  assert.deepEqual(closed, [packet.frame], 'unsettled publication hooks do not keep a frame borrowed');

  scheduler.tick({ hand: true });
  scheduler.tick(BOTH);
  face.reject(new Error('invalidated face publication failure'));
  hand.reject(handError);
  await turn();
  assert.deepEqual(errors.map(error => error.message), [handError.message]);
});

test('a publication hook that resets the phase before throwing cannot report into the new phase', async () => {
  const cleanupError = new Error('failed to dispose frame after reset');
  const { scheduler, closed, errors } = harness({
    run: (source, { body }) => matching(source, body),
    onObservation() {
      scheduler.reset(7);
      scheduler.tick(FACE);
      throw new Error('publication failure after same-token reset');
    },
    disposeFrame() { throw cleanupError; },
  });
  scheduler.reset(7);
  scheduler.tick(FACE);
  const packet = input(1, 0);
  admit(scheduler, packet);
  scheduler.tick(FACE);
  await turn();
  assert.deepEqual(closed, [packet.frame]);
  assert.deepEqual(errors.map(error => error.message), [cleanupError.message]);
});
