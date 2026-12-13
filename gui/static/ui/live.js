import {conditions,challengeEvents,resultSummary,DecisionTrail,controllerNames,actionNames} from '../live.js';
const $=id=>document.getElementById(id),trail=new DecisionTrail();
let feedbackKey=null;
export function renderTrail(frame){
  trail.accept(frame);$('trail-controller').textContent=controllerNames[frame.settings.agent];$('trail-step').textContent=`Step ${frame.snapshot.tick}`;
  $('trail-actions').replaceChildren(...trail.entries.map((entry,i)=>{const item=document.createElement('span');item.dataset.step=entry.step;item.dataset.action=entry.action;item.className=i===trail.entries.length-1?'latest':'';const step=document.createElement('small');step.textContent=entry.step;item.append(step,document.createTextNode(actionNames[entry.action]));return item;}));
  $('trail-empty').hidden=trail.entries.length>0;
  const votes=trail.entries.at(-1)?.votes??[];$('trail-votes').hidden=!votes.length;
  $('trail-votes').textContent=votes.map(v=>`${controllerNames[v.agent]}: ${actionNames[v.action]}`).join(' · ');
}
export function toggleTrail(){const enabled=$('decision-trail').hidden;$('decision-trail').hidden=!enabled;$('trail-toggle').setAttribute('aria-pressed',String(enabled));document.body.classList.toggle('trail-visible',enabled);}
export function renderConditions(frame,animating=false){
  const s=animating?frame.transition?.pre_snapshot??frame.snapshot:frame.snapshot,c=conditions(s);
  $('link-status').textContent=c.outage?'Earth link unavailable':s.ground_available?'Earth in range':'Awaiting Earth contact';$('link-status').dataset.state=c.outage?'outage':s.ground_available?'available':'waiting';
  $('battery-icon').classList.toggle('energy-warning',c.low);document.body.classList.toggle('energy-depleted',c.depleted);
  if(animating){clearFeedback();return;}
  const key=frame.session_id+':'+frame.revision;if(key===feedbackKey)return;feedbackKey=key;
  const events=challengeEvents(frame);$('environment-caption').hidden=!events.length;
  if(events.length){const e=events[0];document.body.dataset.challenge=e.kind;$('environment-caption').dataset.kind=e.kind;$('environment-title').textContent=e.title;$('environment-detail').replaceChildren(...events.map((event,i)=>{const line=document.createElement('span');line.className=i?'event-secondary':'event-primary';line.textContent=i?event.title:event.detail;return line;}));$('environment-caption').getAnimations().forEach(a=>a.cancel());
    if(!matchMedia('(prefers-reduced-motion: reduce)').matches)$('environment-caption').animate([{opacity:0,transform:'translateY(8px)'},{opacity:1,transform:'translateY(0)'}],{duration:700,fill:'forwards'});
  }
  // Reuse the one existing reward readout for significant confirmed outcomes.
  const terms=frame.transition?.reward_terms??{},significant=Object.entries(terms).some(([k,v])=>k!=='step'&&k!=='step_penalty'&&Math.abs(v)>.10001);
  const reward=$('reward-reading');if(significant&&!s.terminated&&!document.querySelector('dialog[open]')){$('event-reward').append(reward);$('event-reward').hidden=false;$('event-reward').getAnimations().forEach(a=>a.cancel());$('event-reward').animate([{opacity:0},{opacity:1}],{duration:500,fill:'forwards'});}else restoreReward();
}
export function restoreReward(){if($('reward-reading').parentElement!==$('reward-home'))$('reward-home').append($('reward-reading'));$('event-reward').hidden=true;}
export function clearFeedback(){ delete document.body.dataset.challenge; $('environment-caption').hidden=true;$('environment-caption').getAnimations().forEach(a=>a.cancel());$('event-reward').getAnimations().forEach(a=>a.cancel());restoreReward(); }
export function renderResults(frame){
  const s=frame.snapshot,r=resultSummary(frame);if(!r)return;
  for(const prefix of ['ending','results']){$(prefix+'-title').textContent=r.title;$(prefix+'-reason').textContent=r.reason;}
  $('results-outcome').textContent=r.success?'OBJECTIVE ACHIEVED':'MISSION DEBRIEF';
  const values={controller:controllerNames[frame.settings.agent],scenario:frame.settings.scenario.replaceAll('_',' '),reward:s.total_reward.toFixed(2),steps:`${s.tick} / ${s.config.horizon}`,delivered:s.metrics.missions_delivered,missed:s.metrics.missions_missed,weighted:r.percent+'%',battery:`${s.battery} / ${s.battery_capacity}`,termination:s.termination_reason==='battery_depleted'?'Battery depleted':'Episode limit reached'};
  for(const [key,value] of Object.entries(values))$('result-'+key).textContent=value;
  $('result-weight-note').textContent=`Priority delivered: ${s.metrics.priority_delivered} / ${s.metrics.priority_offered} · Required: ${r.required}%`;
  document.body.dataset.outcome=r.success?'success':s.termination_reason==='battery_depleted'?'depleted':'unmet';
}
