// Pure presentation rules. Never choose actions or infer an agent's motivation.
import {transitionPlan} from '../scene/transition.js';

export function missionStory(frame, animating=false) {
  const plan=transitionPlan(frame),after=frame.snapshot;
  const state=animating&&plan?plan.before:after;
  const conditions=[];
  if(state.battery>0&&state.battery<=Math.max(state.config.capture_cost,state.config.transmit_cost))conditions.push('Battery running low');
  if(state.cloudy&&state.capture_target_id!=null)conditions.push(`Clouds blocking observation · Mission ${state.capture_target_id}`);
  if(state.outage_left>0)conditions.push('Communication temporarily unavailable');
  for(const m of state.missions.filter(m=>m.kind==='emergency'&&m.status==='pending'))conditions.push(`Emergency ${m.id} · P${m.priority} · ${Math.max(0,m.deadline-state.tick)} steps left`);
  if(!conditions.length&&!state.sunlight)conditions.push('Passing through Earth’s shadow');
  let title='Orbiting Earth',detail='';
  if(!animating&&after.terminated){
    title=after.metrics.success?'Mission completed':after.termination_reason==='battery_depleted'?'Mission ended — battery depleted':'Mission ended';
    detail=after.metrics.success?'Mission goals achieved.':after.termination_reason==='battery_depleted'?'The satellite has run out of power.':'Some mission goals were not met.';
  }else if(plan){
    if(!plan.success){
      title='Operation unavailable';
      detail=plan.reasons.includes('cloud cover blocks imaging')?'Clouds blocked this observation.':plan.reasons.includes('ground station unavailable')?'Communication is temporarily unavailable.':plan.reasons.includes('insufficient battery')?'Not enough battery for this operation.':'The operation could not be completed.';
    }else if(plan.action==='CAPTURE'){
      const mission=after.missions.find(m=>m.id===plan.mission_id);
      title=animating?'Capturing an image':mission?.status==='stored'?'Image saved onboard':mission?.status==='expired'?'Image captured — deadline missed':'Image captured';
      detail=animating?'Recording an Earth observation.':mission?.status==='stored'?'Ready to send when Earth is in range.':mission?.status==='expired'?'The image was not delivered before its deadline.':'';
    }else if(plan.action==='TRANSMIT'){
      title=animating?'Sending image to Earth':'Image delivered successfully';
      detail=animating?'Transferring the observation.':'The observation reached Earth on time.';
    }else if(plan.action==='RECHARGE'){
      title=animating?'Charging from sunlight':'Battery recharged';
      detail=animating?'Solar energy is replenishing the battery.':'';
    }
  }
  // A completed operation can coexist with a new cloud/outage condition. Keep them separate.
  if(plan?.success&&plan.mission_id!=null&&['CAPTURE','TRANSMIT'].includes(plan.action))detail=`Mission ${plan.mission_id} · ${detail}`;
  return {title,detail,conditions};
}

export function resourceStory(snapshot){
  return {batteryPercent:Math.round(snapshot.battery/snapshot.battery_capacity*100),
    stored:snapshot.storage_used>0,delivered:snapshot.metrics.missions_delivered,
    offered:snapshot.metrics.missions_offered,progress:Math.min(100,snapshot.tick/snapshot.config.horizon*100)};
}

export function renderStory(frame,animating=false){
  const story=missionStory(frame,animating),state=animating?frame.transition?.pre_snapshot??frame.snapshot:frame.snapshot;
  const resources=resourceStory(state),$=id=>document.getElementById(id);
  $('action-status').textContent=story.title;$('story-detail').textContent=story.detail;
  $('warnings').replaceChildren(...story.conditions.map(text=>{const span=document.createElement('span');span.textContent=text;return span;}));
  $('live-battery').textContent=resources.batteryPercent+'%';
  $('battery-icon-fill').style.width=resources.batteryPercent+'%';
  $('battery-icon').classList.toggle('low',resources.batteryPercent<=33);
  $('battery-icon').setAttribute('aria-label',`Battery ${resources.batteryPercent}%`);
  $('live-storage').textContent=resources.stored?'Image onboard':'Storage empty';
  $('image-icon').classList.toggle('occupied',resources.stored);
  $('live-delivered').textContent=`${resources.delivered} delivered`;
  document.querySelector('.delivery-check').textContent=resources.delivered?'✓':'○';
  $('mission-dots').replaceChildren(...Array.from({length:resources.offered},(_,i)=>{const dot=document.createElement('i');dot.className=i<resources.delivered?'complete':'';return dot;}));
  $('mission-dots').setAttribute('aria-label',`${resources.delivered} of ${resources.offered} offered missions delivered`);
  $('live-progress').style.width=resources.progress+'%';
  $('mission-progress').setAttribute('aria-valuenow',String(resources.progress));
}
