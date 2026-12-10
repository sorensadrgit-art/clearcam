import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import test from 'node:test';

const file = '../src/anatomy/dev-qualified-controls.mjs';

test('controls_contract: no default browser, canvas or factory access', async () => {
  assert.equal(await access(new URL(file, import.meta.url)).then(() => true, () => false), true,
    'detached opt-in controls must be present');
  const names = ['document', 'navigator', 'fetch', 'requestAnimationFrame'];
  const former = names.map(name => Object.getOwnPropertyDescriptor(globalThis, name));
  try {
    for (const name of names) Object.defineProperty(globalThis, name, { configurable: true, get() {
      assert.fail(`default path accessed ${name}`);
    } });
    const untouched = new Proxy({}, { get() { assert.fail('default path touched caller surface'); } });
    const { mountDevelopmentQualifiedControls: mount } = await import(file);
    assert.equal(mount(untouched), null);
    assert.equal(mount(untouched, { localPreview: 'true', canvas: untouched, open() { assert.fail('opened'); } }), null);
    assert.equal(mount(untouched, Object.create({ localPreview: true })), null);
  } finally {
    names.forEach((name, i) => former[i] ? Object.defineProperty(globalThis, name, former[i]) : delete globalThis[name]);
  }
});

test('stock and the older procedural controls do not call the detached adapter', async () => {
  for (const path of ['../src/app.mjs', '../src/anatomy/dev-fixture-controls.mjs', '../index.html']) {
    const text = await readFile(new URL(path, import.meta.url), 'utf8');
    assert.doesNotMatch(text, /dev-qualified-controls|mountDevelopmentQualifiedControls/);
  }
});
