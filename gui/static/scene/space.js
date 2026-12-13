// Original procedural sky and reflection lighting. No photographic backdrop or remote assets.
import * as THREE from 'three';

export const SUN_DIRECTION = new THREE.Vector3(.6,-.25,1).normalize();

export async function createSpace(renderer) {
  const root=new THREE.Group();
  const sky=new THREE.Mesh(new THREE.SphereGeometry(110,32,20),new THREE.ShaderMaterial({
    side:THREE.BackSide,depthWrite:false,
    vertexShader:`varying vec3 direction;void main(){direction=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:`varying vec3 direction;
      float hash(vec3 p){p=fract(p*.3183099+.1);p*=17.;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}
      float noise3(vec3 p){vec3 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
      return mix(mix(mix(hash(i),hash(i+vec3(1,0,0)),f.x),mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x),f.y),
      mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x),mix(hash(i+vec3(0,1,1)),hash(i+vec3(1,1,1)),f.x),f.y),f.z);}
      float fbm(vec3 p){float v=0.,a=.5;for(int i=0;i<4;i++){v+=noise3(p)*a;p=p*2.03+vec3(9.2,3.1,7.7);a*=.5;}return v;}
      void main(){vec3 d=normalize(direction);float latitude=dot(d,normalize(vec3(.85,-.4,.16)));
      vec3 p=d*40.;float n=fbm(p);
      float band=exp(-pow(latitude*12.+(n-.5)*.7,2.));
      float fine=fbm(p*3.8+vec3(15.));
      float lanes=smoothstep(.30,.66,fbm(p*1.7+vec3(3.,8.,1.)));
      float knots=pow(smoothstep(.38,.78,fine),2.);
      vec3 cool=vec3(.13,.18,.27),warm=vec3(.22,.145,.09);
      vec3 color=vec3(.002,.004,.008)+band*.28*(mix(cool,warm,smoothstep(.42,.75,n))*(.15+fine*.8)*lanes+knots*.14);
      color+=vec3(.018,.028,.048)*pow(fbm(d*8.),3.);
      gl_FragColor=vec4(color,1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      }`
  }));root.add(sky);
  let seed=719;const random=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296;};
  const positions=[],colors=[],sizes=[];
  const galaxyNormal=new THREE.Vector3(.85,-.4,.16).normalize();
  const orientation=new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,1,0),galaxyNormal);
  // Mixed magnitudes and a denser galactic plane, all fixed in space.
  for(let i=0;i<22000;i++){
    const theta=random()*Math.PI*2;
    const latitude=i<13500?random()*2-1:(random()+random()+random()-1.5)*.25;
    const radius=75+random()*20, circle=Math.sqrt(1-latitude*latitude);
    const v=new THREE.Vector3(circle*Math.cos(theta),latitude,circle*Math.sin(theta)).applyQuaternion(orientation).multiplyScalar(radius);
    positions.push(v.x,v.y,v.z);
    const brightness=.65+Math.pow(random(),4)*2.8,temperature=random();
    colors.push(brightness,brightness*(temperature>.8?.78:.94),brightness*(temperature>.8?.54:temperature<.2?1.16:.92));
    sizes.push(1.1+Math.pow(random(),5)*3.8);
  }
  const stars=new THREE.Points(new THREE.BufferGeometry()
    .setAttribute('position',new THREE.Float32BufferAttribute(positions,3))
    .setAttribute('color',new THREE.Float32BufferAttribute(colors,3))
    .setAttribute('magnitude',new THREE.Float32BufferAttribute(sizes,1)),new THREE.ShaderMaterial({
    transparent:true,depthWrite:false,vertexColors:true,uniforms:{pixelRatio:{value:renderer.getPixelRatio()}},
    vertexShader:`attribute float magnitude;uniform float pixelRatio;varying vec3 tint;varying float bright;void main(){tint=color;bright=magnitude;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);gl_PointSize=magnitude*pixelRatio*2.;}`,
    fragmentShader:`varying vec3 tint;varying float bright;void main(){float r=length(gl_PointCoord-.5)*2.;if(r>1.)discard;float core=exp(-r*r*18.);float halo=exp(-r*r*4.)*.12;vec2 p=abs(gl_PointCoord-.5)*2.;float rays=(exp(-p.x*45.-p.y*5.)+exp(-p.y*45.-p.x*5.))*.12*step(3.5,bright);gl_FragColor=vec4(tint,core+halo+rays);}`
  }));root.add(stars);
  const sun=new THREE.Mesh(new THREE.PlaneGeometry(20,20),new THREE.ShaderMaterial({
    transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,
    vertexShader:`varying vec2 tex;void main(){tex=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:`varying vec2 tex;void main(){vec2 p=(tex-.5)*2.;float r=length(p);float core=exp(-r*r*1400.);float glow=exp(-r*17.)*.35;float rays=pow(abs(sin(atan(p.y,p.x)*6.)),24.)*exp(-r*13.)*.06;gl_FragColor=vec4(vec3(1.,.77,.46)*(core+glow+rays),1.);}`
  }));sun.position.copy(SUN_DIRECTION).multiplyScalar(65);root.add(sun);

  // A separate home diorama sun: preview art direction, never a mission event.
  const dawn=sun.clone();dawn.material=sun.material.clone();dawn.material.fragmentShader=dawn.material.fragmentShader.replace('r*r*1400.','r*r*260.').replace('exp(-r*17.)*.35','exp(-r*5.)*.7');dawn.scale.setScalar(.7);dawn.position.set(-4.4,1,-20);root.add(dawn);
  const moonMap=await new THREE.TextureLoader().loadAsync('/static/assets/earth/moon.jpg');moonMap.colorSpace=THREE.SRGBColorSpace;
  const moon=new THREE.Mesh(new THREE.SphereGeometry(1.25,48,32),new THREE.MeshStandardMaterial({map:moonMap,bumpMap:moonMap,bumpScale:.065,roughness:1,color:0x9d9c97,envMapIntensity:.5}));
  moon.position.set(0,13,-65);moon.rotation.y=.7;root.add(moon);

  // A small, prefiltered studio-style radiance map gives metals/solar glass real PBR reflections.
  // It is illustrative Earth bounce and sunlight, not a live reflection probe or extra simulation.
  const w=256,h=128,data=new Float32Array(w*h*4);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const theta=x/w*Math.PI*2,phi=y/h*Math.PI;
    const d=new THREE.Vector3(-Math.sin(phi)*Math.cos(theta),Math.cos(phi),Math.sin(phi)*Math.sin(theta));
    const sunlight=Math.pow(Math.max(0,d.dot(SUN_DIRECTION)),48)*12;
    const bounce=Math.pow(Math.max(0,-d.y),2)*.5;
    const soft=Math.pow(Math.max(0,d.z),6)*.5;
    const i=(y*w+x)*4;data[i]=.025+sunlight+soft+bounce*.12;data[i+1]=.035+sunlight*.83+soft+bounce*.33;data[i+2]=.055+sunlight*.62+soft+bounce*.65;data[i+3]=1;
  }
  const source=new THREE.DataTexture(data,w,h,THREE.RGBAFormat,THREE.FloatType);source.mapping=THREE.EquirectangularReflectionMapping;source.needsUpdate=true;
  const generator=new THREE.PMREMGenerator(renderer),reflection=generator.fromEquirectangular(source);source.dispose();generator.dispose();
  return {root,environment:reflection.texture,
    update(camera,sunlight=true,home=false){sun.quaternion.copy(camera.quaternion);sun.visible=sunlight&&!home;dawn.visible=home;dawn.quaternion.copy(camera.quaternion);},
    quality(level){stars.geometry.setDrawRange(0,level==='low'?8000:22000);stars.material.uniforms.pixelRatio.value=renderer.getPixelRatio();sky.visible=true;},
    dispose(){reflection.dispose();moonMap.dispose();}
  };
}
