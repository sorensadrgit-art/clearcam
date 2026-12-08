// KINE-QODER-DESKTOP-T18-RED
import test from 'node:test';
import assert from 'node:assert/strict';
import { validateFit, resetFit } from '../src/anatomy/calibration.mjs';

const plainObject = fields => ({ ...fields });

function expectFit(actual, scale, offsetXCssPx, offsetYCssPx) {
  assert.ok(Object.isFrozen(actual));
  assert.deepEqual(new Set(Reflect.ownKeys(actual)), new Set(['scale', 'offsetXCssPx', 'offsetYCssPx']));
  assert.deepEqual(actual, { scale, offsetXCssPx, offsetYCssPx });
}

test('inclusive scale bounds and independent offset bounds', () => {
  expectFit(validateFit(plainObject({
    scale: 0.5,
    offsetXCssPx: -32,
    offsetYCssPx: 32,
  })), 0.5, -32, 32);

  expectFit(validateFit(plainObject({
    scale: 2,
    offsetXCssPx: 32,
    offsetYCssPx: -32,
  })), 2, 32, -32);

  expectFit(validateFit(plainObject({
    scale: 1.25,
    offsetXCssPx: -7.5,
    offsetYCssPx: 12.25,
  })), 1.25, -7.5, 12.25);

  expectFit(validateFit(plainObject({
    scale: 0.25,
    offsetXCssPx: -64,
    offsetYCssPx: 64,
  })), 0.5, -32, 32);

  expectFit(validateFit(plainObject({
    scale: 4,
    offsetXCssPx: 100,
    offsetYCssPx: -100,
  })), 2, 32, -32);
});

test('finite extremes and still-positive subnormal scales', () => {
  expectFit(validateFit(plainObject({
    scale: Number.MIN_VALUE,
    offsetXCssPx: Number.MIN_VALUE,
    offsetYCssPx: -Number.MIN_VALUE,
  })), 0.5, Number.MIN_VALUE, -Number.MIN_VALUE);

  expectFit(validateFit(plainObject({
    scale: Number.MAX_VALUE,
    offsetXCssPx: Number.MAX_VALUE,
    offsetYCssPx: -Number.MAX_VALUE,
  })), 2, 32, -32);

  expectFit(validateFit(plainObject({
    scale: 5e-324,
    offsetXCssPx: -0,
    offsetYCssPx: 0,
  })), 0.5, -0, 0);
});

test('invalid siblings do not contaminate valid fields', () => {
  expectFit(validateFit(plainObject({
    scale: 1.5,
    offsetXCssPx: '8',
    offsetYCssPx: null,
  })), 1.5, 0, 0);

  expectFit(validateFit(plainObject({
    scale: '1.5',
    offsetXCssPx: -8,
    offsetYCssPx: Number.NaN,
  })), 1, -8, 0);

  expectFit(validateFit(plainObject({
    scale: Number.POSITIVE_INFINITY,
    offsetXCssPx: Number.NEGATIVE_INFINITY,
    offsetYCssPx: 9,
  })), 1, 0, 9);

  expectFit(validateFit(plainObject({
    scale: 0,
    offsetXCssPx: true,
    offsetYCssPx: 8n,
  })), 1, 0, 0);

  expectFit(validateFit(plainObject({
    scale: -1,
    offsetXCssPx: {},
    offsetYCssPx: [],
  })), 1, 0, 0);

  expectFit(validateFit(plainObject({
    scale: new Number(1.5),
    offsetXCssPx: Symbol('offset'),
    offsetYCssPx: () => 8,
  })), 1, 0, 0);

  expectFit(validateFit(plainObject({
    offsetXCssPx: 8,
  })), 1, 8, 0);
});

test('arrays and inherited fields are rejected without coercion', () => {
  const array = [1.5, -8, 9];
  array.scale = 1.5;
  array.offsetXCssPx = -8;
  array.offsetYCssPx = 9;
  expectFit(validateFit(array), 1, 0, 0);

  const inherited = Object.create(plainObject({
    scale: 1.5,
    offsetXCssPx: -8,
    offsetYCssPx: 9,
  }));
  expectFit(validateFit(inherited), 1, 0, 0);

  const shadowed = Object.create(plainObject({
    scale: 1.5,
    offsetXCssPx: -8,
    offsetYCssPx: 9,
  }));
  shadowed.scale = '2';
  expectFit(validateFit(shadowed), 1, 0, 0);

  expectFit(validateFit(null), 1, 0, 0);
  expectFit(validateFit(undefined), 1, 0, 0);
  expectFit(validateFit('scale=1.5'), 1, 0, 0);
  expectFit(validateFit(1.5), 1, 0, 0);
  expectFit(validateFit(() => plainObject({ scale: 1.5 })), 1, 0, 0);
});

test('accessors are never invoked and unrecognized keys are not exported', () => {
  let reads = 0;
  const raw = {};
  Object.defineProperty(raw, 'scale', {
    enumerable: true,
    get() {
      reads += 1;
      return 1.5;
    },
  });
  Object.defineProperty(raw, 'offsetXCssPx', {
    enumerable: true,
    get() {
      reads += 1;
      return -8;
    },
  });
  Object.defineProperty(raw, 'offsetYCssPx', {
    value: 9,
    enumerable: true,
  });
  Object.defineProperty(raw, 'extra', {
    enumerable: true,
    get() {
      reads += 1;
      return 42;
    },
  });
  Object.defineProperty(raw, '__proto__', {
    value: plainObject({ scale: 2 }),
    enumerable: true,
  });

  expectFit(validateFit(raw), 1, 0, 9);
  assert.equal(reads, 0);

  const nonenumerable = plainObject({
    scale: 1.5,
    offsetXCssPx: -8,
    offsetYCssPx: 9,
    hidden: 100,
  });
  Object.defineProperty(nonenumerable, 'hidden', { enumerable: false });
  expectFit(validateFit(nonenumerable), 1.5, -8, 9);

  const symbolKey = Symbol('extra');
  expectFit(validateFit(plainObject({
    scale: 1.25,
    offsetXCssPx: -4,
    offsetYCssPx: 5,
    extra: 100,
    [symbolKey]: 200,
  })), 1.25, -4, 5);
});

test('neutral reset control is frozen and independent', () => {
  const first = resetFit();
  const second = resetFit();
  expectFit(first, 1, 0, 0);
  expectFit(second, 1, 0, 0);

  expectFit(validateFit(plainObject({
    scale: 2,
    offsetXCssPx: 32,
    offsetYCssPx: -32,
  })), 2, 32, -32);
  expectFit(first, 1, 0, 0);
  expectFit(resetFit(), 1, 0, 0);
});
