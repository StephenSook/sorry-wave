attribute float aDate;
attribute float aKey;
attribute float aLit;
attribute float aOpacity;
attribute float aDelay;
attribute float aIndex;
uniform float uRise;
uniform float uSweep;
uniform float uLitKey;
uniform float uBlend;
uniform float uCut;
uniform float uFocus;
uniform float uPulse;
uniform float uZoom;
uniform bool uArrow;
varying vec2 vUv;
varying float vOpacity;
varying float vGlow;
// 1 for a record that went the selected way, which is drawn in the story's yellow.
varying float vMatch;
void main(){
  float t=clamp((uRise*900.0-aDelay)/500.0,0.0,1.0);
  float lift=1.0-pow(1.0-t,3.0);
  float matchKey=float(aKey==uLitKey);
  float opacity=uLitKey==-1.0?aOpacity:mix(0.08,1.0,matchKey);
  float focus=float(aIndex==uFocus);
  vOpacity=mix(aLit,opacity,uBlend);
  vGlow=0.18*matchKey*uBlend+focus*uPulse;
  vMatch=uLitKey==-1.0?0.0:matchKey;
  vUv=uv*2.0-1.0;
  vec4 center=instanceMatrix[3];
  center.z+=aDate*lift;
  vec4 view=modelViewMatrix*center;
  if(uArrow){
    view+=modelViewMatrix*instanceMatrix*vec4(position,0.);
  }else{
    // Offset in the camera plane. The ink covers 48% of the quad width.
    view.xy+=vUv*max(.5*3.,3.5/(.48*uZoom));
  }
  gl_Position=projectionMatrix*view;
  if(aDate>min(uSweep,uCut)+0.0001)gl_Position=vec4(2.,2.,2.,1.);
}
