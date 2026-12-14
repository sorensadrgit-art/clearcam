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
