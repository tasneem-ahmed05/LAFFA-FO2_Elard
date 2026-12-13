import {operationRecord,operationPhase,operationBattery} from '../operations.js';
import {renderStory} from './story.js';
import {renderMission} from './mission.js';
const $=id=>document.getElementById(id);
let lastKey=null;
export function clearOperationPresentation(){
  lastKey=null;document.body.removeAttribute('data-operation');
  $('operation-sequence').hidden=true;$('battery-icon').classList.remove('charging');
}
export function renderOperationProgress(frame,p){
  const record=operationRecord(frame);if(!record)return;
  const phase=operationPhase(record,p),key=`${frame.session_id}:${frame.revision}:${phase}`;
  document.body.dataset.operation=phase;
  $('operation-sequence').hidden=false;
  $('operation-progress').style.width=`${p*100}%`;
  const value=operationBattery(record,p),percent=Math.round(value/record.plan.after.battery_capacity*100);
  $('live-battery').textContent=percent+'%';$('battery-icon-fill').style.width=percent+'%';
  $('battery-icon').classList.toggle('charging',record.kind==='charge'&&p<.8);
  $('battery-icon').setAttribute('aria-label',`${record.kind==='charge'?'Charging':'Battery'}: ${record.plan.before.battery} to ${record.plan.after.battery} units; visual progress ${percent}%`);
  if(key===lastKey)return;lastKey=key;
  if(phase==='restored'||phase==='delivered'){
    renderStory(frame);renderMission(frame);
  }
  const titles={sunlight:'Turning toward the sunlight',charging:'Charging from sunlight',restored:'Energy restored',link:'Preparing the observation for Earth',sending:'Sending image to Earth',approach:'Following the signal to Earth',receiving:'Earth is receiving the observation',delivered:'Image delivered successfully',return:'Returning to orbit'};
  $('action-status').textContent=titles[phase];
  $('story-detail').textContent=record.kind==='charge'?'Solar energy replenishes the battery.':`Mission ${record.mission.id} · ${phase==='delivered'||phase==='return'?'Delivery confirmed by the environment':'The same observation captured and stored onboard'}`;
  $('operation-label').textContent=record.kind==='charge'?'SOLAR RECHARGE':`EARTHLINK / OBSERVATION ${record.mission.id}`;
  $('operation-stages').textContent=record.kind==='charge'?(phase==='restored'?'Power restored · ready for the next operation':'Sunlight → solar arrays → battery'):(p<.72?'Stored onboard → transmitting → Earth':'Stored onboard → transmitted → received');
  $('ground-note').hidden=record.kind!=='transmit';
}
