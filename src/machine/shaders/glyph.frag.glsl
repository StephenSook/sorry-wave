uniform bool uArrow;
varying vec2 vUv;
varying float vOpacity;
varying float vGlow;
void main(){
  vec2 p=vUv;
  float d=length(p)-.48;
  if(uArrow){
    float head=max(abs(p.x)*1.4+p.y-.84,-p.y);
    float shaft=max(abs(p.x)-.18,abs(p.y+.32)-.39);
    d=min(head,shaft);
  }
  float aa=max(.01,fwidth(d)*.6);
  float ink=1.-smoothstep(-aa,aa,d);
  float halo=(1.-smoothstep(.35,1.,length(p)))*vGlow;
  gl_FragColor=vec4(1.,210./255.,31./255.,min(1.,vOpacity*ink+halo));
}
