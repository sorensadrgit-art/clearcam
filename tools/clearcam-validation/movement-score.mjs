import {compareLabels} from './score.mjs';
import {scorePairs} from '../../apps/kinelab-motion/src/paired/math.mjs';

export function movementReport(rows) {
  const previous = compareLabels(rows,false).details;
  const current = compareLabels(rows,true).details;
  const groups = {};
  const metadata = new Map(rows.map(r=>[r.id,r]));
  current.forEach((item,i)=>{
    const joint = item.key.replace(/^(left|right)/,'');
    if (!['Knee','Hip'].includes(joint)) return;
    const old = previous[i];
    if (old.id !== item.id || old.key !== item.key ||
        (old.observed !== null && old.observed !== item.observed)) throw Error('Changed prior observation');
    const {view,action} = metadata.get(item.id);
    const names = [joint, item.id.split('-')[0]+' '+joint];
    if (view) names.push('view '+view+' '+joint);
    if (action) names.push('action '+action+' '+joint);
    for(const name of names) {
      const g = groups[name] ??= {before:[],after:[],added:[]};
      g.before.push([item.expected,old.observed]);
      g.after.push([item.expected,item.observed]);
      if (old.observed===null && item.observed!==null)g.added.push([item.expected,item.observed]);
    }
  });
  return {source:'Penn Action test', clips:[...new Set(rows.map(row=>row.id.split('-')[0]))],
    frames:rows.length, units:'2D interior degrees, eligible visible chains, per-frame offline inference',
    results:Object.fromEntries(Object.entries(groups).map(([k,g])=>[k,{
      before:scorePairs(g.before), after:scorePairs(g.after), added:scorePairs(g.added)
    }]))};
}
