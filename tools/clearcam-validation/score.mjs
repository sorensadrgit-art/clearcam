import { recoverAngle } from '../../apps/kinelab-motion/src/tracking/leg-recovery.mjs';
// Independent COCO pixel labels versus a fresh MediaPipe image inference.
import { ANGLE_DEFINITIONS, angleAt, observedChain } from '../../apps/kinelab-motion/src/biomechanics/angle-calculations.mjs';
import { scorePairs } from '../../apps/kinelab-motion/src/paired/math.mjs';

export function compareLabels(rows, allowEndpointDrift = true) {
  const pairs={},details=[],missing={};
  for(const {id,width,height,labels,points,second} of rows) {
    // One person per image. Preselect the largest annotated box before matching.
    const [x,y,w,h,...coords]=[...labels].sort((a,b)=>b[3]*b[4]-a[3]*a[4])[0].slice(1);
    const ref=[];
    for(let i=5;i<17;i++) {
      const [u,v,flag]=coords.slice(i*3,i*3+3);
      if(flag===2)ref[i<11?i+6:i+12]={x:u,y:v,visibility:1};
    }
    const torso=[11,12,23,24].map(i=>points?.[i]).filter(p=>p?.visibility>=.7);
    const inside=torso.length>=2 && torso.every(p=>Math.abs(p.x-x)<=w/2 && Math.abs(p.y-y)<=h/2);
    for(const d of ANGLE_DEFINITIONS) {
      const angle=p=>angleAt(p[d.from],p[d.joint],p[d.to],width,height,.7);
      const expected=angle(ref);
      if(!Number.isFinite(expected))continue;
      const primary=inside && observedChain(d,points)?angle(points):null;
      const observed=primary ?? (inside && second ? recoverAngle(d,points,second,width,height,allowEndpointDrift) : null);
      const recovered=primary===null && observed!==null;
      const joint=d.key.replace(/^(right|left)/,'');
      (pairs[joint]??=[]).push([expected,observed]);
      const reason=Number.isFinite(observed)?null:!points?'noPose':!inside?'torsoMismatch':
        !observedChain(d,points)?'unreliableChain':'invalidAngle';
      if(reason)missing[reason]=(missing[reason]??0)+1;
      details.push({id,key:d.key,expected,observed,recovered,reason});
    }
  }
  return {missing,overall:scorePairs(Object.values(pairs).flat()),byJoint:Object.fromEntries(
    Object.entries(pairs).map(([key,values])=>[key,scorePairs(values)])),details};
}
