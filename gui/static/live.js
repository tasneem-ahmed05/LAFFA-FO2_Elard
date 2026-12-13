// Pure, scenario-independent presentation contracts. No policy selection or simulation calls.
export const controllerNames={q_learning:'Q-Learning',sarsa:'SARSA',expected_sarsa:'Expected SARSA',ensemble:'Ensemble',baseline:'Rule-based baseline'};
export const actionNames={IDLE:'Idle',CAPTURE:'Capture',RECHARGE:'Recharge',TRANSMIT:'Transmit'};
export function conditions(s){return {cloud:s.cloudy&&s.missions.some(m=>m.status==='pending'),obstructed:s.cloudy&&s.capture_target_id!=null,outage:s.outage_left>0,low:s.battery>0&&s.battery<=Math.max(s.config.capture_cost,s.config.transmit_cost),depleted:s.termination_reason==='battery_depleted',emergency:s.missions.some(m=>m.kind==='emergency'&&m.status==='pending')};}
// Order is the presentation priority. Simultaneous facts stay available in telemetry.
export function challengeEvents(frame){
  const s=frame.snapshot,b=frame.transition?.pre_snapshot,c=conditions(s),events=s.events,out=[];
  const add=(kind,title,detail)=>out.push({kind,title,detail});
  if(s.terminated)return out;
  const expired=events.filter(e=>e.type==='mission_expired');
  if(expired.length)add('expired',`Mission ${expired.map(e=>e.mission_id).join(', ')} deadline missed`,`Mission ${expired.map(e=>e.mission_id).join(', ')} was not delivered in time.`);
  const urgent=events.filter(e=>e.type==='mission_arrived'&&e.kind==='emergency');
  if(urgent.length)add('emergency','Urgent observation requested',`Mission ${urgent[0].mission_id} · high priority · deadline step ${urgent[0].deadline}`);
  if(events.some(e=>e.type==='ground_station_failed'))add('outage','Communication temporarily unavailable',s.storage_used?'The observation remains stored onboard.':'Earth reception is temporarily offline.');
  if(events.some(e=>e.type==='ground_station_restored'))add('recovery','Ground station restored',s.ground_available?'Contact window open. Transmission still requires an agent decision.':'Waiting for a communication window. No data has been delivered by recovery.');
  if(c.low&&(!b||!conditions(b).low))add('low','Battery running low',`${s.battery} of ${s.battery_capacity} energy units remain.`);
  if(c.obstructed&&(!b||!conditions(b).obstructed))add('cloud','Clouds blocking observation',`Mission ${s.capture_target_id} is in view, but imaging is currently unavailable.`);
  if(b&&conditions(b).obstructed&&events.some(e=>e.type==='cloud_changed'&&!e.cloudy))add('clear','Observation skies clearing','Cloud obstruction has lifted. Other capture requirements still apply.');
  return out;
}
export function resultSummary(frame){
  const s=frame.snapshot;if(!s.terminated)return null;
  const m=s.metrics,percent=(m.weighted_delivery_fraction*100).toFixed(1),required=(s.config.success_threshold*100).toFixed(0);
  return {success:m.success,title:m.success?'Mission Successful.':'Mission Unsuccessful.',reason:s.termination_reason==='battery_depleted'?'Battery depleted. The spacecraft ran out of energy before completing the episode.':m.success?`The spacecraft completed the episode and delivered ${percent}% of offered mission priority, meeting the ${required}% requirement.`:`The spacecraft completed the episode with power remaining, but delivered ${percent}% of offered mission priority. At least ${required}% was required.`,percent,required};
}
export class DecisionTrail{
  constructor(){this.session=null;this.revision=-1;this.entries=[];}
  accept(frame){
    const identity=frame.session_id+':'+frame.episode_id;
    if(this.session!==identity){this.session=identity;this.revision=-1;this.entries=[];}
    if(frame.revision<=this.revision)return;this.revision=frame.revision;
    const t=frame.transition;if(!t?.executed_action||!t.executed_decision)return;
    this.entries.push({step:t.post_snapshot.tick,action:t.executed_action.name,votes:frame.settings.agent==='ensemble'?t.executed_decision.recommendations.map(r=>({agent:r.agent,action:r.action.name})):[]});
    this.entries=this.entries.slice(-6);
  }
}
