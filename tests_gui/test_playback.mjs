// Person 4 — GUI Integration: browser-independent race/scheduling/effect-contract tests.
import assert from 'node:assert/strict';
import {Playback} from '../gui/static/playback.js';
import {transitionPlan} from '../gui/static/scene/transition.js';
import {mechanismText} from '../gui/static/ui/hud.js';
import {MissionAudio} from '../gui/static/audio.js';
import {missionStory, resourceStory} from '../gui/static/ui/story.js';
import {readFileSync} from 'node:fs';

const defer = () => { let resolve; const promise = new Promise(r => resolve = r); return {promise, resolve}; };
const frame = (tick = 0, id = 'one') => ({session_id:id, revision:tick, snapshot:{tick,terminated:tick >= 3}});
let passed = 0;
async function test(name, run) { await run(); console.log('PASS ' + name); passed++; }
function player(overrides = {}) {
  let current = frame(); const shown = [], errors = [];
  const api = {start:async () => frame(0,'new'),step:async f => (current=frame(f.revision+1,f.session_id)),read:async () => current,remove:() => {}};
  const p = new Playback({api:{...api,...overrides}, visuals:{animate:async()=>{},cancel:()=>{}},onFrame:f=>shown.push(f),onStatus:()=>{},onTransition:()=>{},onError:e=>errors.push(e)});
  p.frame = current;
  return {p,shown,errors};
}
await test('Next Step serializes rapid requests', async () => {
  const pending = defer(); let calls=0;
  const {p}=player({step:()=>{calls++;return pending.promise;}});
  const first=p.step(); await p.step(); await p.step(); assert.equal(calls,1);
  pending.resolve(frame(1)); await first; assert.equal(p.frame.snapshot.tick,1);
});
await test('Pause permits committed step but never schedules another', async () => {
  const pending=defer();let calls=0;const {p}=player({step:()=>{calls++;return pending.promise;}});
  p.play();p.pause();pending.resolve(frame(1));await new Promise(r=>setTimeout(r,70));
  assert.equal(calls,1);assert.equal(p.running,false);
});
await test('Autoplay stops at terminal', async () => {
  const {p}=player();p.play();await new Promise(r=>setTimeout(r,140));
  assert.equal(p.frame.snapshot.tick,3);assert.equal(p.running,false);await p.step();assert.equal(p.frame.snapshot.tick,3);
});
await test('Reset ignores an obsolete in-flight response', async () => {
  const pending=defer();const {p,shown}=player({step:()=>pending.promise});
  const first=p.step();await p.replace({});pending.resolve(frame(1));await first;
  assert.equal(p.frame.session_id,'new');assert.equal(p.frame.snapshot.tick,0);assert.equal(shown.length,1);
});
await test('Old create-session response cannot replace a newer reset', async () => {
  const old=defer();let count=0;const {p}=player({start:()=>++count===1?old.promise:Promise.resolve(frame(0,'latest'))});
  const first=p.replace({});await p.replace({});old.resolve(frame(0,'obsolete'));await first;
  assert.equal(p.frame.session_id,'latest');
});
await test('Reset cancels an obsolete visual transition', async () => {
  const visual=defer();const {p}=player();let canceled=0;
  p.visuals={animate:()=>visual.promise,cancel:()=>{canceled++;visual.resolve(false);}};
  const step=p.step();await Promise.resolve();await p.replace({});await step;
  assert.equal(p.frame.session_id,'new');assert.ok(canceled>0);
});
await test('Ambiguous network failure reads state without retrying step', async () => {
  let calls=0;const {p,errors}=player({step:async()=>{calls++;throw new Error('timeout');},read:async()=>frame(1)});
  await p.step();assert.equal(p.frame.snapshot.tick,1);assert.equal(calls,1);assert.equal(errors.length,1);assert.equal(p.running,false);
});
await test('Unavailable recovery blocks playback until reset', async () => {
  const {p}=player({step:async()=>{throw Error('offline');},read:async()=>{throw Error('offline');}});
  await p.step();p.play();assert.equal(p.blocked,true);assert.equal(p.running,false);await p.replace({});assert.equal(p.blocked,false);
});
await test('All requested speeds govern transition duration', async () => {
  const {p}=player();const seen=[];p.visuals.animate=async(_,ms)=>seen.push(ms);
  for(const speed of [.5,1,2,5]){p.frame=frame();p.setSpeed(speed);await p.step();}
  assert.deepEqual(seen,[3200,1600,800,320]);assert.throws(()=>p.setSpeed(4));
});
await test('Reject stale response revision', async () => {
  const {p,errors}=player({step:async()=>frame(0)});await p.step();assert.equal(errors.length,1);assert.equal(p.running,false);
});
await test('Split votes are labeled as ties, never majority decisions', async () => {
  for(const method of ['sum_q_values','lowest_action_id']){
    const text=mechanismText({selection_method:method,tie_breaking:{used:true,method}});
    assert.ok(text.startsWith('Tie-break'));assert.ok(!text.includes('Majority'));
  }
  assert.equal(mechanismText({selection_method:'majority',tie_breaking:{used:false}}),'Majority voting');
});
// Recorded real environment transitions supplied by the Python verification suite.
const fixturePath=process.argv[2];
if(fixturePath){
  const fixtures=JSON.parse(readFileSync(fixturePath,'utf8'));
  await test('Human captions describe confirmed actions and their actual completion',async()=>{
    for(const [action,during,after] of [['CAPTURE','Capturing an image','Image saved onboard'],['TRANSMIT','Sending image to Earth','Image delivered successfully'],['RECHARGE','Charging from sunlight','Battery recharged'],['IDLE','Orbiting Earth','Orbiting Earth']]){
      assert.equal(missionStory(fixtures.success[action],true).title,during);
      assert.equal(missionStory(fixtures.success[action]).title,after);
    }
  });
  await test('Rejected operations never receive successful captions',async()=>{
    for(const frame of fixtures.invalid)assert.equal(missionStory(frame,true).title,'Operation unavailable');
  });
  await test('A mismatched capture event cannot claim an image was saved',async()=>{
    const frame=structuredClone(fixtures.success.CAPTURE);
    frame.transition.post_snapshot.events.find(e=>e.type==='capture').mission_id=-1;
    assert.equal(missionStory(frame).title,'Operation unavailable');
  });
  await test('Capture followed by same-tick expiration is not described as onboard storage',async()=>{
    const frame=structuredClone(fixtures.success.CAPTURE);
    frame.snapshot.missions.find(m=>m.status==='stored').status='expired';
    frame.snapshot.events.push({type:'mission_expired',mission_id:1});
    assert.equal(missionStory(frame).title,'Image captured — deadline missed');
  });
  await test('Successful operations do not imply episode success',async()=>{
    const frame=structuredClone(fixtures.success.TRANSMIT);
    frame.snapshot.terminated=true;frame.snapshot.metrics.success=false;frame.snapshot.termination_reason='horizon_reached';
    assert.equal(missionStory(frame).title,'Mission ended');
    frame.snapshot.metrics.success=true;assert.equal(missionStory(frame).title,'Mission completed');
    frame.snapshot.metrics.success=false;frame.snapshot.termination_reason='battery_depleted';
    assert.equal(missionStory(frame).title,'Mission ended — battery depleted');
  });
  await test('Weather captions require actual conditions and an observation opportunity',async()=>{
    const frame=structuredClone(fixtures.success.IDLE);frame.snapshot.battery=6;
    frame.snapshot.cloudy=true;frame.snapshot.capture_target_id=null;frame.snapshot.outage_left=0;frame.snapshot.sunlight=true;
    assert.deepEqual(missionStory(frame).conditions,[]);
    frame.snapshot.capture_target_id=1;frame.snapshot.outage_left=1;
    assert.deepEqual(missionStory(frame).conditions,['Clouds blocking observation · Mission 1','Communication temporarily unavailable']);
  });
  await test('A proposed next action is never presented as an executed action',async()=>{
    const frame=structuredClone(fixtures.success.IDLE);frame.transition=null;
    frame.next_decision.selected_action={id:1,name:'CAPTURE'};
    assert.equal(missionStory(frame,true).title,'Orbiting Earth');
  });
  await test('Simple resource indicators derive from the exact returned snapshot',async()=>{
    const s=fixtures.success.CAPTURE.snapshot,r=resourceStory(s);
    assert.equal(r.batteryPercent,Math.round(s.battery/s.battery_capacity*100));
    assert.equal(r.stored,true);assert.equal(r.delivered,s.metrics.missions_delivered);
    assert.equal(r.progress,s.tick/s.config.horizon*100);
  });
  await test('Audio is lazy and cues only confirmed successful operations',async()=>{
    for(const [name,frequency] of [['CAPTURE',660],['TRANSMIT',440],['RECHARGE',220]]){
      const sound=new MissionAudio(), tones=[];assert.equal(sound.context,null);
      sound.tone=(frequency)=>tones.push(frequency);sound.transition(fixtures.success[name]);
      assert.equal(tones[0],frequency);
    }
  });
  await test('Repeated frame rendering cannot replay operation audio',async()=>{
    const sound=new MissionAudio(), tones=[];sound.tone=(f)=>tones.push(f);
    sound.transition(fixtures.success.CAPTURE);const count=tones.length;
    sound.transition(fixtures.success.CAPTURE);assert.equal(tones.length,count);
  });
  await test('Rejected operations get an attempt cue, never a success cue',async()=>{
    for(const frame of fixtures.invalid){
      const sound=new MissionAudio(), tones=[];sound.tone=(f)=>tones.push(f);
      sound.transition(frame);assert.deepEqual(tones,[transitionPlan(frame).reasons.includes('cloud cover blocks imaging')?174:130]);
    }
  });
  await test('Every observed successful action has the expected effect',async()=>{
    for(const name of ['IDLE','CAPTURE','TRANSMIT','RECHARGE']){
      const plan=transitionPlan(fixtures.success[name]);assert.equal(plan.effect,name);assert.equal(plan.success,true);
    }
  });
  await test('Invalid capture/transmit/recharge never show a successful effect',async()=>{
    for(const frame of fixtures.invalid){const plan=transitionPlan(frame);assert.equal(plan.success,false);assert.equal(plan.effect,'ATTEMPT');}
  });
  await test('All warning classes come from actual environment outcomes',async()=>{
    const warnings=new Set(fixtures.warnings.flatMap(f=>transitionPlan(f)?.warnings??[]));
    for(const name of ['CRITICAL BATTERY','BATTERY DEPLETED','CLOUD OBSTRUCTION','COMMUNICATION OUTAGE','STORAGE FULL','MISSED DEADLINE','EPISODE UNSUCCESSFUL'])assert.ok(warnings.has(name),name);
  });
}
console.log(`${passed} tests passed`);
