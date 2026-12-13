import {chromium} from './fixture/node_modules/playwright/index.mjs';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
const root=process.argv[2];
const browser=await chromium.launch({executablePath:process.argv[3]});
const observed=[];
try{
for(const mode of ['main','export','error','broken']){
 const context=await browser.newContext({offline:true,acceptDownloads:false});
 const page=await context.newPage();
 await page.coverage.startJSCoverage({resetOnNavigation:false});
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',async route=>{
  const url=new URL(route.request().url());
  if(url.origin!=='http://127.0.0.1:4173'||url.pathname.includes('..'))return route.abort();
  const file=path.join(root,url.pathname);
  if(!fs.existsSync(file))return route.abort();
  let body=fs.readFileSync(file,'utf8');
  if(url.pathname==='/index.html'&&['error','broken'].includes(mode))body=body.replace('</head>','<meta name="kinelab-anatomy-dev" content="local-preview-v1"></head>');
  if(url.pathname==='/src/app.mjs')body+='\nwindow.fixture={appState,nodes,settings,precision,runner,recorder,storage,videoStore,player,overlay,renderCalibration,renderTelemetry,renderRepLog,resetRepLog,loadSessionForPlayback,finishRecording,queueModeRestart,syncEnhancer,syncAnatomy,disableAnatomyBridge,switchToFallbackModel,startCamera,stopCamera};';
  if(url.pathname.endsWith('/dev-preview.mjs')&&mode==='error')body='export function mountDevelopmentPreview(o){ o.onError(); return {sync(){}} }';
  if(url.pathname.endsWith('/dev-preview.mjs')&&mode==='broken')return route.abort();
  return route.fulfill({body,contentType:file.endsWith('.mjs')?'text/javascript':file.endsWith('.css')?'text/css':'text/html'});
 });
 await page.goto('http://127.0.0.1:4173/index.html');
 await page.waitForFunction(()=>window.fixture!==undefined,null,{timeout:4000});
 if(mode==='main')await page.evaluate(async()=>{
  const f=window.fixture,{nodes:n,settings,appState:s,runner}=f;
  function check(val,msg){if(!val)throw Error(msg)}
  const fire=(el,type='click')=>el.dispatchEvent(new Event(type,{bubbles:true}));
  for(const key of ['analysisMode','modelChoice','precisionMode','showAngles','showArcs'])fire(n[key],'change');
  fire(n.resetReps);check(n.repCount.textContent==='00','rep reset');
  fire(n.angleDimToggle);fire(n.continuityBannerDismiss);check(n.continuityBanner.hidden,'banner');
  fire(n.openSettingsBtn);fire(n.resetDefaultsBtn);fire(n.closeSettingsBtn);
  fire(n.calibrationBtn);s.active=true;fire(n.calibrationBtn);check(s.calibration,'start calibration');
  f.renderCalibration(s.calibration.check.result());fire(n.calibrationClose);
  s.lastAngles={leftKnee:170,rightKnee:160,leftHip:155,rightHip:165};
  fire(document.getElementById('capture-baseline-btn'));
  f.renderTelemetry(s.lastAngles);
  check(settings.get().exercise.baseline.standingKneeDeg===165,'baseline');
  f.resetRepLog('squat');f.renderRepLog({index:1,quality:'ok',romDeg:90,phase1Ms:1000,phase2Ms:900});
  check(n.repLogLast.textContent.includes('90'),'rep summary');
  Object.defineProperty(f.precision,'enhancementArm',{value:'gamma',configurable:true});
  f.syncEnhancer();runner.enhancer(new ImageData(8,8));delete f.precision.enhancementArm;f.syncEnhancer();
  runner.initialize=async()=>({stale:true});
  f.switchToFallbackModel('latency');
  const config=settings.get();config.anatomy={enabled:true,mode:'anatomy'};
  f.syncAnatomy();await new Promise(r=>setTimeout(r,150));f.disableAnatomyBridge(Error('synthetic failure'));
  check(n.anatomyCanvas.hidden,'anatomy failure');
  const frames=Array.from({length:61},(_,i)=>{
   const t=i*50,a=20+140*Math.sin(Math.PI*Math.max(0,Math.min(1,(t-500)/2000)));
   return {timeMs:t,angles:{leftShoulder:a,rightShoulder:a},landmarks:Array.from({length:33},()=>[.5,.5,0,.9]),reps:t>=2800?1:0};
  });
  const session={id:'new',frames,exerciseId:'shoulder_abduction',frameCount:61,finalReps:1,durationMs:3000,recordedAt:new Date().toISOString()};
  for(let i=0;i<20;i++)check(f.storage.saveSession({...session,id:'old'+i}),'fixture storage');
  f.recorder.start=()=>{};fire(n.recordBtn);await new Promise(r=>setTimeout(r,550));
  f.recorder.stop=async()=>session;
  f.videoStore.getVideo=async()=>new Blob(['fixture'],{type:'video/webm'});
  await f.finishRecording();check(s.currentSessionViewing?.id==='new','session replay');
  n.replayVideo.onloadedmetadata();check(n.replayCanvas.width===640,'video fallback');
  fire(n.stepFwdBtn);fire(n.stepBackBtn);fire(n.timelineScrubber,'input');fire(document.querySelector('.speed-btn'));
  fire(n.chartJointSelect,'change');fire(n.setGhostBtn);check(f.overlay.ghostPose,'ghost');
  fire(document.getElementById('compare-btn'));
  for(const k of ['exportJsonBtn','exportRepsBtn','exportCsvBtn','exportAllBtn'])fire(n[k]);
  await new Promise(r=>setTimeout(r,100));
  fire(n.deleteSessionBtn);await new Promise(r=>setTimeout(r,100));
  check(!f.storage.getSession('new'),'session deletion');
  window.confirm=()=>true;fire(n.clearAllSessionsBtn);
  const ctx=document.createElement('canvas').getContext('2d'),project=(x,y)=>({x:x*200,y:y*100});
  const pts=Array.from({length:33},(_,i)=>({x:i/40,y:i%5/6,visibility:1}));
  const moved=pts.map(p=>({...p,x:p.x+.05}));
  const {GhostRenderer}=await import('/src/overlays/ghost-renderer.mjs');
  const {drawDirectionArrows}=await import('/src/overlays/direction-indicators.mjs');
  GhostRenderer.drawGhost(ctx,pts,project,{});drawDirectionArrows(ctx,moved,pts,30,project);
  f.overlay.trails.update(pts,0);f.overlay.trails.update(moved,30);f.overlay.trails.draw(ctx,project);
  f.overlay.drawHoldRing(ctx,200,100,{current:2,target:5},1);
  check(ctx.getImageData(0,0,200,100).data.some(x=>x),'overlay pixels');
  s.active=false;
  let stopped=false;
  Object.defineProperty(navigator,'mediaDevices',{value:{getUserMedia:async()=>{s.sessionToken++;return {getTracks:()=>[{stop:()=>stopped=true}]}}},configurable:true});
  await f.startCamera();fire(n.flipBtn);await new Promise(r=>setTimeout(r,150));
  check(stopped,'late stream release');
 });
 if(mode==='export'){
  await page.evaluate(()=>localStorage.setItem('kinelab_sessions_index_v1',JSON.stringify([{id:'a',hasVideo:false}])));
  await page.goto('http://127.0.0.1:4173/export.html');
  await page.locator('#export-all-btn').click({timeout:2500});
  await page.waitForFunction(()=>!document.querySelector('#export-all-btn').disabled);
 }
 if(['error','broken'].includes(mode))await page.evaluate(()=>fixture.nodes.moduleNavAnatomy.click());
 await page.waitForTimeout(200);
 assert.deepEqual(errors,[]);
 console.log(mode,'passed');
 observed.push(...(await page.coverage.stopJSCoverage()).filter(a=>a.url.includes('/src/')&&!a.url.endsWith('/dev-preview.mjs')).map(({url,functions})=>({url,functions})));
 await context.close();
}
fs.writeFileSync('probe-browser.json',JSON.stringify(observed));
}finally{await browser.close()}
