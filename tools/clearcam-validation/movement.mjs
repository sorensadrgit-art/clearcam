import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import {movementReport} from './movement-score.mjs';
const [dir,pw,chrome,out]=process.argv.slice(2);
const root=fileURLToPath(new URL('../../apps/kinelab-motion/',import.meta.url));
const clips=JSON.parse(fs.readFileSync(path.join(dir,'penn.json')));
const {chromium}=createRequire(import.meta.url)(path.resolve(pw));
const browser=await chromium.launch({executablePath:chrome,headless:true});
try{
  const page=await browser.newPage();
  await page.route('**/*',route=>{
    const u=new URL(route.request().url());
    if(u.hostname!=='localhost')return ['cdn.jsdelivr.net','storage.googleapis.com'].includes(u.hostname)?route.continue():route.abort();
    if(u.pathname==='/')return route.fulfill({contentType:'text/html',body:'<main></main>'});
    if(/^\/\d{4}-\d+\.png$/.test(u.pathname))return route.fulfill({path:path.join(dir,u.pathname.slice(1))});
    const p=path.resolve(root,'.'+u.pathname);
    return p.startsWith(path.resolve(root)+path.sep)&&p.endsWith('.mjs')?route.fulfill({path:p,contentType:'text/javascript'}):route.abort();
  });
  await page.goto('http://localhost:8077');
  const rows=[];
  for(const clip of clips){
    const {sequence_id:id,width,height,num_frames:n}=clip;
    const frames=await page.evaluate(async ({id,n})=>{
      const {CDN_BASE,MODEL_URLS}=await import('/src/tracking/mediapipe-runner.mjs');
      const {FilesetResolver,PoseLandmarker}=await import(CDN_BASE+'/+esm');
      const files=await FilesetResolver.forVisionTasks(CDN_BASE+'/wasm');
      const models=[];
      for(const [model,runningMode] of [['heavy','VIDEO'],['full','IMAGE']]){
        models.push(await PoseLandmarker.createFromOptions(files,{baseOptions:{modelAssetPath:MODEL_URLS[model],delegate:'CPU'},
          runningMode,numPoses:1,minPoseDetectionConfidence:.55,minPosePresenceConfidence:.55,minTrackingConfidence:.55}));
      }
      const results=[];
      for(let i=0;i<n;i++){
        const img=new Image(); img.src='/'+id+'-'+i+'.png'; await img.decode();
        const points=models[0].detectForVideo(img,Math.round(i*1000/30)).landmarks[0]??null;
        const second=models[1].detect(img).landmarks[0]??null;
        results.push({points,second});
      }
      models.forEach(m=>m.close());
      return results;
    },{id,n});
    frames.forEach((frame,i)=>{
      const coords=Array(51).fill(0);
      // Mirror's joints.txt lists the subject's right side first.
      [6,5,8,7,10,9,12,11,14,13,16,15].forEach((j,k)=>{
        const x=clip.x[i][k+1]/width,y=clip.y[i][k+1]/height;
        if(clip.visibility[i][k+1]===1 && x>=0&&x<=1&&y>=0&&y<=1)coords.splice(j*3,3,x,y,2);
      });
      const [x,y,r,b]=clip.bbox[i];
      rows.push({...frame,view:clip.view,action:clip.action,width,height,id:id+'-'+i,labels:[[0,(x+r)/2/width,(y+b)/2/height,(r-x)/width,(b-y)/height,...coords]]});
    });
    console.log(id,n);
  }

  fs.writeFileSync(out,JSON.stringify(movementReport(rows),null,2));
}finally{await browser.close()}
