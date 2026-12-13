// Existing locally licensed NASA maps; lighting and atmosphere are real-time shaders.
import * as THREE from 'three';
import {SUN_DIRECTION} from './space.js';
const vertex=`varying vec2 tex;varying vec3 worldNormal;varying vec3 worldPosition;
void main(){tex=uv;worldNormal=normalize(mat3(modelMatrix)*normal);vec4 p=modelMatrix*vec4(position,1.);worldPosition=p.xyz;gl_Position=projectionMatrix*viewMatrix*p;}`;
export async function createEarth(){
  const loader=new THREE.TextureLoader();
  const [day,night,cloud]=await Promise.all(['day.png','night.jpg','clouds.png'].map(n=>loader.loadAsync('/static/assets/earth/'+n)));
  day.colorSpace=night.colorSpace=THREE.SRGBColorSpace;
  for(const texture of [day,night,cloud]){texture.anisotropy=4;texture.wrapS=THREE.RepeatWrapping;}
  const sunlight={value:SUN_DIRECTION.clone()},cloudOffset={value:0},groundView={value:0};
  const surface=new THREE.Group();
  const globe=new THREE.Mesh(new THREE.SphereGeometry(2.5,128,80),new THREE.ShaderMaterial({vertexShader:vertex,
    uniforms:{dayMap:{value:day},nightMap:{value:night},cloudMap:{value:cloud},sunlight,cloudOffset},
    fragmentShader:`uniform sampler2D dayMap,nightMap,cloudMap;uniform vec3 sunlight;uniform float cloudOffset;
    varying vec2 tex;varying vec3 worldNormal;varying vec3 worldPosition;
    void main(){vec3 n=normalize(worldNormal),v=normalize(cameraPosition-worldPosition),l=normalize(sunlight);
    float ndl=dot(n,l);float daySide=smoothstep(-.08,.16,ndl);
    vec3 albedo=texture2D(dayMap,tex).rgb;
    float water= smoothstep(.9,1.6,albedo.b/(albedo.r+.012))*(1.-smoothstep(.25,.65,albedo.r));
    float shadow=texture2D(cloudMap,tex+vec2(cloudOffset+.0015,.001)).r;
    float diffuse=max(ndl,0.)*(1.-shadow*.23);
    vec3 color=albedo*(.085+diffuse*1.4);
    float spec=pow(max(dot(n,normalize(l+v)),0.),180.)*water*daySide;
    color+=vec3(1.,.86,.65)*spec*.22;
    vec3 night=texture2D(nightMap,tex).rgb;
    float cities=max(max(night.r,night.g)-.018,0.);
    color+=vec3(1.,.57,.19)*cities*1.7*(1.-smoothstep(-.2,.08,ndl));
    float limb=pow(1.-max(dot(n,v),0.),4.);
    color+=vec3(.06,.23,.47)*limb*(.25+daySide)*.8;
    gl_FragColor=vec4(color,1.);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    }`
  }));surface.add(globe);
  const clouds=new THREE.Mesh(new THREE.SphereGeometry(2.516,96,64),new THREE.ShaderMaterial({vertexShader:vertex,
    uniforms:{map:{value:cloud},sunlight},transparent:true,depthWrite:false,
    fragmentShader:`uniform sampler2D map;uniform vec3 sunlight;varying vec2 tex;varying vec3 worldNormal;varying vec3 worldPosition;
    void main(){float c=texture2D(map,tex).r;float d=dot(normalize(worldNormal),normalize(sunlight));
    vec3 lit=mix(vec3(.06,.10,.17),vec3(1.,.98,.92),smoothstep(-.13,.3,d));
    gl_FragColor=vec4(lit*(.4+max(d,0.)*1.5),smoothstep(.09,.85,c)*.94);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    }`
  }));surface.add(clouds);surface.rotation.set(.28,-2.15,.15);
  // Thin outer scattering shell, with the same sun direction as the surface and spacecraft.
  const atmosphere=new THREE.Mesh(new THREE.SphereGeometry(2.565,96,64),new THREE.ShaderMaterial({vertexShader:vertex,
    uniforms:{sunlight,groundView},side:THREE.BackSide,transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,
    fragmentShader:`uniform vec3 sunlight;uniform float groundView;varying vec3 worldNormal;varying vec3 worldPosition;
    void main(){vec3 n=normalize(worldNormal),v=normalize(cameraPosition-worldPosition);float facing=abs(dot(n,v));
    float rim=pow(1.-facing,4.5);float day=smoothstep(-.25,.5,dot(n,normalize(sunlight)));
    vec3 tint=mix(vec3(.045,.16,.4),vec3(.13,.48,1.),day);
    gl_FragColor=vec4(tint*rim*(.55+day*1.2)*(1.-groundView*.94),1.);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    }`
  }));
  return {surface,clouds,atmosphere,resources:[day,night,cloud],
    groundBlend(weight){groundView.value=weight;},
    preview(home){sunlight.value.copy(home?new THREE.Vector3(-.8,.7,-1).normalize():SUN_DIRECTION);},
    update(delta){surface.rotation.y+=delta*.003;clouds.rotation.y+=delta*.002;cloudOffset.value=clouds.rotation.y/(2*Math.PI);}
  };
}
