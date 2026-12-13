// Deterministic presentation tests against recorded real backend transitions.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {captureRecord,capturePhase,missionRequests,targetAngle,observationPreview} from '../gui/static/mission.js';
import {MissionAudio} from '../gui/static/audio.js';
const fixtures=JSON.parse(await readFile(new URL('./fixtures/phase5_transitions.json',import.meta.url),'utf8'));
let passed=0;
function check(name,fn){fn();passed++;console.log('PASS '+name);}
function sound(){const audio=new MissionAudio(),tones=[];audio.tone=(...args)=>tones.push(args);return {audio,tones};}
check('Capture identity and storage come from matching actual mission records',()=>{
  const record=captureRecord(fixtures.success.CAPTURE);assert.ok(record.stored);
  assert.equal(record.before.status,'pending');assert.equal(record.mission.status,'stored');
  assert.equal(record.mission.id,record.plan.mission_id);
});
check('Suggested actions, invalid actions and mismatched event IDs cannot trigger capture',()=>{
  const f=structuredClone(fixtures.success.CAPTURE);f.transition=null;assert.equal(captureRecord(f),null);
  for(const invalid of fixtures.invalid)assert.equal(captureRecord(invalid),null);
  const mismatch=structuredClone(fixtures.success.CAPTURE);
  mismatch.transition.post_snapshot.events.find(e=>e.type==='capture').mission_id=-1;
  assert.equal(captureRecord(mismatch),null);
});
check('An unknown or previously resolved mission cannot trigger capture',()=>{
  for(const status of ['stored','expired','aborted','delivered']){
    const f=structuredClone(fixtures.success.CAPTURE);f.transition.pre_snapshot.missions.forEach(m=>m.status=status);
    assert.equal(captureRecord(f),null);
  }
});
check('Same-tick expiration/abort or empty storage cannot claim onboard success',()=>{
  for(const status of ['expired','aborted']){
    const f=structuredClone(fixtures.success.CAPTURE);f.transition.post_snapshot.missions.find(m=>m.status==='stored').status=status;
    assert.equal(captureRecord(f).stored,false);assert.equal(capturePhase(.9,captureRecord(f).stored),'resolved');
  }
  const f=structuredClone(fixtures.success.CAPTURE);f.transition.post_snapshot.storage_used=0;assert.equal(captureRecord(f).stored,false);
});
check('Presentation stages have distinct acquisition, scan, shutter and storage beats',()=>{
  assert.deepEqual([0,.2,.6,.8].map(p=>capturePhase(p,true)),['acquire','scan','capture','saved']);
});
check('Requests are actual pending missions, sorted by priority, never completed history',()=>{
  const s=structuredClone(fixtures.success.CAPTURE.snapshot);
  s.missions.push({id:90,status:'pending',priority:1,deadline:8},{id:91,status:'pending',priority:3,deadline:9});
  assert.deepEqual(missionRequests(s).slice(0,2).map(m=>m.id),[91,90]);
});
check('Illustrative targets use configured windows including sector wraparound',()=>{
  const config={routine_sectors:[5,0],emergency_sectors:[0,1]};
  assert.ok(Math.abs(targetAngle({kind:'routine'},config))<1e-10);
  assert.ok(Math.abs(targetAngle({kind:'emergency'},config)+Math.PI/3)<1e-10);
  assert.equal(targetAngle({kind:'routine'},{routine_sectors:[]}),null);
});
check('Shutter and stored audio follow presentation progress once per real capture',()=>{
  const {audio,tones}=sound(),frame=fixtures.success.CAPTURE;
  audio.transition(frame);const focus=tones.length;audio.progress(frame,.2);assert.equal(tones.length,focus);
  audio.progress(frame,.6);assert.ok(tones.some(t=>t[0]===95));assert.ok(!tones.some(t=>t[0]===261.63));
  audio.progress(frame,.8);assert.ok(tones.some(t=>t[0]===261.63));const count=tones.length;
  audio.progress(frame,.9);audio.transition(frame);audio.progress(frame,.9);assert.equal(tones.length,count);
});
check('Expired captures receive a shutter but never a saved chord',()=>{
  const {audio,tones}=sound(),f=structuredClone(fixtures.success.CAPTURE);
  f.transition.post_snapshot.missions.find(m=>m.status==='stored').status='expired';
  audio.transition(f);audio.progress(f,.9);assert.ok(tones.some(t=>t[0]===95));assert.ok(!tones.some(t=>t[0]===261.63));
});
check('Cancellation suppresses delayed capture/storage audio',()=>{
  const {audio,tones}=sound();audio.transition(fixtures.success.CAPTURE);audio.cancelEffects();const count=tones.length;
  audio.progress(fixtures.success.CAPTURE,1);assert.equal(tones.length,count);
});
check('Arrival and warning audio deduplicate actual event frames',()=>{
  const {audio,tones}=sound(),f=structuredClone(fixtures.success.TRANSMIT);
  assert.ok(f.snapshot.events.some(e=>e.type==='mission_arrived'));
  audio.settle(f);assert.ok(tones.length>0);const count=tones.length;audio.settle(f);assert.equal(tones.length,count);
});
check('A quiet snapshot and a proposed capture do not invent audio events',()=>{
  const {audio,tones}=sound(),f=structuredClone(fixtures.success.IDLE);
  f.snapshot.events=[];f.transition=null;audio.transition(f);audio.progress(f,1);audio.settle(f);assert.deepEqual(tones,[]);
});
check('No preview exists before a confirmed capture ID is remembered',()=>{
  assert.equal(observationPreview(fixtures.success.CAPTURE,null),null);
  assert.equal(observationPreview(fixtures.success.CAPTURE,-1),null);
  const f=structuredClone(fixtures.success.CAPTURE);f.snapshot.missions.forEach(m=>m.captured_at=null);
  assert.equal(observationPreview(f,1),null);
});
check('Preview status distinguishes stored, actual transmitting and delivered states',()=>{
  assert.equal(observationPreview(fixtures.success.CAPTURE,1).status,'Awaiting transmission');
  assert.equal(observationPreview(fixtures.success.TRANSMIT,1,true).status,'Sending image to Earth');
  assert.equal(observationPreview(fixtures.success.TRANSMIT,1).status,'Delivered to Earth');
});
check('An expired or aborted observation is never described as delivered',()=>{
  for(const status of ['expired','aborted']){
    const f=structuredClone(fixtures.success.CAPTURE);f.snapshot.missions.find(m=>m.id===1).status=status;
    assert.ok(observationPreview(f,1).status.includes('not delivered'));
  }
});
console.log(`${passed} capture contract tests passed`);
