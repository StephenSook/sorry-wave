attribute float aDate;
attribute float aKey;
attribute float aLit;
attribute float aDelay;
attribute float aIndex;
uniform float uRise;
uniform float uSweep;
uniform float uLitKey;
uniform float uBlend;
uniform float uCut;
uniform float uFocus;
uniform float uPulse;
varying vec2 vUv;
varying float vOpacity;
varying float vGlow;
void main(){
  float t=clamp((uRise*900.0-aDelay)/500.0,0.0,1.0);
  float lift=1.0-pow(1.0-t,3.0);
  float matchKey=float(aKey==uLitKey);
  float opacity=uLitKey==-1.0?0.74:mix(0.08,1.0,matchKey);
  float focus=float(aIndex==uFocus);
  vOpacity=mix(aLit,opacity,uBlend);
  vGlow=0.18*matchKey*uBlend+focus*uPulse;
  vUv=uv*2.0-1.0;
  vec4 p=instanceMatrix*vec4(position,1.);
  p.z+=aDate*lift;
  gl_Position=projectionMatrix*modelViewMatrix*p;
  if(aDate>min(uSweep,uCut)+0.0001)gl_Position=vec4(2.,2.,2.,1.);
}
