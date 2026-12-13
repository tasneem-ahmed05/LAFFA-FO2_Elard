// Confirmed operational presentation; never selects actions or advances simulation.
import {transitionPlan} from './scene/transition.js';
export function operationRecord(frame){
  const plan=transitionPlan(frame);
  if(!plan?.success)return null;
  if(plan.action==='RECHARGE' && plan.before.action_mask[3] && plan.before.sunlight && plan.after.battery>plan.before.battery)
    return {kind:'charge',plan,mission:null};
  if(plan.action==='TRANSMIT' && plan.before.action_mask[2]){
    const before=plan.before.missions.find(m=>m.id===plan.mission_id);
    const mission=plan.after.missions.find(m=>m.id===plan.mission_id);
    if(before?.status==='stored' && before.captured_at!=null && mission?.status==='delivered' && plan.after.storage_used===0)
      return {kind:'transmit',plan,mission};
  }
  return null;
}
export function operationPhase(record,p){
  if(!record)return 'none';
  if(record.kind==='charge')return p<.16?'sunlight':p<.8?'charging':'restored';
  return p<.16?'link':p<.38?'sending':p<.58?'approach':p<.72?'receiving':p<.86?'delivered':'return';
}
export function operationBattery(record,p){
  const {before,after}=record.plan;
  const t=Math.min(1,Math.max(0,(p-.16)/(record.kind==='charge'?.64:.56)));
  return before.battery+(after.battery-before.battery)*t;
}
