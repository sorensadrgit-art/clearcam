import assert from 'node:assert/strict';
import test from 'node:test';
import { validateCatalog } from './catalog.mjs';
import { validateNeuroSchematic } from './neuro-schematic.mjs';

const item = (id, sourceRefs = ['fixture-source']) => ({ id, name:'Fictional row', aliases:[],
  system:'fixture-system', region:'fixture-region', side:'left', meshId:null, description:'Fictional.',
  function:'Fictional.', clinicalNote:'', sourceRefs, license:'fixture-license-demo' });
const rows = () => [item('fixture-a'), item('fixture-b'), item('fixture-c', ['fixture-other'])];
const catalog = () => validateCatalog(rows(), { sourceIds:['fixture-source','fixture-other'], meshIds:[] });
const route = (patch = {}) => ({ id:'fixture-route', kind:'schematic', pathIds:['fixture-b','fixture-a'],
  sourceRef:'fixture-source', ...patch });

function spyGetter(obj, key, value) {
  let count = 0;
  Object.defineProperty(obj,key,{enumerable:true,get() { count++; return value; }});
  return () => count;
}

test('T26 ordered pinned catalog references yield only a frozen illustrative schematic', () => {
  const c = catalog(); assert.ok(c);
  const routes = [route(), route({ id:'fixture-route-b', pathIds:['fixture-a','fixture-b'] })];
  const result = validateNeuroSchematic(routes,c);
  const expected = routes.map(x=>({...x,pathIds:[...x.pathIds],interpretation:'Illustrative reference only'}));
  assert.deepEqual(result,expected);
  routes[0].pathIds.reverse(); routes[1].sourceRef = 'fixture-other'; routes.pop();
  assert.deepEqual(result,expected);
  assert.ok([result,...result,...result.map(x=>x.pathIds)].every(Object.isFrozen));
});

test('T26 unbranded catalogs, missing nodes and cycles in a single path fail closed', () => {
  const c = catalog(); assert.ok(c);
  for (const bad of [rows(), [...c], null, Object.freeze([...c])]) assert.equal(validateNeuroSchematic([route()],bad),null);
  for (const pathIds of [['fixture-missing','fixture-a'],['fixture-a','fixture-a'],['fixture-a'],['fixture-a','fixture-b','fixture-a']]) {
    assert.equal(validateNeuroSchematic([route({pathIds})],c),null);
  }
});

test('T26 the cited fictional source must cover every referenced record', () => {
  const c = catalog();
  for (const r of [route({ sourceRef:'fixture-unlisted' }),route({ pathIds:['fixture-a','fixture-c'] }),route({sourceRef:'fixture-other'})]) {
    assert.equal(validateNeuroSchematic([r],c),null);
  }
});

test('T26 rejects duplicate or malformed route IDs and non-schematic modes', () => {
  const c = catalog();
  assert.equal(validateNeuroSchematic([route(),route()],c),null);
  for (const id of ['fixture-a\n','fixture--a','fixture-','fixture-A','fixture-'+ 'a'.repeat(90)]) {
    assert.equal(validateNeuroSchematic([route({id})],c),null);
  }
  for (const extras of [{ kind:'measurement' },{ kind:'diagnosis' },{ geometry:{} },{ clinicalNote:'fake' },
    { interpretation:'other' }]) assert.equal(validateNeuroSchematic([route(extras)],c),null);
});

test('T26 rejects accessor and non-plain inputs without executing getters', () => {
  const c = catalog();
  const bad = route(), ids = ['fixture-a','fixture-b'];
  const hit1 = spyGetter(bad, 'pathIds', ids); const hit2 = spyGetter(ids, 1, 'fixture-b');
  assert.equal(validateNeuroSchematic([bad],c),null);
  assert.equal(validateNeuroSchematic([route({pathIds:ids})],c),null);
  assert.deepEqual([hit1(),hit2()],[0,0]);
  assert.equal(validateNeuroSchematic([Object.assign(Object.create({ kind:'schematic' }),route())],c),null);
  const extra = Object.defineProperty(['fixture-a','fixture-b'],Symbol('extra'),{value:1});
  assert.equal(validateNeuroSchematic([route({pathIds:extra})],c),null);
});

test('T26 bounds array lengths before enumerating entries', () => {
  const c = catalog(); let keys = 0;
  const track = values => new Proxy(values,{ ownKeys(target) { keys++; return Reflect.ownKeys(target); } });
  assert.equal(validateNeuroSchematic(track(Array.from({length:17},(_,i)=>route({id:`fixture-${i}`}))),c),null);
  assert.equal(validateNeuroSchematic([route({pathIds:track(Array(9).fill('fixture-a'))})],c),null);
  assert.equal(keys,0);
});
