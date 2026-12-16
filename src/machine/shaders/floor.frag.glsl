uniform sampler2D uMap;
varying vec2 vUv;
void main(){
  float radius=length(vUv-.5)*2.;
  if(radius>1.)discard;
  vec3 road=texture2D(uMap,vUv).rgb;
  float edge=smoothstep(.98,.995,radius);
  gl_FragColor=vec4(mix(road,vec3(.48,.50,.57),edge),1.);
}
