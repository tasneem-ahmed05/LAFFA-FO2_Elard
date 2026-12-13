// Event and condition lighting only. Never changes environment resources or attitude.
import * as THREE from 'three';
import {conditions} from '../live.js';
export function createChallenges(scene,satellite,container){
  const root=new THREE.Group();satellite.add(root);
  const material=new THREE.MeshBasicMaterial({color:0xffb66c,transparent:true,opacity:0});
  const lamps=[[-.17,.11,.19],[.17,.11,.19],[-.15,-.11,.19],[.15,-.11,.19]].map(p=>{const m=new THREE.Mesh(new THREE.SphereGeometry(.018,10,8),material);m.position.set(...p);root.add(m);return m;});
  const light=new THREE.PointLight(0xffb66c,0,1.7,2);light.position.set(0,.1,.4);root.add(light);
  const signal=new THREE.Group();signal.position.set(.09,.3,-.1);root.add(signal);
  const rings=Array.from({length:3},(_,i)=>{const m=new THREE.Mesh(new THREE.TorusGeometry(.15+i*.06,.008,8,48,Math.PI*1.55),new THREE.MeshBasicMaterial({color:0xf4ae77,transparent:true,opacity:0,blending:THREE.AdditiveBlending,depthWrite:false}));signal.add(m);return m;});
  let state=null,enabled=false,time=0,key=null,recovery=-100,arrival=-100,expired=-100,power=1;
  function update(s){state=s;const k=s.seed+':'+s.command_index;if(k===key)return;key=k;
    if(s.events.some(e=>e.type==='ground_station_restored'))recovery=time;
    if(s.events.some(e=>e.type==='mission_arrived'&&e.kind==='emergency'))arrival=time;
    if(s.events.some(e=>e.type==='mission_expired'))expired=time;
  }
  function render(dt,reduced,ending=0){
    time+=dt;root.visible=enabled&&!!state;if(!root.visible)return;
    const c=conditions(state),recover=Math.max(0,1-(time-recovery)/3.5),urgent=Math.max(0,1-(time-arrival)/3.5),miss=Math.max(0,1-(time-expired)/3);
    const pulse=reduced?1:.6+.4*Math.pow(Math.sin(time*2),2);
    const active=c.depleted||c.low||c.outage||recover>0||urgent>0||miss>0;
    power=c.depleted?Math.max(0,1-ending):1;
    const color=miss>0?0xe79d7b:recover>0?0xa5e3d1:0xffc181;
    material.color.setHex(color);light.color.setHex(color);material.opacity=active?pulse*power:0;
    light.intensity=active?(.48+(c.low?.65:0))*pulse*power:0;
    rings.forEach((r,i)=>{r.visible=c.outage||recover>0;r.material.color.setHex(c.outage?0xe9aa7e:0xa7e5d5);r.material.opacity=(c.outage?.55:recover*.7)*power;r.rotation.z=reduced?i*.5:time*.45+i*2.1;r.scale.setScalar(c.outage?1:1+(1-recover)*.7);});
    container.dataset.conditions=[c.cloud?'cloud':'',c.outage?'outage':'',c.low?'low':'',c.emergency?'emergency':''].filter(Boolean).join(' ');container.dataset.power=power.toFixed(3);
  }
  return {update,render,setVisible(v){enabled=v;if(!v){root.visible=false;light.intensity=0;key=null;recovery=arrival=expired=-100;delete container.dataset.conditions;}},reset(){key=null;recovery=arrival=expired=-100;power=1;}};
}
