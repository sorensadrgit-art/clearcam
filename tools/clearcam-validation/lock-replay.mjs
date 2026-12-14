import { readFileSync } from 'node:fs';
import { compareLabels } from './score.mjs';
import { LandmarkValidator } from '../../apps/kinelab-motion/src/precision/landmark-validity.mjs';
import { JointLocks } from '../../apps/kinelab-motion/src/precision/portable.mjs';
import { scorePairs } from '../../apps/kinelab-motion/src/paired/math.mjs';

// Replay saved single-camera Penn Action detections. No interpolation or second model.
// Simulate a fixed cadence because the frame cache excludes capture timestamps.
const rows=process.argv.slice(2).flatMap(file=>JSON.parse(readFileSync(file,'utf8')));
if (!rows.length) throw Error('Pass one or more Penn Action .frames files');
const labels=new Map();
for(const item of compareLabels(rows,false).details) {
  if (item.recovered) item.observed=null;
  if (!labels.has(item.id)) labels.set(item.id,[]);
  labels.get(item.id).push(item);
}
for(const fps of [15,30,60]) {
  const clips=new Map(), results={};
  for(const {id,points,width,height} of rows) {
    const [clip,index]=id.split('-');
    if (!clips.has(clip)) clips.set(clip,{validator:new LandmarkValidator(), prior:new JointLocks(), current:new JointLocks(),last:-1});
    const state=clips.get(clip);
    if (!(+index>state.last)) throw Error('Unordered or duplicate frame '+id);
    state.last=+index;
    const timeMs=1000*index/fps;
    const validity=state.validator.update(points,timeMs,.55,width/height);
    const items=labels.get(id)??[];
    const angles=Object.fromEntries(items.map(i=>[i.key,i.observed]));
    const input={timeMs,landmarks:points,angles,swapped:validity.swapped};
    const prior=state.prior.update(input), current=state.current.update({...input,validity});
    for(const {key,expected} of items) {
      const joint=key.replace(/^(left|right)/,'');
      const group=results[joint]??={before:[],after:[],removed:[]};
      group.before.push([expected,prior[key].value]);
      group.after.push([expected,current[key].value]);
      if (prior[key].value!==current[key].value) group.removed.push([expected,prior[key].value]);
    }
  }
  console.log(JSON.stringify({fps,clips:clips.size,frames:rows.length,results:Object.fromEntries(
    Object.entries(results).map(([k,g])=>[k,{before:scorePairs(g.before),after:scorePairs(g.after),removed:scorePairs(g.removed)}]))}));
}
