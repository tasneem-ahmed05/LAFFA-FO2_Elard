// Real backend fixtures plus deliberately inconsistent records verify presentation gates.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {operationRecord,operationPhase,operationBattery} from '../gui/static/operations.js';
import {MissionAudio} from '../gui/static/audio.js';
const f=JSON.parse(await readFile(new URL('./fixtures/phase5_transitions.json',import.meta.url),'utf8'));
let passed=0;
function check(name,fn){fn();console.log('PASS '+name);passed++;}
function copy(action){return structuredClone(f.success[action]);}
function sound(){const a=new MissionAudio(),notes=[];a.tone=(...args)=>notes.push(args);return {a,notes};}
check('Only a confirmed sunlight recharge with actual battery gain starts charging',()=>{
  const r=operationRecord(f.success.RECHARGE);assert.equal(r.kind,'charge');assert.ok(r.plan.after.battery>r.plan.before.battery);
  for(const change of [x=>x.transition=null,x=>x.transition.pre_snapshot.sunlight=false,x=>x.transition.pre_snapshot.action_mask[3]=false,x=>x.transition.post_snapshot.battery=x.transition.pre_snapshot.battery]){const x=copy('RECHARGE');change(x);assert.equal(operationRecord(x),null);}
});
check('Delivery requires the captured mission stored before and delivered after',()=>{
  const r=operationRecord(f.success.TRANSMIT);assert.equal(r.kind,'transmit');assert.equal(r.mission.id,r.plan.mission_id);
  for(const change of [x=>x.transition.pre_snapshot.action_mask[2]=false,x=>x.transition.pre_snapshot.missions.forEach(m=>m.captured_at=null),x=>x.transition.pre_snapshot.missions.forEach(m=>m.status='pending'),x=>x.transition.post_snapshot.storage_used=1,x=>x.transition.post_snapshot.missions.forEach(m=>m.status='expired'),x=>x.transition.post_snapshot.events.find(e=>e.type==='mission_delivered').mission_id=-1]){const x=copy('TRANSMIT');change(x);assert.equal(operationRecord(x),null);}
});
check('Invalid recharge, blocked transmission and unrelated actions have no operational sequence',()=>{
  for(const x of f.invalid)assert.equal(operationRecord(x),null);
  for(const name of ['CAPTURE','IDLE'])assert.equal(operationRecord(f.success[name]),null);
});
check('Battery presentation stays between the real endpoints at every progress value',()=>{
  for(const name of ['RECHARGE','TRANSMIT']){const r=operationRecord(f.success[name]),a=r.plan.before.battery,b=r.plan.after.battery;
    assert.equal(operationBattery(r,0),a);assert.equal(operationBattery(r,1),b);
    for(let i=-10;i<=110;i++){const v=operationBattery(r,i/100);assert.ok(v>=Math.min(a,b)&&v<=Math.max(a,b));}
  }
});
check('Reception and delivery have distinct beats after satellite transmission',()=>{
  const r=operationRecord(f.success.TRANSMIT);
  assert.deepEqual([0,.2,.4,.6,.75,.9].map(p=>operationPhase(r,p)),['link','sending','approach','receiving','delivered','return']);
  assert.equal(operationPhase(null,1),'none');
  assert.deepEqual([0,.2,.9].map(p=>operationPhase(operationRecord(f.success.RECHARGE),p)),['sunlight','charging','restored']);
});
check('Charging audio restores power once, without playing the delivery chord',()=>{
  const {a,notes}=sound(),x=f.success.RECHARGE;a.transition(x);a.progress(x,.2);assert.ok(notes.some(n=>n[0]===165));
  a.progress(x,.85);const count=notes.length;a.progress(x,1);a.transition(x);a.progress(x,1);assert.equal(notes.length,count);assert.ok(!notes.some(n=>n[0]===261.63));
});
check('Transmission, Earth reception and delivery sounds follow their actual phases once',()=>{
  const {a,notes}=sound(),x=f.success.TRANSMIT;a.transition(x);a.progress(x,.2);assert.ok(notes.some(n=>n[0]===147));assert.ok(!notes.some(n=>n[0]===98));
  a.progress(x,.6);assert.ok(notes.some(n=>n[0]===98));assert.ok(!notes.some(n=>n[0]===261.63));
  a.progress(x,.75);assert.ok(notes.some(n=>n[0]===261.63));const count=notes.length;a.progress(x,1);assert.equal(notes.length,count);
});
check('Cancelled or settled operations cannot play deferred confirmation audio',()=>{
  for(const name of ['RECHARGE','TRANSMIT'])for(const method of ['cancelEffects','settle']){const {a,notes}=sound(),x=f.success[name];a.transition(x);a[method](x);const count=notes.length;a.progress(x,1);assert.equal(notes.length,count);}
});
check('Rejected operation fixtures never play charging, receiving or delivery success cues',()=>{
  for(const x of f.invalid){const {a,notes}=sound();a.transition(x);const count=notes.length;a.progress(x,1);assert.equal(notes.length,count);assert.ok(!notes.some(n=>[165,98,261.63].includes(n[0])));}
});
console.log(`${passed} operation contract tests passed`);
