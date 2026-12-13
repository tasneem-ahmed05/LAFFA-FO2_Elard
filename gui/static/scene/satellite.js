// Original spacecraft geometry. Visual components do not add actions or attitude dynamics.
import * as THREE from 'three';

export function createSatellite(){
  const satellite=new THREE.Group(),resources=[];
  const metal=new THREE.MeshStandardMaterial({color:0xb9c2c7,metalness:.88,roughness:.27});
  const dark=new THREE.MeshStandardMaterial({color:0x202930,metalness:.55,roughness:.4});
  const white=new THREE.MeshStandardMaterial({color:0xd9dedc,metalness:.25,roughness:.55});
  const copper=new THREE.MeshStandardMaterial({color:0x91734a,metalness:.85,roughness:.34});
  // Small deterministic normal map: folded insulation, generated locally at startup.
  const size=128,normalData=new Uint8Array(size*size*4);
  const height=(x,y)=>Math.sin(x*.42+Math.sin(y*.31)*3)*.55+Math.sin(y*.7+x*.11)*.28+Math.sin(x*1.3-y*.81)*.13;
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const n=new THREE.Vector3((height(x-1,y)-height(x+1,y))*.8,(height(x,y-1)-height(x,y+1))*.8,1).normalize();
    const i=(y*size+x)*4;normalData[i]=(n.x*.5+.5)*255;normalData[i+1]=(n.y*.5+.5)*255;normalData[i+2]=(n.z*.5+.5)*255;normalData[i+3]=255;
  }
  const foilNormals=new THREE.DataTexture(normalData,size,size);foilNormals.wrapS=foilNormals.wrapT=THREE.RepeatWrapping;foilNormals.needsUpdate=true;resources.push(foilNormals);
  const gold=new THREE.MeshStandardMaterial({color:0xb08a37,metalness:.93,roughness:.31,normalMap:foilNormals,normalScale:new THREE.Vector2(.23,.23)});
  const solar=new THREE.MeshPhysicalMaterial({color:0x122a50,metalness:.62,roughness:.26,clearcoat:.85,clearcoatRoughness:.19,envMapIntensity:.7,side:THREE.DoubleSide});
  function mesh(geometry,material,x=0,y=0,z=0,parent=satellite){const m=new THREE.Mesh(geometry,material);m.position.set(x,y,z);parent.add(m);return m;}
  const box=(w,h,d,m,x=0,y=0,z=0,parent=satellite)=>mesh(new THREE.BoxGeometry(w,h,d),m,x,y,z,parent);
  function rod(from,to,radius,material=metal,parent=satellite){
    const a=new THREE.Vector3(...from),b=new THREE.Vector3(...to),delta=b.clone().sub(a);
    const r=mesh(new THREE.CylinderGeometry(radius,radius,delta.length(),6),material,0,0,0,parent);
    r.position.copy(a).add(b).multiplyScalar(.5);r.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),delta.normalize());return r;
  }
  box(.36,.31,.34,gold);
  for(const side of [-1,1]){
    box(.008,.26,.29,white,side*.187,0,-.01);
    box(.3,.012,.27,dark,0,side*.163,-.02);
    for(let i=0;i<6;i++)box(.27,.006,.009,metal,0,side*.172,-.13+i*.043);
    for(const y of [-.155,.155])rod([side*.18,y,-.17],[side*.18,y,.17],.007,metal);
    rod([side*.18,-.15,-.17],[side*.18,.15,-.17],.007,metal);
  }
  // Optical barrel: nested baffles, machined rims and a reflective coated lens.
  for(const [r,depth,z,material] of [[.115,.13,.205,metal],[.105,.10,.28,dark],[.112,.015,.332,metal],[.094,.012,.344,dark]]){
    mesh(new THREE.CylinderGeometry(r,r,depth,40),material,0,0,z).rotation.x=Math.PI/2;
  }
  const lens=new THREE.MeshPhysicalMaterial({color:0x152b35,metalness:.25,roughness:.08,clearcoat:1,clearcoatRoughness:.04,envMapIntensity:2.4});
  const eye=mesh(new THREE.SphereGeometry(.089,40,20,0,Math.PI*2,0,Math.PI/2),lens,0,0,.347);eye.rotation.x=Math.PI/2;eye.scale.y=.12;
  for(let i=0;i<3;i++)mesh(new THREE.TorusGeometry(.099-i*.01,.0025,6,48),copper,0,0,.345-i*.003);
  // Hinged, segmented arrays with instanced photovoltaic cells to limit draw calls.
  const cellGeometry=new THREE.BoxGeometry(.043,.052,.003),cells=new THREE.InstancedMesh(cellGeometry,solar,2*3*4*7);
  cells.userData.solarPanel=true;satellite.add(cells);
  const transform=new THREE.Object3D();let cell=0;
  for(const side of [-1,1]){
    rod([side*.18,0,-.02],[side*.34,0,-.02],.014);
    rod([side*.19,-.09,-.08],[side*.34,0,-.02],.007,copper);
    mesh(new THREE.CylinderGeometry(.026,.026,.06,12),metal,side*.28,0,-.02).rotation.z=Math.PI/2;
    for(let tile=0;tile<3;tile++){
      const x=side*(.43+tile*.25);
      box(.244,.424,.014,dark,x,0,-.012);
      for(const dy of [-.214,.214])box(.248,.007,.017,metal,x,dy,-.01);
      for(const dx of [-.124,.124])box(.006,.43,.017,metal,x+dx,0,-.01);
      for(let col=0;col<4;col++)for(let row=0;row<7;row++){
        transform.position.set(x-.081+col*.054,-.177+row*.059,0);transform.updateMatrix();cells.setMatrixAt(cell,transform.matrix);
        const c=new THREE.Color().setHSL(.61,.45,.37+(cell%5)*.012);cells.setColorAt(cell++,c);
      }
      if(tile<2)box(.014,.055,.027,copper,x+side*.125,0,-.016);
    }
  }
  const bolts=new THREE.InstancedMesh(new THREE.SphereGeometry(.007,8,5),metal,16);let bolt=0;
  for(const z of [-.176,.176])for(const x of [-.15,.15])for(const y of [-.12,-.04,.04,.12]){transform.position.set(x,y,z);transform.updateMatrix();bolts.setMatrixAt(bolt++,transform.matrix);}satellite.add(bolts);
  // Small parabolic communications dish, stays part of the spacecraft (no new ground scene).
  const dish=new THREE.Group();dish.position.set(.09,.23,-.1);dish.rotation.set(.55,0,-.35);satellite.add(dish);
  const curve=Array.from({length:17},(_,i)=>{const r=i/16*.115;return new THREE.Vector2(r,r*r*3.2);});
  mesh(new THREE.LatheGeometry(curve,32),new THREE.MeshStandardMaterial({color:0xd4d7ce,metalness:.68,roughness:.36,side:THREE.DoubleSide}),0,0,0,dish);
  rod([0,-.08,0],[0,.075,0],.009,metal,dish);
  for(const angle of [0,2.094,4.189])rod([Math.cos(angle)*.105,.035,Math.sin(angle)*.105],[0,.105,0],.003,dark,dish);
  mesh(new THREE.SphereGeometry(.013,10,6),copper,0,.105,0,dish);
  rod([-.12,.12,-.13],[-.12,.36,-.18],.003);
  box(.07,.065,.075,dark,-.11,.18,.065);mesh(new THREE.CylinderGeometry(.022,.022,.015,12),lens,-.11,.22,.065);
  // A small original bus identification plate, not a real agency or mission badge.
  const plate=document.createElement('canvas');plate.width=256;plate.height=96;
  const ctx=plate.getContext('2d');ctx.fillStyle='#d4d9d8';ctx.fillRect(0,0,256,96);ctx.fillStyle='#27343c';ctx.font='bold 25px sans-serif';ctx.fillText('ORBITMIND',20,40);ctx.font='12px monospace';ctx.fillText('EARTH OBSERVATION',20,68);
  const label=new THREE.CanvasTexture(plate);label.colorSpace=THREE.SRGBColorSpace;resources.push(label);
  box(.18,.067,.004,new THREE.MeshStandardMaterial({map:label,metalness:.25,roughness:.55}),0,-.108,.175);
  satellite.userData.resources=resources;
  return satellite;
}
