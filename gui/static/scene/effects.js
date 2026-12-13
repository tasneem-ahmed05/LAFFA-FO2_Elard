// Reusable operational effects. All activation is gated by operationRecord.
import * as THREE from 'three';
import {SUN_DIRECTION} from './space.js';
const Z=new THREE.Vector3(0,0,1),Y=new THREE.Vector3(0,1,0);
export function createEffects(scene,satellite,ground){
  const root=new THREE.Group();scene.add(root);
  const glowMaterial=(color)=>new THREE.MeshBasicMaterial({color,transparent:true,depthWrite:false,blending:THREE.AdditiveBlending});
  const panels=[];satellite.traverse(o=>{if(o.userData.solarPanel)panels.push(o);});
  const power=new THREE.InstancedMesh(new THREE.SphereGeometry(.009,8,6),glowMaterial(0xffe1a0),36);power.frustumCulled=false;root.add(power);
  const transform=new THREE.Object3D();
  const panelMaterial=new THREE.ShaderMaterial({transparent:true,depthWrite:false,side:THREE.DoubleSide,blending:THREE.AdditiveBlending,
    uniforms:{time:{value:0},strength:{value:0}},
    vertexShader:'varying vec2 tex;void main(){tex=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader:`varying vec2 tex;uniform float time;uniform float strength;
    void main(){float line=exp(-pow((tex.x-fract(time))/.09,2.));float cells=pow(.5+.5*sin(tex.x*100.),16.)*.17;
    float edge=smoothstep(0.,.04,tex.y)*smoothstep(0.,.04,1.-tex.y);
    gl_FragColor=vec4(1.,.69,.24,edge*strength*(.08+line*.7+cells));}`});
  const shimmers=[-1,1].map(side=>{const m=new THREE.Mesh(new THREE.PlaneGeometry(.74,.43),panelMaterial);m.position.set(side*.68,0,.012);satellite.add(m);return m;});
  const flareMaterial=new THREE.ShaderMaterial({transparent:true,depthWrite:false,side:THREE.DoubleSide,blending:THREE.AdditiveBlending,uniforms:{strength:{value:0}},
    vertexShader:'varying vec2 tex;void main(){tex=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader:`varying vec2 tex;uniform float strength;void main(){vec2 p=(tex-.5)*2.;float r=length(p);float core=exp(-r*r*80.);float halo=exp(-r*5.)*.35;float rays=exp(-abs(p.y)*90.-abs(p.x)*3.)*.25;gl_FragColor=vec4(1.,.77,.40,(core+halo+rays)*strength);}`});
  const glints=Array.from({length:2},()=>{const m=new THREE.Mesh(new THREE.PlaneGeometry(.9,.9),flareMaterial);root.add(m);return m;});
  const light=new THREE.PointLight(0xffcc77,0,3,2);root.add(light);
  const curve=new THREE.CubicBezierCurve3(new THREE.Vector3(),new THREE.Vector3(),new THREE.Vector3(),new THREE.Vector3());
  const linkMaterial=new THREE.ShaderMaterial({transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,uniforms:{time:{value:0},strength:{value:0}},
    vertexShader:'varying vec2 tex;void main(){tex=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader:`varying vec2 tex;uniform float time;uniform float strength;void main(){float packet=pow(.5+.5*cos((tex.x*7.-time)*6.283),14.);gl_FragColor=vec4(mix(vec3(.18,.55,.85),vec3(.8,1.,1.),packet),strength*(.12+packet*.85));}`});
  const core=new THREE.Mesh(new THREE.TubeGeometry(curve,48,.012,8,false),linkMaterial);
  const halo=new THREE.Mesh(new THREE.TubeGeometry(curve,48,.035,8,false),linkMaterial.clone());
  core.frustumCulled=halo.frustumCulled=false;root.add(core,halo);
  const waves=Array.from({length:5},()=>{const m=new THREE.Mesh(new THREE.TorusGeometry(.09,.004,8,64),glowMaterial(0x8bdeff));root.add(m);return m;});
  function tube(geometry,radius){
    const a=geometry.attributes.position;
    for(let i=0;i<=48;i++){
      const t=i/48,center=curve.getPoint(t),direction=curve.getTangent(t).normalize();
      const x=new THREE.Vector3().crossVectors(direction,Math.abs(direction.y)>.95?Z:Y).normalize(),y=new THREE.Vector3().crossVectors(direction,x).normalize();
      for(let j=0;j<=8;j++){const angle=j/8*Math.PI*2;const v=center.clone().addScaledVector(x,Math.cos(angle)*radius).addScaledVector(y,Math.sin(angle)*radius);a.setXYZ(i*9+j,v.x,v.y,v.z);}
    }a.needsUpdate=true;
  }
  function clear(){root.visible=false;shimmers.forEach(s=>s.visible=false);light.intensity=0;for(const panel of panels){panel.material.emissive.setHex(0);panel.material.emissiveIntensity=0;}}
  function update(record,p,reduced,camera){
    clear();if(!record)return;root.visible=true;
    const charging=record.kind==='charge';power.visible=charging;glints.forEach(g=>g.visible=charging&&!reduced);core.visible=halo.visible=!charging&&p>=.14&&p<.86;waves.forEach(w=>w.visible=!charging&&p>=.14&&p<.86);
    if(charging){
      const strength=THREE.MathUtils.smoothstep(p,.04,.2)*(1-THREE.MathUtils.smoothstep(p,.84,1));
      // Display attitude only; the actual satellite's orbit and logical state are untouched.
      const aim=new THREE.Quaternion().setFromUnitVectors(Z,SUN_DIRECTION);
      satellite.quaternion.slerp(aim,reduced?0:strength*.85);satellite.updateMatrixWorld();
      shimmers.forEach(s=>s.visible=true);panelMaterial.uniforms.time.value=reduced?.5:p*2.8;panelMaterial.uniforms.strength.value=strength;
      for(const panel of panels){panel.material.emissive.setHex(0xa96113);panel.material.emissiveIntensity=strength*.33;}
      light.position.copy(satellite.position).addScaledVector(SUN_DIRECTION,.65);light.intensity=strength*.9;
      for(let i=0;i<36;i++){
        const side=i<18?-1:1,j=i%18,t=reduced?.5:(p*2.5+j/18)%1;
        const to=satellite.localToWorld(new THREE.Vector3(side*(.38+(j%6)*.105),((j%3)-1)*.12,.035));
        const from=to.clone().addScaledVector(SUN_DIRECTION,1.25);
        if(j<12)transform.position.lerpVectors(from,to,t);else transform.position.lerpVectors(to,satellite.position,t);
        transform.scale.setScalar(reduced?0:strength*Math.sin(t*Math.PI)*(j<12?.8:1.4));transform.updateMatrix();power.setMatrixAt(i,transform.matrix);
      }power.instanceMatrix.needsUpdate=true;
      glints.forEach((g,i)=>{g.position.copy(satellite.localToWorld(new THREE.Vector3((i?1:-1)*.70,0,.025)));g.quaternion.copy(camera.quaternion);});flareMaterial.uniforms.strength.value=strength*.8;
    }else{
      const from=satellite.localToWorld(new THREE.Vector3(.09,.30,-.1)),to=ground.receiver();
      curve.v0.copy(from);curve.v1.copy(from).normalize().multiplyScalar(3.35);curve.v2.copy(to).normalize().multiplyScalar(3.15);curve.v3.copy(to);
      tube(core.geometry,.012);tube(halo.geometry,.035);
      for(const mesh of [core,halo]){mesh.material.uniforms.time.value=reduced?0:p*12;mesh.material.uniforms.strength.value=mesh===core?1:.35;}
      waves.forEach((wave,i)=>{const t=reduced?(i+1)/6:(p*3+i/5)%1;wave.position.copy(curve.getPoint(t));wave.quaternion.setFromUnitVectors(Z,curve.getTangent(t).normalize());wave.scale.setScalar(.5+Math.sin(t*Math.PI)*.7);wave.material.opacity=.8*Math.sin(t*Math.PI);});
    }
  }
  clear();return {update,clear};
}
