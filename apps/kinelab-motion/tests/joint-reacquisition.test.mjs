import test from 'node:test';
import assert from 'node:assert/strict';
import { PoseContinuity } from '../src/tracking/pose-continuity.mjs';
import { deriveGuidedRom } from '../src/ui/guided-rom.mjs';
import { FramingAssistant } from '../src/tracking/framing-assistant.mjs';

const points = () => Array.from({length:33},(_,i)=>({x:.5,y:.4,visibility:i%2 ? .87 : .96}));
test('free mode resists side chatter and immediately excludes a hidden joint', () => {
  const landmarks = points();
  const frame = {exerciseId:'free',joint:'Elbow',live:true,usable:true,previousKey:'leftElbow',
    landmarks,angles:{leftElbow:110,rightElbow:145}};
  assert.equal(deriveGuidedRom(frame).key,'leftElbow');
  assert.equal(deriveGuidedRom({...frame,side:'right'}).key,'rightElbow');
  landmarks[15].visibility = .4;
  assert.equal(deriveGuidedRom(frame).key,'rightElbow');
  assert.equal(deriveGuidedRom({...frame,side:'left'}).value,null);
  assert.equal(deriveGuidedRom({...frame,rejected:true}).value,null);
});

test('free knee framing distinguishes obscured ankles from a cropped image', () => {
  const p=points(), assistant=new FramingAssistant();
  p[27].visibility=p[28].visibility=.1;
  const cue=()=>assistant.evaluate(p,'free',{joint:'Knee'}).guidance;
  assert.match(cue(), /clear.*ankle/i);
  p[27].y=p[28].y=1.12;
  assert.match(cue(), /tilt/i);
});

test('a clearly stronger side wins and missing ankles never become knee measurements', () => {
  const landmarks = points();
  const frame = {exerciseId:'free',joint:'Knee',live:true,usable:true,previousKey:'leftKnee',
    landmarks,angles:{leftKnee:110,rightKnee:145}};
  landmarks[27].visibility = .73;
  assert.equal(deriveGuidedRom(frame).key, 'rightKnee');
  landmarks[27].visibility = landmarks[28].visibility = 0;
  assert.equal(deriveGuidedRom(frame).value, null);
  assert.equal(deriveGuidedRom(frame).progress, null);
});

test('side profile retains a current shoulder and hip with head visible and elbow hidden', () => {
  for (const shoulder of [11,12]) {
    const c=new PoseContinuity();
    const profile=points().map((p,i)=>({...p,visibility:[0,shoulder,shoulder+12].includes(i) ? .95 : 0}));
    c.observe(profile,0);
    assert.equal(c.bodyLock(0),'visible');
    profile[0].visibility=0;
    c.observe(profile,90);
    assert.equal(c.bodyLock(90),'recovering');
    c.observe(profile,260);
    assert.equal(c.bodyLock(260),'lost');
    profile[0].visibility=1;
    profile[shoulder+12].visibility=0;
    profile[shoulder===11?24:23].visibility=1;
    c.observe(profile,300);
    assert.equal(c.bodyLock(300),'lost');
  }
});
