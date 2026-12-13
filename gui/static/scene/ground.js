// A procedural receiving facility on a curved terrain patch. Not geographic telemetry.
import * as THREE from 'three';
const Y=new THREE.Vector3(0,1,0);
// Locally generated surface grain and construction seams; no external asset.
function surfaceTexture(){
  const canvas=document.createElement('canvas');canvas.width=canvas.height=512;
  const ctx=canvas.getContext('2d');ctx.fillStyle='#a6a6a6';ctx.fillRect(0,0,512,512);let seed=231;
  for(let i=0;i<28000;i++){seed=(seed*1664525+1013904223)>>>0;const x=seed%512;seed=(seed*1664525+1013904223)>>>0;const y=seed%512;ctx.fillStyle=i%2?'#ffffff12':'#00000017';ctx.fillRect(x,y,2,2);}
  ctx.strokeStyle='#30363b50';ctx.lineWidth=2;
  for(let i=0;i<=512;i+=128){ctx.beginPath();ctx.moveTo(i,0);ctx.lineTo(i,512);ctx.moveTo(0,i);ctx.lineTo(512,i);ctx.stroke();}
  const t=new THREE.CanvasTexture(canvas);t.colorSpace=THREE.SRGBColorSpace;t.wrapS=t.wrapT=THREE.RepeatWrapping;t.anisotropy=2;return t;
}
export async function createGroundStation(scene){
  const root=new THREE.Group();root.visible=false;root.scale.setScalar(.28);scene.add(root);
  const grain=surfaceTexture();
  const steel=new THREE.MeshStandardMaterial({color:0xb8c8cd,metalness:.65,roughness:.34});
  const ceramic=new THREE.MeshStandardMaterial({color:0x9ca7a8,metalness:.5,roughness:.46,side:THREE.DoubleSide});
  const dark=new THREE.MeshStandardMaterial({color:0x263840,metalness:.55,roughness:.5});
  const concrete=new THREE.MeshStandardMaterial({color:0x677375,roughness:.95,map:grain,bumpMap:grain,bumpScale:.0004});
  const amber=new THREE.MeshBasicMaterial({color:0xffcf83});
  const glass=new THREE.MeshStandardMaterial({color:0x142d36,metalness:.3,roughness:.2,emissive:0x438a9e,emissiveIntensity:.25});
  function mesh(g,m,x=0,y=0,z=0,parent=root){const o=new THREE.Mesh(g,m);o.position.set(x,y,z);o.castShadow=true;o.receiveShadow=true;parent.add(o);return o;}
  const box=(w,h,d,m,x,y,z,parent=root)=>mesh(new THREE.BoxGeometry(w,h,d),m,x,y,z,parent);
  function rod(a,b,r,m=steel,parent=root){const from=new THREE.Vector3(...a),to=new THREE.Vector3(...b),delta=to.clone().sub(from);const o=mesh(new THREE.CylinderGeometry(r,r,delta.length(),6),m,0,0,0,parent);o.position.copy(from).add(to).multiplyScalar(.5);o.quaternion.setFromUnitVectors(Y,delta.normalize());return o;}
  const terrain=new THREE.PlaneGeometry(3.6,3.6,80,80);terrain.rotateX(-Math.PI/2);
  const positions=terrain.attributes.position,colors=[];
  for(let i=0;i<positions.count;i++){
    const x=positions.getX(i),z=positions.getZ(i),r=Math.hypot(x,z);
    const n=(Math.sin(x*26+Math.sin(z*17))*Math.cos(z*29)+Math.sin(x*71-z*51)*.2);
    const edge=Math.max(0,1-r/1.8);
    const hill=Math.max(0,r-.34)*(.025+n*.023)*edge;
    const radius=2.52/.28;
    positions.setY(i,Math.sqrt(radius*radius-x*x-z*z)-radius+hill-.004);
    const c=new THREE.Color().setRGB(.10+n*.012,.14+n*.015,.115+n*.009);colors.push(c.r,c.g,c.b);
  }
  terrain.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));terrain.computeVertexNormals();
  const terrainMaterial=new THREE.MeshStandardMaterial({vertexColors:true,roughness:1,transparent:true,map:grain});
  terrainMaterial.onBeforeCompile=shader=>{
    shader.vertexShader='varying vec2 terrainUV;\n'+shader.vertexShader.replace('#include <uv_vertex>','#include <uv_vertex>\nterrainUV=uv;');
    shader.fragmentShader='varying vec2 terrainUV;\n'+shader.fragmentShader.replace('#include <alphatest_fragment>','diffuseColor.a *= 1.-smoothstep(.32,.49,length(terrainUV-.5));\n#include <alphatest_fragment>');
  };
  const land=mesh(terrain,terrainMaterial);land.castShadow=false;
  // Concrete apron, access road, inset lighting and service buildings.
  box(.66,.008,.5,concrete,0,.003,0);box(.14,.005,.6,dark,.27,.009,.30);
  box(.22,.065,.12,concrete,.19,.04,-.16);box(.235,.009,.135,steel,.19,.078,-.16);
  for(let i=0;i<5;i++)box(.026,.028,.002,glass,.11+i*.037,.05,-.098);
  box(.10,.045,.08,dark,-.20,.03,-.19);box(.11,.006,.09,steel,-.20,.057,-.19);
  for(let i=0;i<4;i++)box(.012,.022,.003,glass,-.235+i*.024,.033,-.148);
  // Roof equipment, sheltered doors, corrugated facade and safety edging.
  for(let i=0;i<7;i++)box(.005,.058,.002,steel,.09+i*.033,.042,-.097);
  for(let i=0;i<3;i++){box(.035,.016,.03,dark,.13+i*.055,.089,-.17);box(.039,.002,.035,steel,.13+i*.055,.098,-.17);}
  box(.035,.05,.003,dark,.26,.034,-.097);box(.04,.003,.022,steel,.26,.063,-.087);
  box(.26,.002,.005,amber,.17,.01,-.06);
  // Low perimeter fence and an illuminated access lane.
  for(let i=0;i<10;i++){const x=-.32+i*.071;rod([x,.01,-.255],[x,.065,-.255],.0012);}
  for(const h of [.026,.05])rod([-.32,h,-.255],[.32,h,-.255],.0008);
  for(let i=0;i<8;i++)box(.003,.001,.025,amber,.27,.013,.21+i*.044);
  // Instanced rocks give the surrounding terrain depth at a small draw-call cost.
  const rocks=new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1,0),new THREE.MeshStandardMaterial({color:0x3a4544,roughness:1,map:grain}),90);
  const stone=new THREE.Object3D();
  for(let i=0;i<90;i++){const a=i*2.39996,r=.43+(i%13)*.057,x=Math.cos(a)*r,z=Math.sin(a)*r;const radius=2.52/.28;stone.position.set(x,Math.sqrt(radius*radius-x*x-z*z)-radius-.003,z);stone.scale.set(.012+(i%5)*.004,.012+(i%4)*.008,.02);stone.rotation.set(i,i*.3,0);stone.updateMatrix();rocks.setMatrixAt(i,stone.matrix);}
  rocks.castShadow=rocks.receiveShadow=true;root.add(rocks);
  const dishes=[];
  for(const [x,z,r] of [[-.09,.04,.125],[.21,.09,.073],[-.22,-.13,.060]]){
    const base=mesh(new THREE.CylinderGeometry(r*.62,r*.74,.018,24),concrete,x,.016,z);
    box(r*.38,.095,r*.38,dark,x,.065,z);
    for(const side of [-1,1])rod([x+side*r*.46,.02,z],[x+side*r*.25,.12,z],r*.045);
    const dish=new THREE.Group();dish.position.set(x,.14,z);root.add(dish);
    const profile=Array.from({length:25},(_,i)=>{const q=i/24*r;return new THREE.Vector2(q,q*q/(r*2.2));});
    mesh(new THREE.LatheGeometry(profile,48),ceramic,0,0,0,dish);
    const lip=mesh(new THREE.TorusGeometry(r,.002,6,64),steel,0,r/2.2,0,dish);lip.rotation.x=Math.PI/2;
    for(let i=0;i<8;i++){const a=i*Math.PI/4;rod([0,-.012,0],[Math.cos(a)*r,r/2.2,Math.sin(a)*r],.0016,dark,dish);}
    for(let i=0;i<3;i++){const a=i*Math.PI*2/3;rod([Math.cos(a)*r,r/2.2,Math.sin(a)*r],[0,r*1.2,0],.0016,steel,dish);}
    mesh(new THREE.CylinderGeometry(r*.09,r*.13,r*.17,12),steel,0,r*1.2,0,dish);
    // Fine concentric panel joints across the reflector surface.
    const joints=[];for(const ratio of [.28,.52,.76])for(let j=0;j<64;j++){
      const a=j/64*Math.PI*2,b=(j+1)/64*Math.PI*2,q=r*ratio,h=q*q/(r*2.2)+.0003;
      joints.push(q*Math.cos(a),h,q*Math.sin(a),q*Math.cos(b),h,q*Math.sin(b));
    }
    dish.add(new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position',new THREE.Float32BufferAttribute(joints,3)),new THREE.LineBasicMaterial({color:0x465c68,transparent:true,opacity:.45})));
    dishes.push({dish,r,base});
  }
  // Perimeter lamps, cable trays and a lattice communications mast.
  for(const [x,z] of [[-.31,.22],[.31,.22],[-.31,-.22],[.31,-.22]]){
    rod([x,.01,z],[x,.095,z],.0028);box(.025,.008,.012,amber,x,.097,z);
  }
  for(let i=0;i<6;i++)box(.008,.002,.016,amber,.19,.013,.18+i*.045);
  for(const x of [-.31,-.28])rod([x,.01,-.24],[x,.23,-.24],.0025);
  for(let i=0;i<5;i++)rod([-.31,.01+i*.04,-.24],[-.28,.05+i*.04,-.24],.0014);
  mesh(new THREE.SphereGeometry(.005,10,8),amber,-.295,.235,-.24);
  const texture=await new THREE.TextureLoader().loadAsync('/static/assets/earth/observation.jpg');texture.colorSpace=THREE.SRGBColorSpace;
  box(.17,.165,.012,dark,.21,.145,-.105);
  const screen=mesh(new THREE.PlaneGeometry(.15,.15),new THREE.MeshBasicMaterial({map:texture,transparent:true,opacity:0}),.21,.145,-.097);
  rod([.15,.02,-.11],[.15,.075,-.11],.005);rod([.27,.02,-.11],[.27,.075,-.11],.005);
  const light=new THREE.PointLight(0x83d8ee,0,.24,2);light.position.set(-.09,.24,.05);root.add(light);
  const siteFill=new THREE.DirectionalLight(0xffd6a1,0);scene.add(siteFill,siteFill.target);siteFill.castShadow=true;siteFill.shadow.mapSize.set(1024,1024);
  Object.assign(siteFill.shadow.camera,{left:-.22,right:.22,top:.22,bottom:-.22,near:.005,far:1});
  siteFill.shadow.bias=-.00008;siteFill.shadow.normalBias=.0004;
  const waves=Array.from({length:5},()=>mesh(new THREE.TorusGeometry(.14,.0024,8,80),new THREE.MeshBasicMaterial({color:0xa4edff,transparent:true,opacity:0,blending:THREE.AdditiveBlending,depthWrite:false})));
  let active=false;
  function prepare(anchor){root.position.copy(anchor);root.quaternion.setFromUnitVectors(Y,anchor.clone().normalize());root.updateMatrixWorld(true);active=true;root.visible=true;}
  function update(p,satellite,reduced){
    if(!active)return;
    const direction=root.worldToLocal(satellite.position.clone()).normalize();
    dishes.forEach(({dish},i)=>{const aim=direction.clone().add(new THREE.Vector3(i*.05,.15,0)).normalize();dish.quaternion.setFromUnitVectors(Y,aim);});
    const reception=p>=.58&&p<.86;
    light.intensity=reception?.002:0;glass.emissiveIntensity=reception?1.2:.25;
    screen.material.opacity=p>=.72?Math.min(1,(p-.72)/.04):0;
    waves.forEach((wave,i)=>{
      wave.visible=reception;
      const t=reduced?.4:((p-.58)*8+i/5)%1;
      wave.position.set(-.09,.14+t*.22,.04);wave.rotation.x=-Math.PI/2;
      wave.scale.setScalar(.3+(1-t)*1.8);wave.material.opacity=(1-t)*.32;
    });
    siteFill.intensity=3.2;siteFill.position.copy(root.localToWorld(new THREE.Vector3(.4,.8,.45)));siteFill.target.position.copy(root.position);siteFill.target.updateMatrixWorld();
  }
  function pose(aspect){root.updateMatrixWorld(true);return {position:root.localToWorld(new THREE.Vector3(.58*(aspect<1?1.6:1),.37*(aspect<1?1.6:1),.86*(aspect<1?1.6:1))),target:root.localToWorld(new THREE.Vector3(0,.10,-.015)),up:root.position.clone().normalize()};}
  function clear(){active=false;root.visible=false;screen.material.opacity=0;light.intensity=0;siteFill.intensity=0;}
  return {root,prepare,update,pose,clear,receiver:()=>root.localToWorld(new THREE.Vector3(-.09,.23,.04)),dispose(){texture.dispose();grain.dispose();siteFill.shadow.map?.dispose();}};
}
