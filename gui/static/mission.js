// Presentation contracts. These functions never select an action or change a mission.
import {transitionPlan} from './scene/transition.js';

export function captureRecord(frame) {
  const plan=transitionPlan(frame);
  if(!plan?.success || plan.action!=='CAPTURE')return null;
  const before=plan.before.missions.find(m=>m.id===plan.mission_id);
  const after=plan.after.missions.find(m=>m.id===plan.mission_id);
  if(!before || before.status!=='pending' || !after)return null;
  return {mission:after, before, plan, stored:after.status==='stored' && plan.after.storage_used>0};
}

export function capturePhase(progress, stored) {
  return progress<.18?'acquire':progress<.58?'scan':progress<.76?'capture':stored?'saved':'resolved';
}

// The caller supplies an ID remembered ONLY after a confirmed, stored capture.
// A thumbnail is reference artwork; these statuses are actual simulation data.
export function observationPreview(frame, missionId, animating=false) {
  if(missionId==null)return null;
  const plan=transitionPlan(frame),state=animating&&plan?plan.before:frame.snapshot;
  const mission=state.missions.find(m=>m.id===missionId);
  if(!mission || mission.captured_at==null)return null;
  const transmitting=animating && plan?.success && plan.action==='TRANSMIT' && plan.mission_id===missionId;
  const statuses={stored:'Awaiting transmission',delivered:'Delivered to Earth',expired:'Deadline missed · not delivered',aborted:'Mission ended · not delivered'};
  if(!statuses[mission.status])return null;
  return {missionId,status:transmitting?'Sending image to Earth':statuses[mission.status],
    title:mission.status==='stored'?'Observation saved':mission.status==='delivered'?'Observation delivered':'Observation closed'};
}

export function missionRequests(snapshot) {
  return snapshot.missions.filter(m=>m.status==='pending').sort((a,b)=>b.priority-a.priority || a.deadline-b.deadline);
}

// A region in the middle of the mission's observation window, NOT a real geolocation.
// Circular mean handles custom windows crossing sector 5 -> 0 as well.
export function targetAngle(mission, config) {
  const sectors=config[mission.kind==='emergency'?'emergency_sectors':'routine_sectors'];
  if(!sectors?.length)return null;
  let x=0,y=0;
  for(const sector of sectors){const a=-Math.PI/6-sector*Math.PI/3;x+=Math.cos(a);y+=Math.sin(a);}
  return Math.hypot(x,y)<1e-8 ? -Math.PI/6-sectors[0]*Math.PI/3 : Math.atan2(y,x);
}
