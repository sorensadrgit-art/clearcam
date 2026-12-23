import test from 'node:test'; import assert from 'node:assert/strict'; import { readFileSync } from 'node:fs';
import { detectiveEnabled, DETECTIVE_KEY } from '../src/detective/switch.mjs';
const fake = search => { const data = new Map(); return { data, location: { search },
  localStorage: { getItem: k => data.get(k) ?? null, setItem: (k, v) => data.set(k, v), removeItem: k => data.delete(k) } }; };

test('off by default; the address bar turns it on and off; the choice is remembered', () => {
  assert.equal(detectiveEnabled(fake('')), false);
  const w = fake('?detective=on'); assert.equal(detectiveEnabled(w), true);
  w.location.search = ''; assert.equal(detectiveEnabled(w), true);
  w.location.search = '?detective=off'; assert.equal(detectiveEnabled(w), false); assert.equal(w.data.has(DETECTIVE_KEY), false); });
test('the lab opens for one visit and is not remembered', () => {
  const w = fake('?detective=lab'); assert.equal(detectiveEnabled(w), true);
  w.location.search = ''; assert.equal(detectiveEnabled(w), false); });
test('it stays off when storage is blocked', () => {
  assert.equal(detectiveEnabled({ location: { search: '?detective=on' }, get localStorage() { throw new Error('SecurityError'); } }), false); });
test('app.mjs feeds the detective in one place and loads it only on demand', () => {
  const app = readFileSync(new URL('../src/app.mjs', import.meta.url), 'utf8');
  assert.equal(app.match(/appState\.detective\?\.observe\(/g)?.length, 1);
  assert.equal(app.match(/import\('\.\/detective\/detective-controller\.mjs'\)/g)?.length, 1);
  assert.equal(/from '\.\/detective\/(?!switch\.mjs)/.test(app), false); });
