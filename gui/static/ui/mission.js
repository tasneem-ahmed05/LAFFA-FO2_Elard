import {captureRecord,capturePhase,missionRequests,observationPreview} from '../mission.js';
import {renderStory} from './story.js';
const $=id=>document.getElementById(id);
let session=null, arrivalKey=null, lastPhase=null, previewId=null, dismissedId=null;
function renderPreview(frame,animating){
  const record=!animating&&captureRecord(frame);
  if(record?.stored)previewId=record.mission.id;
  const preview=observationPreview(frame,previewId,animating),panel=$('onboard-record');
  panel.hidden=!preview||dismissedId===previewId;
  if(!preview)return;
  panel.dataset.missionId=String(preview.missionId);
  $('record-id').textContent=`MISSION ${preview.missionId} / OBSERVATION`;
  $('preview-title').textContent=preview.title;$('preview-status').textContent=preview.status;
  if(!$('observation-preview').getAttribute('src'))$('observation-preview').src='/static/assets/earth/observation.jpg';
}
$('dismiss-preview').addEventListener('click',()=>{dismissedId=previewId;$('onboard-record').hidden=true;});
$('observation-preview').addEventListener('error',()=>{$('observation-preview').hidden=true;$('preview-history').textContent='Reference image unavailable · capture confirmed';});

export function renderMission(frame,animating=false){
  if(session!==frame.session_id){session=frame.session_id;arrivalKey=null;lastPhase=null;previewId=null;dismissedId=null;$('observation-preview').removeAttribute('src');$('observation-preview').hidden=false;$('preview-history').textContent='Captured and saved onboard';}
  const state=animating?frame.transition?.pre_snapshot??frame.snapshot:frame.snapshot;
  const requests=missionRequests(state),stored=state.missions.find(m=>m.status==='stored');
  const mission=(animating?captureRecord(frame)?.before:null)??stored??requests[0];
  const waiting=stored?requests.length:Math.max(0,requests.length-1);
  $('request-brief').hidden=!mission;
  if(mission){
    $('request-brief').dataset.missionId=String(mission.id);
    $('request-kind').textContent=stored?'OBSERVATION ONBOARD':mission.kind==='emergency'?'URGENT OBSERVATION REQUEST':'EARTH OBSERVATION REQUEST';
    $('request-title').textContent=`Mission ${mission.id} · ${mission.kind==='emergency'?'Emergency':'Routine'}`;
    $('request-description').textContent=stored?'Deliver the stored observation to Earth.':'Capture the marked region and deliver its image to Earth.';
    $('request-meta').textContent=`Priority ${mission.priority} · ${stored?'Stored onboard':state.cloudy&&state.capture_target_id===mission.id?'Observation blocked by clouds':state.capture_target_id===mission.id?'Ready to observe':'Awaiting observation window'}${waiting?' · '+waiting+' waiting':''}`;
    const remaining=Math.max(0,mission.deadline-state.tick),lifetime=Math.max(1,mission.deadline-mission.created_at);
    $('deadline-fill').style.width=`${Math.min(100,remaining/lifetime*100)}%`;
    $('deadline-label').textContent=`${remaining} ${remaining===1?'step':'steps'} remaining · deadline step ${mission.deadline}`;
    $('deadline-track').setAttribute('aria-label',`${remaining} simulation steps until delivery deadline`);
  }
  renderPreview(frame,animating);
  if(!animating){
    $('capture-sequence').hidden=true;lastPhase=null;
    const arrivals=state.events.filter(e=>e.type==='mission_arrived');
    const key=`${frame.session_id}:${frame.revision}`;
    if(document.body.dataset.view==='live'&&arrivals.length&&arrivalKey!==key){arrivalKey=key;
      $('request-arrival').textContent=arrivals.some(e=>e.kind==='emergency')?'Urgent observation requested':arrivals.length>1?'New observation requests':'New observation requested';
      // Restart a finite visual announcement; no timer can mutate the environment.
      $('request-arrival').getAnimations().forEach(a=>a.cancel());
      if(!matchMedia('(prefers-reduced-motion: reduce)').matches)$('request-arrival').animate([{opacity:0,transform:'translateY(8px)'},{opacity:1,offset:.12,transform:'translateY(0)'},{opacity:1,offset:.75},{opacity:0}],{duration:3800,fill:'forwards'});
    }
  }
}

export function renderCaptureProgress(frame,progress){
  const record=captureRecord(frame);if(!record)return;
  const phase=capturePhase(progress,record.stored);
  $('capture-sequence').hidden=false;$('capture-sequence').dataset.phase=phase;
  $('capture-track-fill').style.width=`${Math.min(100,progress*100)}%`;
  if(phase===lastPhase)return;lastPhase=phase;
  const names={acquire:'Framing the observation',scan:'Capturing an image',capture:'Observation recorded',saved:'Image saved onboard',resolved:record.mission.status==='expired'?'Image captured — deadline missed':'Observation closed'};
  const details={acquire:'Optical field of view',scan:'Scanning the requested region',capture:'Capture confirmed by the satellite',saved:'Stored locally · waiting to send to Earth',resolved:'The observation is no longer available for delivery'};
  if(phase==='saved'||phase==='resolved'){
    renderStory(frame);renderMission(frame);lastPhase=phase;$('capture-sequence').hidden=false;

  }
  $('action-status').textContent=names[phase];$('story-detail').textContent=`Mission ${record.mission.id} · ${details[phase]}`;
  $('capture-stage').textContent={acquire:'01 / FRAME',scan:'02 / SCAN',capture:'03 / CAPTURE',saved:'04 / SAVED',resolved:'04 / RESOLVED'}[phase];
}
export function clearMissionPresentation(){
  $('capture-sequence').hidden=true;$('request-arrival').getAnimations().forEach(a=>a.cancel());$('request-arrival').style.opacity=0;lastPhase=null;
}
