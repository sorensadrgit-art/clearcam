import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { compareLabels } from './score.mjs';
const root=fileURLToPath(new URL('../../apps/kinelab-motion/',import.meta.url));
const [folder,playwright,chrome,output]=process.argv.slice(2);
const {chromium}=createRequire(import.meta.url)(path.resolve(playwright));
const b=await chromium.launch({executablePath:chrome,headless:true});
try {
  const page=await b.newPage();
  const rows=[];
  const images=new Map();
  for(const split of ['train','val']) {
    for(const name of fs.readdirSync(path.join(folder,'images',split)).filter(n=>/^\d+\.jpg$/.test(n)).sort()){
      const id=name.split('.')[0];
      images.set('/'+name,path.join(folder,'images',split,name));
      const labels=fs.readFileSync(path.join(folder,'labels',split,id+'.txt'),'utf8').trim()
        .split(/\r?\n/).map(s=>s.trim().split(/\s+/).map(Number));
      rows.push({id,labels,split});
    }
  }
  await page.route('**/*',async route=>{
    const u=new URL(route.request().url());
    if(u.hostname!=='localhost')return ['cdn.jsdelivr.net','storage.googleapis.com'].includes(u.hostname)&&route.request().method()==='GET'?route.continue():route.abort();
    if(u.pathname==='/')return route.fulfill({contentType:'text/html',body:'<main></main>'});
    if(images.has(u.pathname))return route.fulfill({path:images.get(u.pathname)});
    const local=path.resolve(root,'.'+u.pathname);
    if(!local.startsWith(path.resolve(root)+path.sep)||!local.endsWith('.mjs'))return route.abort();
    return route.fulfill({path:local,contentType:'text/javascript'});
  });
  await page.goto('http://localhost:8077/');
  const estimates=await page.evaluate(async ids=>{
    const {CDN_BASE,MODEL_URLS}=await import('/src/tracking/mediapipe-runner.mjs');
    const {FilesetResolver,PoseLandmarker}=await import(CDN_BASE+'/+esm');
    const vision=await FilesetResolver.forVisionTasks(CDN_BASE+'/wasm');
    const model=await PoseLandmarker.createFromOptions(vision,{baseOptions:{modelAssetPath:MODEL_URLS.heavy,delegate:'CPU'},
      runningMode:'IMAGE',numPoses:1,minPoseDetectionConfidence:.55,minPosePresenceConfidence:.55});
    const result=[];
    for(const id of ids){
      const image=new Image();image.src='/'+id+'.jpg';await image.decode();
      const points=model.detect(image).landmarks[0]??null;
      result.push({width:image.width,height:image.height,points});
    }
    model.close();return result;
  },rows.map(x=>x.id));
  const report=compareLabels(rows.map((x,i)=>({...x,...estimates[i]})));
  fs.writeFileSync(output,JSON.stringify({source:'COCO8-pose, all eight stills, largest labeled person per image',
    model:'MediaPipe Heavy CPU image mode',units:'2D interior angles in degrees',...report},null,2));
  console.log(report.overall,report.byJoint);
} finally {await b.close()}
