uniform float uZoom;
uniform float uPixelRatio;
varying vec3 vColor;
void main(){
  vColor=color;
  gl_PointSize=clamp(.38*uZoom,1.,2.5)*uPixelRatio;
  gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
}
