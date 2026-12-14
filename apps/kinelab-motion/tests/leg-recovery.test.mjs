import test from 'node:test';
import assert from 'node:assert/strict';
import { alternate, candidate, legChains, recoverAngle } from '../src/tracking/leg-recovery.mjs';

const knee = legChains.find(d=>d.key==='leftKnee');
function pair(d=knee) {
  const second = [];
  [d.from,d.joint,d.to].forEach((id,i)=>{
    second[id] = { x:i===2?.65:.4, y:i===0?.2:.5, visibility:.95, presence:.98 };
  });
  const primary = structuredClone(second);
  primary[d.joint].visibility = .5;
  return [primary,second];
}

test('same-frame agreement recovers both knees and hips without overwriting strong observations',()=>{
  assert.equal(legChains.length,4);
  for (const d of legChains) {
    const [weak,strong] = pair(d);
    assert.equal(recoverAngle(d,weak,strong,640,480),90);
    assert.equal(recoverAngle(d,strong,strong,640,480),null);
    assert.equal(weak[d.joint].visibility,.5);
  }
  assert.equal(alternate('heavy'),'full');
  assert.equal(alternate('full'),'heavy');
  assert.equal(alternate('lite'),null);
});

test('invisible, stale, held or synthetic points cannot support recovery',()=>{
  for (const change of [{visibility:.29},{presence:.5},{held:true},{isPredicted:true},
    {isStale:true},{observed:false},{wasOutlier:true},{x:NaN},{x:-.1},{isReliable:false}]) {
    for (const index of [0,1]) {
      const input=pair();
      Object.assign(input[index][knee.joint],change);
      assert.equal(recoverAngle(knee,...input,640,480),null);
    }
  }
  assert.equal(candidate(knee,null),false);
  assert.equal(recoverAngle(knee,pair()[0],null,640,480),null);
});

test('rejects shifted subjects, short segments, weak backup and angular disagreement',()=>{
  for (const change of [
    b=>b.forEach(p=>p.x+=.08),
    b=>b[knee.to].x=.41,
    b=>b[knee.joint].visibility=.79,
    b=>{b[knee.from].x+=.03;b[knee.to].y-=.04;},
  ]){
    const [a,b]=pair();
    change(b);
    assert.equal(recoverAngle(knee,a,b,640,480),null);
  }
});

import { JointAngleStabilizer } from '../src/precision/joint-angle-stabilizer.mjs';
import { recoveryBlocks } from '../src/tracking/leg-recovery.mjs';

test('Maximum permits visibility-only retries but retains simultaneous integrity and projection blocks',()=>{
  const [weak,strong]=pair();
  const landmarks=[];
  landmarks[25]={valid:false,reason:'occluded'};
  for(const angle of [null,90]){
    const guard=new JointAngleStabilizer().update({angles:{leftKnee:angle},landmarks:weak,timeMs:100});
    assert.ok(guard.rejectedKeys.includes('leftKnee'));
    const blocked=(v={},locks={},risks=[])=>recoveryBlocks(guard,{landmarks,...v},locks,risks).includes('leftKnee');
    assert.equal(blocked(),false);
    assert.equal(recoverAngle(knee,weak,strong,640,480),90);
    for(const fault of [{jumps:[25]},{swapped:true},{subjectLost:true},{limbChanges:['leftThigh']},
      {landmarks:{25:{valid:false,reason:'discontinuity'}}}])assert.ok(blocked(fault));
    assert.ok(blocked({},{leftKnee:{inconsistent:true}}));
    assert.ok(blocked({}, {}, ['leftKnee']));
    guard.reasons.leftKnee='angle-innovation';
    assert.ok(blocked());
  }
});

test('an anchored chain tolerates endpoint drift only when both models agree tightly',()=>{
  const [a,b]=pair();
  b[knee.to].x+=.045;
  assert.equal(recoverAngle(knee,a,b,640,480),90);
  b[knee.to].y+=.05;
  assert.equal(recoverAngle(knee,a,b,640,480),null);
  b[knee.to].y=.5;
  b[knee.to].x=.73;
  assert.equal(recoverAngle(knee,a,b,640,480),null);
});

import { movementReport } from '../../../tools/clearcam-validation/movement-score.mjs';

test('movement scoring keeps missed visible labels in the denominator and shows only incremental gains',()=>{
  const [points,second]=pair();
  second[27].x+=.045;
  points[24]={x:.6,y:.2,visibility:.95};
  const coords=Array(51).fill(0);
  for(const [j,i] of [[11,23],[13,25],[15,27]])coords.splice(j*3,3,points[i].x,points[i].y,2);
  const row={id:'0101-0',width:640,height:480,points,second,labels:[[0,.5,.5,1,1,...coords]]};
  const report=movementReport([row,{...row,id:'0101-1',points:null}]);
  assert.equal(report.results.Knee.before.n,0);
  assert.equal(report.results.Knee.after.total,2);
  assert.equal(report.results.Knee.added.n,1);
  assert.equal(report.results.Knee.after.mae,0);
});

test('hip recovery with a weaker distal knee requires both strong torso anchors',()=>{
  const hip=legChains.find(d=>d.key==='leftHip');
  const [a,b]=pair(hip);
  b[25].visibility=.76;
  assert.equal(recoverAngle(hip,a,b,640,480,false),null);
  assert.equal(recoverAngle(hip,a,b,640,480),90);
  b[11].visibility=.9;
  assert.equal(recoverAngle(hip,a,b,640,480),null);
});

import { retryInterval, samePose } from '../src/tracking/leg-recovery.mjs';

test('recovery cadence shortens for fast workers and backs off on slower devices',()=>{
  assert.equal(retryInterval(35),60);
  assert.equal(retryInterval(50),75);
  assert.equal(retryInterval(90),135);
  assert.equal(retryInterval(300),200);
  assert.equal(retryInterval(NaN),100);
});

test('a moving leg cannot revive an older result just because it remains weak',()=>{
  const [weak]=pair();
  const current=structuredClone(weak);
  current[25].x+=.01;
  assert.ok(samePose(knee,weak,current,640,480));
  current[25].x+=.08;
  assert.equal(samePose(knee,weak,current,640,480),false);
});

test('movement report separates camera views and lists actual sequences',()=>{
  const [points,second]=pair();
  points[24]={x:.6,y:.2,visibility:.95};
  const coords=Array(51).fill(0);
  for(const [j,i] of [[11,23],[13,25],[15,27]])coords.splice(j*3,3,points[i].x,points[i].y,2);
  const row={id:'1669-0',action:'squat',view:'right',width:640,height:480,points,second,labels:[[0,.5,.5,1,1,...coords]]};
  const r=movementReport([row,{...row,id:'1668-0',view:'front',points:null}]);
  assert.deepEqual(r.clips,['1669','1668']);
  assert.equal(r.results['view right Knee'].after.n,1);
  assert.equal(r.results['view front Knee'].after.n,0);
  assert.equal(r.results['action squat Knee'].after.total,2);
});

test('hip retry needs a stable pivot when shoulder or knee shifts',()=>{
  const hip=legChains.find(d=>d.key==='leftHip');
  const [primary,backup]=pair(hip);
  backup[11].y-=.06;
  assert.equal(recoverAngle(hip,primary,backup,640,480),90);
  backup[23].x+=.025;
  backup[11].x+=.025;
  assert.equal(recoverAngle(hip,primary,backup,640,480),null);
  backup[11].y=.2;
  backup[23].x=primary[23].x+.04;
  backup[25].x+=.04;
  backup[11].x=primary[11].x+.03;
  assert.equal(recoverAngle(hip,primary,backup,640,480),null);
});

test('an independently anchored hip may move within the extended offset limit',()=>{
  const hip=legChains.find(d=>d.key==='rightHip');
  const [a,b]=pair(hip);
  b[26].x+=.05;
  assert.equal(recoverAngle(hip,a,b,640,480),90);
  assert.equal(recoverAngle(hip,a,b,640,480,false),null);
  b[26].x+=.02;
  assert.equal(recoverAngle(hip,a,b,640,480),null);
});

import { mountRecovery } from '../src/tracking/leg-recovery.mjs';
import { readFileSync } from 'node:fs';

test('automatic recovery loads only for eligible missing joints and respects opt-out',t=>{
  const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
  const toggle={checked:true,addEventListener(){}};
  const ui={'leg-recovery':toggle,'leg-reading':{},'leg-timing':{}};
  globalThis.document={getElementById:k=>ui[k]};
  globalThis.window={addEventListener(){}};
  t.after(()=>{delete globalThis.document;delete globalThis.window;});
  let loads=0;
  const recovery=mountRecovery({activeModel:'heavy'},{},()=>{
    loads++;
    return {postMessage(){},terminate(){}};
  });
  t.after(()=>recovery.reset());
  const [weak,strong]=pair();
  recovery.update(strong,0,[]);
  recovery.update(weak,1,[knee.key]);
  assert.equal(loads,0);
  toggle.checked=false;
  recovery.update(weak,2,[]);
  assert.equal(loads,0);
  toggle.checked=true;
  recovery.update(weak,3,[]);
  assert.equal(loads,1);
  assert.match(html, /id="leg-recovery" checked/);
});
