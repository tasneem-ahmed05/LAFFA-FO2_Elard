// Person 4 — GUI Integration: DOM telemetry comes only from API frames.
const names={q_learning:'Q-Learning',sarsa:'SARSA',expected_sarsa:'Expected SARSA'};
const icons={q_learning:'sat',sarsa:'layers',expected_sarsa:'chart'};
import {missionStory} from './story.js';
const $=id=>document.getElementById(id);
export function mechanismText(decision) {
  if (!decision) return 'Episode terminated';
  if (decision.tie_breaking.used) return decision.tie_breaking.method === 'lowest_action_id' ? 'Tie-break · lowest action ID' : 'Tie-break · sum of Q-values';
  return decision.selection_method === 'majority' ? 'Majority voting' : decision.selection_method.replaceAll('_', ' ');
}
export function selectionExplanation(d){
  if(!d)return 'No next action: the episode has ended.';
  if(d.selection_method==='rule_based')return 'Selected by the existing rule-based baseline; no learned Q-values.';
  if(d.tie_breaking.used)return d.tie_breaking.method==='lowest_action_id'?'The member votes tied. Summed Q-values also tied, so the lowest action ID won.':'The member votes tied; the largest summed Q-value broke the tie.';
  if(d.selection_method==='majority')return 'The action received the most recorded member votes among available actions.';
  const r=d.recommendations[0],best=Math.max(...d.valid_actions.map(i=>r.q_values[i])),ties=d.valid_actions.filter(i=>r.q_values[i]===best);
  return (ties.length>1?'The highest available Q-values tied; the controller used its seeded tie selection.':'The action has the highest learned Q-value among available actions.')+(r.state_seen?'':' This state is unseen; its Q-values are initialized to zero.');
}
function text(id,value){$(id).textContent=value;}
export function renderHUD(frame) {
  const s=frame.snapshot,d=frame.next_decision,t=frame.transition;
  text('technical-progress',`${s.tick} of ${s.config.horizon} steps · ${s.metrics.missions_delivered} delivered · ${s.metrics.missions_missed} missed · ${(s.metrics.weighted_delivery_fraction*100).toFixed(1)}% priority delivered`);
  text('technical-last',t?`${t.executed_action.name.charAt(0)+t.executed_action.name.slice(1).toLowerCase()} · step ${s.tick}`:'No action executed yet');
  const story=missionStory(frame),missed=s.events.filter(e=>e.type==='mission_expired').map(e=>e.mission_id);
  const deadlineOutcome=missed.length&&!story.detail.includes('deadline')?`Mission ${missed.join(', ')} missed its delivery deadline.`:'';
  text('technical-outcome',t?[story.title,story.detail,deadlineOutcome].filter(Boolean).join(' · '):'The controller has not executed an action.');
  text('battery',`${s.battery} / ${s.battery_capacity}`);text('storage',`${s.storage_used} / ${s.storage_capacity}`);
  text('sector',`${s.sector} · ${s.orbit_sectors} sectors`);text('tick',`${s.tick} / ${s.config.horizon}`);
  text('reward',t?.reward==null?'—':(t.reward>0?'+':'')+t.reward.toFixed(1));
  text('total',(s.total_reward>0?'+':'')+s.total_reward.toFixed(1));
  text('status-label',s.terminated?(s.metrics.success?'SUCCESS':'ENDED'):'PAUSED');
  text('mission-status',s.terminated?s.termination_reason.replaceAll('_',' '):s.capture_target_id?'Observation window open':'Mission in progress');
  text('delivered',`${s.metrics.missions_delivered} delivered`);
  $('battery-meter').replaceChildren(...Array.from({length:s.battery_capacity},(_,i)=>{const e=document.createElement('i');if(i<s.battery)e.className='filled';return e;}));
  $('storage-meter').firstElementChild.style.width=(s.storage_used/s.storage_capacity*100)+'%';
  text('sunlight',s.sunlight?'Sunlight available':'Eclipse');text('communication',s.ground_available?'Link available':s.outage_left?'Station outage':'No contact');
  text('cloud',s.cloudy?'Cloud cover':'Clear sky');text('ground',s.ground_window?'In contact window':'Outside window');
  const active=frame.readable.active_missions;
  $('missions').replaceChildren(...active.map(m=>{const row=document.createElement('div');row.className='mission-item'+(m.kind==='emergency'?' urgent':'');const a=document.createElement('b');a.textContent=`${m.kind==='emergency'?'Emergency':'Routine'} · P${m.priority}`;const b=document.createElement('span');b.textContent=`${m.status} · ${m.ticks_remaining} ticks left`;row.append(a,b);return row;}));
  if(!active.length)$('missions').textContent='No active missions';
  const recs=d?.recommendations??[];
  $('decisions').replaceChildren(...recs.map(({agent:id})=>{const row=document.createElement('div');row.className='agent-row';row.innerHTML=`<svg><use href="#icon-${icons[id]}"/></svg><span>${names[id]}</span>`;const b=document.createElement('b');const rec=recs.find(r=>r.agent===id);b.textContent=rec?rec.action.name:s.terminated?'ENDED':'NOT SELECTED';if(!rec)b.className='unavailable';row.append(b);return row;}));
  const ensemble=frame.settings.agent==='ensemble';
  $('decisions').hidden=!ensemble;
  text('final-title','Next selected action');
  text('final-action',d?.selected_action.name??'COMPLETE');
  text('vote-count',ensemble&&d?`${d.votes[d.selected_action.name]} / 3 votes`:ensemble?'— / 3 votes':frame.settings.agent==='baseline'?'RULE-BASED':'GREEDY POLICY');
  text('mechanism',selectionExplanation(d));
  text('progress-label',`${s.tick} / ${s.config.horizon}`);$('progress-fill').style.width=(s.tick/s.config.horizon*100)+'%';
  $('timeline').replaceChildren(...Array.from({length:6},(_,i)=>{const e=document.createElement('span');e.textContent=i;e.className=i===s.sector?'current':'';return e;}));
  const table=document.createElement('table');table.innerHTML='<thead><tr><th>Agent</th><th>Idle</th><th>Capture</th><th>Transmit</th><th>Recharge</th></tr></thead>';
  for(const rec of recs){const row=document.createElement('tr');const name=document.createElement('td');name.textContent=names[rec.agent]+(rec.state_seen?'':' *');row.append(name);rec.q_values.forEach((v,i)=>{const cell=document.createElement('td');cell.textContent=v.toFixed(2);if(!s.action_mask[i])cell.className='invalid';row.append(cell);});table.append(row);}
  const availability=document.createElement('tr');availability.innerHTML='<td>Available</td>';for(const valid of s.action_mask){const cell=document.createElement('td');cell.textContent=valid?'Yes':'No';availability.append(cell);}table.append(availability);
  $('q-values').replaceChildren(table);
  $('raw-decision').textContent=JSON.stringify(d,null,2);
  const info=document.createElement('p');info.textContent=frame.readable.actions.filter(a=>!a.valid).map(a=>`${a.name}: ${a.reasons.join(', ')}`).join(' · ');$('q-values').append(info);
  if(recs.some(r=>!r.state_seen)){const note=document.createElement('p');note.textContent='* Unseen state; zeros are initialization.';$('q-values').append(note);}
}
