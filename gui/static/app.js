import {createScene} from './scene/scene.js';
import {api, request} from './api.js';
import {Playback} from './playback.js';
import {renderHUD} from './ui/hud.js';
import {renderTransition, renderResourceProgress} from './ui/transition.js';
import {renderOperationProgress,clearOperationPresentation} from './ui/operations.js';
import {renderMission,renderCaptureProgress,clearMissionPresentation} from './ui/mission.js';
import {renderTrail,toggleTrail,renderConditions,clearFeedback,restoreReward,renderResults} from './ui/live.js';
import {challengeEvents} from './live.js';
import {MissionAudio} from './audio.js';

const $ = id => document.getElementById(id);
const names = {ensemble:'Ensemble',q_learning:'Q-Learning',sarsa:'SARSA',expected_sarsa:'Expected SARSA',baseline:'Rule-based baseline'};
const clone = value => JSON.parse(JSON.stringify(value));
let scene=null, view='menu', presets=[], catalog=[], launching=false, launchGeneration=0;
let endingKey=null;
let resultOffset=0, resultGeneration=0, resultsCatalogLoaded=false;
let draft={agent:'ensemble',scenario:'normal',seed:20000,policy_seed:12345,parameters:{}};
const audio = new MissionAudio(() => {
  const enabled=audio.context?.state==='running'&&!audio.muted&&audio.volume>0;
  $('audio-toggle').textContent=enabled?'Sound on':'Sound off';
  $('audio-toggle').setAttribute('aria-pressed',String(enabled));
});
function notice(message='',error=false){$('notice').textContent=message;$('notice').classList.toggle('error',error);}
function status(player){
  const ready=Boolean(scene&&view==='live'&&player.frame&&!player.blocked&&!launching&&!document.body.classList.contains('context-lost'));
  const ended=player.frame?.snapshot.terminated;
  $('play').disabled=!ready||ended||player.running;
  $('pause').disabled=!player.running&&!(launching&&view==='live');
  $('step').disabled=!ready||ended||player.busy||player.running;
  // Reset must remain available when a network recovery has blocked stepping.
  $('reset').disabled=!scene||!player.frame||launching||view!=='live'||document.body.classList.contains('context-lost');
  $('status-label').textContent=ended?(player.frame.snapshot.metrics.success?'MISSION SUCCESS':'MISSION ENDED'):player.busy?'IN PROGRESS':player.running?'LIVE':'PAUSED';
  $('live-state-label').textContent=ended?'Finished':player.busy&&player.pauseRequested&&!launching?'Pausing — finishing current action':player.busy&&!launching?'Finishing current action':player.running?'Live mission':launching?'Preparing mission':'Paused';
  $('begin').disabled=!scene||launching||!presets.length||!catalog.find(a=>a.id===$('agent').value)?.available;
}
function showFrame(frame){
  clearOperationPresentation();renderHUD(frame);renderTrail(frame);renderTransition(frame);renderMission(frame);scene?.update(frame.snapshot);
  if(view==='live'){renderConditions(frame);audio.settle(frame);}
  $('mission-heading').textContent=names[frame.settings.agent]+' / '+frame.settings.scenario.replaceAll('_',' ');
  $('settings-badge').textContent=`ENV SEED ${frame.settings.seed} · POLICY ${frame.settings.policy_seed}`;
  $('connection').textContent='Backend connected';
  $('raw-metrics').textContent=JSON.stringify(frame.snapshot.metrics,null,2);
  $('raw-telemetry').textContent=JSON.stringify(frame.snapshot,null,2);
  if(frame.snapshot.terminated&&view==='live')finishMission(frame);
  status(playback);
}
const playback=new Playback({api,
  visuals:{async animate(frame,duration){
    if(!scene)return;
    const completed=await scene.transition(frame,duration,(p,plan)=>{renderResourceProgress(p,plan);renderCaptureProgress(frame,p);renderOperationProgress(frame,p);audio.progress(frame,p);});
    const event=challengeEvents(frame)[0];
    if(completed&&event&&!frame.snapshot.terminated){
      clearOperationPresentation();renderHUD(frame);renderTransition(frame);renderMission(frame);renderConditions(frame);audio.settle(frame);
      await scene.hold(Math.max(900,(event.kind==='cloud'||event.kind==='clear'?1400:2600)/playback.speed));
    }
  },cancel:()=>{scene?.cancel();audio.cancelEffects();clearMissionPresentation();clearOperationPresentation();clearFeedback();}},
  onFrame:showFrame,onStatus:status,
  onTransition(frame){renderTrail(frame);renderConditions(frame,true);renderHUD(frame);
    $('raw-metrics').textContent=JSON.stringify(frame.snapshot.metrics,null,2);$('raw-telemetry').textContent=JSON.stringify(frame.snapshot,null,2);
    renderTransition(frame,true);renderMission(frame,true);audio.transition(frame);},
  onError(error){$('connection').textContent='Connection interrupted';notice(error.message+'. Playback stopped. Restart to reconnect.',true);$('prepare-error').textContent=error.message;}
});
function showOverlays(show=true){document.body.classList.toggle('overlays-hidden',!show);$('restore-overlays').hidden=show;}
function setView(next){
  view=next;document.body.dataset.view=next;
  $('brand').disabled=next==='ending'||next==='results';
  $('ending-ui').hidden=next!=='ending';$('results-ui').hidden=next!=='results';
  $('main-menu').hidden=next!=='menu';$('menu-caption').hidden=next!=='menu';
  $('explore-ui').hidden=next!=='explore';$('intro-ui').hidden=next!=='intro';$('live-ui').hidden=next!=='live';
  $('context-label').textContent=next==='ending'||next==='results'?'MISSION COMPLETE':next==='live'?'EARTH OBSERVATION':next==='intro'?'MISSION APPROACH':next==='explore'?'EXPLORE / PREVIEW':'A LITTLE TRIP. A SMARTER ORBIT.';
  scene?.setMode(next);audio.setMode(next);showOverlays();status(playback);
}
function discardSession(){
  endingKey=null;clearFeedback();
  playback.pause();++playback.generation;scene?.cancel();audio.cancelEffects();clearMissionPresentation();clearOperationPresentation();
  const previous=playback.frame;playback.frame=null;playback.busy=false;playback.blocked=false;
  if(previous)api.remove(previous.session_id);
}
function menu(){
  ++launchGeneration;launching=false;
  for(const dialog of document.querySelectorAll('dialog[open]'))dialog.close();
  discardSession();setView('menu');notice();$('launch').focus();
}
async function finishMission(frame){
  const key=frame.session_id+':'+frame.revision;if(endingKey===key)return;endingKey=key;
  playback.pause();clearFeedback();clearMissionPresentation();clearOperationPresentation();notice();
  for(const dialog of document.querySelectorAll('dialog[open]'))dialog.close();
  renderResults(frame);setView('ending');audio.ending(frame);
  const finished=await scene.finish(frame.snapshot);
  if(!finished||endingKey!==key||view!=='ending')return;
  setView('results');$('results-title').focus();
}
function restartMission(){if(playback.frame){endingKey=null;const settings=clone(playback.frame.settings);delete settings.robustness;$('prepare-camera').value=$('camera-mode').value;launch(settings,false);}}
$('result-restart').addEventListener('click',restartMission);$('result-home').addEventListener('click',menu);
$('trail-toggle').addEventListener('click',toggleTrail);
function fillConfig(){
  const preset=presets.find(p=>p.id===$('scenario').value)?.config;if(!preset)return;
  const config={...preset,...draft.parameters};
  $('env-seed').value=draft.seed;$('policy-seed').value=draft.policy_seed;
  $('initial-battery').max=config.battery_capacity;
  for(const [id,key] of [['initial-battery','initial_battery'],['cloud-probability','cloud_probability'],['outage-probability','outage_probability'],['emergency-probability','emergency_probability']])$(id).value=config[key];
}
async function loadCatalog(){
  try{
    [presets,catalog]=await Promise.all([request('scenarios'),request('agents')]);
    $('scenario').replaceChildren(...presets.map(p=>new Option(p.id.replaceAll('_',' '),p.id)));
    $('scenario').value=draft.scenario;
    for(const option of $('agent').options)option.disabled=!catalog.find(a=>a.id===option.value)?.available;
    fillConfig();status(playback);
  }catch(error){$('prepare-error').textContent='Backend unavailable: '+error.message;notice('Mission service unavailable. The space preview is still available.',true);}
}
function prepare(){
  playback.pause();showOverlays();$('prepare-error').textContent='';
  if(playback.frame){draft=clone(playback.frame.settings);delete draft.robustness;}
  $('agent').value=draft.agent;$('scenario').value=draft.scenario;fillConfig();
  if($('telemetry-dialog').open)$('telemetry-dialog').close();
  $('prepare-dialog').showModal();status(playback);
  if(!presets.length||!catalog.length)loadCatalog();
}
function readDraft(){
  const preset=presets.find(p=>p.id===$('scenario').value).config;
  const values={initial_battery:Number($('initial-battery').value),cloud_probability:Number($('cloud-probability').value),outage_probability:Number($('outage-probability').value),emergency_probability:Number($('emergency-probability').value)};
  return {agent:$('agent').value,scenario:$('scenario').value,seed:Number($('env-seed').value),policy_seed:Number($('policy-seed').value),parameters:Object.fromEntries(Object.entries(values).filter(([key,value])=>value!==preset[key]))};
}
async function launch(settings,withIntro=true){
  if(!scene||launching)return;
  endingKey=null;clearFeedback();
  const token=++launchGeneration;launching=true;status(playback);notice();
  try{
    const replacement=playback.replace(settings),pauseVersion=playback.pauseVersion;
    await replacement;
    if(token!==launchGeneration)return;
    if(playback.blocked||!playback.frame){launching=false;status(playback);return;}
    draft=clone(settings);$('prepare-dialog').close();
    const chosenCamera=$('prepare-camera').value;$('camera-mode').value=chosenCamera;
    if(withIntro){
      setView('intro');
      const finished=await scene.intro(playback.frame.snapshot);
      if(!finished||token!==launchGeneration)return;
    }
    if(token!==launchGeneration)return;
    setView('live');scene.setCamera(chosenCamera);scene.update(playback.frame.snapshot);renderMission(playback.frame);renderConditions(playback.frame);audio.settle(playback.frame);
    if(challengeEvents(playback.frame).length){const held=await scene.hold(1800);if(!held||token!==launchGeneration)return;}
    launching=false;status(playback);$('pause').focus();
    // A hidden tab must never silently start a mission after the approach.
    if(!document.hidden&&pauseVersion===playback.pauseVersion&&!document.querySelector('dialog[open]'))playback.play();else notice('Mission ready. Press Play to begin.');
  }finally{if(token===launchGeneration){launching=false;status(playback);}}
}
$('prepare-form').addEventListener('submit',event=>{event.preventDefault();if($('prepare-form').reportValidity())launch(readDraft());});
$('agent').addEventListener('change',()=>status(playback));
$('scenario').addEventListener('change',()=>{draft.parameters={};fillConfig();});
$('preset-defaults').addEventListener('click',()=>{draft.parameters={};fillConfig();});
for(const id of ['launch','explore-launch','configure'])$(id).addEventListener('click',prepare);
for(const id of ['brand','return-menu','explore-back'])$(id).addEventListener('click',menu);
$('explore').addEventListener('click',()=>{playback.pause();$('telemetry-dialog').close();setView('explore');notice();});
$('skip-intro').addEventListener('click',()=>scene?.skipIntro());
$('play').addEventListener('click',()=>{notice();audio.unlock();playback.play();});
$('pause').addEventListener('click',()=>{playback.pause();notice();});
$('step').addEventListener('click',()=>{notice();playback.step();});
$('reset').addEventListener('click',restartMission);
$('speed').addEventListener('change',()=>playback.setSpeed(Number($('speed').value)));
$('camera-mode').addEventListener('change',()=>{scene?.setCamera($('camera-mode').value);notice($('camera-mode').value==='manual'?'Drag to orbit. Scroll to zoom. The AI still controls the satellite.':'');});
$('camera').addEventListener('click',()=>scene?.resetCamera());
$('quality').addEventListener('change',()=>scene?.quality($('quality').value));
$('hide-overlays').addEventListener('click',()=>showOverlays(false));$('restore-overlays').addEventListener('click',()=>showOverlays());
$('telemetry').addEventListener('click',async()=>{
  playback.pause();restoreReward();$('telemetry-dialog').showModal();
  if(!resultsCatalogLoaded){try{const rows=await request('results');$('dataset').replaceChildren(...rows.map(r=>new Option(r.id,r.id)));$('dataset').value='person4/comparison.csv';resultsCatalogLoaded=true;}catch(error){$('saved-results').textContent=error.message;}}
});
$('credits').addEventListener('click',()=>{playback.pause();$('credits-dialog').showModal();});
for(const button of document.querySelectorAll('[data-close]'))button.addEventListener('click',()=>{if(button.dataset.close==='prepare-dialog'&&launching)menu();else $(button.dataset.close).close();});
$('prepare-dialog').addEventListener('cancel',()=>{if(launching)menu();});
$('fullscreen').addEventListener('click',async()=>{
  try{if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen();}
  catch{notice('Fullscreen is unavailable in this browser. You can use its full-screen shortcut.',true);}
});
document.addEventListener('fullscreenchange',()=>{$('fullscreen').textContent=document.fullscreenElement?'Exit fullscreen':'Fullscreen';});
$('audio-toggle').addEventListener('click',()=>audio.toggle());
$('volume').addEventListener('input',()=>audio.setVolume(Number($('volume').value)/100));
// Browser user-gesture requirement: no AudioContext or sound is created at page load.
document.addEventListener('pointerdown',event=>{if(!event.target.closest('#audio-toggle'))audio.unlock();},{once:true});
document.addEventListener('keydown',()=>audio.unlock(),{once:true});
let resultDataset='';
async function loadResults(offset=0){
  const dataset=$('dataset').value;if(!dataset)return;
  const token=++resultGeneration;$('load-results').disabled=true;
  try{
    const data=await request(`results/${dataset}?offset=${offset}&limit=100`);if(token!==resultGeneration)return;
    resultOffset=offset;resultDataset=dataset;$('saved-results').replaceChildren();
    if(data.rows){
      const table=document.createElement('table'),head=document.createElement('tr');
      for(const name of data.columns){const th=document.createElement('th');th.textContent=name;head.append(th);}table.append(head);
      for(const row of data.rows){const tr=document.createElement('tr');for(const name of data.columns){const td=document.createElement('td');td.textContent=row[name];tr.append(td);}table.append(tr);}$('saved-results').append(table);
      $('results-page').textContent=`Rows ${offset+1}–${offset+data.rows.length} of ${data.total_rows}`;
      $('results-previous').disabled=offset===0;$('results-next').disabled=offset+data.rows.length>=data.total_rows;
    }else{const pre=document.createElement('pre');pre.textContent=JSON.stringify(data.data,null,2);$('saved-results').append(pre);$('results-page').textContent='Saved JSON result';$('results-previous').disabled=$('results-next').disabled=true;}
  }catch(error){$('saved-results').textContent=error.message;}
  finally{if(token===resultGeneration)$('load-results').disabled=false;}
}
$('load-results').addEventListener('click',()=>loadResults());
$('results-previous').addEventListener('click',()=>loadResults($('dataset').value===resultDataset?Math.max(0,resultOffset-100):0));
$('results-next').addEventListener('click',()=>loadResults($('dataset').value===resultDataset?resultOffset+100:0));
window.addEventListener('keydown',event=>{
  if(document.querySelector('dialog[open]'))return;
  if(['INPUT','SELECT','TEXTAREA'].includes(document.activeElement.tagName))return;
  if(event.key.toLowerCase()==='h'&&view==='live'){event.preventDefault();showOverlays(document.body.classList.contains('overlays-hidden'));return;}
  if(event.key==='Escape'&&view!=='menu'){event.preventDefault();menu();return;}
  if(event.key==='Home'){event.preventDefault();scene?.resetCamera();}
  if(view!=='live'||launching)return;
  if(event.code==='Space'&&document.activeElement.tagName!=='BUTTON'){event.preventDefault();playback.running?playback.pause():playback.play();}
  if(event.key.toLowerCase()==='n')playback.step();
});
document.addEventListener('visibilitychange',()=>{if(document.hidden)playback.pause();audio.visibility();});
$('scene').addEventListener('sceneerror',()=>{playback.pause();++launchGeneration;launching=false;status(playback);});
window.addEventListener('pagehide',()=>{++launchGeneration;discardSession();scene?.dispose();audio.dispose();});
createScene($('scene'),$('labels')).then(value=>{scene=value;scene.setMode(view);$('scene-loading').hidden=true;window.orbitmindReady=true;status(playback);}).catch(error=>{$('scene-loading').textContent='3D scene unavailable: '+error.message;notice('WebGL2 and local Earth assets are required.',true);});
loadCatalog();
