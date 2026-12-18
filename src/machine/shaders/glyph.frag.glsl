uniform bool uArrow;
uniform float uPixelRatio;
varying vec2 vUv;
varying float vOpacity;
varying float vGlow;
varying float vMatch;
void main(){
  vec2 p=vUv;
  float d=length(p)-.48;
  if(uArrow){
    float head=max(abs(p.x)*1.4+p.y-.84,-p.y);
    float shaft=max(abs(p.x)-.18,abs(p.y+.32)-.39);
    d=min(head,shaft);
  }
  float pixel=max(.0001,length(vec2(dFdx(d),dFdy(d))));
  float aa=pixel*.6;
  float ink=1.-smoothstep(-aa,aa,d);
  float outer=1.-smoothstep(-aa,aa,d-pixel*uPixelRatio);
  float halo=(1.-smoothstep(.35,1.,length(p)))*vGlow;
  // As in the 2D drawing: records in ink, yellow only for the ones that went the selected way.
  vec3 gold=vec3(1.,210./255.,31./255.);
  vec3 fill=mix(vec3(1.),gold,vMatch);
  vec3 color=mix(fill,vec3(7.,9.,18.)/255.,outer-ink);
  gl_FragColor=vec4(color,min(1.,vOpacity*outer+halo));
}
