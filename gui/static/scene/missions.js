// Original procedural optics and surface markers. Geographic placement is illustrative.
import * as THREE from 'three';
import {SUN_DIRECTION} from './space.js';
import {missionRequests, targetAngle, capturePhase} from '../mission.js';

const Z=new THREE.Vector3(0,0,1), R=2.528;
const smooth=(a,b,x)=>THREE.MathUtils.smoothstep(x,a,b);
export function createMissionVisuals(scene, satellite, orbit, labels, container, cloudTexture) {
  const root=new THREE.Group();scene.add(root);
  const material=(color,opacity=1)=>new THREE.MeshBasicMaterial({color,transparent:true,opacity,side:THREE.DoubleSide,depthWrite:false,blending:THREE.AdditiveBlending});
  const makeRing=(inner,outer,color)=>new THREE.Mesh(new THREE.RingGeometry(inner,outer,96),material(color));
  const cloudGeometry=new THREE.PlaneGeometry(1.14,.92,20,16);
  const cv=cloudGeometry.attributes.position;for(let i=0;i<cv.count;i++)cv.setZ(i,-(cv.getX(i)**2+cv.getY(i)**2)/(R*2));
  // Operational clouds sit above the marked region, independently of the decorative globe texture.
  // Dense interiors hide the surface; shaded billows and feathered edges make the bank readable.
  const cloudMaterial=new THREE.ShaderMaterial({transparent:true,depthWrite:false,side:THREE.DoubleSide,
    uniforms:{map:{value:cloudTexture},time:{value:0},opacity:{value:0},sun:{value:.5},layer:{value:0}},
    vertexShader:'varying vec2 tex;void main(){tex=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader:`varying vec2 tex;uniform sampler2D map;uniform float time,opacity,sun,layer;
      float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
      float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);}
      float billow(vec2 p){return noise(p)*.55+noise(p*2.03)*.3+noise(p*4.11)*.15;}
      void main(){
        vec2 p=tex*8.+vec2(time*.035,layer*5.7);
        float n=billow(p),detail=texture2D(map,tex*.31+vec2(time*.0008,.28+layer*.11)).r;
        float radius=length((tex-.5)*vec2(1.,1.16));
        float edge=1.-smoothstep(.32,.49,radius+(n-.5)*.11);
        float core=1.-smoothstep(.17,.33,radius);
        float density=edge*mix(.65,1.,smoothstep(.2,.7,n*.8+detail*.3));
        float alpha=opacity*max(core*.98,density);
        if(alpha<.005)discard;
        float slope=billow(p+vec2(-.12,.16))-n;
        float light=clamp(.48+sun*.28+slope*2.7+detail*.12,0.,1.);
        vec3 color=mix(vec3(.22,.28,.36),vec3(.95,.96,.97),light);
        color+=vec3(.12,.14,.16)*smoothstep(.52,.78,n);
        gl_FragColor=vec4(color,alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`});
  const cloudShadow=new THREE.ShaderMaterial({transparent:true,depthWrite:false,side:THREE.DoubleSide,
    uniforms:{opacity:{value:0}},vertexShader:'varying vec2 tex;void main(){tex=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader:'varying vec2 tex;uniform float opacity;void main(){float r=length((tex-.5)*vec2(1.,1.16));gl_FragColor=vec4(.035,.05,.075,(1.-smoothstep(.18,.49,r))*opacity);}'
  });
  let cloudStrength=0,clearingTarget=null;
  const slots=Array.from({length:2},()=>{
    const group=new THREE.Group(), ring=makeRing(.22,.225,0xc3e9ed), halo=makeRing(.23,.27,0x79cdd7), pulse=makeRing(.275,.281,0xa7e4e8);
    const corners=new THREE.BufferGeometry().setFromPoints(Array.from({length:4},(_,i)=>{
      const a=i*Math.PI/2+Math.PI/4;
      return new THREE.Vector3(Math.cos(a)*.34,Math.sin(a)*.34,0);
    }));
    const outline=new THREE.LineLoop(corners,new THREE.LineBasicMaterial({color:0xb8e2e8,transparent:true,opacity:.55}));
    const clouds=new THREE.Group();
    const shadow=new THREE.Mesh(cloudGeometry,cloudShadow.clone());shadow.position.set(.018,-.015,.006);shadow.renderOrder=1;
    group.add(shadow);
    for(let layer=0;layer<2;layer++){const cloud=new THREE.Mesh(cloudGeometry,cloudMaterial.clone());cloud.material.uniforms.layer.value=layer;cloud.position.z=.045+layer*.026;cloud.rotation.z=layer*.16;cloud.scale.setScalar(1-layer*.12);cloud.renderOrder=2+layer;clouds.add(cloud);}
    group.add(ring,halo,pulse,outline,clouds);root.add(group);
    const label=document.createElement('div');label.className='target-label';labels.append(label);
    return {group,ring,halo,pulse,outline,clouds,shadow,label,mission:null,arrived:0};
  });
  const capture=new THREE.Group();root.add(capture);
  // A curved surface patch, not a flat billboard floating above the globe.
  const patch=new THREE.PlaneGeometry(.58,.44,32,24);
  const sweepMaterial=new THREE.ShaderMaterial({transparent:true,depthWrite:false,side:THREE.DoubleSide,blending:THREE.AdditiveBlending,
    uniforms:{phase:{value:0},strength:{value:0},flash:{value:0}},
    vertexShader:'varying vec2 vUv; void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader:`varying vec2 vUv;uniform float phase;uniform float strength;uniform float flash;
      void main(){float edge=smoothstep(0.,.06,vUv.x)*smoothstep(0.,.06,1.-vUv.x);
        float line=exp(-abs(vUv.y-phase)*65.);float wake=exp(-max(phase-vUv.y,0.)*9.)*step(vUv.y,phase);
        float grid=pow(max(0.,sin(vUv.x*100.)),18.)*.13;
        gl_FragColor=vec4(mix(vec3(.18,.63,.78),vec3(.86,1.,1.),line),edge*(strength*(line*.95+wake*.2+grid)+flash*.4*sin(vUv.y*3.14159)));}`});
  const surface=new THREE.Mesh(patch,sweepMaterial);capture.add(surface);
  const volumeGeometry=new THREE.BufferGeometry();
  volumeGeometry.setAttribute('position',new THREE.Float32BufferAttribute(new Float32Array(36),3));
  volumeGeometry.setAttribute('uv',new THREE.Float32BufferAttribute([0,0,0,1,1,1,0,0,0,1,1,1,0,0,0,1,1,1,0,0,0,1,1,1],2));
  const volume=new THREE.Mesh(volumeGeometry,new THREE.ShaderMaterial({transparent:true,side:THREE.DoubleSide,depthWrite:false,blending:THREE.AdditiveBlending,
    uniforms:{strength:{value:0},time:{value:0}},
    vertexShader:'varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader:`varying vec2 vUv;uniform float strength;uniform float time;
      void main(){float edge=pow(abs(vUv.x-.5)*2.,12.);float bands=pow(.5+.5*sin(vUv.y*70.-time*9.),16.);
      gl_FragColor=vec4(.25,.74,.88,strength*(.035+.16*edge+.045*bands)*smoothstep(0.,.22,vUv.y));}` }));
  volume.frustumCulled=false;capture.add(volume);
  const border=new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(Array.from({length:64},()=>new THREE.Vector3())),new THREE.LineBasicMaterial({color:0xcbf6ff,transparent:true,opacity:0}));capture.add(border);
  const aperture=makeRing(.095,.105,0xddfaff);
  const bloom=new THREE.Mesh(new THREE.PlaneGeometry(.5,.5),new THREE.ShaderMaterial({
    transparent:true,depthWrite:false,side:THREE.DoubleSide,blending:THREE.AdditiveBlending,
    uniforms:{strength:{value:0}},
    vertexShader:'varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader:'varying vec2 vUv;uniform float strength;void main(){float r=length(vUv-.5);float glow=exp(-pow((r-.20)/.065,2.));gl_FragColor=vec4(.5,.85,1.,glow*strength);}'
  }));
  capture.add(aperture,bloom);
  const lamp=new THREE.PointLight(0x96dcff,0,1.1,2);capture.add(lamp);
  const packets=Array.from({length:5},()=>new THREE.Mesh(new THREE.OctahedronGeometry(.012),material(0xd6f2ea)));capture.add(...packets);
  const target=new THREE.Vector3(), axisX=new THREE.Vector3(),axisY=new THREE.Vector3();
  let state=null, enabled=false, time=0, record=null, progress=0, reduced=false;
  function anchor(mission, config){
    const angle=targetAngle(mission,config);if(angle===null)return null;
    return new THREE.Vector3(Math.cos(angle),Math.sin(angle),0).applyQuaternion(orbit.quaternion).multiplyScalar(R);
  }
  function update(next){
    const previous=state;state=next;
    if(next.tick===0)clearingTarget=null;
    if(previous?.cloudy&&!next.cloudy&&previous.capture_target_id!=null)clearingTarget=previous.missions.find(m=>m.id===previous.capture_target_id);
    if(next.cloudy)clearingTarget=null;
    const requests=missionRequests(next);
    slots.forEach((slot,i)=>{
      const mission=requests[i], position=mission&&anchor(mission,next.config);
      if(mission?.id!==slot.mission?.id)slot.arrived=next.events.some(e=>e.type==='mission_arrived'&&e.mission_id===mission?.id)?time:-100;
      slot.mission=mission;
      slot.group.visible=enabled&&Boolean(position);
      if(position){slot.group.position.copy(position);slot.group.quaternion.setFromUnitVectors(Z,position.clone().normalize());
        const urgent=mission.kind==='emergency';slot.ring.material.color.setHex(urgent?0xffc083:0xc3e9ed);slot.halo.material.color.copy(slot.ring.material.color);
        slot.label.textContent=`${urgent?'Urgent observation':'Observe this region'} · ${mission.id}`;
        slot.label.dataset.missionId=String(mission.id);
      }else slot.label.hidden=true;
    });
  }
  function clear(){record=null;capture.visible=false;lamp.intensity=0;container.dataset.capturePhase='none';delete container.dataset.captureMission;}
  function begin(value){clear();record=value;if(record){container.dataset.captureMission=String(record.mission.id);}}
  function point(u,v){return target.clone().addScaledVector(axisX,u).addScaledVector(axisY,v).normalize().multiplyScalar(R+.003);}
  function animate(p, motionReduced){
    progress=p;reduced=motionReduced;if(!record)return;
    const position=anchor(record.before,record.plan.before.config);if(!position)return;
    target.copy(position);axisX.set(0,0,1).applyQuaternion(orbit.quaternion).normalize();axisY.crossVectors(target.clone().normalize(),axisX).normalize();
    const phase=capturePhase(p,record.stored);container.dataset.capturePhase=phase;
    capture.visible=enabled;
    // Point the optical instrument during a confirmed capture. This is illustrative attitude.
    const strength=reduced?0:smooth(0,.16,p)*(1-smooth(.78,1,p));
    const aim=new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(target,satellite.position,axisX));
    aim.multiply(new THREE.Quaternion().setFromAxisAngle(Z,Math.PI/2));
    satellite.quaternion.slerp(aim,strength);satellite.updateMatrixWorld();
    const port=satellite.localToWorld(new THREE.Vector3(0,0,.365));
    const scanLevel=smooth(.12,.23,p)*(1-smooth(.62,.76,p));
    const flash=reduced?0:Math.exp(-Math.pow((p-.63)/.035,2));
    const corners=[point(-.29,-.22),point(.29,-.22),point(.29,.22),point(-.29,.22)];
    const positions=volumeGeometry.attributes.position;
    for(let i=0;i<4;i++){positions.setXYZ(i*3,port.x,port.y,port.z);positions.setXYZ(i*3+1,...corners[i].toArray());positions.setXYZ(i*3+2,...corners[(i+1)%4].toArray());}positions.needsUpdate=true;
    volume.material.uniforms.strength.value=reduced?.3:scanLevel+flash*.8;volume.material.uniforms.time.value=p*7;
    const vertices=patch.attributes.position;
    for(let i=0;i<vertices.count;i++){const uv=patch.attributes.uv;const pos=point((uv.getX(i)-.5)*.58,(uv.getY(i)-.5)*.44);vertices.setXYZ(i,...pos.toArray());}vertices.needsUpdate=true;patch.computeBoundingSphere();
    sweepMaterial.uniforms.phase.value=reduced?.5:Math.min(1,Math.max(0,(p-.18)/.4));sweepMaterial.uniforms.strength.value=scanLevel+flash;sweepMaterial.uniforms.flash.value=flash;
    const boundary=border.geometry.attributes.position;
    for(let i=0;i<64;i++){const edge=Math.floor(i/16),v=(i%16)/16;const pos=corners[edge].clone().lerp(corners[(edge+1)%4],v).normalize().multiplyScalar(R+.006);boundary.setXYZ(i,...pos.toArray());}boundary.needsUpdate=true;border.geometry.computeBoundingSphere();border.material.opacity=Math.min(1,.2+scanLevel*.6+flash)*(1-smooth(.8,1,p));
    for(const mesh of [aperture,bloom]){mesh.position.copy(port);mesh.quaternion.copy(satellite.quaternion);}
    aperture.material.opacity=.25*scanLevel+flash*.9;bloom.material.uniforms.strength.value=.1*scanLevel+flash*.65;
    lamp.position.copy(port).addScaledVector(target.clone().sub(port).normalize(),.12);lamp.intensity=reduced?0:scanLevel*.4+flash*3;
    packets.forEach((packet,i)=>{packet.visible=record.stored&&p>=.76&&p<.96&&!reduced;const t=THREE.MathUtils.clamp((p-.76)/.2*2-i*.17,0,1);packet.position.lerpVectors(port,satellite.position,t);packet.material.opacity=Math.sin(t*Math.PI);});
  }
  function render(camera,dt,motionReduced){
    reduced=motionReduced;time+=dt;cloudStrength=THREE.MathUtils.damp(cloudStrength,state?.cloudy?1:0,2.8,dt);container.dataset.cloudObstruction=String(enabled&&Boolean(state?.cloudy&&state?.capture_target_id!=null));container.dataset.regionalCloudOpacity=cloudStrength.toFixed(3);
    slots.forEach(slot=>{
      if(!enabled||!slot.mission||!slot.group.visible){slot.label.hidden=true;return;}
      const active=record?.mission.id===slot.mission.id;
      if(active&&progress>=.76){slot.group.visible=false;slot.label.hidden=true;return;}
      const urgent=slot.mission.kind==='emergency';
      slot.clouds.visible=cloudStrength>.01;slot.shadow.visible=slot.clouds.visible;slot.shadow.material.uniforms.opacity.value=cloudStrength*.32;
      // Surface markings are physically beneath the cloud bank, not HUD symbols above it.
      slot.outline.material.opacity=.55*(1-cloudStrength*.78);
      const obstructed=state.cloudy&&state.capture_target_id===slot.mission.id;
      slot.label.textContent=`Mission ${slot.mission.id} · ${obstructed?'Clouds blocking observation':urgent?'Emergency · priority '+slot.mission.priority:'Observation region'}`;
      slot.ring.material.color.setHex(obstructed?0xf4c69b:urgent?0xffc083:0xc3e9ed);
      slot.clouds.children.forEach((cloud,i)=>{cloud.material.uniforms.opacity.value=cloudStrength*(i?.84:1.);cloud.material.uniforms.time.value=reduced?0:time+i*9;cloud.material.uniforms.sun.value=Math.max(.18,slot.group.position.clone().normalize().dot(SUN_DIRECTION));});
      slot.halo.material.opacity=active?.16:urgent?.17:.07;
      if(urgent&&!reduced)slot.halo.scale.setScalar(1+Math.sin(time*1.8)*.09);else slot.halo.scale.setScalar(1);
      const arrival=Math.max(0,1-(time-slot.arrived)/3);
      slot.pulse.scale.setScalar(reduced?1:1+(1-arrival)*1.5);slot.pulse.material.opacity=Math.max(arrival*.6,urgent?(reduced?.25:(.18+.16*Math.sin(time*1.8))):0);
      slot.ring.material.opacity=(active||urgent||obstructed?.95:.65)*(1-cloudStrength*.8);
      const world=slot.group.position, projected=world.clone().project(camera);
      const visible=world.dot(camera.position)>R*R && projected.z<1 && Math.abs(projected.x)<.88 && Math.abs(projected.y)<.63;
      slot.label.hidden=!visible;
      if(visible){slot.label.style.left=`${(projected.x*.5+.5)*100}%`;slot.label.style.top=`${(-projected.y*.5+.5)*100}%`;}
    });
  }
  return {update,begin,animate,render,clear,
    challenge(){
      const mission=state?.missions.find(m=>m.status==='pending'&&((state.cloudy&&m.id===state.capture_target_id)||state.events.some(e=>e.type==='mission_arrived'&&e.kind==='emergency'&&e.mission_id===m.id)));
      const clearing=!state?.cloudy&&cloudStrength>.06&&clearingTarget&&state.missions.some(m=>m.id===clearingTarget.id&&m.status==='pending')?clearingTarget:null;
      return mission?anchor(mission,state.config):clearing?anchor(clearing,state.config):null;
    },
    setVisible(value){enabled=value;root.visible=value;if(!value){clear();slots.forEach(s=>s.label.hidden=true);}else if(state)update(state);},
    frame(p){if(!record)return null;return {target:target.clone(),weight:smooth(.02,.22,p)*(1-smooth(.72,1,p))};}
  };
}
