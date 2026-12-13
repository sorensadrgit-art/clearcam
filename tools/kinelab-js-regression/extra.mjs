import {registerHooks} from 'node:module';
import {pathToFileURL} from 'node:url';
import {IDBFactory} from './fixture/node_modules/fake-indexeddb/build/esm/index.js';
globalThis.IDBFixture=IDBFactory;
const additions={
'app-bridge':`
test('system clock admits fresh body',async()=>{
 const {bridge,canvas}=fixture({clock:undefined});
 await bridge.sync(active());bridge.offerBody(body({timeMs:performance.now()}));bridge.render(performance.now());
 assert.equal(canvas.hidden,false);bridge.dispose();
});`,
'controller':`
test('throwing renderer survives rejected diagnostics and late cancellation',async()=>{
 let cancel;
 const r=surface({draw(){throw Error('draw')}});
 const c=controller({createRenderer:({cancellation})=>{cancel=cancellation;return r},onError:async()=>{throw Error('sink')}});
 c.setConfig(on);assert.ok(await c.attach(request(1)));
 c.offerFrame(frame('body',1,performance.now()));c.render(performance.now());await turn();
 assert.equal(r.calls.disposed,1);assert.equal(cancel.onAbort(null)(),false);c.dispose();
});`,
'development-body-surface':`
test('surface draws with real clock',()=>{const f=fixture();assert.equal(f.draw(),true);f.surface.dispose()});`,
'development-mixed-budget':`
test('negative inference id has inert completion',()=>{const h=harness();assert.equal(h.mixed.beginInference(-1)(),undefined);h.mixed.dispose()});`,
'development-preview':`
test('timing expires and dialog cancels despite failing diagnostic sink',async()=>{
 const {preview,doc,find}=rig();await preview.sync({active:true,sessionToken:3});
 doc.fault(Error('fixture'));await task();assert.ok(doc.diagnosed);
 await import('../src/anatomy/dev-runtime-timing.mjs');
 click(find(n=>n.textContent==='Start timing sample'));await task();doc.expire();assert.ok(doc.released);
 click(find(n=>n.textContent==='Open Study'));await task();assert.ok(preview.blocksCamera);
 assert.equal(find(n=>n.localName==='dialog').dispatchEvent(new Event('cancel',{cancelable:true})),false);
 await task();assert.equal(preview.blocksCamera,false);preview.dispose();
});`,
'development-recording-authority':`
test('rejected optional finish preserves saved base',async t=>{
 clock(t);const app=make(memoryBoundary(),visualBoundary());const s=await reserve(app,true);
 app.recordFrame(s.receipt,frame(s.startTimeMs+300));const result=await app.finalize(s.receipt);
 assert.equal(result.status,'saved');assert.equal(result.visualStatus,'unavailable');
});`,
'development-replay-runtime':`
test('rejected frame producer fails closed',async()=>{
 const {replay,f}=setup();const lease=begin(replay,f.issue());
 assert.equal(replay.offer(lease,100,()=>Promise.reject(Error('fault'))),'invalid');replay.revoke(lease);
});`,
'development-stock-visual-binding':`
import {createStockVisualAuthority} from '../src/anatomy/dev-stock-visual-authority.mjs';
import {VideoStore} from '../src/sessions/video-store.mjs';
import {connect as stockConnect,transaction} from '../src/anatomy/dev-stock-visual-db.mjs';
import {connect} from '../src/anatomy/dev-visual-db.mjs';
test('version changes close both database handles',async()=>{
 for(const open of [connect,stockConnect]){
 let closes=0;const req={result:{close(){closes++}}};
 const factory={open(){queueMicrotask(()=>req.onsuccess());return req}};
 const access={allow:()=>true,manualRecording:true,consent:true};
 const pending=open===connect?open(factory,access):open(factory,{name:'test'},false,access);
 await pending;req.result.onversionchange();assert.equal(closes,1);
 }
});
test('transaction abort retains request quota failure',async()=>{
 const tx={objectStore:()=>({keyPath:'id',indexNames:[]})};
 const db={version:1,objectStoreNames:{length:1,contains:()=>true},transaction:()=>tx};
 const p=transaction(db,{keyPath:'id'},'readonly',undefined,()=>{});
 tx.onerror({target:{error:{name:'QuotaExceededError'}}});tx.onabort();
 assert.equal((await p).status,'quota');
});
test('abandoned writer quarantines prior capture during subsequent stock mutation',async()=>{
 const indexedDB=new IDBFixture(),auth=createStockVisualAuthority(indexedDB,()=>crypto.randomUUID());
 const baseId='session_1893456000123';
 assert.equal((await auth.arm({create:true})).status,'ready');
 const fence=await auth.begin({target:baseId});
 assert.ok((await auth.end(fence,{candidate:{baseId,epoch:fence.epoch,captureId:crypto.randomUUID()}})).binding);
 await auth.begin({target:baseId});
 const {visual}=setup({indexedDB,cooperatingRealm:true,locks:{request:(name,{mode},cb)=>cb({name,mode})}});
 assert.deepEqual(visual.getIndex(),[]);
 const result=await visual.stockMutate(()=>true,{target:baseId});
 assert.equal(result.quarantined.length,1);assert.equal(result.evidencePending,true);visual.dispose();
});
test('invalid promised frame, rejected cleanup and invalidated read are contained',async()=>{
 const {visual,recorder}=setup({indexedDB:new IDBFixture(),cooperatingRealm:true,coordinatingMedia:true,
 videoStore:Object.assign(Object.create(VideoStore.prototype),{memoryStore:new Map(),useMemoryFallback:false}),
 locks:{request:(name,{mode},cb)=>cb({name,mode})}});
 try{
 await visual.prepare({consent:true});const s=visual.start({manualRecording:true,consent:true});
 await s.visualReady;
 assert.equal(visual.offer(s.receipt,100,()=>Promise.reject(Error('frame'))),'invalid');
 const done=await visual.completion({status:'completed',value:true,retired:[null]},null,null);
 assert.equal(done.cleanupStatus,'pending');
 const read=await visual.visualRead({},new AbortController().signal,()=>{throw Error('gone')});
 assert.equal(read.status,'unavailable');
 }finally{visual.dispose()}
});`
};
const root=pathToFileURL(process.argv[2]+'/apps/kinelab-motion/').href;
registerHooks({load(url,context,next){
 const item=next(url,context);
 if(!url.startsWith(root)||!url.endsWith('.mjs'))return item;
 let s=Buffer.from(item.source).toString();
 const key=url.split('/').pop().replace(/^anatomy-/,'').replace('.test.mjs','');
 if(url.includes('/tests/')&&additions[key]){
 s=s.slice(0,s.indexOf('\ntest('))+additions[key];
 if(key==='development-body-surface')s=s.replace('clock = () => 0','clock = undefined');
 if(key==='development-preview')s=s.replace('class Node extends EventTarget {','class Node extends EventTarget { get parentElement(){return this.parent}')
 .replace('makeLiveBridge(options) {',`onError:async()=>{doc.diagnosed=true;throw Error('sink')},
 openTimingTaps:()=>({identity:{width:640,height:480},release(){doc.released=true}}),
 makeLiveBridge(options) {doc.fault=options.onError;doc.defaultView.setTimeout=cb=>{doc.expire=cb};doc.defaultView.clearTimeout=()=>{};`);
 }
 if(key==='dev-visual-db.mjs')s+='\nexport {connect};';
 if(key==='dev-stock-visual-db.mjs')s+='\nexport {connect,transaction};';
 if(key==='dev-stock-visual-replay.mjs')s=s.replace('return Object.freeze({ prepare, start,','return Object.freeze({ stockMutate, completion, visualRead, prepare, start,');
 if(key==='dev-replay-runtime.mjs')s=s.replace(/return Object.freeze\(\{ begin, offer, finish,/, 'return Object.freeze({ begin, offer, finish:async()=>{throw Error("finish")},');
 return {...item,source:s};
}});
for(const key in additions)await import(root+'tests/anatomy-'+key+'.test.mjs');
