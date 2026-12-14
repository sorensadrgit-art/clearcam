import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { alternate } from '../../apps/kinelab-motion/src/tracking/leg-recovery.mjs';
import { compareLabels } from './score.mjs';
const root=fileURLToPath(new URL('../../apps/kinelab-motion/',import.meta.url));
const [folder,playwright,chrome,output,variant='heavy']=process.argv.slice(2);
if(!['lite','full','heavy'].includes(variant))throw Error('Unknown model');
const {chromium}=createRequire(import.meta.url)(path.resolve(playwright));
const b=await chromium.launch({executablePath:chrome,headless:true});
try {
  const page=await b.newPage();
  const rows=[];
  const images=new Map();
  for(const split of ['train','val']) {
    if(!fs.existsSync(path.join(folder,'images',split)))continue;
    for(const name of fs.readdirSync(path.join(folder,'images',split)).filter(n=>/^\d+\.jpg$/.test(n)).sort()){
      const id=name.split('.')[0];
      images.set('/'+name,path.join(folder,'images',split,name));
      const labels=fs.readFileSync(path.join(folder,'labels',split,id+'.txt'),'utf8').trim()
        .split(/\r?\n/).map(s=>s.trim().split(/\s+/).map(Number));
      rows.push({id,labels,split});
    }
  }
  const cohort=fs.existsSync(path.join(folder,'keypoints.json'));
  if(rows.length!==(cohort?316:8))throw Error('Incomplete validation set');
  if(cohort){
    const ids=JSON.parse(fs.readFileSync(path.join(folder,'cohort.json'),'utf8'));
    if(ids.length!==316||rows.some(({id,labels},i)=>Number(id)!==ids[i]||labels.length!==1||
      labels[0].length!==56||![40,43,46,49,52,55].every(k=>labels[0][k]===2)))
      throw Error('Unexpected COCO cohort or leg visibility');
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
  const infer=variant=>page.evaluate(async ({ids,variant})=>{
    const {CDN_BASE,MODEL_URLS}=await import('/src/tracking/mediapipe-runner.mjs');
    const {FilesetResolver,PoseLandmarker}=await import(CDN_BASE+'/+esm');
    const vision=await FilesetResolver.forVisionTasks(CDN_BASE+'/wasm');
    const model=await PoseLandmarker.createFromOptions(vision,{baseOptions:{modelAssetPath:MODEL_URLS[variant],delegate:'CPU'},
      runningMode:'IMAGE',numPoses:1,minPoseDetectionConfidence:.55,minPosePresenceConfidence:.55});
    const result=[];
    for(const id of ids){
      const image=new Image();image.src='/'+id+'.jpg';await image.decode();
      const points=model.detect(image).landmarks[0]??null;
      result.push({width:image.width,height:image.height,points});
    }
    model.close();return result;
  },{ids:rows.map(x=>x.id),variant});
  const estimates=await infer(variant);
  const backup=alternate(variant);
  const extra=backup?await infer(backup):[];
  const inputs=rows.map((x,i)=>({...x,...estimates[i]}));
  const {details:prior,...baseline}=compareLabels(inputs);
  const report=compareLabels(inputs.map((x,i)=>({...x,second:extra[i]?.points})),variant==='heavy');
  if(prior.some((row,i)=>row.observed!==null && row.observed!==report.details[i].observed))
    throw Error('Recovery changed an observed angle');
  fs.writeFileSync(output,JSON.stringify({source:cohort?'COCO val2017 single annotated person and six visible leg joints':'COCO8-pose, all eight stills, largest labeled person per image',
    images:rows.length, backup, baseline, model:'MediaPipe '+variant+' CPU image mode',units:'2D interior angles in degrees',...report},null,2));
  console.log(report.overall,report.byJoint);
} finally {await b.close()}
