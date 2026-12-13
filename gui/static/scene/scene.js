// One render loop. Menu, camera and approach clocks never call the environment.
import * as THREE from 'three';
import {OrbitControls} from '../vendor/three/OrbitControls.js';
import {createEarth} from './earth.js';
import {createSatellite} from './satellite.js';
import {captureRecord} from '../mission.js';
import {createMissionVisuals} from './missions.js';
import {operationRecord,operationPhase} from '../operations.js';
import {createGroundStation} from './ground.js';
import {createChallenges} from './challenges.js';
import {createEffects} from './effects.js';
import {transitionPlan} from './transition.js';
import {createSpace, SUN_DIRECTION} from './space.js';

const ease = t => t * t * (3 - 2 * t);
const startAngle = -Math.PI / 6;
export async function createScene(container, labels) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const renderer = new THREE.WebGLRenderer({antialias:true, powerPreference:'high-performance'});
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
  renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFSoftShadowMap;
  renderer.setClearColor(0x020408, 1);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  container.append(renderer.domElement);
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(40,1,.05,150);
  camera.position.set(0,1,10);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true; controls.enablePan = false; controls.enabled = false;
  controls.minDistance = 3.4; controls.maxDistance = 18;
  controls.rotateSpeed = .42; controls.zoomSpeed = .55;
  scene.add(new THREE.HemisphereLight(0xa8b4c6,0x152c48,.85));
  const key = new THREE.DirectionalLight(0xffe4bd,4.5);
  key.position.copy(SUN_DIRECTION).multiplyScalar(10); scene.add(key);
  const rim = new THREE.DirectionalLight(0xa1bad2,.65); rim.position.set(-3,1,-4); scene.add(rim);
  // Soft photographic fill keeps the original model legible against the limb.
  const fill = new THREE.DirectionalLight(0xb7c4d2,.8); scene.add(fill);
  const earth = await createEarth(),planet=new THREE.Group();planet.add(earth.surface,earth.atmosphere);scene.add(planet);
  const satellite = createSatellite(); scene.add(satellite);
  const orbit = new THREE.Group(); orbit.rotation.set(.26,0,-.12); scene.add(orbit); orbit.updateMatrixWorld();
  const circle = (r,color,opacity) => new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(Array.from({length:192},(_,i)=>new THREE.Vector3(Math.cos(i/192*Math.PI*2)*r,Math.sin(i/192*Math.PI*2)*r,0))), new THREE.LineBasicMaterial({color,transparent:true,opacity}));
  const orbitLine = circle(2.95,0xb8b5a9,.12); orbit.add(orbitLine);
  const station = new THREE.Group();
  const stationPoint = new THREE.Mesh(new THREE.SphereGeometry(.022,12,8),new THREE.MeshBasicMaterial({color:0xd3d1ad})); station.add(stationPoint);
  station.add(circle(.065,0xadbdc2,.35)); station.position.set(.62,.20,2.43); station.lookAt(station.position.clone().multiplyScalar(2)); scene.add(station);
  const ground = await createGroundStation(scene);
  const effects = createEffects(scene,satellite,ground);
  const missions = createMissionVisuals(scene,satellite,orbit,labels,container,earth.resources[2]);
  const challenges=createChallenges(scene,satellite,container);
  const space=await createSpace(renderer);scene.add(space.root);scene.environment=space.environment;
  let mode='menu', cameraMode='cinematic', operation=null, approach=null, closing=null, closingProgress=0, rest=null;
  let currentAngle=startAngle, frame=0, lastTime=performance.now(), visualTime=0, disposed=false;
  const pointer=new THREE.Vector2();
  container.addEventListener('pointermove',event=>{pointer.set(event.clientX/innerWidth-.5,event.clientY/innerHeight-.5);});
  let environmentWeight=0;
  let snapshot=null, settledTarget=new THREE.Vector3(), cameraBlend=0, lastCameraAngle=startAngle;
  const radial=new THREE.Vector3(), tangent=new THREE.Vector3(), normal=new THREE.Vector3();
  const desiredPosition=new THREE.Vector3(), desiredTarget=new THREE.Vector3(), desiredUp=new THREE.Vector3(0,1,0);
  function placeSatellite() {
    if(mode==='menu'){
      satellite.position.set(2.65+Math.sin(visualTime*.07)*.16,1.3+Math.sin(visualTime*.1)*.08,1.3);
      satellite.rotation.set(.25+Math.sin(visualTime*.08)*.04,.55,.5);satellite.scale.setScalar(1.6);return;
    }
    satellite.scale.setScalar(1);
    satellite.position.copy(orbit.localToWorld(new THREE.Vector3(Math.cos(currentAngle)*2.95,Math.sin(currentAngle)*2.95,0)));
    satellite.quaternion.copy(orbit.quaternion); satellite.rotateZ(currentAngle+Math.PI/2); satellite.rotateX(.35);
  }
  function trackingPose(wide=0) {
    radial.copy(satellite.position).normalize();
    tangent.set(-Math.sin(currentAngle),Math.cos(currentAngle),0).applyQuaternion(orbit.quaternion);
    normal.set(0,0,1).applyQuaternion(orbit.quaternion);
    // A shallow chase angle reveals the curved horizon and leaves deep space around the craft.
    desiredPosition.copy(satellite.position).addScaledVector(radial,1.2+wide*.7).addScaledVector(tangent,-2.6-wide*.65).addScaledVector(normal,2.3+wide*.55);
    desiredPosition.sub(satellite.position).multiplyScalar(Math.max(1,.85/camera.aspect)).add(satellite.position);
    desiredTarget.copy(satellite.position).addScaledVector(radial,camera.aspect<1?0:-.15).addScaledVector(normal,.08);
    if(cameraMode==='closeup'){
      desiredPosition.sub(satellite.position).multiplyScalar(camera.aspect<1?.9:.73).add(satellite.position);
      desiredTarget.copy(satellite.position);
    }
    desiredUp.copy(radial).addScaledVector(normal,.12).normalize();
  }
  function applySnapshot(next) {
    snapshot=next;missions.update(next);challenges.update(next);
    // Keep the unwrapped orbit angle: crossing sector 5 -> 0 never reverses a revolution.
    const exact=startAngle-next.sector*Math.PI/3;
    currentAngle=exact+Math.round((currentAngle-exact)/(Math.PI*2))*Math.PI*2;
    key.intensity=next.sunlight?4.5:.3;
    scene.environmentIntensity=next.sunlight?1.25:.55;
    stationPoint.material.color.setHex(next.ground_available?0xd8d3b3:0x6a7882);
    placeSatellite();
    container.dataset.tick=String(next.tick);
  }
  function cancel() {
    if(rest){const old=rest;rest=null;old.resolve(false);}
    if(closing){const old=closing;closing=null;old.resolve(false);}closingProgress=0;
    if(operation){const old=operation;operation=null;old.resolve(false);}
    effects.clear(); missions.clear();ground.clear();camera.near=.05;camera.updateProjectionMatrix();container.dataset.operationPhase='none';container.dataset.viewpoint='orbit';container.dataset.effect='NONE';
  }
  function finishApproach(completed=true) {
    if(!approach)return;
    const old=approach; approach=null;
    if(completed){trackingPose(0);camera.position.copy(desiredPosition);settledTarget.copy(desiredTarget);camera.up.copy(desiredUp);camera.lookAt(settledTarget);}
    old.resolve(completed);
  }
  function setCamera(value) {
    cameraMode=value;container.dataset.camera=value;cameraBlend=1;
    controls.enabled=mode==='explore'||(mode==='live'&&value==='manual');
    if(controls.enabled){controls.target.copy(mode==='explore'?new THREE.Vector3():settledTarget);controls.minDistance=mode==='explore'?3.4:1.3;controls.update();}
  }
  function setMode(value) {
    finishApproach(false); mode=value; container.dataset.mode=value;
    const home=value==='menu';planet.position.set(home?-4.5:0,home?-6.8:0,home?-2:0);planet.scale.setScalar(home?3:1);earth.preview(home);
    missions.setVisible(value==='live');challenges.setVisible(['live','ending','results'].includes(value));
    station.visible=value==='live'; orbitLine.visible=value==='explore';
    if(value==='menu'||value==='explore'){cancel();snapshot=null;key.intensity=4.5;scene.environmentIntensity=1;}
    if(value==='menu'||value==='explore')camera.up.set(0,1,0);
    if(value==='explore'){camera.position.set(0,1.4,9);settledTarget.set(0,0,0);camera.lookAt(settledTarget);}
    setCamera(cameraMode);
  }
  function resize(){const w=container.clientWidth,h=container.clientHeight;if(!w||!h)return;camera.aspect=w/h;camera.updateProjectionMatrix();renderer.setSize(w,h);}
  const observer=new ResizeObserver(resize);observer.observe(container);resize();
  function animate(now) {
    if(disposed)return;frame=requestAnimationFrame(animate);
    const delta=Math.min((now-lastTime)/1000,.05);lastTime=now;
    if(document.hidden)return;
    if(!reduced.matches){visualTime+=delta;earth.update(delta);}
    if(mode==='menu'||mode==='explore') currentAngle=startAngle-(reduced.matches?0:visualTime*.065);
    let progress=0;
    if(operation){
      operation.elapsed+=delta*1000;progress=Math.min(1,operation.elapsed/operation.duration);
      // Continuous interpolation over the confirmed sector transition; no extra logical movement.
      // Give the confirmed capture time to read before completing the same sector arc.
      // This easing changes presentation timing only, not orbital states or the step count.
      const travel=operation.capture?progress*.4+.6*THREE.MathUtils.smoothstep(progress,.66,1):progress;
      currentAngle=operation.fromAngle+(operation.toAngle-operation.fromAngle)*(reduced.matches?1:travel);
    }
    placeSatellite();
    if(operation){
      effects.update(operation.record,progress,reduced.matches,camera);
      if(operation.record?.kind==='transmit')ground.update(progress,satellite,reduced.matches);
      container.dataset.operationPhase=operationPhase(operation.record,progress);
      missions.animate(progress,reduced.matches);operation.onProgress?.(progress,operation.plan);
      if(progress>=1){const old=operation;operation=null;effects.clear();missions.clear();ground.clear();camera.near=.05;camera.updateProjectionMatrix();applySnapshot(old.plan.after);container.dataset.operationPhase='none';container.dataset.viewpoint='orbit';container.dataset.effect='NONE';old.resolve(true);}
    }
    if(rest){rest.elapsed+=delta*1000;if(rest.elapsed>=rest.duration){const old=rest;rest=null;old.resolve(true);}}
    if(mode==='ending'&&closing){
      closing.elapsed+=delta*1000;closingProgress=Math.min(1,closing.elapsed/closing.duration);
      if(closingProgress>=1){const old=closing;closing=null;old.resolve(true);}
    }
    if(mode==='ending'||mode==='results'){
      if(cameraMode!=='manual'&&!reduced.matches){
        trackingPose(1.5);desiredPosition.sub(satellite.position).multiplyScalar(1.2).add(satellite.position);desiredTarget.lerp(new THREE.Vector3(),.22);
        const t=1-Math.exp(-delta*.7);camera.position.lerp(desiredPosition,t);settledTarget.lerp(desiredTarget,t);camera.up.lerp(desiredUp,t).normalize();camera.lookAt(settledTarget);
      }
      if(snapshot?.termination_reason==='battery_depleted')scene.environmentIntensity=THREE.MathUtils.lerp(.55,.18,closingProgress);
    }else if(mode==='menu'){
      const narrow=camera.aspect<1;
      camera.position.set(Math.sin(visualTime*.035)*.06+(reduced.matches?0:pointer.x*.10), (reduced.matches?0:-pointer.y*.08),narrow?12:9);
      settledTarget.set(narrow?.5:0,0,0);camera.lookAt(settledTarget);
    } else if(mode==='intro'&&approach){
      approach.elapsed+=delta*1000; const t=ease(Math.min(1,approach.elapsed/approach.duration));
      trackingPose(0);camera.position.lerpVectors(approach.from,desiredPosition,t);
      // Raised approach arc is camera choreography, not a spacecraft trajectory.
      camera.position.z+=Math.sin(t*Math.PI)*2.2;
      settledTarget.lerpVectors(approach.target,desiredTarget,t);camera.up.lerpVectors(approach.up,desiredUp,t).normalize();camera.lookAt(settledTarget);
      if(t>=1)finishApproach(true);
    } else if(mode==='live'&&cameraMode!=='manual'){
      const wide=cameraMode==='cinematic'&&!reduced.matches?(1-Math.cos(visualTime*.11))*.45:0;
      trackingPose(wide);
      const environmentalTarget=!operation&&cameraMode==='cinematic'&&!reduced.matches?missions.challenge():null;
      environmentWeight=THREE.MathUtils.damp(environmentWeight,environmentalTarget?1:0,2.2,delta);
      if(environmentalTarget){
        desiredTarget.lerp(environmentalTarget,environmentWeight*.60);
        const overview=environmentalTarget.clone().normalize().multiplyScalar(4.15).addScaledVector(normal,2.6);
        desiredPosition.lerp(overview,environmentWeight*.8);
      }
      const shot=operation&&cameraMode==='cinematic'&&!reduced.matches?missions.frame(progress):null;
      if(shot){
        desiredTarget.lerp(satellite.position.clone().lerp(shot.target,.38),shot.weight);
        desiredPosition.sub(satellite.position).multiplyScalar(1+shot.weight*.18).add(satellite.position);
      }
      const op=operation?.record;
      if(op?.kind==='charge'&&cameraMode==='cinematic'&&!reduced.matches){
        const weight=THREE.MathUtils.smoothstep(progress,.03,.20)*(1-THREE.MathUtils.smoothstep(progress,.8,1));
        const chargePosition=satellite.position.clone().addScaledVector(SUN_DIRECTION,2.4).addScaledVector(normal,.7).addScaledVector(radial,.55);
        desiredPosition.lerp(chargePosition,weight);desiredTarget.lerp(satellite.position,weight);
      }
      // Smooth camera mode changes without lagging behind fast playback or cutting through Earth.
      cameraBlend=Math.max(0,cameraBlend-delta*.65);
      if(cameraBlend>0){
        // Blend in the moving orbital frame, so fast playback cannot outrun its camera.
        camera.position.applyAxisAngle(normal,currentAngle-lastCameraAngle);
        settledTarget.applyAxisAngle(normal,currentAngle-lastCameraAngle);
        camera.position.lerp(desiredPosition,1-Math.exp(-delta*5));settledTarget.lerp(desiredTarget,1-Math.exp(-delta*5));
      }
      else{camera.position.copy(desiredPosition);settledTarget.copy(desiredTarget);}
      if(camera.position.length()<3.2)camera.position.setLength(3.2);
      camera.up.copy(desiredUp);camera.lookAt(settledTarget);
    } else if(controls.enabled){controls.update();if(camera.position.length()<2.8)camera.position.setLength(2.8);settledTarget.copy(controls.target);}
    container.dataset.viewpoint='orbit';earth.groundBlend(0);
    key.intensity=snapshot?(snapshot.sunlight?4.5:.3):4.5;fill.intensity=.8;
    if(operation?.record?.kind==='transmit'&&cameraMode==='cinematic'&&!reduced.matches){
      const weight=THREE.MathUtils.smoothstep(progress,.32,.58)*(1-THREE.MathUtils.smoothstep(progress,.84,1));
      const pose=ground.pose(camera.aspect);
      if(weight>0){
        earth.groundBlend(weight);key.intensity*=1-weight*.82;fill.intensity*=1-weight*.65;
        // Interpolate around the globe, never through it. Only the camera descends.
        const radius=THREE.MathUtils.lerp(camera.position.length(),pose.position.length(),weight);
        camera.position.normalize().lerp(pose.position.clone().normalize(),weight).normalize().multiplyScalar(Math.max(2.525,radius));
        settledTarget.lerp(pose.target,weight);camera.up.lerp(pose.up,weight).normalize();camera.lookAt(settledTarget);
        container.dataset.viewpoint=weight>.9?'ground':'approach';
      }
    }
    container.dataset.satelliteRadius=satellite.position.length().toFixed(4);
    lastCameraAngle=currentAngle;
    fill.position.copy(camera.position); fill.target.position.copy(satellite.position);
    fill.target.updateMatrixWorld();
    space.update(camera,snapshot?.sunlight??true,mode==='menu');
    missions.render(camera,delta,reduced.matches);challenges.render(delta,reduced.matches,closingProgress);
    renderer.render(scene,camera);
    // Read-only renderer diagnostics for browser verification and quality tuning.
    container.dataset.drawCalls=String(renderer.info.render.calls);
    container.dataset.triangles=String(renderer.info.render.triangles);
  }
  setMode('menu');placeSatellite();frame=requestAnimationFrame(animate);
  renderer.domElement.addEventListener('webglcontextlost',event=>{
    event.preventDefault();cancel();finishApproach(false);document.body.classList.add('context-lost');
    container.dispatchEvent(new Event('sceneerror'));
    const loading=document.querySelector('#scene-loading');loading.hidden=false;loading.textContent='3D context lost. Reload to recover; mission playback has stopped.';
  });
  return {
    update:applySnapshot, setMode, setCamera,
    hold(duration){return new Promise(resolve=>{rest={resolve,elapsed:0,duration:reduced.matches?Math.min(duration,300):duration};});},
    finish(next){
      cancel();applySnapshot(next);controls.enabled=false;
      return new Promise(resolve=>{closing={resolve,elapsed:0,duration:reduced.matches?600:5600};});
    },
    intro(next){
      cancel();setMode('intro');applySnapshot(next);
      camera.position.set(0,2.5,14);camera.up.set(0,1,0);settledTarget.set(0,0,0);camera.lookAt(settledTarget);
      if(reduced.matches){trackingPose(0);camera.position.copy(desiredPosition);settledTarget.copy(desiredTarget);camera.lookAt(settledTarget);return Promise.resolve(true);}
      return new Promise(resolve=>{approach={resolve,elapsed:0,duration:5600,from:camera.position.clone(),target:settledTarget.clone(),up:camera.up.clone()};});
    },
    skipIntro(){finishApproach(true);},
    transition(next,duration,onProgress){
      if(environmentWeight>.01)cameraBlend=1;environmentWeight=0;
      cancel();const plan=transitionPlan(next);if(!plan)return Promise.resolve(false);
      applySnapshot(plan.before);const record=captureRecord(next),op=operationRecord(next);missions.begin(record);
      if(op?.kind==='transmit'){ground.prepare(satellite.position.clone().normalize().multiplyScalar(2.52));camera.near=.002;camera.updateProjectionMatrix();}
      if(op)duration*=op.kind==='charge'?3:6;
      if(record)duration*=3;
      container.dataset.effect=plan.effect;container.dataset.success=String(plan.success);
      return new Promise(resolve=>{operation={plan,record:op,capture:Boolean(record),resolve,onProgress,elapsed:0,duration:reduced.matches?Math.min(duration,500):duration,fromAngle:currentAngle,toAngle:currentAngle-Math.PI/3};});
    },
    cancel,
    resetCamera(){
      if(mode==='explore'){camera.position.set(0,1.4,9);controls.target.set(0,0,0);controls.update();}
      else{trackingPose(0);camera.position.copy(desiredPosition);settledTarget.copy(desiredTarget);controls.target.copy(settledTarget);if(cameraMode!=='manual')camera.up.copy(desiredUp);camera.lookAt(settledTarget);}
    },
    quality(level){renderer.setPixelRatio(level==='high'?Math.min(devicePixelRatio,1.5):level==='balanced'?1:.75);space.quality(level);resize();},
    dispose(){cancel();finishApproach(false);disposed=true;cancelAnimationFrame(frame);observer.disconnect();controls.dispose();scene.traverse(o=>{o.geometry?.dispose();if(o.material)for(const m of Array.isArray(o.material)?o.material:[o.material])m.dispose();});earth.resources.forEach(t=>t.dispose());satellite.userData.resources.forEach(t=>t.dispose());space.dispose();ground.dispose();renderer.dispose();renderer.domElement.remove();labels.replaceChildren();}
  };
}
